"""Customers with projects, and people who may only see the projects of one customer."""
import re
from pathlib import Path

import pytest
import scope
import server
from conftest import PASSWORD
from test_roles import every_route, rights_of


@pytest.fixture
def boss(api):
    return api.user("boss@example.com", "admin")


def new_customer(boss, name, **more):
    r = boss.post("/api/customers", json={"name": name, **more})
    assert r.status_code == 200, r.text
    return r.json()["customer"]["id"], r.json()["project"]["id"]


def member(api, boss, role, customer_id=None):
    email = f"{role}-{(customer_id or 'all')[:8]}@example.com"
    r = boss.post("/api/users", json={"email": email, "password": PASSWORD, "name": role, "role": role, "customer_id": customer_id})
    assert r.status_code == 200, r.text

    async def go():
        await server.db.users.update_one({"email": email}, {"$set": {"mfa_enabled": True}})
        return (await server.db.users.find_one({"email": email}))["totp_secret"]
    return api.login(email, api.db(go)), r.json()["id"]


def names(r):
    assert r.status_code == 200, r.text
    return sorted(x["name"] for x in r.json())


MAKE = {  # one of everything in a project: path to make it in, what to send
    "scenes": {"name": "x"}, "pancartes": {"name": "x"}, "now-playing": {"name": "x"}, "flows": {"name": "x"},
    "forms": {"name": "x"}, "shows": {"name": "x"}, "sources": {"name": "x", "type": "builtin_time"},
    "streams": {"name": "x", "url": "https://x.test/a.m3u8"},
    "screens": {"name": "x", "screens": [{"id": "s1", "name": "1"}]},
}


def fill(boss, ws):
    out = {}
    for path, body in MAKE.items():
        r = boss.post(f"/api/{path}", json={**body, "workspace_id": ws})
        assert r.status_code == 200, (path, r.text)
        out[path] = r.json()
    return out


def test_a_customer_has_several_projects(boss):
    old = boss.get("/api/workspaces").json()[0]
    cid, first = new_customer(boss, " Bakery ", project="Shop")
    second = boss.post("/api/workspaces", json={"name": "Fair", "customer_id": cid}).json()
    assert [w["name"] for w in boss.get("/api/workspaces").json() if w.get("customer_id") == cid] == ["Shop", "Fair"]
    assert boss.get("/api/customers").json()[0]["name"] == "Bakery"
    # A project moves with everything in it, and a new name alone doesn't move it.
    scene = boss.post("/api/scenes", json={"name": "Old", "workspace_id": old["id"]}).json()
    assert boss.put(f"/api/workspaces/{old['id']}", json={"name": "My Project", "customer_id": cid}).status_code == 200
    assert boss.put(f"/api/workspaces/{old['id']}", json={"name": "Renamed", "color": "#112233"}).status_code == 200
    moved = [w for w in boss.get("/api/workspaces").json() if w["id"] == old["id"]][0]
    assert (moved["customer_id"], moved["name"], moved["color"]) == (cid, "Renamed", "#112233")
    assert boss.get(f"/api/scenes/{scene['id']}").json()["name"] == "Old"
    assert boss.put(f"/api/workspaces/{second['id']}", json={"name": "Fair", "customer_id": None}).status_code == 200
    assert boss.delete(f"/api/customers/{cid}").status_code == 409
    assert boss.post("/api/workspaces", json={"name": "x", "customer_id": "nobody"}).status_code == 404
    assert boss.post("/api/customers", json={"name": "  "}).status_code == 422
    for ws in (first, old["id"]):
        assert boss.delete(f"/api/workspaces/{ws}").status_code == 200
    assert boss.delete(f"/api/customers/{cid}").status_code == 200
    assert boss.get("/api/customers").json() == []


def test_only_an_admin_manages_customers(api, boss, victim):
    cid, ws = new_customer(boss, "Bakery")
    editor, _ = member(api, boss, "editor")
    assert names(editor.get("/api/customers")) == ["Bakery"] and "people" not in editor.get("/api/customers").json()[0]
    for c, status in ((editor, 403), (victim, 404)):
        assert c.put(f"/api/customers/{cid}", json={"name": "x"}).status_code == status
        assert c.delete(f"/api/customers/{cid}").status_code == status
        assert c.put(f"/api/workspaces/{ws}", json={"name": "x"}).status_code == status
        assert c.delete(f"/api/workspaces/{ws}").status_code == status
        assert c.post("/api/workspaces", json={"name": "x", "customer_id": cid}).status_code == status
    assert victim.get("/api/customers").json() == []


