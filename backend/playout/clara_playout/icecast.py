"""Sends an encoded stream to an Icecast or SHOUTcast server."""
import base64
import socket
import ssl
import urllib.parse
import urllib.request

from .config import Problem

TYPES = {"mp3": "audio/mpeg", "aac": "audio/aac"}


def target(url: str, server: str = "icecast") -> tuple:
    """(tls, host, port, mount) of an address like http://server:8000/live"""
    parts = urllib.parse.urlsplit(str(url).strip())
    try:
        port = parts.port
    except ValueError:
        port = -1
    if parts.scheme not in ("http", "https") or not parts.hostname or port == -1 or (len(parts.path) < 2 and server != "shoutcast") or parts.username or any(c in url for c in "\r\n "):
        raise Problem("The address must look like http://server:8000" + ("" if server == "shoutcast" else "/live"))
    return parts.scheme == "https", parts.hostname, port or (443 if parts.scheme == "https" else 8000), parts.path


class Refused(RuntimeError):
    pass


class Icecast:
    def __init__(self, spec: dict):
        self.tls, self.host, self.port, self.mount = target(spec["url"], spec.get("server"))
        user = spec.get("user") or "source"
        self.login = "Basic " + base64.b64encode(f"{user}:{spec.get('password', '')}".encode()).decode()
        self.spec, self.socket = spec, None

    def _shoutcast(self):
        """The old way, that every SHOUTcast server knows: the password first, on the port after the one of the listeners."""
        self.close()
        s = self.socket = socket.create_connection((self.host, self.port + 1), timeout=8)
        s.sendall(f"{self.spec.get('password', '')}\r\n".encode("latin-1", "replace"))
        answer = s.recv(1024).decode("latin-1")
        if not answer.startswith("OK"):
            raise RuntimeError("The password of the stream is wrong" if "nvalid" in answer else "The server refuses this stream. Is something else already sending to it?")
        s.sendall(f"icy-name:{self._name()}\r\nicy-pub:0\r\nicy-br:{self.spec['bitrate']}\r\ncontent-type:{TYPES[self.spec['format']]}\r\n\r\n".encode("latin-1"))
        s.settimeout(10)

    def _name(self):
        return "".join(c for c in str(self.spec.get("name", "Clara Studio")) if c.isprintable()).encode("latin-1", "replace").decode("latin-1")

    def connect(self):
        if self.spec.get("server") == "shoutcast":
            return self._shoutcast()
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
        self.close()
        s = socket.create_connection((self.host, self.port), timeout=8)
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
        self.socket.sendall(data)

    def title(self, text: str):
        """What players show. Not important enough to stop for."""
        if self.spec.get("server") == "shoutcast":
            query = urllib.parse.urlencode({"pass": self.spec.get("password", ""), "mode": "updinfo", "song": text})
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
