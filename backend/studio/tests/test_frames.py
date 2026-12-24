"""Telling Clara Frames which input is live, against a small stand-in for the website."""
import http.server
import json
import threading

import pytest

from clara_studio.engine import Problem
from test_broadcast import engine, wait_for  # noqa: F401


class Frames(http.server.ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.news, self.answer = [], 200
        threading.Thread(target=self.serve_forever, daemon=True).start()


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert self.path == "/api/studio/live"
        self.server.news.append((self.headers["Authorization"], body))
        self.send_response(self.server.answer)
        self.send_header("Content-Length", "0")
        self.end_headers()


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