def test_deleting_a_project_takes_everything_in_it_along(api, boss):
    cid, ws = new_customer(boss, "Bakery")
    _, other = new_customer(boss, "Butcher")
    fill(boss, ws), fill(boss, other)

    async def on(value):
        await server.db.shows.update_one({"workspace_id": ws}, {"$set": {"run": value}})
    api.db(lambda: on({"id": "r"}))
    assert boss.delete(f"/api/workspaces/{ws}").status_code == 409
    api.db(lambda: on(None))
    assert boss.delete(f"/api/workspaces/{ws}").status_code == 200

    async def left():
        return {n: [d["workspace_id"] async for d in server.db[n].find({})] for n in scope.PROJECT}
    left = api.db(left)
    assert not any(ws in v for v in left.values())
    assert all(left[n] for n in ("scenes", "pancartes", "flows", "forms", "shows", "sources", "screens", "streams"))


@pytest.mark.parametrize("role", ["editor", "operator"])
def test_a_customer_never_sees_another_customer(api, boss, role):
    cid, mine = new_customer(boss, "Bakery")
    _, theirs = new_customer(boss, "Butcher")
    general = [w["id"] for w in boss.get("/api/workspaces").json() if not w["customer_id"]][0] if any(
        not w["customer_id"] for w in boss.get("/api/workspaces").json()) else boss.post("/api/workspaces", json={"name": "Koodh"}).json()["id"]
    own, secret, koodh = fill(boss, mine), fill(boss, theirs), fill(boss, general)
    c, _ = member(api, boss, role, cid)
    assert [w["id"] for w in c.get("/api/workspaces").json()] == [mine]
    assert names(c.get("/api/customers")) == ["Bakery"]
    for path in MAKE:
        assert [x["id"] for x in c.get(f"/api/{path}").json()] == [own[path]["id"]], path
        assert [x["id"] for x in c.get(f"/api/{path}", params={"workspace_id": mine}).json()] == [own[path]["id"]], path
        assert c.get(f"/api/{path}", params={"workspace_id": theirs}).json() == [], path

    async def everything():
        out = {}
        for n in sorted(scope.PROJECT | {"workspaces", "customers"}):
            out[n] = [d async for d in server.db[n].find({"workspace_id": {"$ne": mine}, "id": {"$nin": [mine, cid]}})]
        return out
    before = api.db(everything)
    ids = {"form": "forms", "scene_id": "scenes", "source_id": "sources", "pid": "pancartes", "nid": "now-playing", "wall_id": "screens"}
    kinds = {"scenes": "scenes", "pancartes": "pancartes", "flows": "flows", "forms": "forms", "shows": "shows", "sources": "sources",
             "streams": "streams", "screens": "screens", "now-playing": "now-playing", "streamdeck": "flows"}
    tried = 0
    for other in (secret, koodh):
        for route in every_route():
            if rights_of(route) not in server.MEMBER_RIGHTS[role]:
                continue
            kind = kinds.get(route.path.split("/")[2])
            if kind and "{" in route.path:
                path = re.sub(r"\{[^}]+\}", other[kind]["id"], route.path, count=1).replace("{", "").replace("}", "")
                for method in route.methods:
                    body = {**MAKE.get(kind, {}), "workspace_id": mine, "on": True, "off": True, "name": "stolen", "action": "start", "pos": 0}
                    r = c.request(method, path, json=body)
                    assert other[kind]["public_token"] not in r.text if "public_token" in other[kind] else True
                    if method == "GET":
                        assert r.status_code == 404 or r.json() == {"items": []}, (path, r.text)
                    tried += 1
    assert tried > 30
    for path, body in MAKE.items():
        for ws in (theirs, general, None):
            assert c.post(f"/api/{path}", json={**body, "workspace_id": ws}).status_code in (403, 404), path
    assert c.get("/api/sources/live", params={"workspace_id": theirs}).status_code == 404
    assert c.get("/api/hold", params={"workspace_id": theirs}).status_code == 404
    assert c.post("/api/hold", json={"workspace_id": theirs, "on": True}).status_code == 404
    assert api.db(everything) == before


