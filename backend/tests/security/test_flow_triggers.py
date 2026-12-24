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
