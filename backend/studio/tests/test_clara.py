"""The connection with the Video Endpoints of Clara, against a small stand-in for Clara."""
import http.server
import json
import re
import threading
import time
from urllib.parse import parse_qs, urlsplit

import pytest

from clara_studio.engine import Problem
from test_broadcast import engine, probe, state_of, wait_for  # noqa: F401

KEY = "clv_geheim"


class FakeClara(http.server.ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.pieces, self.stopped, self.answer = [], [], None
        threading.Thread(target=self.serve_forever, daemon=True).start()


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code, data=None):
        body = b"" if data is None else json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_any(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        url, clara = urlsplit(self.path), self.server
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        if self.headers["Authorization"] != f"Bearer {KEY}":
            return self.reply(401, {"detail": "Clara does not know this connection key"})
        if clara.answer:
            return self.reply(clara.answer, {"detail": "Another studio is broadcasting"})
        if self.command == "GET":
            return self.reply(200, {"site": {"id": "grk", "name": "GRK"}, "endpoints": [{"id": "e1", "name": "Live"}]})
        if url.path.endswith("/endpoints"):
            return self.reply(201, {"id": "e2", "name": json.loads(body)["name"]})
        piece = re.fullmatch(r"/api/video-link/endpoints/e1/pieces/(\w+)/(\d+)", url.path)
        if piece:
            clara.pieces.append((piece[1], int(piece[2]), float(query["seconds"]), body))
        elif url.path.endswith("/e1/stop"):
            clara.stopped.append(query["source"])
        self.reply(204)

    do_GET = do_PUT = do_POST = handle_any


@pytest.fixture
def clara(monkeypatch):
    server = FakeClara()
    monkeypatch.setenv("CLARA_URL", f"http://127.0.0.1:{server.server_port}")
    yield server
    server.shutdown()


def test_connecting_a_site(engine, clara):  # noqa: F811
    for wrong in ("clv_wrong", "", "clé", "a\r\nX: y"):
        with pytest.raises(Problem):
            engine.connect_clara(wrong)
    assert engine.connect_clara(f" {KEY} ") == "grk"
    engine.connect_clara(KEY)
    assert engine.state()["clara"] == [{"id": "grk", "name": "GRK"}]
    assert KEY not in json.dumps(engine.state())
    assert engine.clara_endpoints("grk")[0]["id"] == "e1"
    assert engine.add_clara_endpoint("grk", "Studio 1") == {"id": "e2", "name": "Studio 1"}
    with pytest.raises(Problem):
        engine.save_output("clara", "x", site="other", endpoint="e1")
    with pytest.raises(Problem):
        engine.save_output("clara", "x", site="grk")
    out = engine.save_output("clara", "x", site="grk", endpoint="e1")
    with pytest.raises(Problem):
        engine.save_output("clara", "again", site="grk", endpoint="e1")
    with pytest.raises(Problem):
        engine.disconnect_clara("grk")
    engine.remove_output(out)
    engine.disconnect_clara("grk")
    assert engine.state()["clara"] == []
    clara.shutdown()
    clara.server_close()
    with pytest.raises(Problem, match="cannot be reached"):
        engine.connect_clara(KEY)


def test_a_broadcast_to_clara(engine, clara, tmp_path):  # noqa: F811
    engine.conf["bitrate"] = 2000
    engine.take(engine.add_input("test", "Bars"))
    engine.connect_clara(KEY)
    out = engine.save_output("clara", "Clara", site="grk", endpoint="e1")
    engine.start_output(out)
    assert wait_for(lambda: len(clara.pieces) >= 2, 25), state_of(engine, "outputs", out)
    assert wait_for(lambda: state_of(engine, "outputs", out)["state"] == "running", 2)

    clara.answer = 409
    assert wait_for(lambda: state_of(engine, "outputs", out)["error"] == "Another studio is broadcasting")
    clara.answer = None
    count = len(clara.pieces)
    assert wait_for(lambda: len(clara.pieces) > count and state_of(engine, "outputs", out)["state"] == "running")
    time.sleep(1)
    engine.stop_output(out)

    assert clara.stopped == [out]
    runs, numbers, seconds, data = zip(*clara.pieces)
    assert len(set(runs)) == 1 and list(numbers) == list(range(len(numbers)))
    assert all(abs(s - 4) < 0.1 for s in seconds[:-1])
    for i, piece in enumerate(data):
        assert piece[0] == 0x47 and len(piece) % 188 == 0
        (tmp_path / f"{i}.ts").write_bytes(piece)
    first, second = probe(tmp_path / "0.ts"), probe(tmp_path / "1.ts")
    assert first["h264"]["width"] == 1280 and "aac" in second
    # The second piece goes on where the first one stops, for the picture and the sound.
    assert abs(float(second["h264"]["start_time"]) - float(first["h264"]["start_time"]) - seconds[0]) < 0.05
    assert abs(float(second["aac"]["start_time"]) - float(second["h264"]["start_time"])) < 0.1
