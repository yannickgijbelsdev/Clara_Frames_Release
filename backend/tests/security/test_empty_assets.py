"""An asset without a file, that shows a flow."""
import json

import server
from test_clara_overlays import cue, fresh, ids, seen, studio_of, tell  # noqa: F401
from test_customers import member, new_customer
from test_roles import boss  # noqa: F401


def scene_of(page):
    return json.loads(page.text.split("SCENE = ", 1)[1].split(";\n", 1)[0])


def test_it_shows_its_flow(api, boss):  # noqa: F811
    ws = boss.get("/api/workspaces").json()[0]["id"]
    pan = boss.post("/api/pancartes", json={"name": "P", "workspace_id": ws}).json()
    flow = boss.post("/api/flows", json={"name": "F", "workspace_id": ws, "pancarte_ids": [pan["id"]], "triggers": [], "after": "stop"}).json()
    made = boss.post("/api/overlays/empty", json={"name": "Ads", "workspace_id": ws})
    assert made.status_code == 200, made.text
    a = made.json()
    path = f"/api/public/asset/{a['public_token']}"
    assert a["url"].endswith(path + "/overlay") and "user_id" not in api.session().get(path + "/overlay").text
    assert scene_of(api.session().get(path + "/overlay"))["flows"] == []
    before = api.session().get(path + "/version").json()["v"]
    linked = boss.put(f"/api/overlays/{a['id']}", json={"name": "Ads", "flow_id": flow["id"]}).json()
    assert linked["url"] == a["url"] and linked["flow_id"] == flow["id"]
    assert api.session().get(path + "/version").json()["v"] > before
    [placed] = scene_of(api.session().get(path + "/overlay"))["flows"]
    assert placed["_flow"]["triggers"][0]["type"] == "always" and placed["_flow"]["after"] == "loop" and placed["_pancartes"]
    assert api.session().get(path + "/values.json").status_code == 200
    # the flow itself stays as it was
    assert boss.get(f"/api/flows/{flow['id']}").json()["after"] == "stop"

    # Clara Studio can choose it, and a scene knows that it may be loaded before
    studio = studio_of(api, boss)
    assert ids(studio.get("/api/clara-studio/assets")) == [a["id"]]
    s = boss.post("/api/scenes", json={"name": "S", "workspace_id": ws, "clara_studio": True}).json()
    tell(studio, cue(a["id"]))
    [c] = seen(api, s)["cues"]
    assert c["empty"] is True and c["kind"] == "html" and c["url"] == a["url"]

    boss.delete(f"/api/flows/{flow['id']}")
    assert api.session().get(path + "/overlay").status_code == 200
    assert boss.delete(f"/api/overlays/{a['id']}").status_code == 200
    assert api.session().get(path + "/overlay").status_code == 404


def test_only_flows_of_the_same_project(api, boss):  # noqa: F811
    ws = boss.get("/api/workspaces").json()[0]["id"]
    customer, theirs = new_customer(boss, "Theirs")
    flow = boss.post("/api/flows", json={"name": "F", "workspace_id": ws}).json()
    assert boss.post("/api/overlays/empty", json={"name": "A", "workspace_id": theirs, "flow_id": flow["id"]}).status_code == 404
    a = boss.post("/api/overlays/empty", json={"name": "A", "workspace_id": ws}).json()
    them, _ = member(api, boss, "editor", customer)
    assert them.post("/api/overlays/empty", json={"name": "A", "workspace_id": ws}).status_code in (403, 404)
    assert them.put(f"/api/overlays/{a['id']}", json={"name": "B"}).status_code == 404
