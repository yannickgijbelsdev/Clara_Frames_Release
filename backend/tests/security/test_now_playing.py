"""Now playing designs: private to their account, and complete on the vMix page wherever they are used."""
import json
import time
import re
from datetime import datetime, timedelta, timezone

import pytest
import server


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
    assert anyone.get(f"{base}/values.json").json() == {f"{song}:title": "Song", f"{song}:artist": "Band", f"{song}:artwork": "https://x.test/c.jpg", "clara:snow": "on"}
    before = anyone.get(f"{base}/version").json()["parts"]
    assert victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song}).status_code == 200
    assert anyone.get(f"{base}/version").json()["parts"] > before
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
        old = anyone.get(f"{base}/version").json()
        victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song})
        new = anyone.get(f"{base}/version").json()
        assert new["parts"] > old["parts"] and new["v"] == old["v"]  # the page goes on, only this design comes in
        assert anyone.get(f"{base}/parts.json").json()["parts"] == new["parts"]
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


def clara(*shows):
    """An answer of the public schedule of Clara: (date, start, end, title, presenters)."""
    days = {}
    for n, (date, start, end, title, names) in enumerate(shows):
        days.setdefault(date, []).append({
            "id": f"id{n}", "title": title, "date": date, "start_time": start, "end_time": end, "presenter_names": names, "presenter_ids": names,
            "presenter_avatars": [{"name": p, "avatar_url": f"https://s3.test/{p}.png"} for p in names]})
    return {"days": [{"date": d, "shows": s} for d, s in days.items()]}


BASE = "https://clr.test/api/public/schedule/grk/grk"


def test_who_is_live():
    raw = clara(("2026-12-24", "16:00", "18:00", "Onderweg", ["Ann"]), ("2026-12-24", "18:00", "00:00", "Kerst", []), ("2026-12-25", "00:00", "01:00", "Kerst", []),
                ("2026-12-25", "00:01", "06:00", "Nacht", []), ("2026-12-26", "14:00", "17:00", "Party", ["Ann", "Bo", "Cas", "Dee"]), ("2026-12-26", "kapot", "17:00", "X", []))
    at = lambda day, clock: server.on_air_values(BASE, raw, datetime.fromisoformat(f"2026-12-{day}T{clock}:00+01:00"))
    live = at(24, "17:00")
    assert (live["presenter"], live["show"], live["start"], live["end"], live["start_at"]) == ("Ann", "Onderweg", "16:00", "18:00", "2026-12-24T16:00:00+01:00")
    assert live["photo"].startswith("https://clr.test/api/rds/show/id0/presenter-image/1.png?v=") and live["photo2"] == ""
    # A show past midnight is one show, and goes before the long one that already started
    for when in ((24, "20:00"), (25, "00:30")):
        assert (at(*when)["show"], at(*when)["start"], at(*when)["end"], at(*when)["presenter"]) == ("Kerst", "18:00", "01:00", "")
    assert at(25, "03:00")["show"] == "Nacht"
    party = at(26, "15:00")
    assert party["presenter"] == "Ann, Bo, Cas & Dee" and party["photo3"].split("?")[0].endswith("/3.png")
    # Nothing programmed: the station itself, until the end of what is known
    assert {k: v for k, v in at(26, "18:00").items() if v and k not in ("programme", "photo", "start_at", "end_at")} == {"show": "the feelgood station", "start": "17:00", "end": "00:00"}
    # Who comes after: also with a gap in between, across midnight, and with nobody live
    after = lambda day, clock: tuple(at(day, clock)[f"next_{k}"] for k in ("presenter", "show", "start", "end"))
    assert after(24, "17:00") == ("", "Kerst", "18:00", "01:00") and after(24, "12:00") == ("Ann", "Onderweg", "16:00", "18:00")
    assert after(25, "00:30") == ("", "Nacht", "01:00", "06:00")  # it began under the one before
    assert after(25, "03:00") == ("", "the feelgood station", "06:00", "14:00")
    assert after(26, "13:00") == ("Ann, Bo, Cas & Dee", "Party", "14:00", "17:00") and at(26, "13:00")["next_photo3"].split("?")[0].endswith("/3.png")
    special = clara(("2026-12-26", "10:00", "14:00", "Lang", ["Ann"]), ("2026-12-26", "12:00", "13:00", "Special", ["Bo"]))
    then = lambda clock: server.on_air_values(BASE, special, datetime.fromisoformat(f"2026-12-26T{clock}:00+01:00"))
    assert [(then(c)["show"], then(c)["next_show"], then(c)["next_start"]) for c in ("11:00", "12:30", "13:30")] == [("Lang", "Special", "12:00"), ("Special", "Lang", "13:00"), ("Lang", "the feelgood station", "14:00")]
    for odd in (None, [], {"days": None}, {"days": ["x", {"shows": None}]}, {"_text": "down"}):
        assert server.on_air_values(BASE, odd, datetime.now(timezone.utc))["show"] == ""


