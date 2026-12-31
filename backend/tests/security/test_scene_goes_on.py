"""The page of a scene only loads again when the scene itself was changed."""


def test_only_the_scene_itself(api, victim):
    pan = victim.post("/api/pancartes", json={"name": "p"}).json()
    flow = victim.post("/api/flows", json={"name": "f", "pancarte_ids": [pan["id"]]}).json()
    scene = victim.post("/api/scenes", json={"name": "s", "flows": [{"id": "x", "flow_id": flow["id"]}]}).json()
    anyone, base = api.session(), f"/api/public/scene/{scene['public_token']}"

    def look():
        d = anyone.get(f"{base}/version").json()
        return d["v"], d["parts"]
    v, parts = look()
    for path, body in ((f"/api/flows/{flow['id']}", {"name": "f", "pancarte_ids": [pan["id"]], "interval": 9}), (f"/api/pancartes/{pan['id']}", {"name": "new"})):
        assert victim.put(path, json=body).status_code == 200
        now = look()
        assert now[0] == v and now[1] != parts
        parts = now[1]
    d = anyone.get(f"{base}/parts.json")
    [placed] = d.json()["flows"]
    assert (placed["id"], placed["_flow"]["interval"], placed["_pancartes"][0]["_pool"][0]["name"]) == ("x", 9, "new") and "user_id" not in d.text
    victim.put(f"/api/scenes/{scene['id']}", json={"name": "s2"})
    assert look()[0] != v
    assert anyone.get("/api/public/scene/nope/parts.json").status_code == 404
    victim.delete(f"/api/flows/{flow['id']}")
    assert look()[1] != parts
