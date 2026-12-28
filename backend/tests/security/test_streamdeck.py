"""The Stream Deck: a key of its own, that can only look at and play the flows of its own account."""
import io
import json
import zipfile

import pytest
import server


def deck(api, c):
    made = c.post("/api/streamdeck/keys").json()
    d = api.session()
    d.headers["Authorization"] = f"Bearer {made['key']}"
    return d, made["id"]


def make_flow(c, count=3, **extra):
    pans = [c.post("/api/pancartes", json={"name": f"Card {n + 1}", "elements": []}).json()["id"] for n in range(count)]
    return c.post("/api/flows", json={"name": "Show", "pancarte_ids": pans, **extra}).json()


def press(d, flow, action, **extra):
    return d.post(f"/api/streamdeck/flows/{flow['id']}", json={"action": action, **extra})


def test_download_is_a_complete_plugin(api, victim):
    assert api.session().get("/api/streamdeck/download").status_code == 401
    z = zipfile.ZipFile(io.BytesIO(victim.get("/api/streamdeck/download").content))
    names, root = z.namelist(), "com.koodh.clara-frames.sdPlugin/"
    assert all(n.startswith(root) for n in names) and not [n for n in names if "/logs/" in n]
    manifest = json.loads(z.read(root + "manifest.json"))
    assert root + manifest["CodePath"] in names and root + manifest["PropertyInspectorPath"] in names
    assert victim.get("/api/streamdeck/version").json()["version"] == manifest["Version"]
    images = [manifest["Icon"], manifest["CategoryIcon"]]
    for a in manifest["Actions"]:
        images += [a["Icon"], *[s["Image"] for s in a["States"]]]
    for image in images:
        assert root + image + ".svg" in names or root + image + ".png" in names, image


def test_key_only_opens_the_stream_deck_endpoints(api, victim):
    flow = make_flow(victim)
    d, _ = deck(api, victim)
    assert d.get("/api/streamdeck/flows").status_code == 200
    for path in ("/api/flows", "/api/auth/me", "/api/streamdeck/keys", "/api/streamdeck/download", "/api/scenes"):
        assert d.get(path).status_code == 401, path
    assert d.delete(f"/api/flows/{flow['id']}").status_code == 401
    # and a normal session is not a key
    assert victim.get("/api/streamdeck/flows").status_code == 401
    bad = api.session()
    for value in ("", "Bearer ", "Bearer cfsd_", "Bearer cfsd_nope"):
        bad.headers["Authorization"] = value
        assert bad.get("/api/streamdeck/flows").status_code == 401


def test_key_is_not_stored_and_shows_when_it_was_used(api, victim):
    d, key_id = deck(api, victim)
    key = d.headers["Authorization"].removeprefix("Bearer ")
    row = victim.get("/api/streamdeck/keys").json()[0]
    assert row["id"] == key_id and row["last_used_at"] is None and "hash" not in row
    assert key not in str(api.db(lambda: server.db.streamdeck_keys.find_one({"id": key_id})))
    d.get("/api/streamdeck/flows", headers={"X-Plugin-Version": "1.0.0.0"})
    row = victim.get("/api/streamdeck/keys").json()[0]
    assert row["last_used_at"] and row["version"] == "1.0.0.0"


def test_other_accounts_are_out_of_reach(api, victim, attacker):
    flow = make_flow(victim)
    _, key_id = deck(api, victim)
    d, _ = deck(api, attacker)
    assert d.get("/api/streamdeck/flows").json() == []
    for action in ("next", "previous", "go", "trigger", "auto", "end", "stop", "resume"):
        assert press(d, flow, action).status_code == 404, action
    attacker.delete(f"/api/streamdeck/keys/{key_id}")
    assert len(victim.get("/api/streamdeck/keys").json()) == 1


@pytest.mark.parametrize("change", [{"$inc": {"token_version": 1}}, {"$set": {"disabled": True}}])
def test_key_ends_with_the_password_or_the_account(api, victim, change):
    d, _ = deck(api, victim)
    assert d.get("/api/streamdeck/flows").status_code == 200
    api.db(lambda: server.db.users.update_one({"email": "victim@example.com"}, change))
    assert d.get("/api/streamdeck/flows").status_code == 401