def test_the_programme_has_the_days_to_come():
    raw = clara(("2026-12-23", "10:00", "11:00", "Gisteren", ["Ann"]), ("2026-12-23", "22:00", "00:00", "Nacht", ["Bo"]), ("2026-12-24", "00:01", "02:00", "Nacht", ["Bo"]),
                ("2026-12-24", "08:00", "09:00", "Vroeg", ["Ann", "Cas"]), ("2026-12-25", "10:00", "12:00", "Morgen", []))
    rows = lambda clock: [(r["day"], r["show"], r["start"], r["end"], len(r["photos"])) for r in json.loads(server.on_air_values(BASE, raw, datetime.fromisoformat(f"2026-12-24T{clock}:00+01:00"))["programme"])["shows"]]
    later = [("2026-12-24", "Vroeg", "08:00", "09:00", 2), ("2026-12-25", "Morgen", "10:00", "12:00", 0)]
    assert rows("01:00") == [("2026-12-24", "Nacht", "22:00", "02:00", 1), *later]  # still on, so it belongs to today
    assert rows("12:00") == later


def test_presenter_on_the_page(api, victim, attacker, song, monkeypatch):
    today = datetime.now(server.CLARA_ZONE).date()
    asked = []
    monkeypatch.setattr(server, "_fetch_source_sync", lambda url, *a: asked.append(url) or clara((str(today), "00:00", "00:00", "Show", ["Ann"])))
    src = victim.post("/api/sources", json={"name": "Clara", "type": "builtin_onair", "url": f"{BASE}/today", "workspace_id": "w"}).json()
    assert src["url"] == BASE and {f["key"] for f in src["fields"]} == {*server.SHOW_PARTS, *server.NEXT_PARTS}
    d = make(victim, source_id=song, show_source_id=src["id"], style={"content": "both"})
    base, anyone = f"/api/public/now-playing/{d['public_token']}", api.session()
    assert scene_in(anyone.get(f"{base}/overlay").text)["elements"][0]["_design"]["show_source_id"] == src["id"]
    values = anyone.get(f"{base}/values.json").json()
    assert values[f"{src['id']}:presenter"] == "Ann" and values[f"{src['id']}:end"] == "00:00" and values[f"{song}:title"] == "Song"
    assert asked == [f"{BASE}/range?from={today - timedelta(days=1)}&to={today + timedelta(days=7)}"]  # one question for all fields
    s = victim.post("/api/scenes", json={"name": "s", "elements": [element(d)]}).json()
    assert anyone.get(f"/api/public/scene/{s['public_token']}/data.json").json()[0]["np_show"] == "Show"
    # The next presenter only goes out with a design that shows them
    assert not any(":next_" in k for k in values)
    victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song, "show_source_id": src["id"], "style": {"content": "next"}})
    assert f"{src['id']}:next_show" in anyone.get(f"{base}/values.json").json()
    assert "np_next_show" in anyone.get(f"/api/public/scene/{s['public_token']}/data.json").json()[0]
    victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song, "show_source_id": src["id"], "style": {"content": "schedule"}})
    assert set(anyone.get(f"{base}/values.json").json()) == {f"{src['id']}:programme", "clara:snow"}
    # Only the song: nothing about the presenter goes out
    victim.put(f"/api/now-playing/{d['id']}", json={"name": "np", "source_id": song, "show_source_id": src["id"], "style": {"content": "song"}})
    assert set(anyone.get(f"{base}/values.json").json()) == {f"{song}:title", f"{song}:artist", f"{song}:artwork", "clara:snow"}
    theirs = make(attacker, show_source_id=src["id"], style={"content": "both"})
    assert "Ann" not in anyone.get(f"/api/public/now-playing/{theirs['public_token']}/values.json").text


