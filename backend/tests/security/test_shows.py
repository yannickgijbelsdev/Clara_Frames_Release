"""Shows: a drawn flow runs cameras, overlays, screens and sound, and keeps to the rules for automatic starts."""
import asyncio
import time

import pytest
import server
import shows
from test_flow_triggers import make, scene_with


def draw(*blocks, lines=None):
    """Blocks under each other, with a line from each to the next unless told otherwise."""
    blocks = [{"id": f"b{i}", **b} for i, b in enumerate(blocks)]
    lines = lines if lines is not None else [(f"b{i}", f"b{i + 1}") for i in range(len(blocks) - 1)]
    return {"name": "Show", "blocks": blocks, "lines": [{"from": x[0], "to": x[1], "port": x[2] if len(x) > 2 else "out"} for x in lines]}


START = {"type": "start", "do": "hand"}
wait_s = lambda s: {"type": "wait", "do": "seconds", "seconds": s}


def create(c, drawing, ws="w"):
    r = c.post("/api/shows", json={**drawing, "workspace_id": ws})
    assert r.status_code == 200, r.text
    return r.json()


def until(fn, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        got = fn()
        if got:
            return got
        time.sleep(0.05)
    raise AssertionError("This did not happen")


run_of = lambda c, show: c.get(f"/api/shows/{show['id']}/run").json()
start = lambda c, show, **kw: c.post(f"/api/shows/{show['id']}/start", json=kw)
ended = lambda c, show: until(lambda: (r := run_of(c, show))["run"] is None and r["last"])


@pytest.fixture
def ws(victim):
    return victim.get("/api/workspaces").json()[0]["id"]


class Studio:
    CAN = {"inputs": [{"id": "cam1", "name": "Host", "picture": True}, {"id": "mic", "name": "Mic", "sound": True}], "outputs": [{"id": "yt", "name": "YouTube"}], "vmix": None}

    def __init__(self, api, c):
        self.c = api.session()
        self.c.headers["Authorization"] = f"Bearer {c.post('/api/studio/link').json()['key']}"
        self.tell()

    def tell(self, **news):
        self.c.post("/api/studio/live", json={"computer": "PC", "can": self.CAN, **news}).raise_for_status()

    def take(self, **answer):
        [cue] = self.c.get("/api/studio/cues", params={"computer": "PC"}).json()
        self.c.post(f"/api/studio/cues/{cue['id']}", json=answer).raise_for_status()
        return cue


@pytest.fixture
def studio(api, victim):
    return Studio(api, victim)


cut = {"type": "camera", "do": "cut", "computer": "PC", "target": "cam1", "target_name": "Host"}


# ---- The rules, without a server ----

class IO:
    """Writes down what is done. Waits work as they do in a real show."""
    def __init__(self):
        self.done, self.hold, self.yes = [], "", True

    async def blocked(self, b):
        return self.hold

    async def perform(self, b, path, now, forced):
        self.done.append(b["id"])
        if b["type"] == "wait":
            return {"until": now + b["seconds"] * 1000} if b["do"] == "seconds" else {"for": b["do"]}
        return {"port": "yes" if self.yes else "no"} if b["type"] == "check" else {}

    async def answer(self, ask):
        return {}

    async def happened(self, b, path):
        return False

    async def leave(self, b, path):
        self.done.append(f"left {b['id']}")


def play(drawing, moments, io=None, before=None):
    io = io or IO()
    d = server._show_fields(server.ShowInput(**drawing))
    run = shows.new_run(d, 0)
    shows.begin(run, "b0", 0)

    async def go():
        for at in moments:
            if before:
                before(run, at)
            await shows.step(run, at, io)
    asyncio.run(go())
    return io.done, run


DO = {"type": "screens", "do": "back"}


def test_lines_that_come_together_do_the_next_block_once():
    fork = draw(START, DO, wait_s(2), DO, DO, lines=[("b0", "b1"), ("b0", "b2"), ("b1", "b3"), ("b2", "b3"), ("b3", "b4")])
    done, run = play(fork, [0, 1000])
    assert sorted(done) == ["b0", "b1", "b2"] and any(p.get("joins") for p in run["paths"])
    done, run = play(fork, [0, 1000, 2000])
    assert done.count("b3") == 1 and done[-1] == "b4" and not run["paths"]


def test_a_side_that_is_not_taken_is_not_waited_for():
    d = draw(START, {"type": "check", "do": "talking"}, DO, DO, DO, lines=[("b0", "b1"), ("b1", "b2", "yes"), ("b1", "b3", "no"), ("b2", "b4"), ("b3", "b4")])
    assert play(d, [0])[0] == ["b0", "b1", "b2", "b4"]
    io = IO()
    io.yes = False
    assert play(d, [0], io)[0] == ["b0", "b1", "b3", "b4"]


def test_a_loop_goes_round_and_one_without_waiting_is_found():
    d = draw(START, DO, wait_s(1), lines=[("b0", "b1"), ("b1", "b2"), ("b2", "b1")])
    done, run = play(d, [0, 1000, 1001, 2001, 2002, 3002])
    assert done.count("b1") >= 3 and len(run["paths"]) == 1
    fields = server._show_fields(server.ShowInput(**d))
    assert shows.endless(fields, {}) == []
    quick = draw(START, DO, DO, lines=[("b0", "b1"), ("b1", "b2"), ("b2", "b1")])
    assert sorted(shows.endless(server._show_fields(server.ShowInput(**quick)), {})) == ["b1", "b2"]
    done, _ = play(quick, [0])  # even then it can't hang the server
    assert len(done) <= 4


def test_paths_that_wait_for_each_other_do_not_hang():
    d = draw(START, DO, DO, lines=[("b0", "b1"), ("b0", "b2"), ("b1", "b2"), ("b2", "b1")])
    done, _ = play(d, [0, 200, 400, 600])
    assert "b1" in done and "b2" in done


def test_next_ends_a_wait_and_a_hold():
    d = draw(START, {"type": "wait", "do": "hand"}, DO)
    assert play(d, [0, 9_000_000])[0] == ["b0", "b1"]
    assert play(d, [0, 200], before=lambda run, at: at and shows.go(run))[0] == ["b0", "b1", "left b1", "b2"]
    io = IO()
    io.hold = "talking"
    done, run = play(draw(START, DO), [0, 1000], io)
    assert done == [] and run["paths"][0]["why"] == "talking"


def test_the_clock():
    zone, at = "Europe/Brussels", lambda text: int(server.datetime.fromisoformat(text).timestamp() * 1000)
    b = shows.Block(id="s", type="start", do="times", times=["18:00"], days=[4]).model_dump()  # Thursday
    six = at("2026-12-24T17:00:00+00:00")
    assert shows.clock_due(b, zone, six - 300, six + 100) == six
    assert shows.clock_due(b, zone, six, six + 100) is None            # already done
    assert shows.clock_due(b, zone, six - 300, six + 60_000) == six    # the server was away for a moment
    assert shows.clock_due(b, zone, six - 999_999, six + 180_000) is None
    assert shows.clock_due({**b, "days": [5]}, zone, six - 300, six + 100) is None
    assert shows.clock_due({**b, "times": ["18:00"]}, zone, at("2026-07-02T15:59:59+00:00"), at("2026-07-02T16:00:01+00:00"))  # summer time
    every = shows.Block(id="s", type="start", do="every", minutes=30, begin="17:30", end="18:30").model_dump()
    assert shows.clock_due(every, zone, six - 300, six + 100) == six
    assert shows.clock_due(every, zone, six + 7_199_000, six + 7_201_000) is None
    assert shows.next_clock("18:00", zone, six - 5000) == six and shows.next_clock("18:00", zone, six) == six + 86_400_000


def test_data():
    b = lambda **kw: shows.Block(id="s", type="start", do="data", **kw).model_dump()
    assert shows.data_fires(b(), "a", "b") and not shows.data_fires(b(), None, "b") and not shows.data_fires(b(), "a", " a ") and not shows.data_fires(b(), "a", "")
    c = b(match="contains", value="News")
    assert shows.data_fires(c, "Music", "the news") and not shows.data_fires(c, "news 1", "news 2")
    assert not shows.data_is(b(match="equals"), "")


def test_the_length_of_a_flow():
    flow = {"pancarte_ids": ["a", "b"], "durations": [4, None], "interval": 6, "after": "stop", "rounds": 2,
            "intro": {"url": "x", "seconds": 2}, "transition": {"pancarteId": "t"}, "outro": {}}
    assert shows.flow_seconds(flow) == 2 + 2 * 10 + 3 * 1
    assert shows.flow_seconds({**flow, "after": "loop"}) is None and shows.flow_seconds({**flow, "pancarte_ids": []}) == 0


# ---- With the server ----

def test_only_the_owner_sees_and_runs_a_show(victim, attacker):
    show = create(victim, draw(START, wait_s(60)))
    url = f"/api/shows/{show['id']}"
    assert attacker.get("/api/shows").json() == [] and "user_id" not in show
    for call in (attacker.get(url), attacker.put(url, json=draw(START)), attacker.delete(url), attacker.get(url + "/run"), attacker.post(url + "/duplicate"),
                 attacker.post(url + "/start", json={}), attacker.post(url + "/stop"), attacker.post(url + "/next", json={}), attacker.post(url + "/on", json={"on": True})):
        assert call.status_code == 404, call.request.url
    assert start(victim, show).status_code == 200
    until(lambda: run_of(victim, show)["run"])
    assert victim.get("/api/shows").json()[0]["running"]
    victim.post(url + "/stop")
    ended(victim, show)


def test_a_show_cannot_use_what_belongs_to_somebody_else(victim, attacker):
    wall = victim.post("/api/screens", json={"name": "W", "screens": [{"id": "s1"}]}).json()
    pan = victim.post("/api/pancartes", json={"name": "Mine", "elements": []}).json()
    scene = attacker.post("/api/scenes", json={"name": "S"}).json()
    show = create(attacker, draw(START, {"type": "screens", "do": "show", "wall_id": wall["id"], "item": {"id": "i", "kind": "text", "text": "hi"}},
                                 {"type": "overlay", "do": "show", "kind": "overlay", "scene_id": scene["id"], "ref": pan["id"]}, {**cut}))
    assert set(show["problems"]) == {"b1", "b2", "b3"}
    start(attacker, show)
    assert sum(bool(x["error"]) for x in ended(attacker, show)["log"]) == 3
    assert "takeover" not in victim.get(f"/api/screens/{wall['id']}").json()


def test_an_overlay_with_its_own_text(api, victim, ws):
    pan = victim.post("/api/pancartes", json={"name": "Lower third", "width": 1280, "height": 720, "elements": [{"id": "n", "type": "text", "x": 0, "y": 0, "w": 9, "h": 9, "props": {"text": "NAME"}}, {"id": "r", "type": "text", "props": {"text": "ROLE"}}]}).json()
    scene = victim.post("/api/scenes", json={"name": "S", "workspace_id": ws}).json()
    base = f"/api/public/scene/{scene['public_token']}"
    tv = api.session()
    show = create(victim, draw(START, {"type": "overlay", "do": "show", "kind": "overlay", "scene_id": scene["id"], "ref": pan["id"], "texts": {"n": "</script><b>Eva"}, "seconds": 1.5}, wait_s(60)), ws)
    assert show["problems"] == {}
    start(victim, show)
    [cue] = until(lambda: tv.get(base + "/control").json().get("cues", []))
    assert cue["width"] == 1280
    html = tv.get(f"{base}/cue/{cue['id']}").text
    assert "Eva" in html and "<b>Eva" not in html and "ROLE" in html and "NAME" not in html and "user_id" not in html
    until(lambda: not tv.get(base + "/control").json().get("cues", []))
    until(lambda: run_of(victim, show)["run"]["paths"][0]["block"] == "b2")
    victim.post(f"/api/shows/{show['id']}/stop")
    ended(victim, show)


def test_stop_takes_everything_off(api, victim, ws):
    scene = victim.post("/api/scenes", json={"name": "S", "workspace_id": ws}).json()
    wall = victim.post("/api/screens", json={"name": "W", "screens": [{"id": "s1"}, {"id": "s2"}], "items": [{"id": "n", "kind": "cover"}]}).json()
    see = lambda sid: api.session().post(f"/api/public/screens/{wall['public_token']}/{sid}/state", json={}).json()["config"]["wall"]
    item = lambda text: {"id": "i", "kind": "text", "text": text}
    show = create(victim, draw(START, {"type": "player", "do": "show", "kind": "video", "scene_id": scene["id"], "url": "https://x.test/a.mp4"},
                               {"type": "screens", "do": "show", "wall_id": wall["id"], "item": item("all")},
                               {"type": "screens", "do": "show", "wall_id": wall["id"], "screen_id": "s2", "item": item("two")}), ws)
    start(victim, show)
    ended(victim, show)
    assert see("s1")["items"][0]["text"] == "all"
    assert next(s for s in see("s2")["screens"] if s["id"] == "s2")["items"][0]["text"] == "two"
    [cue] = api.session().get(f"/api/public/scene/{scene['public_token']}/control").json().get("cues", [])
    assert "a.mp4" in api.session().get(f"/api/public/scene/{scene['public_token']}/cue/{cue['id']}").text
    assert victim.get(f"/api/screens/{wall['id']}").json()["items"][0]["kind"] == "cover"  # what they normally show is not touched
    victim.post(f"/api/shows/{show['id']}/stop")
    until(lambda: see("s1")["items"][0]["kind"] == "cover" and see("s2")["items"][0]["kind"] == "cover")
    assert api.session().get(f"/api/public/scene/{scene['public_token']}/control").json().get("cues", []) == []


def test_the_studio_gets_its_orders(victim, attacker, studio, api):
    other = Studio(api, attacker)
    show = create(victim, draw(START, cut, {"type": "sound", "do": "off", "computer": "PC", "target": "mic"}, wait_s(60)))
    assert show["problems"] == {} and victim.get("/api/studio/inputs").json()["studios"][0]["online"]
    start(victim, show)
    cue = studio.take()
    assert (cue["type"], cue["do"], cue["target"], cue["forced"]) == ("camera", "cut", "cam1", False)
    assert studio.take()["type"] == "sound"
    until(lambda: run_of(victim, show)["run"]["paths"][0]["block"] == "b3")
    assert not any(x["error"] for x in run_of(victim, show)["run"]["log"])

    async def orders():
        return await server.db.studio_cues.count_documents({"user_id": {"$exists": True}, "state": "new"})
    assert api.db(orders) == 0 and other.c.post(f"/api/studio/cues/{cue['id']}", json={}).status_code == 200


def test_a_cut_by_hand_and_a_voice_go_first(victim, studio, ws):
    scene = scene_with(victim, make(victim)["id"])
    sid = next(s["id"] for s in victim.get("/api/scenes").json() if s["public_token"] == scene)
    studio.tell(hands_on=True)
    show = create(victim, draw(START, cut, {"type": "player", "do": "show", "kind": "image", "scene_id": sid, "url": "https://x.test/a.png"}, wait_s(60)), ws)
    start(victim, show)
    here = lambda: (run_of(victim, show)["run"] or {"paths": [{"block": ""}]})["paths"][0]
    until(lambda: here().get("why") == "cutting")
    studio.tell(talking=True)                           # the camera does not mind a voice
    studio.take(busy=True)                              # but somebody cut in that same moment
    assert studio.take()["do"] == "cut"
    until(lambda: here()["block"] == "b2" and here().get("why") == "talking")
    time.sleep(0.5)
    assert here()["block"] == "b2"
    studio.tell(talking=False)
    until(lambda: here()["block"] == "b3")


def test_next_goes_over_a_hold(victim, studio):
    studio.tell(hands_on=True)
    show = create(victim, draw(START, cut))
    start(victim, show)
    until(lambda: (run_of(victim, show)["run"] or {"paths": [{}]})["paths"][0].get("why") == "cutting")
    victim.post(f"/api/shows/{show['id']}/next", json={})
    assert studio.take()["forced"] is True
    ended(victim, show)


def test_a_studio_that_is_off_or_old_does_not_stop_the_show(victim, studio):
    show = create(victim, draw(START, cut))
    studio.c.post("/api/studio/live", json={"computer": "PC"})  # from before shows
    assert victim.get("/api/studio/inputs").json()["old"] == ["PC"]
    start(victim, show)
    assert "update" in ended(victim, show)["log"][-1]["error"]


def test_a_rehearsal_touches_nothing(api, victim, studio, ws):
    fid = make(victim)["id"]
    token = scene_with(victim, fid)
    show = create(victim, draw(START, cut, {"type": "flow", "do": "play", "flow_id": fid, "go_on": True}), ws)
    start(victim, show, rehearsal=True)
    assert ended(victim, show)["rehearsal"]
    assert api.session().get(f"/api/public/scene/{token}/control").json()[fid]["trigger"] == 0

    async def orders():
        return await server.db.studio_cues.count_documents({})
    assert api.db(orders) == 0
    start(victim, show)
    studio.take()
    until(lambda: api.session().get(f"/api/public/scene/{token}/control").json()[fid]["trigger"])


def test_the_data_starts_a_show_only_when_it_is_on(victim, ws):
    song = lambda title: victim.post("/api/sources/live", json={"workspace_id": ws, "title": title})
    song("One")
    source = victim.get("/api/sources/live", params={"workspace_id": ws}).json()["id"]
    show = create(victim, draw({"type": "start", "do": "data", "source_id": source, "field": "title"}, wait_s(60)), ws)
    song("Two")
    time.sleep(1)
    assert run_of(victim, show)["run"] is None
    assert victim.post(f"/api/shows/{show['id']}/on", json={"on": True}).json()["on"]
    time.sleep(1.5)
    assert run_of(victim, show)["run"] is None  # turning it on is not a new song
    song("Three")
    until(lambda: run_of(victim, show)["run"], 8)


def test_who_may_not_use_the_studio_cannot_start_it_through_a_show(api):
    from test_roles import member
    boss = api.user("boss@example.com", "admin")
    Studio(api, boss)
    editor, operator = member(api, boss, "editor")[0], member(api, boss, "operator")[0]
    show = create(editor, draw(START, cut))
    url = f"/api/shows/{show['id']}"
    assert start(editor, show).status_code == 403 and editor.post(url + "/on", json={"on": True}).status_code == 403
    assert start(editor, show, rehearsal=True).status_code == 200
    assert operator.put(url, json=draw(START)).status_code == 403
    assert operator.post(url + "/on", json={"on": True}).status_code == 200
    assert editor.put(url, json=draw(START, cut, cut)).json()["on"] is False  # an operator looks at it again
    assert operator.post(url + "/on", json={"on": True}).status_code == 200 and boss.put(url, json=draw(START, cut)).json()["on"] is True


def test_what_is_refused(victim):
    post = lambda d: victim.post("/api/shows", json={**d}).status_code
    assert post({**draw(START), "zone": "Mars/Base"}) == 400
    assert post({"name": "S", "blocks": [{"id": "a", **START}, {"id": "a", **START}]}) == 400
    assert post(draw({"type": "player", "do": "show", "kind": "video", "url": "javascript:alert(1)"})) == 400
    assert post(draw({"type": "start", "do": "times", "times": ["25:00"]})) == 422
    lone = create(victim, draw(START, DO, lines=[("b1", "b0"), ("b0", "gone"), ("b0", "b1", "yes")]))
    assert lone["lines"] == [] and start(victim, lone).status_code == 400 and "b1" in lone["problems"]
    loop = create(victim, draw(START, DO, DO, lines=[("b0", "b1"), ("b1", "b2"), ("b2", "b1")]))
    assert start(victim, loop).status_code == 400 and start(victim, loop, rehearsal=True).status_code == 400
