"""Who may open what in Clara Studio, and Clara Studio from another computer."""
import threading
import time

import pytest

import clara_remote
import server
from test_customers import member, new_customer  # noqa: F401
from test_roles import boss  # noqa: F401


def program(api, key):
    c = api.session()
    c.headers["Authorization"] = f"Bearer {key}"
    return c


def signed_in(api, c):
    r = c.post("/api/clara-studio/session")
    assert r.status_code == 200, r.text
    return program(api, r.json()["key"]), r.json()["who"]


@pytest.fixture(autouse=True)
def fresh():
    clara_remote.DESKS.clear()


def test_an_admin_decides_who_may_open_what(api, boss):  # noqa: F811
    c, uid = member(api, boss, "operator")
    admin, who = signed_in(api, boss)
    assert who["admin"] and who["rights"] == ["settings", "commercials", "news"]
    person, who = signed_in(api, c)
    assert not who["admin"] and who["rights"] == []
    assert person.get("/api/clara-studio/accounts").status_code == 403
    assert person.put(f"/api/clara-studio/accounts/{uid}", json={"rights": ["settings"]}).status_code == 403
    assert person.post("/api/clara-studio/programs", json={"name": "x"}).status_code == 403
    assert uid in [a["id"] for a in admin.get("/api/clara-studio/accounts").json()]
    assert admin.put(f"/api/clara-studio/accounts/{uid}", json={"rights": ["news", "commercials"]}).status_code == 200
    assert person.get("/api/clara-studio/me").json()["rights"] == ["commercials", "news"]       # at once
    assert admin.put(f"/api/clara-studio/accounts/{uid}", json={"rights": ["everything"]}).status_code == 422


def test_accounts_of_others_stay_apart(api, boss, victim):  # noqa: F811
    _, uid = member(api, boss, "operator")
    other, who = signed_in(api, victim)     # an account of their own
    assert who["admin"] and not who["staff"]
    assert [a["email"] for a in other.get("/api/clara-studio/accounts").json()] == [who["email"]]
    assert other.put(f"/api/clara-studio/accounts/{uid}", json={"rights": []}).status_code == 404


def test_the_key_is_only_for_this(api, boss):  # noqa: F811
    admin, _ = signed_in(api, boss)
    assert admin.get("/api/users").status_code == 401 and admin.get("/api/workspaces").status_code == 401
    assert admin.post("/api/clara-studio/sign-out").status_code == 200
    assert admin.get("/api/clara-studio/me").status_code == 401
    assert api.session().post("/api/clara-studio/session").status_code == 401


def test_from_another_computer(api, boss, victim):  # noqa: F811
    admin, _ = signed_in(api, boss)
    c, uid = member(api, boss, "operator")
    admin.put(f"/api/clara-studio/accounts/{uid}", json={"rights": ["news"]})
    made = admin.post("/api/clara-studio/programs", json={"name": "GRK"}).json()
    studio = program(api, made["key"])
    place = f"/api/clara-studio/programs/{made['id']}"
    assert c.get(place).status_code == 409      # not running
    assert studio.post("/api/clara-studio/remote", json={"name": "GRK", "version": "1"}).json()["watched"] is False
    assert c.get("/api/clara-studio/programs").json() == [{"id": made["id"], "name": "GRK", "here": True}]
    assert victim.get("/api/clara-studio/programs").json() == [] and victim.get(place).status_code == 404
    assert victim.post(place, json={"cmd": "play"}).status_code == 404
    assert "parts" not in c.get(place).json()
    assert studio.post("/api/clara-studio/remote", json={}).json()["watched"] is True
    studio.post("/api/clara-studio/remote", json={"parts": {"state": "S", "ads": "A", "news": "N", "settings": "O"}, "now": 5, "knows": True})
    got = c.get(place).json()
    assert got["parts"] == {"state": "S", "news": "N"} and got["now"] >= 5 and got["me"]["rights"] == ["news"]
    assert boss.get(place).json()["parts"] == {"state": "S", "ads": "A", "news": "N", "settings": "O"}

    def work():
        end = time.monotonic() + 5
        while time.monotonic() < end:
            for order in studio.post("/api/clara-studio/remote", json={"knows": True, "wait": 1}).json()["commands"]:
                heard.append(order)
                studio.post("/api/clara-studio/remote", json={"answers": [{"id": order["id"], "ok": True, "result": 7}]})
                return
    heard = []
    t = threading.Thread(target=work)
    t.start()
    answer = c.post(place, json={"cmd": "play", "args": {"id": "x"}, "who": {"admin": True}}).json()
    t.join()
    assert answer == {"ok": True, "result": 7, "error": None}
    assert heard[0]["cmd"] == "play" and heard[0]["who"]["rights"] == ["news"] and not heard[0]["who"]["admin"]
    assert studio.delete("/api/clara-studio/remote").status_code == 200
    assert studio.post("/api/clara-studio/remote", json={}).status_code == 401
    assert server.CLARA_RIGHTS


def test_a_second_computer_that_only_monitors(api, boss, victim):  # noqa: F811
    admin, _ = signed_in(api, boss)
    c, _ = member(api, boss, "operator")
    person, _ = signed_in(api, c)
    other, _ = signed_in(api, victim)
    made = admin.post("/api/clara-studio/programs", json={"name": "GRK"}).json()
    studio, watch = program(api, made["key"]), f"/api/clara-studio/computers/{made['id']}/watch"
    lock = {"lock": "A" * 43 + "="}
    assert admin.post(watch, json=lock).status_code == 409       # not running
    studio.post("/api/clara-studio/remote", json={"name": "GRK"})
    assert admin.get("/api/clara-studio/computers").json() == [{"id": made["id"], "name": "GRK", "here": True}]
    assert other.get("/api/clara-studio/computers").json() == [] and other.post(watch, json=lock).status_code == 404
    assert boss.get("/api/clara-studio/computers").status_code == 401 and studio.post(watch, json=lock).status_code == 401
    assert admin.post(watch, json={"lock": "short"}).status_code == 422
    heard = []

    def work():
        end = time.monotonic() + 5
        while time.monotonic() < end and not heard:
            for order in studio.post("/api/clara-studio/remote", json={"wait": 1}).json()["commands"]:
                heard.append(order)
                studio.post("/api/clara-studio/remote", json={"answers": [{"id": order["id"], "ok": False, "error": "No"}]})
    t = threading.Thread(target=work)
    t.start()
    assert person.post(watch, json=lock).json()["error"] == "No"        # the program decides
    t.join()
    assert heard[0]["cmd"] == "let_watch" and heard[0]["args"] == lock and heard[0]["who"]["rights"] == []
    # The key for the sync: only an administrator makes and removes it.
    key = {"name": "GRK", "hash": "a" * 64}
    assert person.post("/api/clara-studio/computers/key", json=key).status_code == 403
    id = admin.post("/api/clara-studio/computers/key", json=key).json()["id"]
    assert [s["id"] for s in boss.get("/api/clara-studio/syncs").json()] == [id]
    assert person.delete(f"/api/clara-studio/computers/key/{id}").status_code == 403 and other.delete(f"/api/clara-studio/computers/key/{id}").status_code == 404
    assert admin.delete(f"/api/clara-studio/computers/key/{id}").status_code == 200
    assert boss.get("/api/clara-studio/syncs").json() == []
