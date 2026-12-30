"""Pictures and sound between the Clara programs on one computer, as they are: nothing is compressed and nothing leaves the computer.

Clara Frames Studio listens (local.py), Clara Studio calls. Only the standard library: Clara Studio gets this file too.
A line of JSON says what somebody wants, after that come messages. All times are seconds of the clock of the computer
(monotonic), which is the same for every program."""
import json
import os
import socket
import struct
import threading

PORT = int(os.environ.get("CLARA_LINK_PORT") or 47801)
HEAD = struct.Struct("<cdHHI")      # what it is, when it is seen or heard, the size of a picture, how many bytes
TELL, PICTURE, SOUND = b"J", b"V", b"A"     # a picture is I420, sound is 48000 times two floats a second
HELLO = b"CLARA1 "          # a web page can't begin like this, so it never gets a picture
MOST = 1 << 26
NOT_THERE = "Clara Frames Studio is not open"


def line_up(sock):
    sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    for way in (socket.SO_SNDBUF, socket.SO_RCVBUF):
        sock.setsockopt(socket.SOL_SOCKET, way, 1 << 20)


class Line:
    """One connection. One thread reads, any thread can write. Whoever is still there says something at least every second."""
    def __init__(self, sock):
        self.sock, self._in = sock, sock.makefile("rb", 1 << 20)
        self._writing = threading.Lock()

    def tell(self, what: dict):
        self.send(TELL, json.dumps(what).encode())

    def send(self, kind: bytes, data, at: float = 0.0, size=(0, 0)):
        with self._writing:
            self.sock.sendall(HEAD.pack(kind, at, *size, len(data)))
            self.sock.sendall(data)

    def read(self):
        """(kind, at, size, data), or None when the other side is gone."""
        head = self._in.read(HEAD.size)
        if len(head) < HEAD.size:
            return None
        kind, at, width, height, count = HEAD.unpack(head)
        if count > MOST:
            raise OSError("This is not a Clara program")
        data = self._in.read(count)
        return (kind, at, (width, height), data) if len(data) == count else None

    def told(self):
        """The next message, when it can only be text."""
        found = self.read()
        return json.loads(found[3]) if found and found[0] == TELL else None

    def close(self):
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self._in.close()
        self.sock.close()


def call(want: dict, timeout: float = 5) -> Line:
    """Asks Clara Frames Studio on this computer for something. OSError when it is not open."""
    sock = socket.create_connection(("127.0.0.1", PORT), 1)
    sock.settimeout(timeout)
    line_up(sock)
    sock.sendall(HELLO + json.dumps(want).encode() + b"\n")
    return Line(sock)


def sources(who: str = "") -> list:
    """Everything that Clara Frames Studio can show or let hear, also from its other computers. `who` asks: its own picture is left out."""
    line = call({"want": "sources", "who": who})
    try:
        return (line.told() or {}).get("sources", [])
    finally:
        line.close()
