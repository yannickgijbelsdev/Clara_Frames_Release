"""A stream to a server that behaves like Icecast, also when it drops the connection."""
import socket
import threading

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
            self.now = c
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
