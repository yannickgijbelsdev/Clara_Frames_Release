"""A stream to a server that behaves like Icecast, also when it drops the connection."""
import socket
import threading
import time

import pytest

from clara_playout.clock import RATE
from test_engine import files, home, studio, warm  # noqa: F401
from tools import wait


class Fake:
    def __init__(self):
        self.door = socket.create_server(("127.0.0.1", 0))
        self.port = self.door.getsockname()[1]
        self.heads, self.got, self.now = [], 0, None
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            try:
                c, _ = self.door.accept()
            except OSError:
                return
            threading.Thread(target=self._talk, args=(c,), daemon=True).start()

    def _talk(self, c):
        with c:
            head = b""
            while b"\r\n\r\n" not in head:
                part = c.recv(1000)
                if not part:
                    return
                head += part
            self.heads.append(head.decode("latin-1"))
            c.sendall(b"HTTP/1.0 200 OK\r\n\r\n")
            if head[:3] == b"GET":
                return
            self.now, self.began = c, time.monotonic()
            try:
                while part := c.recv(65536):
                    self.got += len(part)
            except OSError:
                pass


@pytest.mark.timeout(60)
def test_stream(studio, home):  # noqa: F811
    server = Fake()
    e = studio()
    song = files(e, home, [("song", "song", 60)])["song"]
    id = e.save_output(name="Web", kind="icecast", url=f"http://127.0.0.1:{server.port}/live", password="secret", bitrate=128, lead=1.5)
    e.add([song])
    warm(e)
    out = e.outputs[id]
    wait(lambda: out.state == "running")
    assert e.state()["outputs"][1]["has_password"] and "secret" not in str(e.state())
    e.play()
    wait(lambda: server.got > 20000)
    assert any("Authorization: Basic " in h and "/live" in h for h in server.heads)
    first = server.got
    server.now.shutdown(socket.SHUT_RDWR)
    wait(lambda: any(x["what"] == "Web dropped" for x in e.state()["events"]), 20)
    wait(lambda: out.state == "running" and server.got > first + 20000, 30)
    assert e.state()["items"][0]["state"] == "playing" and out.head.next > RATE
    server.door.close()


@pytest.mark.timeout(90)
def test_listeners_stay_as_far_behind_after_a_restart(studio, home):  # noqa: F811
    """A stream has no hole after Clara Studio was away: else the sound comes that much earlier from then on."""
    server = Fake()
    e = studio()
    song = files(e, home, [("song", "song", 80)])["song"]
    id = e.save_output(name="Web", kind="icecast", url=f"http://127.0.0.1:{server.port}/live", password="secret", bitrate=128, lead=4)
    e.add([song])
    warm(e)
    e.play()

    def ahead():
        """How many seconds of sound the server got more than the time that went by."""
        return server.got / 16000 - time.monotonic()
    wait(lambda: e.outputs[id].state == "running")
    time.sleep(2.5)
    first = ahead()

    e.stop()        # shorter than listeners are behind: they get all of it
    time.sleep(1.5)
    e = studio()
    wait(lambda: e.outputs[id].state == "running")
    time.sleep(1)
    assert abs(ahead() - first) < 0.3
    assert e.state()["items"][0]["state"] == "playing" and not e.emergency

    server.now.shutdown(socket.SHUT_RDWR)       # and when only the connection was gone
    wait(lambda: e.outputs[id].drops == 1)
    wait(lambda: e.outputs[id].state == "running")
    time.sleep(1)
    assert abs(ahead() - first) < 0.3

    e.stop()        # longer: as much as listeners are behind, not more
    time.sleep(6)
    before = server.got
    e = studio()
    wait(lambda: e.outputs[id].state == "running")
    time.sleep(1)
    assert abs((server.got - before) / 16000 - (time.monotonic() - server.began) - 4) < 0.6
    server.door.close()


def test_a_jam_does_not_make_listeners_later():
    """What waited longer than listeners are behind is left out."""
    from clara_playout.outputs import OLD, _Sender
    got = []

    class Jam:
        def send(self, data):
            got.append((float(data), time.monotonic()))
            if len(got) == 1:
                time.sleep(4)

        def close(self):
            pass
    sender = _Sender(Jam(), lambda: 1.0)
    end = time.monotonic() + 5
    while (now := time.monotonic()) < end:
        sender.queue.put((str(now).encode(), now))
        time.sleep(0.05)
    wait(lambda: sender.queue.empty())
    sender.close()
    ages = [sent - made for made, sent in got[1:]]
    assert 0.9 + OLD < max(ages) < 1.1 + OLD and ages[-1] < 0.2