def test_every_page_works_for_somebody_of_a_customer(api, boss):
    """Also finds a new collection that is not in scope.py yet."""
    cid, ws = new_customer(boss, "Bakery")
    fill(boss, ws)
    for role in server.MEMBER_RIGHTS:
        c, _ = member(api, boss, role, cid)
        for route in every_route():
            if rights_of(route) in server.MEMBER_RIGHTS[role] and "GET" in route.methods and "{" not in route.path:
                r = c.get(route.path, params={"workspace_id": ws}, follow_redirects=False)
                assert r.status_code in (200, 204) or r.headers.get("location") in (server.STUDIO_INSTALLER, server.CLARA_STUDIO_INSTALLER), route.path


def test_every_collection_has_a_place():
    code = "".join((Path(server.__file__).parent / f).read_text("utf-8") for f in ("server.py", "cloud.py", "shows.py"))
    used = set(re.findall(r"\bdb\.([a-z_]+)\.", code))
    assert used - scope.PROJECT - scope.EQUIPMENT - scope.FREE == {"workspaces", "customers"}


def test_somebody_of_a_customer_can_work(api, boss):
    cid, ws = new_customer(boss, "Bakery")
    c, _ = member(api, boss, "editor", cid)
    made = fill(c, ws)
    assert c.put(f"/api/scenes/{made['scenes']['id']}", json={"name": "New", "workspace_id": ws}).json()["name"] == "New"
    assert boss.get(f"/api/scenes/{made['scenes']['id']}").json()["name"] == "New"
    assert c.get("/api/sources/live", params={"workspace_id": ws}).status_code == 200
    api.session().post(f"/api/public/form/{made['forms']['public_token']}/submit", json={"text": "hello"})
    assert len(c.get("/api/submissions").json()) == 1


def test_access_of_people_changes_at_once(api, boss):
    a, a_ws = new_customer(boss, "Bakery")
    b, b_ws = new_customer(boss, "Butcher")
    c, uid = member(api, boss, "editor", a)
    seen = lambda: {w["id"] for w in c.get("/api/workspaces").json()}
    assert seen() == {a_ws}
    assert boss.delete(f"/api/customers/{a}").status_code == 409
    boss.put(f"/api/workspaces/{a_ws}", json={"name": "Moved", "customer_id": b})
    assert seen() == set()
    assert boss.delete(f"/api/customers/{a}").status_code == 409  # somebody still works for it
    boss.put(f"/api/users/{uid}", json={"customer_id": b})
    assert seen() == {a_ws, b_ws}
    boss.put(f"/api/users/{uid}", json={"role": "presenter"})
    assert seen() == {a_ws, b_ws}
    assert boss.put(f"/api/users/{uid}", json={"customer_id": "nobody"}).status_code == 404
    boss.put(f"/api/users/{uid}", json={"customer_id": None})
    assert seen() == {w["id"] for w in boss.get("/api/workspaces").json()}
    row = [u for u in boss.get("/api/users").json() if u["id"] == uid][0]
    assert row["customer"] is None and row["mine"]
    boss.put(f"/api/users/{uid}", json={"customer_id": b})
    boss.put(f"/api/users/{uid}", json={"role": "user"})
    assert not seen() & {a_ws, b_ws} and c.get("/api/auth/me").json()["customer_id"] is None


def test_a_customer_of_another_admin_is_refused(api, boss):
    other = api.user("other@example.com", "admin")
    cid, _ = new_customer(other, "Theirs")
    r = boss.post("/api/users", json={"email": "x@example.com", "password": PASSWORD, "role": "editor", "customer_id": cid})
    assert r.status_code == 404