def test_a_dead_source_does_not_hold_up_the_programme(victim, monkeypatch):
    """One source that doesn't answer used to keep every value away, also those of Clara."""
    monkeypatch.setattr(server, "SOURCE_PATIENCE", 0.5)
    today, asked = datetime.now(server.CLARA_ZONE).date(), []

    def fetch(url, *a):
        if "dead" in url:
            asked.append(url); time.sleep(1.5); raise ValueError("no answer")
        return clara((str(today), "00:00", "00:00", "Show", ["Ann"]))
    monkeypatch.setattr(server, "_fetch_source_sync", fetch)
    dead, good = (victim.post("/api/sources", json={"name": n, "type": t, "url": u, "workspace_id": "slow"}).json() for n, t, u in (("Dead", "api", "https://dead.test"), ("Clara", "builtin_onair", BASE)))
    values = lambda: victim.get("/api/sources/values?workspace_id=slow").json()
    began = time.monotonic()
    assert values()[f"{good['id']}:show"] == "Show" and time.monotonic() - began < 1.4
    monkeypatch.setattr(server, "SOURCE_PATIENCE", 5)
    values(); times = len(asked)
    values()
    assert len(asked) == times  # it failed, so it gets a pause
    assert "no answer" in victim.post(f"/api/sources/{dead['id']}/test").json()["error"] and len(asked) == times + 1


def test_hours_without_a_programme_are_the_station():
    grk = "https://clr.test/api/public/schedule/grk/grk"
    raw = clara(("2026-12-28", "20:00", "22:00", "Class-x", ["Bart"]), ("2026-12-29", "08:00", "09:00", "Genkluistert", ["Mike"]), ("2026-12-29", "09:02", "10:00", "Kort", ["Ann"]), ("2026-12-29", "12:00", "13:00", "Middag", ["Bo"]))
    at = lambda day, clock, base=grk: server.on_air_values(base, raw, datetime.fromisoformat(f"2026-12-{day}T{clock}:00+01:00"))
    night = at(29, "01:35")
    assert (night["show"], night["presenter"], night["start"], night["end"], night["next_show"]) == ("the feelgood station", "", "22:00", "08:00", "Genkluistert")
    assert night["photo"].endswith("/engine/grk-logo.png") and night["start_at"] == "2026-12-28T22:00:00+01:00"
    assert (at(28, "21:00")["next_show"], at(29, "09:30")["next_show"], at(29, "09:30")["next_end"]) == ("the feelgood station", "the feelgood station", "12:00")
    assert (at(29, "08:30")["next_show"], at(29, "09:01")["show"]) == ("Kort", "")  # two minutes are no gap
    assert (at(29, "14:00")["show"], at(29, "14:00")["end"]) == ("the feelgood station", "00:00")
    assert "feelgood" not in night["programme"]
    assert at(29, "01:35", grk.replace("grk", "fm"))["show"] == ""  # another station
    assert server.on_air_values(grk, {"_text": "down"}, datetime.now(timezone.utc))["show"] == ""  # Clara gives nothing: not known

