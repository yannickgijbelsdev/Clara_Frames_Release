"""Now playing designs: private to their account, and complete on the vMix page wherever they are used."""
import json
import re

import pytest


@pytest.fixture
def song(victim):
    victim.post("/api/sources/live", json={"workspace_id": "w", "title": "Song", "artist": "Band", "artwork": "https://x.test/c.jpg"})
    return victim.get("/api/sources/live", params={"workspace_id": "w"}).json()["id"]


def make(c, **kw):
    r = c.post("/api/now-playing", json={"name": "np", "workspace_id": "w", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def element(design, **kw):
    return {"id": "e1", "type": "now_playing", "x": 0, "y": 0, "w": 100, "h": 50, "props": {"name": "np", "designId": design["id"]}, **kw}


def scene_in(html):
    return json.loads(re.search(r"^const SCENE = (.*);$", html, re.M).group(1))


def test_design_on_its_own(api, victim, song):
    d = make(victim, source_id=song, width=800, height=200, style={"shape": "vinyl", "x": "</script><script>alert(1)"})
    base, anyone = f"/api/public/now-playing/{d['public_token']}", api.session()
    html = anyone.get(f"{base}/overlay").text
    assert "</script><script>alert(1)" not in html and "user_id" not in scene_in(html)
    scene = scene_in(html)
    assert (scene["width"], scene["height"], scene["elements"][0]["_design"]["style"]["shape"]) == (800, 200, "vinyl")
    assert anyone.get(f"{base}/values.json").json() == {f"{song}:title": "Song", f"{song}:artist": "Band", f"{song}:artwork": "https://x.test/c.jpg"}
    before = anyone.get(f"{base}/version").json()["v"]
    assert victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song}).status_code == 200
    assert anyone.get(f"{base}/version").json()["v"] > before
    assert anyone.get("/api/public/now-playing/nope/overlay").status_code == 404


def test_design_as_element(api, victim, song):
    d = make(victim, source_id=song)
    pan = victim.post("/api/pancartes", json={"name": "p", "elements": [element(d)]}).json()
    flow = victim.post("/api/flows", json={"name": "f", "pancarte_ids": [pan["id"]]}).json()
    direct = victim.post("/api/scenes", json={"name": "s", "elements": [element(d)]}).json()
    by_flow = victim.post("/api/scenes", json={"name": "s", "flows": [{"id": "x", "flow_id": flow["id"]}]}).json()
    anyone = api.session()
    for kind, token, find in (("overlay", pan["public_token"], lambda s: s["elements"]), ("scene", direct["public_token"], lambda s: s["elements"]),
                              ("scene", by_flow["public_token"], lambda s: s["flows"][0]["_pancartes"][0]["_pool"][0]["elements"])):
        base = f"/api/public/{kind}/{token}"
        assert find(scene_in(anyone.get(f"{base}/overlay").text))[0]["_design"]["source_id"] == song
        assert anyone.get(f"{base}/values.json").json()[f"{song}:title"] == "Song"
        old = anyone.get(f"{base}/version").json()["v"]
        victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song})
        assert anyone.get(f"{base}/version").json()["v"] > old
    base = f"/api/public/scene/{direct['public_token']}"
    assert anyone.get(f"{base}/data.json").json() == [{"np_title": "Song", "np_artist": "Band", "np_artwork": "https://x.test/c.jpg"}]
    assert anyone.get(f"{base}/element/e1.txt").text == "Band - Song"


def test_other_accounts_stay_out(api, victim, attacker, song):
    d = make(victim, source_id=song)
    assert attacker.get(f"/api/now-playing/{d['id']}").status_code == 404
    assert attacker.put(f"/api/now-playing/{d['id']}", json={"name": "x"}).status_code == 404
    attacker.delete(f"/api/now-playing/{d['id']}")
    assert victim.get(f"/api/now-playing/{d['id']}").status_code == 200
    assert attacker.get("/api/now-playing").json() == []
    anyone = api.session()
    # Someone else's design in a scene, someone else's source in a design, and a query instead of an id
    for el in (element(d), element(make(attacker, source_id=song)), element({"id": {"$ne": ""}})):
        s = attacker.post("/api/scenes", json={"name": "s", "elements": [el]}).json()
        base = f"/api/public/scene/{s['public_token']}"
        assert "Song" not in anyone.get(f"{base}/values.json").text
        assert "Song" not in anyone.get(f"{base}/data.json").text
        assert anyone.get(f"{base}/element/e1.txt").text == ""
        assert anyone.get(f"{base}/overlay").status_code == 200