def test_the_library_is_per_customer(api, boss, monkeypatch):
    class S3:
        def put_object(self, **k):
            pass
    monkeypatch.setattr(server, "get_s3", S3)
    cid, ws = new_customer(boss, "Bakery")
    c, _ = member(api, boss, "editor", cid)
    up = lambda who, name, **q: who.post("/api/uploads", files={"file": (name, b"x", "image/png")}, params=q)
    assert up(boss, "general.png").status_code == 200
    assert up(boss, "for-bakery.png", workspace_id=ws).status_code == 200
    assert up(c, "own.png", workspace_id=ws).status_code == 200
    assert up(c, "wrong.png", workspace_id="other").status_code == 404
    assert names(c.get("/api/media")) == ["for-bakery.png", "own.png"]
    assert names(boss.get("/api/media")) == ["for-bakery.png", "general.png", "own.png"]
    presenter, _ = member(api, boss, "presenter", cid)
    assert up(presenter, "me.png").status_code == 200  # a profile photo
    assert "me.png" not in names(boss.get("/api/media"))


def studio(api, who):
    link = who.post("/api/studio/link").json()
    s = api.session()
    s.headers["Authorization"] = f"Bearer {link['key']}"
    return s, link["account"]


def test_studios_stay_with_their_customer(api, boss):
    cid, ws = new_customer(boss, "Bakery")
    did, other_ws = new_customer(boss, "Butcher")
    c, _ = member(api, boss, "operator", cid)
    d, _ = member(api, boss, "operator", did)
    mine, theirs, koodh = studio(api, c), studio(api, d), studio(api, boss)
    assert len({mine[1], theirs[1], koodh[1]}) == 3
    # The same name on purpose: every new computer is called PC.
    for (s, _), camera in ((mine, "bakery"), (theirs, "butcher"), (koodh, "koodh")):
        can = {"inputs": [{"id": camera, "name": camera, "picture": True}]}
        assert s.post("/api/studio/live", json={"computer": "PC", "camera": camera, "talking": camera == "butcher", "can": can}).status_code == 200
    seen = lambda who: sorted(s["camera"] for s in who.get("/api/studio/live").json())
    assert (seen(c), seen(d), seen(boss)) == (["bakery"], ["butcher"], ["bakery", "butcher", "koodh"])
    assert [s["inputs"][0]["id"] for s in c.get("/api/studio/inputs").json()["studios"]] == ["bakery"]
    jpeg = b"\xff\xd8\xffbutcher"
    theirs[0].post("/api/studio/picture", params={"computer": "PC"}, content=jpeg)
    assert c.get("/api/studio/picture", params={"computer": "PC"}).status_code == 204
    assert d.get("/api/studio/picture", params={"computer": "PC"}).content == jpeg
    # Somebody who speaks at one customer holds nothing at another.
    hold = lambda w: boss.get("/api/hold", params={"workspace_id": w}).json()["talking"]
    assert (hold(ws), hold(other_ws)) == (False, True)

    # A show finds the studio of its own customer.
    block = {"id": "b", "type": "camera", "do": "cut", "computer": "PC", "target": "bakery"}

    async def ask(workspace):
        io = server.ShowIO({"id": "s", "user_id": boss_id, "workspace_id": workspace}, False)
        await io.ask_studio(server.ShowBlock(**block).model_dump(), False)
        return [q.get("customer_id") async for q in server.db.studio_cues.find({})][-1]
    boss_id = boss.get("/api/auth/me").json()["id"]
    assert api.db(lambda: ask(ws)) == cid
    monkey, server.CUE_LISTEN = server.CUE_LISTEN, 0
    try:
        get = lambda s: len(s[0].get("/api/studio/cues", params={"computer": "PC"}).json())
        assert (get(koodh), get(theirs), get(mine)) == (0, 0, 1)
    finally:
        server.CUE_LISTEN = monkey


def test_a_customer_draws_no_show_for_a_studio_of_somebody_else(api, boss):
    cid, ws = new_customer(boss, "Bakery")
    c, _ = member(api, boss, "editor", cid)
    studio(api, boss)[0].post("/api/studio/live", json={"computer": "KOODH", "can": {"inputs": [{"id": "cam", "name": "cam", "picture": True}]}})
    show = {"name": "x", "workspace_id": ws, "blocks": [{"id": "b", "type": "camera", "do": "cut", "computer": "KOODH", "target": "cam"}]}
    assert c.post("/api/shows", json=show).status_code == 403
    made = boss.post("/api/shows", json=show)
    assert made.status_code == 200, made.text
    assert c.put(f"/api/shows/{made.json()['id']}", json={**show, "name": "y"}).status_code == 200
