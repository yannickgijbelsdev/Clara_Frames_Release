"""What is seen while something sounds: assets of Clara Frames, as they are on its scenes and as a video on our own outputs."""
import http.server
import json
import threading
import time
import urllib.parse

import pytest

from clara_playout import accounts
from clara_playout.clock import RATE
from clara_playout.config import Problem
from test_engine import beep, home, item, studio, warm  # noqa: F401
from test_video import add, film, rises
from tools import wait, write_wav

# White for 0.2 seconds at the start of every second, in three ways: the style sheet, a timer and the picture of every moment.
PAGE = """<!doctype html><body style="margin:0;background:#000"><style>.f{position:fixed;inset:0;background:#fff;animation:f 1s step-end 4 forwards}@keyframes f{0%{opacity:1}20%,100%{opacity:0}}</style><div class="f"></div>
<script>setTimeout(() => { document.title = Date.now(); }, 100); setInterval(() => alert(1), 700)</script>"""


@pytest.fixture
def frames(home, monkeypatch):  # noqa: F811
    film(home / "toth.mov", seconds=3)
    files = {"/page.html": (PAGE.encode(), "text/html"), "/toth.mov": ((home / "toth.mov").read_bytes(), "video/quicktime")}

    class Frames(http.server.BaseHTTPRequestHandler):
        told, asked = [], []

        def _go(self):
            url, body = urllib.parse.urlsplit(self.path), json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"null")
            data, kind = files.get(url.path, (b"null", "application/json"))
            if url.path.startswith("/api/"):
                Frames.asked.append(self.headers.get("Authorization"))
            if url.path == "/api/clara-studio/assets":
                id = urllib.parse.parse_qs(url.query).get("id", [""])[0]
                rows = [{"id": n, "name": n.title(), "kind": k, "url": f"{Frames.url}/{f}", "project": "GRK"} for n, k, f in (("page", "html", "page.html"), ("toth", "video", "toth.mov"), ("gone", "video", "gone.mov"))]
                data = json.dumps([r for r in rows if not id or r["id"] == id]).encode()
            if url.path == "/api/clara-studio/remote":
                time.sleep(0.2)
                data = b'{"watched": false, "commands": []}'
            if url.path == "/api/clara-studio/overlays":
                Frames.told.append((time.time(), body["cues"]))
            self.send_response(200 if data != b"null" or url.path.startswith("/api/") else 404)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        do_GET = do_POST = do_DELETE = _go

        def log_message(self, *_a):
            pass
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Frames)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    Frames.url = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(accounts, "CLOUD", Frames.url)
    yield Frames
    server.shutdown()


def do(e, name, **args):
    answer = accounts.perform(e, name, args, None)
    if not answer["ok"]:
        raise Problem(answer["error"])
    return answer["result"]


