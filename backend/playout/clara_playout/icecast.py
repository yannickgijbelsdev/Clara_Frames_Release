"""Sends an encoded stream to an Icecast or SHOUTcast server."""
import base64
import socket
import ssl
import struct
import urllib.parse
import urllib.request

from .config import Problem

TYPES = {"mp3": "audio/mpeg", "aac": "audio/aac"}
SHOUTCAST = ("shoutcast", "shoutcast2")      # the old way and version 2, in the settings
STREAMS = 1000                               # numbers (SID) of streams on one server


def target(url: str, server: str = "icecast") -> tuple:
    """(tls, host, port, mount) of an address like http://server:8000/live"""
    shout, url = server in SHOUTCAST, str(url).strip()
    if shout:       # it knows no https, whatever somebody pastes
        url = "http://" + url.split("://", 1)[-1]
    parts = urllib.parse.urlsplit(url)
    try:
        port = parts.port
    except ValueError:
        port = -1
    if parts.scheme not in ("http", "https") or not parts.hostname or port == -1 or (len(parts.path) < 2 and not shout) or parts.username or any(c in url for c in "\r\n "):
        raise Problem("Write the server and its port, like stream.example.com:8000" if shout else "The address must look like http://server:8000/live")
    return parts.scheme == "https", parts.hostname, port or (443 if parts.scheme == "https" else 8000), parts.path


class Refused(RuntimeError):
    pass


