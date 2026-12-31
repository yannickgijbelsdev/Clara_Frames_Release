"""Listening to a stream: as a source that is guarded, and to hear whether our own stream arrives."""
import http.server
import threading
import time

import numpy as np
import pytest
from clara_studio.gst import Gst

from clara_playout.config import Problem
from clara_playout.listen import address
from test_engine import files, home, studio, warm  # noqa: F401
from test_icecast import Fake
from tools import wait


def mp3(seconds, loud) -> bytes:
    p = Gst.parse_launch(f"audiotestsrc num-buffers={int(seconds * 48000 / 1024)} volume={loud} ! audio/x-raw,rate=48000,channels=2 ! lamemp3enc target=bitrate cbr=true bitrate=128 ! appsink name=out sync=false")
    p.set_state(Gst.State.PLAYING)
    out, sink = b"", p.get_by_name("out")
    while sample := sink.emit("try-pull-sample", 3 * Gst.SECOND):
        b = sample.get_buffer()
        out += b.extract_dup(0, b.get_size())
    p.set_state(Gst.State.NULL)
    return out


class Radio:
    """A server with a stream in real time, that can be silent or stop."""
    def __init__(self):
        self.sounds = {True: mp3(4, 0.5), False: mp3(4, 0)}
        self.loud, self.stalls, self.gone = True, False, False
        me = self

        class Page(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                if me.gone:
                    return self.send_error(404)
                kind = {"/list.m3u": "audio/x-mpegurl", "/page": "text/html"}.get(self.path, "audio/mpeg")
                self.send_response(200)
                self.send_header("Content-Type", kind)
                self.end_headers()
                if kind != "audio/mpeg":
                    return self.wfile.write(f"#EXTM3U\n#EXTINF:-1,Radio\n{me.url}\n".encode())
                n, step = 0, 1600       # 0.1 second of 128 kbps
                try:
                    while not me.gone:
                        sound = me.sounds[me.loud]
                        if not me.stalls:
                            self.wfile.write(sound[n % (len(sound) - step):][:step])
                            n += step
                        time.sleep(0.1)
                except OSError:
                    pass
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/radio.mp3"


@pytest.fixture
def radio():
    made = Radio()
    yield made
    made.gone = True
    made.server.shutdown()


def test_what_a_link_may_be():
    assert address(" https://x.example/radio ") == "https://x.example/radio"
    for wrong in ("", "file:///etc/passwd", "radio", "http://", "http://a b/", "http://x:y/"):
        with pytest.raises(Problem):
            address(wrong)


@pytest.mark.timeout(90)
def test_the_players_only_guard(studio, home, radio, monkeypatch):  # noqa: F811
    monkeypatch.setattr("clara_playout.engine.BACK", 3)
    e = studio()
    ids = files(e, home, [("one", "song", 60), ("two", "song", 60), ("help", "emergency", 30)])
    id = e.save_input(name="Programme", url=radio.url.replace("radio.mp3", "list.m3u"))
    i = e.routing.inputs[id]
    wait(lambda: i.state == "running" and i.level > -20, 15)
    e.set_watchdog(source=id, only=True, silence=2)
    e.add([ids["one"]])
    warm(e)
    with pytest.raises(Problem, match="only guard"):
        e.play()
    out = e.outputs[e.conf["outputs"][0]["id"]]
    wait(lambda: out.silent == 0 and out.wall)      # it goes through
    time.sleep(3)
    assert out.silent == 0 and not e.over and e.state()["guard"]["heard"] and all(x["state"] == "waiting" for x in e.state()["items"])
    # Silent: the playlist takes over, and gives way again.
    radio.loud = False
    wait(lambda: e.over and any(x["state"] == "playing" for x in e.state()["items"]), 15)
    assert e.state()["items"][0]["title"] == "one" and not e.emergency and e.state()["guard"]["over"]["name"] == "Programme"
    assert e.guarded(id, 1.0, 1.0) == 0 and e.mode == "auto"
    radio.loud = True
    wait(lambda: not e.over, 15)
    wait(lambda: not e.state()["items"], 10)
    assert e.guarded(id, 0.0, 1.0) == 1
    # Gone, with nothing in the playlist: the emergency music, until somebody gives it back.
    radio.gone = True
    wait(lambda: e.over and e.emergency, 20)
    assert e.state()["items"][0]["kind"] == "emergency"
    wait(lambda: e.monitor.about(id)["grade"] == "bad", 5)
    radio.gone = False
    e.give_back()
    assert not e.over and not e.emergency
    assert [x["then"] for x in e.state()["events"] if x["then"].startswith("Clara")][:2] == ["Clara Studio gave way", "Clara Studio took over"]
    e.remove_input(id)
    assert not e.conf["watchdog"]["source"] and not e.held


@pytest.mark.timeout(60)
def test_taking_over_when_the_players_are_free(studio, home, radio):  # noqa: F811
    e = studio()
    ids = files(e, home, [("one", "song", 60), ("help", "emergency", 30)])
    id = e.save_input(name="Programme", url=radio.url)
    wait(lambda: e.routing.inputs[id].level > -20, 15)
    e.set_watchdog(source=id, silence=2)
    e.add([ids["one"]])
    warm(e)
    e.play()                    # that is possible here
    radio.loud = False
    time.sleep(4)
    assert not e.over
    e.stop_item(e.items[0]["id"])
    wait(lambda: e.over and e.emergency, 10)
    with pytest.raises(Problem, match="hear itself"):
        e.save_output(name="Web", kind="icecast", url=radio.url, password="x")
    with pytest.raises(Problem):
        e.save_input(name="No", url="ftp://x/y")
    bad = e.save_input(name="Page", url=radio.url.replace("radio.mp3", "page"))
    wait(lambda: "page" in e.routing.inputs[bad].error, 10)


@pytest.mark.timeout(90)
def test_the_quality_of_our_own_stream(studio, home, radio, monkeypatch):  # noqa: F811
    monkeypatch.setattr("clara_playout.listen.WARN", 3)
    server, e = Fake(), studio()
    song = files(e, home, [("song", "song", 80)])["song"]
    id = e.save_output(name="Web", kind="icecast", url=f"http://127.0.0.1:{server.port}/live", listen=radio.url, password="secret", bitrate=128)
    e.add([song])
    warm(e)
    e.play()
    quality = lambda: e.state()["outputs"][1]["quality"] or {}  # noqa: E731
    wait(lambda: quality().get("grade") == "good", 30)
    wait(lambda: quality()["back"], 30)
    assert abs(quality()["kbps"] - 128) < 15 and abs(quality()["back"] - 128) < 25 and quality()["heard"]
    radio.loud = False          # on the internet it is silent, but not here
    wait(lambda: quality()["grade"] == "bad" and any(x["what"] == "Web cannot be heard" for x in e.state()["events"]), 20)
    radio.loud = True
    wait(lambda: any(x["what"] == "Web can be heard again" for x in e.state()["events"]), 20)
    e.save_output(id=id, check=False)
    wait(lambda: quality()["heard"] is None)
    assert e.outputs[id].state == "running"


def test_shoutcast(studio, home):  # noqa: F811
    import socket
    while True:
        a = socket.create_server(("127.0.0.1", 0))
        try:
            b = socket.create_server(("127.0.0.1", a.getsockname()[1] + 1))
            break
        except OSError:
            a.close()
    got = []

    def serve():
        c, _ = b.accept()
        got.append(c.recv(100))
        c.sendall(b"OK2\r\nicy-caps:11\r\n\r\n")
        while part := c.recv(65536):
            got.append(part)
    threading.Thread(target=serve, daemon=True).start()
    e = studio()
    id = e.save_output(name="Old", kind="icecast", server="shoutcast", url=f"http://127.0.0.1:{a.getsockname()[1]}", password="secret", check=False)
    wait(lambda: e.outputs[id].state == "running" and sum(map(len, got)) > 5000, 20)
    assert got[0] == b"secret\r\n" and b"icy-name:Old" in b"".join(got[1:4])
    assert np.any(np.frombuffer(b"".join(got)[-200:], np.uint8))
    a.close(), b.close()