@pytest.mark.timeout(150)
def test_an_asset_that_belongs_to_a_sound(studio, home, frames):  # noqa: F811
    write_wav(home / "jingle.wav", beep(5, 440))
    e = studio()
    e.set_video(True)
    jingle, = add(e, home / "jingle.wav", kind="jingle")
    with pytest.raises(Problem, match="Sign in"):
        do(e, "assets")
    e.conf["remote"]["key"] = "cfcp_1"
    assert [a["kind"] for a in do(e, "assets")] == ["html", "video", "video"] and frames.asked[-1] == "Bearer cfcp_1"
    with pytest.raises(Problem, match="no longer"):
        do(e, "update_media", media=jingle, asset={"id": "x", "kind": "html", "name": "x", "url": "http://evil.test"})
    # The page becomes a video by itself. It is not a file of the database.
    do(e, "update_media", media=jingle, asset="page")
    clip = wait(lambda: e.library.get(jingle)["clip"], 100)
    wait(lambda: e.library.get(clip)["state"] == "ok")
    assert 3.1 < e.library.get(clip)["seconds"] < 3.4 and clip in e.never()       # until its last change
    assert [r["id"] for r in e.search()["rows"]] == [jingle] and e.search(kind="video")["total"] == 0
    seen = []
    e.on_test_picture = lambda _output, at, light: seen.append((at, light))
    id = e.save_output(name="Screen", kind="video", screen="test")
    wait(lambda: e.outputs[id].state == "running")
    e.add([jingle])
    warm(e)
    begin = e.clock.now() + 4
    e.set_start(e.items[0]["id"], hard=begin)
    wait(lambda: e.clock.now() > begin + 5.5, 30)
    light = [t + e.clock.offset - begin for t in rises(seen, 200)]
    assert len(light) == 4 and max(abs(t - n) for n, t in enumerate(light)) < 0.08, light       # four pictures: a slow computer in the cloud sometimes needs three
    # Clara Frames heard it before it began, and when it was over.
    first = next((at, cues[0]) for at, cues in frames.told if cues)
    assert first[1]["asset"] == "page" and first[1]["starts"] > 2 and abs(first[0] + first[1]["starts"] - (begin - e.clock.now() + time.time())) < 0.3
    assert abs(first[1]["ends"] - first[1]["starts"] - 5) < 0.1 and frames.told[-1][1] == []
    # Another asset takes its place, and the old video goes.
    do(e, "update_media", media=jingle, asset="toth", clip_loop=1)
    assert e.library.get(jingle)["clip"] == ""
    other = wait(lambda: e.library.get(jingle)["clip"], 20)
    wait(lambda: e.library.get(other)["state"] == "ok")
    e.library.set(clip, added=0)
    wait(lambda: not e.library.rows("id=?", clip), 10)
    e.save_cart(0, 0, jingle)
    e.cart(0, 0)
    wait(lambda: frames.told[-1][1] and frames.told[-1][1][0]["asset"] == "toth" and frames.told[-1][1][0]["loop"], 5)
    # One that does not come in says so. Without an asset it is only a sound again.
    do(e, "update_media", media=jingle, asset="gone")
    wait(lambda: "gone" in e.state()["assets"]["trouble"], 20)
    do(e, "update_media", media=jingle, asset="")
    assert e.library.get(jingle)["asset"] == "" and e.state()["carts"][0]["slots"][0]["asset"] is None


def test_the_elements_of_a_scene_on_top(studio, home, frames):  # noqa: F811
    e = studio()
    e.conf["remote"]["key"] = "cfcp_1"
    write_wav(home / "in.wav", beep(1, 300))
    jingle, = add(e, home / "in.wav", kind="jingle")
    do(e, "update_media", media=jingle, asset="toth")
    assert "under" not in e.assets.of(jingle)
    e.library._do("UPDATE media SET clip='made' WHERE id=?", jingle)
    do(e, "update_media", media=jingle, asset="toth", under=True)
    assert e.assets.of(jingle)["under"] and e.library.get(jingle)["clip"] == "made"      # its video stays, it is the same asset
    do(e, "update_media", media=jingle, asset="page", under=True)
    assert e.assets.of(jingle)["under"] and e.library.get(jingle)["clip"] == ""


