"""Telling Clara Frames which input is live, against a small stand-in for the website."""
import http.server
import io
import json
import threading
import time

import pytest
from PIL import Image

from clara_studio.engine import Problem
from test_broadcast import engine, wait_for  # noqa: F401


class Frames(http.server.ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.news, self.answer = [], 200
        self.pictures, self.watched = [], False
        self.cues, self.answers = [], {}
        threading.Thread(target=self.serve_forever, daemon=True).start()


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        assert self.path.startswith("/api/studio/cues?computer=") and self.headers["Authorization"] == "Bearer cfst_key"
        time.sleep(0.05)
        cues, self.server.cues = self.server.cues, []
        answer = json.dumps(cues).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path.startswith("/api/studio/cues/"):
            self.server.answers[self.path.split("/")[-1]] = json.loads(body)
        elif self.path.startswith("/api/studio/picture?computer="):
            self.server.pictures.append((self.headers["Authorization"], body))
        else:
            assert self.path == "/api/studio/live"
            self.server.news.append((self.headers["Authorization"], json.loads(body)))
        answer = json.dumps({"watched": self.server.watched}).encode()
        self.send_response(self.server.answer)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)


@pytest.fixture
def frames(monkeypatch):
    site = Frames()
    monkeypatch.setenv("CLARA_STUDIO_ORIGINS", f"http://127.0.0.1:{site.server_port}")
    yield site
    site.shutdown()


def test_the_live_input_is_told(engine, frames):  # noqa: F811
    url = f"http://127.0.0.1:{frames.server_port}"
    for wrong in ("https://example.com", url + "/x", ""):
        with pytest.raises(Problem):
            engine.connect_frames(wrong, "cfst_x", "a")
    with pytest.raises(Problem):
        engine.connect_frames(url, "a\r\nX: y", "a")
    one, two = engine.add_input("test", "Camera 1"), engine.add_input("test", "Camera 2")
    engine.connect_frames(url, "cfst_key", "account")
    assert engine.state()["frames"] == "account" and "cfst_key" not in json.dumps(engine.state())
    assert wait_for(lambda: frames.news and frames.news[-1][1]["camera"] is None, 3)
    engine.take(one)
    assert wait_for(lambda: frames.news[-1][1]["camera"] == "Camera 1", 2)
    engine.set_preview(two)
    assert wait_for(lambda: frames.news[-1][1]["next"] == "Camera 2", 2)
    assert frames.news[-1][0] == "Bearer cfst_key" and frames.news[-1][1]["on_air"] is False
    # The same news again, so the website knows that the Studio still runs.
    count = len(frames.news)
    assert wait_for(lambda: len(frames.news) > count, 8)
    # A key that no longer works is thrown away, the page makes a new one.
    frames.answer = 401
    engine.take(two)
    assert wait_for(lambda: engine.state()["frames"] is None, 3)


def test_pictures_only_when_someone_looks(engine, frames):  # noqa: F811
    engine.take(engine.add_input("test", "Bars"))
    engine.connect_frames(f"http://127.0.0.1:{frames.server_port}", "cfst_key", "account")
    assert wait_for(lambda: frames.news and engine.picture, 5)
    time.sleep(1)
    assert frames.pictures == []
    frames.watched = True
    assert wait_for(lambda: len(frames.pictures) > 5, 8)
    key, jpeg = frames.pictures[-1]
    picture = Image.open(io.BytesIO(jpeg)).convert("RGB")
    assert key == "Bearer cfst_key" and picture.size == (480, 270) and len(jpeg) < 100_000
    assert wait_for(lambda: Image.open(io.BytesIO(frames.pictures[-1][1])).convert("RGB").getpixel((100, 50))[0] > 150, 5)  # yellow bar
    frames.watched = False
    time.sleep(2.5)
    count = len(frames.pictures)
    time.sleep(1)
    assert len(frames.pictures) == count


def test_a_show_runs_the_studio(engine, frames):  # noqa: F811
    one, two, mic = engine.add_input("test", "Camera 1"), engine.add_input("test", "Camera 2"), engine.add_input("test", "Mic")
    engine.connect_frames(f"http://127.0.0.1:{frames.server_port}", "cfst_key", "account")
    assert wait_for(lambda: frames.news and [i["name"] for i in frames.news[-1][1]["can"]["inputs"]] == ["Camera 1", "Camera 2", "Mic"], 3)
    assert frames.news[-1][1]["can"]["vmix"] is None

    def cue(type, do, target="", **more):
        number = str(len(frames.answers))
        frames.cues = [{"id": number, "type": type, "do": do, "target": target, "vmix": False, "fade": False, "volume": 100, "forced": False, **more}]
        assert wait_for(lambda: number in frames.answers, 5)
        return frames.answers[number]

    assert cue("camera", "cut", one) == {} and engine.live == one and not engine.hands_on
    engine.set_auto_cut(links={mic: two}, on=True)
    assert cue("camera", "cut", two) == {} and engine.live == two and not engine.auto_cut
    assert cue("camera", "follow") == {} and engine.auto_cut
    assert cue("camera", "black") == {} and engine.live is None and not engine.auto_cut
    assert cue("sound", "off", mic) == {} and engine._spec("inputs", mic)["muted"]
    assert cue("sound", "volume", mic, volume=50) == {} and engine._spec("inputs", mic)["volume"] == 0.5
    assert "no longer exists" in cue("camera", "cut", "gone")["error"]
    assert "vMix" in cue("camera", "cut", one, vmix=True)["error"]
    engine.take(one)                                                    # somebody cuts by hand
    assert cue("camera", "cut", two) == {"busy": True} and engine.live == one
    assert cue("camera", "cut", two, forced=True) == {} and engine.live == two
    assert "too old" in cue("lights", "on")["error"]
