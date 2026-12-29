"""Screens: a TV gets only what it has to show, and only the owner decides what that is."""
import re
from pathlib import Path

import pytest
import server


def item(kind, **kw):
    return {"id": f"i-{kind}", "kind": kind, **kw}


def make(c, **kw):
    r = c.post("/api/screens", json={"name": "Studio", "workspace_id": "w", "screens": [
        {"id": "s1", "name": "Left"}, {"id": "s2", "name": "Right", "use": "own", "items": [item("title", text="only right")]}], "items": [item("cover")], **kw})
    assert r.status_code == 200, r.text
    return r.json()


def ask(c, key="", v=""):
    r = c.post("/api/public/tv/state", json={"key": key, "v": v})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def song(victim):
    victim.post("/api/sources/live", json={"workspace_id": "w", "title": "Song", "artist": "Band", "artwork": "https://x.test/c.jpg"})
    return victim.get("/api/sources/live", params={"workspace_id": "w"}).json()["id"]


def test_a_tv_is_connected_with_its_code(api, victim, attacker, song):
    wall, tv = make(victim, source_id=song), api.session()
    first = ask(tv)
    key, code = first["key"], first["code"]
    assert "key" not in ask(tv, key) and ask(tv, key)["code"] == code
    pair = lambda c, code, screen="s1": c.post(f"/api/screens/{wall['id']}/tvs", json={"code": code, "screen_id": screen})
    assert pair(attacker, code).status_code == 404
    assert pair(victim, "ZZZZZZ").status_code == 404 and pair(victim, "").status_code == 404 and pair(victim, code, "nope").status_code == 404
    assert pair(victim, f" {code[:3].lower()} {code[3:]}").status_code == 200
    assert pair(victim, code).status_code == 404  # a code works once

    d = ask(tv, key)
    assert d["config"]["screen_id"] == "s1" and d["config"]["wall"]["items"][0]["kind"] == "cover"
    assert d["values"] == {f"{song}:title": "Song", f"{song}:artist": "Band", f"{song}:artwork": "https://x.test/c.jpg", "clara:snow": "on"}
    assert "only right" not in str(d) and "user_id" not in str(d)
    assert "config" not in ask(tv, key, d["v"])
    [row] = victim.get(f"/api/screens/{wall['id']}/tvs").json()
    assert row["online"] and attacker.get(f"/api/screens/{wall['id']}/tvs").status_code == 404

    attacker.delete(f"/api/screens/{wall['id']}/tvs/{row['id']}")
    assert "v" in ask(tv, key)
    victim.delete(f"/api/screens/{wall['id']}/tvs/{row['id']}")
    assert ask(tv, key)["code"] not in ("", code)


def test_a_tv_of_a_deleted_screen_shows_a_code_again(api, victim):
    wall, tv = make(victim), api.session()
    first = ask(tv)
    victim.post(f"/api/screens/{wall['id']}/tvs", json={"code": first["code"], "screen_id": "s1"})
    assert ask(tv, first["key"])["config"]
    victim.put(f"/api/screens/{wall['id']}", json={"name": "Studio", "screens": [{"id": "s2"}]})
    code = ask(tv, first["key"])["code"]
    assert ask(tv, first["key"])["code"] == code
    assert victim.post(f"/api/screens/{wall['id']}/tvs", json={"code": code, "screen_id": "s2"}).status_code == 200


def test_a_screen_by_its_link(api, victim):
    wall, anyone = make(victim), api.session()
    base = f"/api/public/screens/{wall['public_token']}"
    assert f"{base}/s2/state" in anyone.get(f"{base}/s2").text
    state = lambda: anyone.post(f"{base}/s2/state", json={}).json()
    before = state()
    assert before["config"]["wall"]["screens"][1]["items"][0]["text"] == "only right"
    assert anyone.post(f"{base}/nope/state", json={}).status_code == 404
    assert anyone.get(f"{base}/s2'-alert(1)-'").status_code == 422
    victim.post(f"/api/screens/{wall['id']}/off", json={"off": True})
    victim.post(f"/api/screens/{wall['id']}/identify")
    victim.put(f"/api/screens/{wall['id']}", json={**wall, "name": "New name"})  # an edit does not turn the picture on
    after = state()
    assert after["v"] != before["v"] and after["config"]["wall"]["off"] and after["config"]["wall"]["identify"]


