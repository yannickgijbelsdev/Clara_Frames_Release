"""Two Clara Studios at different places, with the server between them."""
import hashlib
import time

import pytest

import clara_sync
import server

SECRET = "a" * 43


class Storage:
    def __init__(self):
        self.files = {}

    def generate_presigned_url(self, what, Params, ExpiresIn):
        return f"https://s3.test/{what}/{Params['Key']}"

    def head_object(self, Bucket, Key):
        return {"ContentLength": self.files[Key]}

    def delete_object(self, Bucket, Key):
        self.files.pop(Key, None)


@pytest.fixture
def storage(monkeypatch):
    s = Storage()
    monkeypatch.setattr(server, "_s3_client", s)
    return s


def key(c, secret=SECRET, name="GRK"):
    r = c.post("/api/clara-studio/syncs", json={"name": name, "hash": hashlib.sha256(secret.encode()).hexdigest()})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def program(api, secret=SECRET):
    c = api.session()
    c.headers["Authorization"] = f"Bearer {secret}"
    return c


def docs(answer):
    return {k: data for k, (_, data) in answer["docs"].items()}


def turn(c, place, **more):
    r = c.post("/api/clara-sync/turn", json={"place": place, "name": place, **more})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def two(api, victim, storage):
    group = key(victim)
    return program(api), program(api), group


def silence(group, place):
    clara_sync.ROOMS.of(group).places[place].seen -= 60


def test_the_second_hears_what_the_first_tells(two):
    a, b, _ = two
    assert turn(a, "A", first=True, ready=True)["leader"] == "A"
    turn(a, "A", docs={"live": "one"})
    got = turn(b, "B", ready=True)
    assert got["leader"] == "A" and docs(got) == {"live": "one"}
    turn(b, "B", docs={"live": "from somebody who does not lead"})
    assert turn(b, "B", have=got["number"], boot=got["boot"], leader="A")["docs"] == {}
    turn(a, "A", docs={"live": "two"})
    assert docs(turn(b, "B", have=got["number"], boot=got["boot"])) == {"live": "two"}
    turn(b, "B", mail=[{"to": "leader", "data": "please play"}])
    assert turn(a, "A")["mail"] == [{"from": "B", "data": "please play"}]
    assert turn(a, "A")["mail"] == []


def test_another_place_takes_over_and_keeps_the_lead(two):
    a, b, group = two
    turn(a, "A", first=True, ready=True)
    assert turn(b, "B", ready=True)["leader"] == "A"
    clara_sync.ROOMS.of(group).since -= 60
    silence(group, "A")
    assert turn(b, "B", ready=False)["leader"] == "A"       # it can't lead without the playlist
    assert turn(b, "B", ready=True)["leader"] == "B"
    assert turn(a, "A", first=True, ready=True, leads=True)["leader"] == "B"    # it was away and does not know yet
    assert turn(a, "A", first=True, ready=True, take=True)["leader"] == "A"


def test_a_monitor_never_leads(two):
    a, b, _ = two
    turn(a, "a", first=True, ready=True)
    answer = turn(b, "b", ready=True, first=True, leads=True, take=True, watch=True)
    assert answer["leader"] == "a" and {p["id"]: p["watch"] for p in answer["places"]} == {"a": False, "b": True}
    a.post("/api/clara-sync/leave", json={"place": "a"})
    assert turn(b, "b", ready=True, take=True, watch=True)["leader"] is None


def test_after_a_restart_of_the_server_the_same_one_leads(two):
    a, b, group = two
    turn(a, "A", first=True, ready=True)
    turn(b, "B", ready=True)
    turn(b, "B", ready=True, take=True)
    clara_sync.ROOMS.close(group)
    assert turn(b, "B", ready=True, leads=True)["leader"] == "B"
    assert turn(a, "A", first=True, ready=True)["leader"] == "B"


def test_only_who_has_the_key_gets_in(api, two, attacker, storage):
    a, _, group = two
    turn(a, "A", first=True, ready=True, docs={"live": "secret"})
    for c in (api.session(), attacker, program(api, "b" * 43), program(api, "")):
        assert c.post("/api/clara-sync/turn", json={"place": "X"}).status_code in (401, 403)
        assert c.post("/api/clara-sync/files/get", json={"name": "0" * 32}).status_code in (401, 403)
    assert attacker.get("/api/clara-studio/syncs").json() == []
    assert attacker.delete(f"/api/clara-studio/syncs/{group}").status_code == 404
    key(attacker, "b" * 43)
    other = program(api, "b" * 43)
    assert turn(other, "X")["docs"] == {}
    name = "1" * 32
    a.post("/api/clara-sync/files/put", json={"name": name, "size": 5})
    storage.files[f"clara-sync/{group}/{name}"] = 5
    assert a.post("/api/clara-sync/files/done", json={"name": name}).status_code == 200
    assert other.post("/api/clara-sync/files/get", json={"name": name}).status_code == 404
    assert other.post("/api/clara-sync/files/get", json={"name": "../" + name}).status_code == 422


def test_files(two, victim, storage, monkeypatch):
    a, b, group = two
    name, place = "2" * 32, f"clara-sync/{group}/" + "2" * 32
    assert a.post("/api/clara-sync/files/put", json={"name": name, "size": 10}).json()["url"].endswith(place)
    assert a.post("/api/clara-sync/files/done", json={"name": name}).status_code == 409
    storage.files[place] = 7
    assert a.post("/api/clara-sync/files/done", json={"name": name}).status_code == 409     # cut off
    assert b.post("/api/clara-sync/files/get", json={"name": name}).status_code == 404
    storage.files[place] = 10
    assert a.post("/api/clara-sync/files/done", json={"name": name}).status_code == 200
    assert b.post("/api/clara-sync/files/have", json={"names": [name, "3" * 32]}).json() == {"have": [name]}
    assert b.post("/api/clara-sync/files/get", json={"name": name}).status_code == 200
    monkeypatch.setattr(server, "SYNC_ROOM", 12)
    assert a.post("/api/clara-sync/files/put", json={"name": "3" * 32, "size": 5}).status_code == 413
    assert a.post("/api/clara-sync/files/tidy", json={"names": ["4" * 32]}).json() == {"gone": 0} and place in storage.files
    victim.delete(f"/api/clara-studio/syncs/{group}")
    end = time.time() + 3
    while storage.files and time.time() < end:
        time.sleep(0.05)
    assert not storage.files
    assert a.post("/api/clara-sync/turn", json={"place": "A"}).status_code == 401


def test_a_room_has_limits(two):
    a, _, group = two
    for n in range(clara_sync.MAX_PLACES):
        turn(a, f"P{n}")
    assert a.post("/api/clara-sync/turn", json={"place": "one more"}).status_code == 409


def test_it_waits_for_news(two):
    a, b, _ = two
    turn(a, "A", first=True, ready=True)
    got = turn(b, "B")
    began = time.monotonic()
    turn(b, "B", have=got["number"], boot=got["boot"], leader="A", wait=0.5)
    assert 0.4 < time.monotonic() - began < 2