def scramble(text: str, key: bytes) -> str:
    """XTEA, how SHOUTcast 2 wants a password. The key comes from the server, so this keeps nothing secret."""
    data, key = text.encode(), struct.unpack(">4I", key[:16].ljust(16, b"\0"))
    data = data.ljust(-(-len(data) // 8) * 8, b"\0")
    out = []
    for a, b in struct.iter_unpack(">2I", data):
        total = 0
        for _ in range(32):
            a = (a + (((b << 4 ^ b >> 5) + b) ^ (total + key[total & 3]))) & 0xFFFFFFFF
            total = (total + 0x9E3779B9) & 0xFFFFFFFF
            b = (b + (((a << 4 ^ a >> 5) + a) ^ (total + key[total >> 11 & 3]))) & 0xFFFFFFFF
        out.append(f"{a:08x}{b:08x}")
    return "".join(out)


class Icecast:
    def __init__(self, spec: dict):
        self.tls, self.host, self.port, self.mount = target(spec["url"], spec.get("server"))
        user = spec.get("user") or "source"
        self.login = "Basic " + base64.b64encode(f"{user}:{spec.get('password', '')}".encode()).decode()
        self.spec, self.socket = spec, None
        self.sid = int(spec.get("sid") or 1)

    def _open(self, port):
        self.close()
        try:
            self.socket = socket.create_connection((self.host, port), timeout=8)
        except PermissionError:     # an address that may not be opened from here
            raise
        except socket.gaierror:
            raise RuntimeError(f"There is no server with the name {self.host}") from None
        except OSError:
            raise RuntimeError(f"{self.host} does not answer on port {port}") from None
        return self.socket

    def _shoutcast(self):
        """The old way, that every SHOUTcast server knows: the password first, on the port after the one of the listeners."""
        s = self._open(self.port + 1)
        s.sendall(f"{self.spec.get('password', '')}{f':#{self.sid}' if self.sid > 1 else ''}\r\n".encode("latin-1", "replace"))
        answer = s.recv(1024).decode("latin-1")
        if not answer.startswith("OK"):
            raise RuntimeError("The password of the stream is wrong" if "nvalid" in answer else "The server refuses this stream. Is something else already sending to it?")
        s.sendall(f"icy-name:{self._name()}\r\nicy-pub:0\r\nicy-br:{self.spec['bitrate']}\r\ncontent-type:{TYPES[self.spec['format']]}\r\n\r\n".encode("latin-1"))
        s.settimeout(10)

    # -- SHOUTcast 2 (Ultravox 2.1): everything goes in messages, on the same port as the listeners
    def _message(self, kind: int, data: bytes):
        self.socket.sendall(struct.pack(">BBHH", 0x5A, 0, kind, len(data)) + data + b"\0")

    def _exactly(self, count: int) -> bytes:
        data = b""
        while len(data) < count:
            part = self.socket.recv(count - len(data))
            if not part:
                raise RuntimeError("The server closed the connection. Is it a SHOUTcast 2 server, and is this its port?")
            data += part
        return data

    def _tell(self, kind: int, text: str) -> str:
        self._message(kind, text.encode() + b"\0" if text else b"")
        head = self._exactly(6)
        if head[0] != 0x5A:
            raise RuntimeError("This is not a SHOUTcast 2 server. Try SHOUTcast 1")
        answer = self._exactly(int.from_bytes(head[4:6], "big") + 1).split(b"\0")[0].decode("utf-8", "replace")
        if not answer.startswith("ACK"):
            raise Refused(answer)
        return answer[4:]

    def _shoutcast2(self):
        s = self._open(self.port)
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        user = self.spec.get("user") or ""
        user = "" if user == "source" else user      # only a DJ has a name
        rate = int(self.spec["bitrate"]) * 1000
        try:
            key = self._tell(0x1009, "2.1").encode()
            self._tell(0x1001, f"2.1:{self.sid}:{scramble(user, key)}:{scramble(self.spec.get('password', ''), key)}")
            for kind, text in ((0x1040, "audio/mpeg" if self.spec["format"] == "mp3" else "audio/aacp"), (0x1002, f"{rate}:{rate}"), (0x1003, "2048:256"), (0x1008, "16377:4096"),
                               (0x1100, self._name()), (0x1103, "0"), (0x1004, "")):
                self._tell(kind, text)
        except Refused as e:
            what = str(e).lower()
            if "in use" in what or "already" in what:
                raise RuntimeError(f"Something else already sends to stream {self.sid}") from None
            if "deny" in what or "auth" in what or "password" in what:
                raise RuntimeError(f"The server refuses this. Is the password right, and the stream number (SID {self.sid})?") from None
            raise RuntimeError(f"The server refuses this stream: {str(e).removeprefix('NAK:')[:80] or 'no reason given'}") from None
        s.settimeout(10)

    def _name(self):
        return "".join(c for c in str(self.spec.get("name", "Clara Studio")) if c.isprintable()).encode("latin-1", "replace").decode("latin-1")

    def connect(self):
        if self.spec.get("server") == "shoutcast":
            return self._shoutcast()
        if self.spec.get("server") == "shoutcast2":
            return self._shoutcast2()
        try:
            self._ask(f"PUT {self.mount} HTTP/1.1", "Expect: 100-continue\r\n")
        except Refused as e:
            if not str(e).startswith("4") or str(e)[:3] in ("401", "403"):
                raise RuntimeError(self._reason(e)) from None
            try:    # servers from before 2.4
                self._ask(f"SOURCE {self.mount} HTTP/1.0", "")
            except Refused as again:
                raise RuntimeError(self._reason(again)) from None

    @staticmethod
    def _reason(e):
        code = str(e)[:3]
        return {"401": "The user name or password of the stream is wrong", "403": "The server refuses this stream. Is something else already sending to it?"}.get(
            code, f"The server refuses this stream ({code or 'no answer'})")

    def _ask(self, line, more):
        s = self._open(self.port)
        if self.tls:
            s = ssl.create_default_context().wrap_socket(s, server_hostname=self.host)
        self.socket = s
        s.sendall((f"{line}\r\nHost: {self.host}:{self.port}\r\nAuthorization: {self.login}\r\nUser-Agent: Clara Studio\r\n"
                   f"Content-Type: {TYPES[self.spec['format']]}\r\nIce-Name: {self._name()}\r\nIce-Public: 0\r\n"
                   f"Ice-Bitrate: {self.spec['bitrate']}\r\n{more}\r\n").encode("latin-1"))
        answer = s.recv(1024).decode("latin-1")
        code = (answer.split(" ", 2) + ["", ""])[1]
        if code not in ("100", "200"):
            raise Refused(code)
        s.settimeout(10)

    def send(self, data: bytes):
        if self.spec.get("server") == "shoutcast2":
            kind = 0x7000 if self.spec["format"] == "mp3" else 0x8003
            for at in range(0, len(data), 4096):
                self._message(kind, data[at:at + 4096])
        else:
            self.socket.sendall(data)

    def title(self, text: str):
        """What players show. Not important enough to stop for."""
        if self.spec.get("server") in SHOUTCAST:
            query = urllib.parse.urlencode({"sid": self.sid, "pass": self.spec.get("password", ""), "mode": "updinfo", "song": text})
            with urllib.request.urlopen(urllib.request.Request(f"http://{self.host}:{self.port}/admin.cgi?{query}", headers={"User-Agent": "Mozilla/5.0"}), timeout=5):
                return
        query = urllib.parse.urlencode({"mount": self.mount, "mode": "updinfo", "charset": "UTF-8", "song": text})
        request = urllib.request.Request(f"http{'s' if self.tls else ''}://{self.host}:{self.port}/admin/metadata?{query}",
                                         headers={"Authorization": self.login, "User-Agent": "Clara Studio"})
        with urllib.request.urlopen(request, timeout=5):
            pass

    def close(self):
        if self.socket:
            try:
                self.socket.close()
            except OSError:
                pass
            self.socket = None