def test_what_a_screen_refers_to(api, victim, attacker, song):
    design = victim.post("/api/now-playing", json={"name": "np", "source_id": song}).json()
    scene = victim.post("/api/scenes", json={"name": "s", "width": 800, "height": 600}).json()
    items = [item("now_playing", ref=design["id"]), item("scene", ref=scene["id"]), item("overlay", ref=scene["id"])]

    def state(c):
        wall = make(c, items=items)
        return api.session().post(f"/api/public/screens/{wall['public_token']}/s1/state", json={}).json()
    d = state(victim)
    got = d["config"]["wall"]["items"]
    assert got[0]["_design"]["source_id"] == song and d["values"][f"{song}:title"] == "Song"
    assert got[1]["_frame"]["width"] == 800 and scene["public_token"] in got[1]["_frame"]["url"]
    assert "_frame" not in got[2]
    other = state(attacker)
    assert not any("_design" in i or "_frame" in i for i in other["config"]["wall"]["items"]) and "Song" not in str(other)


def test_other_accounts_stay_out(victim, attacker):
    wall = make(victim)
    url = f"/api/screens/{wall['id']}"
    assert attacker.get("/api/screens").json() == []
    for r in (attacker.get(url), attacker.put(url, json={"name": "x"}), attacker.post(f"{url}/off", json={"off": True}), attacker.post(f"{url}/identify")):
        assert r.status_code == 404
    attacker.delete(url)
    assert victim.get(url).json()["name"] == "Studio"


def test_odd_content_is_refused(victim):
    for bad in ({"items": [item("html")]}, {"items": [item("text", color="red;x")]}, {"items": [item("text", seconds=0)]}, {"screens": [{"id": "</script>"}]}, {"screens": [{"id": "a", "inch": 0}]}):
        assert victim.post("/api/screens", json={"name": "x", **bad}).status_code == 422, bad


def test_the_tv_page_names_the_same_engine_versions():
    engine = Path(server.__file__).parents[1] / "frontend" / "public" / "engine"
    version = lambda f: re.search(r"var VERSION = '(\d+)'", (engine / f).read_text()).group(1)
    assert server.SCREENS_VERSION == version("screens.js")
    assert server.TV_HTML.count(f'/engine/now-playing.js?v={version("now-playing.js")}"') == 1


def test_a_free_layout_shows_only_what_belongs_to_its_owner(api, victim, attacker, song):
    mine = victim.post("/api/now-playing", json={"name": "Mine", "workspace_id": "w", "style": {"bgColor": "#123456"}}).json()
    part = lambda pid, kind, **kw: {"id": pid, "kind": kind, **kw}
    layout = lambda: item("free", parts=[part("a", "now_playing", ref=mine["id"]), part("b", "text", text="{title}"), part("c", "box", text="draft", hidden=True)])

    def seen(c, **kw):
        wall = make(c, items=[layout()], **kw)
        return api.session().post(f"/api/public/screens/{wall['public_token']}/s1/state", json={}).json()

    own = seen(victim, source_id=song)
    a, b = own["config"]["wall"]["items"][0]["parts"]
    assert a["_design"]["style"] == {"bgColor": "#123456"} and b["text"] == "{title}"
    assert own["values"][f"{song}:title"] == "Song"
    other = seen(attacker, source_id=song, show_source_id=song)
    assert "_design" not in other["config"]["wall"]["items"][0]["parts"][0] and not any(v for k, v in other["values"].items() if k != "clara:snow")
    bad = [part("a", "black"), part("a", "free"), part("a", "text", color="red;x"), part("a", "box", x=1e9)]
    assert all(victim.post("/api/screens", json={"name": "x", "items": [item("free", parts=[p])]}).status_code == 422 for p in bad)


def test_templates_of_your_own(victim, attacker):
    body = {"name": "Studio", "workspace_id": "w", "item": item("free", parts=[{"id": "a", "kind": "clock"}])}
    made = victim.post("/api/screen-templates", json=body).json()
    names = lambda c: [t["name"] for t in c.get("/api/screen-templates", params={"workspace_id": "w"}).json()]
    assert names(victim) == ["Studio"] and names(attacker) == []
    attacker.delete(f"/api/screen-templates/{made['id']}")
    assert names(victim) == ["Studio"]
    victim.delete(f"/api/screen-templates/{made['id']}")
    assert names(victim) == []
