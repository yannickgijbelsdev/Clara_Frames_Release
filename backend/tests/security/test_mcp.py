"""The agents of Noxdock: only with a pass of Noxdock, and never more than the account they act as."""
import json
import time

import jwt
import pytest

import mcp_server
import noxdock
import server

SECRET = "noxdock-test-secret-that-is-long-enough"


@pytest.fixture(autouse=True)
def link(monkeypatch):
    monkeypatch.setenv("NOXDOCK_URL", "https://noxdock.test")
    monkeypatch.setenv("NOXDOCK_SECRET", SECRET)


def rpc(api, email, method, params=None, secret=SECRET, token=None, **claims):
    now = int(time.time())
    tok = token or "nox_" + jwt.encode({"aud": "noxdock-agent", "iss": "noxdock", "app": "frames", "email": email, "iat": now, "exp": now + 120, **claims}, secret, algorithm="HS256")
    return api.session().post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, headers={"Authorization": f"Bearer {tok}"})


def use(api, email, name, **args):
    r = rpc(api, email, "tools/call", {"name": name, "arguments": args}).json()["result"]
    text = r["content"][0]["text"]
    return text if r["isError"] else json.loads(text)


def linked(api, email, **kw):
    api.add_user(email, kw.pop("role", "user"), noxdock_linked=True, **kw)

    async def go():
        return str((await server.everything.users.find_one({"email": email}))["_id"])
    return api.db(go)


def put(api, coll, doc):
    async def go():
        await server.everything[coll].insert_one(dict(doc))
    api.db(go)


def get(api, coll, i):
    async def go():
        return await server.everything[coll].find_one({"id": i})
    return api.db(go)


def test_only_with_a_pass_of_noxdock(api, monkeypatch):
    linked(api, "me@koodh.com")
    api.add_user("loose@koodh.com", "admin")
    assert rpc(api, "ME@koodh.com", "initialize").json()["result"]["serverInfo"]["name"] == "clara-frames"
    names = {t["name"]: t["annotations"]["readOnlyHint"] for t in rpc(api, "me@koodh.com", "tools/list").json()["result"]["tools"]}
    assert set(names) == set(mcp_server.TOOLS) and names["list_shows"] and not names["start_broadcast"]
    now = int(time.time())
    for bad in ({"secret": "wrong-secret-that-is-long-enough-123"}, {"aud": "noxdock-login"}, {"iss": "x"}, {"app": "clara"}, {"exp": now - 5}, {"exp": now + 3600}, {"email": "loose@koodh.com"}, {"email": ".*"}, {"token": "nox_x"}, {"token": "x"}):
        assert rpc(api, **{"email": "me@koodh.com", "method": "tools/list", **bad}).status_code == 401, bad
    monkeypatch.delenv("NOXDOCK_SECRET")
    assert rpc(api, "me@koodh.com", "tools/list").status_code == 401


def test_it_reaches_what_the_account_reaches(api):
    me, other = linked(api, "me@koodh.com"), linked(api, "other@koodh.com")
    for who, n in ((me, "a"), (other, "b")):
        put(api, "workspaces", {"id": f"w{n}", "user_id": who, "name": f"Project {n}"})
        put(api, "flows", {"id": f"f{n}", "user_id": who, "workspace_id": f"w{n}", "name": "News", "pancarte_ids": []})
        put(api, "forms", {"id": f"o{n}", "user_id": who, "workspace_id": f"w{n}", "name": "Hello", "fields": []})
        put(api, "submissions", {"id": f"m{n}", "user_id": who, "workspace_id": f"w{n}", "form_id": f"o{n}", "data": {"text": "hi"}, "created_at": "2027"})
    assert [p["id"] for p in use(api, "me@koodh.com", "list_projects")] == ["wa"]
    assert [f["id"] for f in use(api, "me@koodh.com", "list_flows", project="project A")] == ["fa"]
    assert "No project" in use(api, "me@koodh.com", "list_flows", project="wb")
    assert use(api, "me@koodh.com", "start_flow", flow="news") == {"started": "News"} and get(api, "flows", "fa")["manual_trigger"]
    assert "No flow" in use(api, "me@koodh.com", "stop_flow", flow="fb") and "manual_stop" not in get(api, "flows", "fb")
    assert [m["id"] for m in use(api, "me@koodh.com", "list_messages")] == ["ma"]
    assert use(api, "me@koodh.com", "show_message", message="ma")["on_screen"] and get(api, "submissions", "ma")["bubble_at"]
    assert "No message" in use(api, "me@koodh.com", "show_message", message="mb") and not get(api, "submissions", "mb").get("bubble_at")
    assert use(api, "me@koodh.com", "list_broadcasts") == [] and use(api, "me@koodh.com", "list_screens") == [] and use(api, "me@koodh.com", "list_shows") == [] and use(api, "me@koodh.com", "list_scenes") == []


def test_roles_and_customers_hold(api):
    boss = linked(api, "boss@koodh.com")
    linked(api, "voice@koodh.com", role="presenter", account_id=boss)
    linked(api, "client@koodh.com", role="operator", account_id=boss, customer_id="k1")
    put(api, "workspaces", {"id": "w1", "user_id": boss, "name": "One", "customer_id": "k1"})
    put(api, "workspaces", {"id": "w2", "user_id": boss, "name": "Two", "customer_id": "k2"})
    for w in ("w1", "w2"):
        put(api, "flows", {"id": f"f{w}", "user_id": boss, "workspace_id": w, "name": w, "pancarte_ids": []})
    assert "does not include this" in use(api, "voice@koodh.com", "start_flow", flow="w1") and "does not include this" in use(api, "voice@koodh.com", "list_broadcasts")
    assert [p["id"] for p in use(api, "client@koodh.com", "list_projects")] == ["w1"] and [f["id"] for f in use(api, "client@koodh.com", "list_flows")] == ["fw1"]
    assert "No flow" in use(api, "client@koodh.com", "start_flow", flow="fw2")
    assert "does not include this" in use(api, "client@koodh.com", "duplicate_show", show="x")


def test_a_show_is_started_by_an_agent(api):
    me = linked(api, "me@koodh.com")
    put(api, "workspaces", {"id": "wa", "user_id": me, "name": "A"})
    put(api, "shows", {"id": "s1", "user_id": me, "workspace_id": "wa", "name": "Evening", "zone": "Europe/Brussels", "on": False, "run": None,
                       "blocks": [{"id": "b1", "type": "start", "do": "hand"}, {"id": "b2", "type": "wait", "do": "time", "seconds": 1}], "lines": [{"from": "b1", "to": "b2"}]})
    assert use(api, "me@koodh.com", "start_show", show="Evening", rehearsal=True) == {"started": "Evening", "rehearsal": True}

    async def orders():
        return await server.everything.show_orders.find({}).to_list(10)
    o = api.db(orders)
    assert len(o) == 1 and o[0]["do"] == "start" and o[0]["rehearsal"] is True
    assert use(api, "me@koodh.com", "stop_show", show="s1") == {"stopped": "Evening"}
