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