def test_disconnect(api, victim):
    d, key_id = deck(api, victim)
    victim.delete(f"/api/streamdeck/keys/{key_id}")
    assert d.get("/api/streamdeck/flows").status_code == 401


def test_playing_with_the_keys(api, victim):
    flow = make_flow(victim, after="stop")
    d, _ = deck(api, victim)
    row = d.get("/api/streamdeck/flows").json()[0]
    assert row["items"] == ["Card 1", "Card 2", "Card 3"] and row["live"] is None and row["placed"] is False
    victim.post("/api/scenes", json={"name": "S", "flows": [{"id": "p", "flow_id": flow["id"], "enabled": True}]})
    assert d.get("/api/streamdeck/flows").json()[0]["placed"] is True
    assert press(d, flow, "previous").status_code == 409
    assert [press(d, flow, "next").json()["live"] for _ in range(3)] == [0, 1, 2]
    assert press(d, flow, "next").status_code == 409
    assert press(d, flow, "previous").json()["live"] == 1
    assert press(d, flow, "go", pos=2).json()["live"] == 2
    assert press(d, flow, "go", pos=3).status_code == 400
    assert d.get("/api/streamdeck/flows").json()[0]["live"] == 2
    run = victim.get(f"/api/flows/{flow['id']}").json()["live"]["run"]
    assert press(d, flow, "auto").json()["live"] is None
    assert press(d, flow, "end").status_code == 409
    assert press(d, flow, "go", pos=1).json()["live"] == 1  # starts again
    assert victim.get(f"/api/flows/{flow['id']}").json()["live"]["run"] > run
    assert press(d, flow, "stop").json() == {"live": None, "paused": True}
    assert press(d, flow, "resume").json()["paused"] is False


def test_one_key_shows_and_hides_a_flow_with_a_button(api, victim):
    flow = make_flow(victim, count=1, after="stop", button=True)
    d, _ = deck(api, victim)
    assert flow["button"] is True
    assert [press(d, flow, "next").json()["live"] for _ in range(3)] == [0, None, 0]
    assert press(d, flow, "trigger").json() == {"live": None, "paused": False}


def test_next_goes_round_in_a_loop(api, victim):
    d, _ = deck(api, victim)
    for extra in ({"after": "loop"}, {"repeat": "loop"}):
        flow = make_flow(victim, count=2, **extra)
        assert [press(d, flow, "next").json()["live"] for _ in range(3)] == [0, 1, 0]
    once = make_flow(victim, count=2, repeat="once")
    assert [press(d, once, "next").status_code for _ in range(3)] == [200, 200, 409]


def test_unused_keys_do_not_pile_up(api, victim):
    first, _ = deck(api, victim)
    second, _ = deck(api, victim)
    assert first.get("/api/streamdeck/flows").status_code == 401
    assert second.get("/api/streamdeck/flows").status_code == 200
    deck(api, victim)
    assert second.get("/api/streamdeck/flows").status_code == 200  # in use, so it stays


DEVICE = {"id": "@(1)[4057/128/AB]", "name": "Stream Deck +", "type": 7, "columns": 4, "rows": 2, "dials": 4, "shown": ["0,0"]}
STUDIO = {"inputs": [{"id": "c1", "name": "Camera 1", "kind": "camera"}], "overlays": [], "outputs": []}


def url(c):
    return "/api/streamdeck/devices/" + c.get("/api/streamdeck/devices").json()["devices"][0]["id"]


CAM = {"kind": "input", "do": "cut", "id": "c1", "pos": 0, "title": ""}


