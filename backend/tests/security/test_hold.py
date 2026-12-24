"""Flows do not start by themselves while somebody speaks or while they are on hold."""
import server
from test_flow_triggers import make, scene_with


def test_a_voice_in_the_studio_holds_only_the_own_scenes(api, victim, attacker):
    mine, other = (scene_with(c, make(c)["id"]) for c in (victim, attacker))
    held = lambda token: api.session().get(f"/api/public/scene/{token}/control").json()["hold"]
    ws = victim.get("/api/workspaces").json()[0]["id"]
    state = lambda: victim.get("/api/hold", params={"workspace_id": ws}).json()
    assert not held(mine) and state() == {"held": False, "talking": False, "listening": False, "cutting": False}
    studio = api.session()
    studio.headers["Authorization"] = f"Bearer {victim.post('/api/studio/link').json()['key']}"
    tell = lambda **news: studio.post("/api/studio/live", json={"computer": "PC", **news}).raise_for_status()
    tell()  # a Studio that hears nothing, or an older one
    assert not held(mine) and not state()["listening"]
    tell(talking=True)
    assert held(mine) and not held(other) and state() == {"held": False, "talking": True, "listening": True, "cutting": False}
    tell(talking=False)
    assert not held(mine) and state()["listening"]
    tell(talking=False, hands_on=True)  # somebody cut by hand not long ago
    assert held(mine) and not held(other) and state()["cutting"]
    tell(talking=True)

    async def gone():
        await server.db.studio_live.update_many({}, {"$set": {"seen_at": server.datetime.now(server.timezone.utc) - server.timedelta(minutes=1)}})
    api.db(gone)
    assert not held(mine)  # a Studio that was closed in the middle of a sentence


def test_the_hold_button_works_per_environment(api, victim, attacker):
    one = victim.get("/api/workspaces").json()[0]["id"]
    two = victim.post("/api/workspaces", json={"name": "Two"}).json()["id"]
    fid = make(victim)["id"]
    token = lambda ws: victim.post("/api/scenes", json={"name": "S", "workspace_id": ws, "flows": [{"id": "p", "flow_id": fid}]}).json()["public_token"]
    a, b = token(one), token(two)
    held = lambda: [api.session().get(f"/api/public/scene/{t}/control").json()["hold"] for t in (a, b)]
    assert attacker.post("/api/hold", json={"workspace_id": one, "on": True}).status_code == 404
    assert held() == [False, False]
    assert victim.post("/api/hold", json={"workspace_id": one, "on": True}).json()["held"]
    assert held() == [True, False] and not attacker.get("/api/hold", params={"workspace_id": one}).json()["held"]
    assert not victim.post("/api/hold", json={"workspace_id": one, "on": False}).json()["held"]
    assert held() == [False, False]


def test_a_flow_may_be_allowed_to_start_over_a_voice(victim):
    assert make(victim)["overTalk"] is False
    assert make(victim, overTalk=True)["overTalk"] is True