@pytest.mark.timeout(150)
def test_one_asset_over_a_whole_block_of_commercials(studio, home, frames):  # noqa: F811
    for name, seconds, tone in (("in", 1, 300), ("a", 3, 440), ("b", 3, 550)):
        write_wav(home / f"{name}.wav", beep(seconds, tone))
    e = studio()
    e.set_video(True)
    e.conf["remote"]["key"] = "cfcp_1"
    pub, = add(e, home / "in.wav", kind="jingle")
    spots = add(e, home / "a.wav", home / "b.wav", kind="commercial")
    e.save_ad_sounds(**{"in": pub, "out": pub})
    do(e, "update_media", media=spots[0], asset="page")     # the one of the block goes first
    do(e, "save_ad_video", asset="toth", loop=True, under=True)
    clip = wait(lambda: e.conf["ads"]["video"]["clip"], 20)
    wait(lambda: e.library.get(clip)["state"] == "ok")
    e.library.set(clip, added=0)
    assert clip in e.never() and e.search(kind="video")["total"] == 0
    seen = []
    e.on_test_picture = lambda _output, at, light: seen.append((at, light))
    id = e.save_output(name="Screen", kind="video", screen="test")
    wait(lambda: e.outputs[id].state == "running")
    parts = [("in", pub), ("spot", spots[0]), ("spot", spots[1]), ("out", pub)]
    with e.lock:
        e.items = [e._new(e.library.get(m), ad="ads/2026-12-31/1958", part=part) for part, m in parts]
        e._changed()
    warm(e)
    begin = e.clock.now() + 4
    e.set_start(e.items[0]["id"], hard=begin)
    wait(lambda: e.clock.now() > begin + 5, 30)
    shown = [i for i in e.state()["items"] if i["state"] == "playing"][-1]
    assert shown["asset"]["id"] == "toth" and abs(shown["asset_at"] - begin) < 0.01 and shown["at"] > begin + 3
    wait(lambda: e.clock.now() > begin + 9, 30)
    # The video of 3 seconds has its flash every second, and goes on from sound to sound until the block ends after 8.
    light = [t + e.clock.offset - begin for t in rises(seen, 200)]
    # The next flash is exactly at the end: the picture just before it can already have it.
    assert all(t < 8.02 for t in light), light
    light = [t for t in light if t < 7.95]
    assert len(light) == 8 and max(abs(t - n) for n, t in enumerate(light)) < 0.08, [round(t, 3) for t in light]
    told = {(c["id"], c["asset"]) for _, cues in frames.told for c in cues}
    assert len(told) == 1 and told.pop()[1] == "toth"
    at, cue = next((at, cues[0]) for at, cues in frames.told if cues)
    assert cue["loop"] and cue["under"] and abs(cue["ends"] - cue["starts"] - 8) < 0.1 and abs(at + cue["starts"] - (begin - e.clock.now() + time.time())) < 0.3
    assert frames.told[-1][1] == [] and e.library.get(clip)      # still there for the next block
    do(e, "save_ad_video", asset="")
    e.library.set(clip, added=0)
    wait(lambda: not e.library.rows("id=?", clip), 10)
    assert e.conf["ads"]["video"] is None


@pytest.mark.timeout(120)
def test_a_press_on_a_button_is_seen_when_the_stream_is_heard(studio, home, frames, monkeypatch):  # noqa: F811
    """A stream that listeners hear 3 seconds later cannot send beforehand what somebody starts by hand. Then the scene waits."""
    from clara_playout.assets import Assets
    e = studio()
    e.conf["remote"]["key"] = "cfcp_1"
    assert e.assets.late == 0
    monkeypatch.setattr(Assets, "late", 3 * 48000)
    write_wav(home / "a.wav", beep(6, 440))
    write_wav(home / "b.wav", beep(6, 550))
    a, b = add(e, home / "a.wav", home / "b.wav", kind="jingle")
    for m, asset in ((a, "page"), (b, "toth")):
        do(e, "update_media", media=m, asset=asset)
    e.set_mode("auto")
    e.add([a, b, a])
    warm(e)

    def told(asset):
        """When the last thing that was told lets this asset begin and end, on the clock of the programme."""
        at, cues = next((at, c) for at, c in reversed(frames.told) if any(x["asset"] == asset for x in c))
        cue = next(x for x in cues if x["asset"] == asset)
        return tuple(at + cue[k] - time.time() + e.clock.now() for k in ("starts", "ends"))
    e.play(e.items[0]["id"])
    first = wait(lambda: next((i["started"] / 48000 for i in e.items if i.get("started") is not None), None))
    wait(lambda: any(x["asset"] == "toth" for x in (frames.told or [(0, [])])[-1][1]))
    # Started by hand: 3 seconds later. The next one starts by itself, so the stream is on time there, and both meet.
    begin, end = told("page")
    second, over = told("toth")
    assert abs(begin - first - 3) < 0.3 and abs(end - first - 6) < 0.3 and abs(second - end) < 0.3, (first, begin, end, second)
    # Next: what plays goes on for listeners until they hear the press, and its fade of about 2 seconds.
    wait(lambda: e.clock.now() > first + 7.5, 10)
    pressed = e.clock.now()
    e.play()
    wait(lambda: sum(i.get("started") is not None for i in e.items) and any(x["asset"] == "page" for x in frames.told[-1][1]))
    time.sleep(0.5)
    assert 2.9 < told("toth")[1] - pressed < 5.6 and abs(told("page")[0] - pressed - 3) < 0.5, (pressed, told("toth"), told("page"))
    # And it ends when listeners heard all of it.
    wait(lambda: e.clock.now() > pressed + 9.6, 15)
    wait(lambda: frames.told[-1][1] == [], 5)
