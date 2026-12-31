"""The pictures that belong to a sound in Clara Studio: which assets it sees, and which scenes show them."""
import pytest

import clara_browser
import server
from test_clara_accounts import program, signed_in
from test_customers import member, new_customer
from test_roles import boss  # noqa: F401


@pytest.fixture(autouse=True)
def fresh():
    server.CLARA_SEEN.clear()
    yield
    server.CLARA_SEEN.clear()


def asset(api, c, ws, id, kind="html"):
    owner = c.get("/api/auth/me").json()

    async def go():
        user = owner.get("account_id") or owner["id"]
        await server.everything.overlays.insert_one({"id": id, "user_id": user, "workspace_id": ws, "name": id, "kind": kind, "url": f"https://files.test/{id}", "created_at": "2026-12-31"})
    api.db(go)


def cue(asset, starts=1.0, ends=9.0, **more):
    return {"id": f"{asset}@1", "asset": asset, "starts": starts, "ends": ends, **more}


def studio_of(api, c):
    admin, _ = signed_in(api, c)
    return program(api, admin.post("/api/clara-studio/programs", json={"name": "GRK"}).json()["key"])


def tell(studio, *cues):
    return studio.post("/api/clara-studio/overlays", json={"cues": list(cues)})


def seen(api, scene):
    r = api.session().get(f"/api/public/scene/{scene['public_token']}/control")
    assert r.status_code == 200, r.text
    return r.json().get("clara") or {"cues": []}


def ids(r):
    assert r.status_code == 200, r.text
    return sorted(a["id"] for a in r.json())


def test_only_a_scene_with_the_switch(api, boss):  # noqa: F811
    ws = boss.get("/api/workspaces").json()[0]["id"]
    asset(api, boss, ws, "toth")
    studio = studio_of(api, boss)
    on = boss.post("/api/scenes", json={"name": "On", "workspace_id": ws, "clara_studio": True}).json()
    off = boss.post("/api/scenes", json={"name": "Off", "workspace_id": ws}).json()
    assert on["clara_studio"] is True and not off["clara_studio"]
    assert tell(studio, cue("toth"), cue("unknown")).status_code == 200
    assert seen(api, off)["cues"] == []
    found = seen(api, on)
    [c] = found["cues"]
    assert (c["kind"], c["url"]) == ("html", "https://files.test/toth") and "customer" not in c and c["under"] is False
    tell(studio, cue("toth", under=True))       # the elements of the scene stay on top
    assert seen(api, on)["cues"][0]["under"] is True
    assert 500 < c["at"] - found["now"] <= 1000 and 8000 < c["until"] - found["now"] <= 9000
    # a page of the editor from before the switch does not put it off
    boss.put(f"/api/scenes/{on['id']}", json={"name": "On", "workspace_id": ws})
    assert seen(api, on)["cues"]
    boss.put(f"/api/scenes/{on['id']}", json={"name": "On", "workspace_id": ws, "clara_studio": False})
    assert seen(api, on)["cues"] == []
    boss.put(f"/api/scenes/{on['id']}", json={"name": "On", "workspace_id": ws, "clara_studio": True})
    tell(studio)
    assert seen(api, on)["cues"] == []
    tell(studio, cue("toth", -9, -1))
    assert seen(api, on)["cues"] == []


def test_accounts_and_customers_stay_apart(api, boss, victim):  # noqa: F811
    own = boss.get("/api/workspaces").json()[0]["id"]
    bakery, shop = new_customer(boss, "Bakery")
    theirs = victim.get("/api/workspaces").json()[0]["id"]
    asset(api, boss, own, "mine"), asset(api, boss, shop, "bread"), asset(api, victim, theirs, "secret")
    admin, _ = signed_in(api, boss)
    studio = studio_of(api, boss)
    assert ids(admin.get("/api/clara-studio/assets")) == ids(studio.get("/api/clara-studio/assets")) == ["bread", "mine"]
    assert ids(studio.get("/api/clara-studio/assets?id=secret")) == []
    baker, _ = member(api, boss, "operator", bakery)
    person, _ = signed_in(api, baker)
    assert ids(person.get("/api/clara-studio/assets")) == ["bread"]
    here = boss.post("/api/scenes", json={"name": "Here", "workspace_id": own, "clara_studio": True}).json()
    there = boss.post("/api/scenes", json={"name": "Shop", "workspace_id": shop, "clara_studio": True}).json()
    other = victim.post("/api/scenes", json={"name": "Other", "workspace_id": theirs, "clara_studio": True}).json()
    tell(studio, cue("mine"), cue("bread"), cue("secret"))
    urls = [[c["url"][-5:] for c in seen(api, s)["cues"]] for s in (here, there, other)]
    assert urls == [["/mine"], ["bread"], []]


def test_a_studio_in_the_browser_of_one_customer(api, boss, monkeypatch):  # noqa: F811
    own = boss.get("/api/workspaces").json()[0]["id"]
    bakery, shop = new_customer(boss, "Bakery")
    asset(api, boss, own, "mine"), asset(api, boss, shop, "bread")
    owner = boss.get("/api/auth/me").json()

    class Studio:
        id = "engine"
    monkeypatch.setattr(clara_browser, "by_key", lambda key: Studio if key == "cfcb_engine" else None)

    async def go():
        await server.everything.clara_browser.insert_one({"id": "engine", "user_id": owner.get("account_id") or owner["id"], "customer_id": bakery})
    api.db(go)
    studio = program(api, "cfcb_engine")
    assert ids(studio.get("/api/clara-studio/assets")) == ["bread"]
    here = boss.post("/api/scenes", json={"name": "Here", "workspace_id": own, "clara_studio": True}).json()
    tell(studio, cue("mine"))
    assert seen(api, here)["cues"] == []


def test_nobody_without_a_key(api, boss):  # noqa: F811
    admin, _ = signed_in(api, boss)
    for c in (api.session(), program(api, "cfcb_"), program(api, "cfcp_wrong"), program(api, "cfcs_wrong")):
        assert c.get("/api/clara-studio/assets").status_code == 401
        assert tell(c, cue("x")).status_code == 401
    assert tell(admin, cue("x")).status_code == 401     # a person does not say what plays, only a Clara Studio does
    studio = studio_of(api, boss)
    assert tell(studio, *[cue("x")] * 21).status_code == 422
    assert studio.post("/api/clara-studio/overlays", json={"cues": [cue("x", 1e9)]}).status_code == 422