def test_a_show_without_a_presenter_has_the_logo():
    raw = clara(("2026-12-29", "00:01", "06:00", "Nacht", []), ("2026-12-29", "06:00", "09:00", "Vroeg", ["Mike"]))
    out = server.on_air_values(BASE, raw, datetime.fromisoformat("2026-12-29T02:40:00+01:00"))
    assert out["show"] == "Nacht" and out["photo"].endswith("/engine/grk-logo.png") and "presenter-image" in out["next_photo"]
    assert json.loads(out["programme"])["shows"][0]["photos"] == []


def test_a_design_of_one_show_gets_the_programme():
    import server
    keys = server.design_keys({"source_id": "a", "show_source_id": "b", "style": {"content": "presenter", "ofShow": "X"}})
    assert ("b", "programme") in keys and ("b", "presenter") not in keys
    assert ("b", "presenter") in server.design_keys({"source_id": "a", "show_source_id": "b", "style": {"content": "presenter", "ofShow": ""}})


def test_the_first_overlays_of_a_show_get_the_circle_once(victim):
    import asyncio, server
    ws = victim.post("/api/workspaces", json={"name": "Circle"}).json()["id"]
    style = {"content": "presenter", "ofShow": "X", "photoShape": "free", "photoSize": 78, "photoX": 72.5, "photoY": 50, "nLabel": {"show": True, "text": "Binnenkort op GRK"}}
    make = lambda **s: victim.post("/api/now-playing", json={"name": "n", "workspace_id": ws, "style": {**style, **s}}).json()["id"]
    a, moved, new, now = make(), make(photoX=40), make(), make(ofShow="")
    loop = asyncio.new_event_loop()
    run = loop.run_until_complete
    for nid in (a, moved, now):
        run(server.db.now_playing.update_one({"id": nid}, {"$set": {"created_at": "2026-12-29T02:25:00+00:00"}}))
    run(server.db.now_playing.update_one({"id": new}, {"$set": {"created_at": "2026-12-30T10:00:00+00:00"}}))
    run(server.round_show_photos())
    got = lambda nid: victim.get(f"/api/now-playing/{nid}").json()["style"]
    assert (got(a)["photoShape"], got(a)["photoSize"], got(a)["nLabel"]["show"]) == ("rings", 64, False)
    assert (got(moved)["photoShape"], got(moved)["nLabel"]["show"]) == ("free", False)
    assert got(new)["photoShape"] == "free" and got(now)["photoShape"] == "free"
    # What is changed afterwards stays after a restart.
    victim.put(f"/api/now-playing/{a}", json={"name": "n", "style": style})
    run(server.round_show_photos())
    assert got(a) == style


def test_the_snow_button_reaches_every_open_page(api, victim, attacker):
    ws = victim.post("/api/workspaces", json={"name": "Snow"}).json()["id"]
    d = victim.post("/api/now-playing", json={"name": "n", "workspace_id": ws, "style": {"snow": 55}}).json()
    pan = victim.post("/api/pancartes", json={"name": "p", "workspace_id": ws, "elements": [{"id": "a", "type": "now_playing", "x": 0, "y": 0, "w": 9, "h": 9, "props": {"designId": d["id"]}}]}).json()
    seen = lambda: [api.session().get(f"/api/public/{kind}/{token}/values.json").json()["clara:snow"] for kind, token in (("now-playing", d["public_token"]), ("overlay", pan["public_token"]))] \
        + [victim.get(f"/api/sources/values?workspace_id={ws}").json()["clara:snow"]]
    assert seen() == ["on"] * 3
    assert attacker.post("/api/snow", json={"workspace_id": ws, "on": False}).status_code == 404
    assert api.session().post("/api/snow", json={"workspace_id": ws, "on": False}).status_code in (401, 403)
    assert victim.post("/api/snow", json={"workspace_id": ws, "on": False}).json() == {"snow": "off"}
    assert seen() == ["off"] * 3
    assert victim.get(f"/api/now-playing/{d['id']}").json()["style"]["snow"] == 55
    victim.post("/api/snow", json={"workspace_id": ws, "on": True})
    assert seen() == ["on"] * 3
