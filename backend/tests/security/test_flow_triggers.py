"""Flow triggers: what is accepted, what the public overlay gets, and nothing from other accounts."""
import re

import pytest

PAN = {"name": "Card", "elements": []}


def make(c, triggers=None, **extra):
    r = c.post("/api/flows", json={"name": "Flow", "triggers": triggers, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def test_triggers_are_stored_and_updated(victim):
    trig = [{"id": "a", "type": "every", "minutes": 15, "start": "08:00", "end": "18:00", "days": [1, 2]},
            {"id": "b", "type": "data", "sourceId": "s", "fieldKey": "title", "match": "change", "delay": 5}]
    flow = make(victim, trig, after="wait", retrigger="restart")
    assert flow["triggers"] == trig and flow["after"] == "wait" and flow["retrigger"] == "restart"
    r = victim.put(f"/api/flows/{flow['id']}", json={"name": "Flow", "triggers": [], "after": "stop"})
    assert r.json()["triggers"] == [] and r.json()["after"] == "stop"
    copy = victim.post(f"/api/flows/{flow['id']}/duplicate").json()
    assert copy["triggers"] == [] and copy["after"] == "stop"


def test_flow_without_triggers_field_keeps_legacy_repeat(victim):
    flow = make(victim, repeat="schedule", scheduleMode="times", scheduleTimes=["08:00"])
    assert flow["triggers"] is None and flow["scheduleTimes"] == ["08:00"]


@pytest.mark.parametrize("bad", [
    {"id": "a", "type": "webhook"},
    {"id": "a", "type": "times", "times": ["25:00"]},
    {"id": "a", "type": "every", "minutes": 0},
    {"id": "a", "type": "every", "minutes": 5, "days": [7]},
    {"id": "a", "type": "data", "sourceId": {"$ne": ""}, "fieldKey": "x"},
    {"id": "a", "type": "flow", "flowId": "x", "delay": -1},
])
def test_invalid_triggers_are_refused(victim, bad):
    assert victim.post("/api/flows", json={"name": "Flow", "triggers": [bad]}).status_code == 422


def scene_with(c, flow_id):
    s = c.post("/api/scenes", json={"name": "S", "flows": [
        {"id": "p", "flow_id": flow_id, "x": 0, "y": 0, "w": 960, "h": 540, "enabled": True}]}).json()
    return s["public_token"]


def test_data_trigger_values_reach_the_overlay_only_from_own_sources(victim, attacker):
    ws = "ws-1"
    victim.post("/api/sources/live", json={"workspace_id": ws, "title": "Hello", "artist": "Adele"})
    src = victim.get(f"/api/sources/live?workspace_id={ws}").json()["id"]
    trig = [{"id": "a", "type": "data", "sourceId": src, "fieldKey": "title", "match": "change"}]
    own = victim.get(f"/api/public/scene/{scene_with(victim, make(victim, trig)['id'])}/values.json").json()
    assert own == {f"{src}:title": "Hello"}
    other = attacker.get(f"/api/public/scene/{scene_with(attacker, make(attacker, trig)['id'])}/values.json").json()
    assert other == {f"{src}:title": ""}


def test_same_overlay_twice_keeps_its_own_position(victim):
    pid = victim.post("/api/pancartes", json=PAN).json()["id"]
    flow = make(victim, [], pancarte_ids=[pid, pid], durations=[3, 9])
    html = victim.get(f"/api/public/scene/{scene_with(victim, flow['id'])}/overlay").text
    assert re.findall(r'"_pos": (\d)', html) == ["0", "1"]


def overlays(c, names):
    return [c.post("/api/pancartes", json={"name": n, "elements": []}).json()["id"] for n in names]


def test_live_steps_reach_the_overlay(victim, attacker):
    a, b = overlays(victim, "ab")
    fid = make(victim, [], pancarte_ids=[a, b])["id"]
    token = scene_with(victim, fid)
    control = lambda: victim.get(f"/api/public/scene/{token}/control").json()[fid]
    live = lambda **body: victim.post(f"/api/flows/{fid}/live", json=body)
    assert control() == {"trigger": 0, "stop": 0, "paused": False, "live": None}
    assert live(action="go", pos=1).status_code == 409
    first = live(action="start").json()["live"]
    second = live(action="go", pos=1).json()["live"]
    assert second["ts"] > first["ts"] and second["run"] == first["run"]
    assert control()["live"] == second
    assert live(action="go", pos=2).status_code == 400
    assert live(action="auto").json()["live"]["state"] == "auto"
    live(action="start")
    victim.post(f"/api/flows/{fid}/stop")
    assert control()["live"] is None and control()["paused"] is True
    assert attacker.post(f"/api/flows/{fid}/live", json={"action": "start"}).status_code == 404
    assert attacker.get(f"/api/public/scene/{scene_with(attacker, fid)}/control").json() == {"hold": False}


def test_random_places_and_overlay_intro_only_use_own_overlays(victim, attacker):
    a, b, c = overlays(victim, ["MineA", "MineB", "MineC"])
    theirs, = overlays(attacker, ["TheirSecret"])
    flow = make(victim, [], pancarte_ids=[a], pools=[[b, theirs]], intro={"pancarteId": c, "seconds": 2},
                outro={"pancarteId": theirs}, transition={"pancarteId": {"$ne": ""}})
    html = victim.get(f"/api/public/scene/{scene_with(victim, flow['id'])}/overlay").text
    assert all(n in html for n in ("MineA", "MineB", "MineC")) and "TheirSecret" not in html


def test_one_flow_of_a_group_is_on_screen(victim):
    ws = victim.post("/api/workspaces", json={"name": "Groups"}).json()["id"]
    make = lambda group: victim.post("/api/flows", json={"name": "f", "workspace_id": ws, "pancarte_ids": ["x"], "button": True, "group": group}).json()["id"]
    a, b, other = make("shows"), make("shows"), make(None)
    state = lambda fid: (victim.get(f"/api/flows/{fid}").json().get("live") or {}).get("state")
    for fid in (a, other, b):
        assert victim.post(f"/api/flows/{fid}/live", json={"action": "start"}).status_code == 200
    assert [state(a), state(b), state(other)] == ["off", "live", "live"]
    # Saving a flow keeps its group.
    victim.put(f"/api/flows/{b}", json={"name": "g", "pancarte_ids": ["x"], "button": True})
    assert victim.get(f"/api/flows/{b}").json()["group"] == "shows"


def test_programmes_that_a_flow_follows(victim, attacker, monkeypatch):
    async def values(source, patience=None):
        return {"programme": '{"shows": []}', "show": "Quiz"}
    monkeypatch.setattr("server.resolve_source_values", values)
    src = victim.post("/api/sources", json={"name": "Clara", "type": "builtin_onair", "url": "", "workspace_id": "ws-1"}).json()["id"]
    during = {"sourceId": src, "shows": ["Quiz", "Morning@1 10:00"], "hide": True}
    flow = make(victim, [], during=during)
    assert flow["during"] == during
    token = scene_with(victim, flow["id"])
    assert victim.get(f"/api/public/scene/{token}/values.json").json() == {f"{src}:programme": '{"shows": []}'}
    assert victim.post(f"/api/flows/{flow['id']}/duplicate").json()["during"] == during
    # The source of somebody else gives nothing.
    other = scene_with(attacker, make(attacker, [], during=during)["id"])
    assert attacker.get(f"/api/public/scene/{other}/values.json").json() == {f"{src}:programme": ""}
    assert victim.put(f"/api/flows/{flow['id']}", json={"name": "Flow", "triggers": []}).json()["during"] is None
    # A single element in a scene can follow them too.
    for c, during_el, want in ((victim, during, '{"shows": []}'), (attacker, during, "")):
        s = c.post("/api/scenes", json={"name": "S", "elements": [{"id": "e", "type": "text", "props": {}, "timing": {"during": during_el}}]}).json()
        assert c.get(f"/api/public/scene/{s['public_token']}/values.json").json() == {f"{src}:programme": want}
    odd = victim.post("/api/scenes", json={"name": "S", "elements": [{"id": "e", "type": "text", "props": {}, "timing": {"during": "x"}}]}).json()
    assert victim.get(f"/api/public/scene/{odd['public_token']}/values.json").json() == {}


@pytest.mark.parametrize("bad", [{"shows": ["Quiz"]}, {"sourceId": {"$ne": ""}, "shows": []}, {"sourceId": "s", "shows": [""]}, {"sourceId": "s", "shows": [{"$gt": ""}]}])
def test_odd_programmes_are_refused(victim, bad):
    assert victim.post("/api/flows", json={"name": "Flow", "during": bad}).status_code == 422