def test_a_stream_deck_shows_up_and_gets_its_keys(api, victim):
    d, _ = deck(api, victim)
    assert victim.get("/api/streamdeck/devices").json()["devices"] == []
    r = d.post("/api/streamdeck/sync", json={"devices": [DEVICE], "studio": STUDIO}).json()
    assert r == {"layouts": {DEVICE["id"]: {}}, "show": [], "watched": True}
    found = victim.get("/api/streamdeck/devices").json()["devices"][0]
    where = url(victim)
    assert (found["device_id"], found["type"], found["columns"], found["dials"], found["online"]) == (DEVICE["id"], 7, 4, 4, True)
    keys = {"3,1": CAM, "dial:3": {**CAM, "kind": "sound", "do": "toggle"}}
    assert victim.put(where + "/keys", json={"keys": keys}).json() == {"keys": keys}
    assert victim.post(where + "/show").status_code == 200
    # the Studio is closed: the names it had stay
    r = d.post("/api/streamdeck/sync", json={"devices": [DEVICE]}).json()
    assert r["layouts"][DEVICE["id"]] == keys and r["show"] == [DEVICE["id"]]
    found = victim.get("/api/streamdeck/devices").json()["devices"][0]
    assert found["studio"] == STUDIO and found["studio_on"] is False
    assert d.post("/api/streamdeck/sync", json={"devices": [DEVICE]}).json()["show"] == []
    assert victim.delete(where).status_code == 200
    assert victim.get("/api/streamdeck/devices").json()["devices"] == []


@pytest.mark.parametrize("keys", [
    {"4,0": CAM}, {"0,2": CAM}, {"dial:4": {**CAM, "kind": "sound", "do": "mute"}}, {"dial:0": CAM},
    {"0,0": {**CAM, "do": "explode"}}, {"0,0": {**CAM, "kind": "mix", "do": "preview"}},
    {"$set": CAM}, {"0.0": CAM}, {"0,0": {**CAM, "id": {"$ne": ""}}}, {"0,0": {**CAM, "title": "x" * 41}},
])
def test_keys_that_do_not_fit_are_refused(api, victim, keys):
    d, _ = deck(api, victim)
    d.post("/api/streamdeck/sync", json={"devices": [DEVICE]})
    where = url(victim)
    assert victim.put(where + "/keys", json={"keys": keys}).status_code in (400, 422)


def test_several_stream_decks_on_several_computers(api, victim, attacker):
    a, b, c = ({**DEVICE, "id": i, "name": "Stream Deck XL"} for i in "abc")
    one, _ = deck(api, victim)
    one.post("/api/streamdeck/sync", json={"devices": [a, b], "studio": STUDIO})
    two, _ = deck(api, victim)
    two.post("/api/streamdeck/sync", json={"devices": [c]})
    found = victim.get("/api/streamdeck/devices").json()["devices"]
    assert [f["device_id"] for f in found] == ["a", "b", "c"]
    assert found[0]["key_id"] == found[1]["key_id"] != found[2]["key_id"]
    where = ["/api/streamdeck/devices/" + f["id"] for f in found]
    victim.put(where[1] + "/keys", json={"keys": {"0,0": CAM}})
    assert victim.put(where[2] + "/name", json={"label": " Sound desk "}).json() == {"label": "Sound desk"}
    assert attacker.put(where[2] + "/name", json={"label": "x"}).status_code == 404
    victim.post(where[1] + "/show")
    assert two.post("/api/streamdeck/sync", json={"devices": [c]}).json() == {"layouts": {"c": {}}, "show": [], "watched": True}
    r = one.post("/api/streamdeck/sync", json={"devices": [a, b]}).json()
    assert (r["layouts"], r["show"]) == ({"a": {}, "b": {"0,0": CAM}}, ["b"])
    assert victim.get("/api/streamdeck/devices").json()["devices"][2]["label"] == "Sound desk"


def test_layouts_of_others_are_out_of_reach(api, victim, attacker):
    d, _ = deck(api, victim)
    d.post("/api/streamdeck/sync", json={"devices": [DEVICE]})
    where = url(victim)
    victim.put(where + "/keys", json={"keys": {"0,0": CAM}})
    assert attacker.put(where + "/keys", json={"keys": {}}).status_code == 404
    assert attacker.post(where + "/show").status_code == 404
    attacker.delete(where)
    other, _ = deck(api, attacker)
    assert other.post("/api/streamdeck/sync", json={"devices": [DEVICE]}).json()["layouts"] == {DEVICE["id"]: {}}
    assert victim.get("/api/streamdeck/devices").json()["devices"][0]["keys"] == {"0,0": CAM}
    # the key of the plugin cannot change the layout, a session cannot sync
    assert d.put(where + "/keys", json={"keys": {}}).status_code == 401
    assert victim.post("/api/streamdeck/sync", json={"devices": []}).status_code == 401
