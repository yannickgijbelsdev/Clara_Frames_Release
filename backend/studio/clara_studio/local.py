"""The other Clara programs on this computer, see link.py.

Clara Studio can use every source of this program: cameras, capture cards, NDI, SDI, streams, overlays, the programme itself, and
what other computers share. And its own picture and sound are a source here (a `Guest`). Every connection has its own thread, so
one that is slow or gone never holds up the broadcast."""
import json
import logging
import socket
import threading
import time
from collections import deque

import numpy as np

from .gst import Gst
from .link import HELLO, PICTURE, PORT, SOUND, TELL, Line, line_up
from .problem import Problem
from .runner import CLOCK
from .sharing import Tapped

log = logging.getLogger("studio")

PROGRAM = "program"
WAITING = 3             # pictures that may wait for a slow program
AGAIN = 0.5             # an overlay that does not change is sent again after so many seconds
TELLS = 0.5


def monotonic_shift() -> float:
    """What to add to a time of GStreamer to get the clock that all programs share. Both never jump."""
    return time.monotonic() - CLOCK.get_time() / Gst.SECOND


def flat(data: bytes, width: int, height: int) -> bytes:
    """An I420 picture from A420: what is see-through becomes black."""
    size = width * height
    half = size // 4
    alpha = np.frombuffer(data, np.uint8, size, size + 2 * half)
    if alpha.min() == 255:
        return data[:size + 2 * half]
    y = np.frombuffer(data, np.uint8, size).astype(np.uint16)
    a = alpha.astype(np.uint16)
    out = [(16 * 255 + (np.maximum(y, 16) - 16) * a) // 255]
    small = a.reshape(height, width)[::2, ::2].ravel().astype(np.int32)
    for n in (0, 1):
        c = np.frombuffer(data, np.uint8, half, size + n * half).astype(np.int32)
        out.append(128 + (c - 128) * small // 255)
    return b"".join(x.astype(np.uint8).tobytes() for x in out)


def plain(sample):
    """(size, picture) of a sample of a source or of the programme."""
    caps = sample.get_caps().get_structure(0)
    width, height = caps.get_value("width"), caps.get_value("height")
    buffer = sample.get_buffer()
    data = buffer.extract_dup(0, buffer.get_size())
    solid = width * height * 3 // 2
    return (width, height), flat(data, width, height) if caps.get_value("format") == "A420" else data[:solid]


class Programme:
    """The broadcast itself, as if it is a source."""
    kind, state, spec = PROGRAM, "running", {}

    def __init__(self):
        self.taps = ()

    @staticmethod
    def status():
        return {"state": "running", "error": ""}


class Feed(Tapped):
    """One source on its way to another program here."""
    def __init__(self, sharing, want: dict, entry: dict):
        super().__init__(sharing, want["source"], entry, str(want.get("computer") or ""))
        self.video, self.audio, self.who = want.get("video", True), want.get("audio", True), str(want.get("who") or "")
        self._shift = monotonic_shift()
        self._pictures, self._sounds = deque(maxlen=WAITING), deque(maxlen=200)
        self._came = threading.Event()

    def _tap(self, is_video, sample, made):
        if not (self.video if is_video else self.audio):
            return
        at = (sample.get_buffer().pts + made) / Gst.SECOND + self._shift
        (self._pictures if is_video else self._sounds).append((at, sample))
        self._came.set()

    def trouble_now(self) -> str:
        if self.who and self.id == PROGRAM and any(s["kind"] == "clara" and str(s.get("device")).startswith(self.who + ":") for s in list(self.engine.conf["inputs"])):
            return "This would go round: Clara Studio is in this programme"
        if self.trouble or not self.source:
            return self.trouble or "Not connected"
        return self.source.status()["error"][:300] if self.kind != "url" else ("" if self.source.state == "running" else "This stream does not answer")

    def send_to(self, line: Line):
        """Until the other program is gone."""
        told = shown = 0.0
        still = None
        while not self.sharing.stopped.is_set():
            self._came.wait(0.1)
            self._came.clear()
            now = time.monotonic()
            trouble = self.trouble_now() if now - told > TELLS else ""
            if now - told > TELLS:
                told = now
                line.tell({"error": trouble})
                self.blocked = trouble.startswith("This would go round")
            if self.blocked:
                self._pictures.clear(), self._sounds.clear()
                continue
            while self._sounds:
                at, sample = self._sounds.popleft()
                buffer = sample.get_buffer()
                line.send(SOUND, buffer.extract_dup(0, buffer.get_size()), at)
            if self._pictures:
                at, sample = self._pictures.popleft()
                size, picture = plain(sample)
                line.send(PICTURE, picture, at, size)
                shown, still = now, (size, picture) if self.kind == "overlay" else None
                if self._pictures:
                    self._came.set()
            elif self.kind == "overlay" and self.video and now - shown > AGAIN:      # it only sends what changes
                last = getattr(self.source, "last", None)
                still = still or (last and plain(last))
                if still:
                    line.send(PICTURE, still[1], now, still[0])
                    shown = now

    blocked = True      # until it is known that it does not go round


class Guest:
    """The picture and sound of another program on this computer. It only sends when somebody looks."""
    def __init__(self, id: str, name: str, line: Line):
        self.id, self.name, self.line = id, name, line
        self.takers = ()        # functions that get (kind, at, size, data)
        self._shift = monotonic_shift()
        self.open = True

    def take(self, taker):
        self.takers = (*self.takers, taker)
        self._tell()

    def leave(self, taker):
        self.takers = tuple(t for t in self.takers if t != taker)
        self._tell()

    def _tell(self):
        try:
            self.line.tell({"wanted": bool(self.takers)})
        except OSError:
            pass

    def read(self):
        self._tell()
        while found := self.line.read():
            if found[0] == TELL:        # it is still there, and so are we
                self._tell()
                continue
            for taker in self.takers:
                taker(*found)


class Local:
    def __init__(self, engine):
        self.engine = engine
        self.guests = {}        # id -> Guest
        self._stopped, self._thread = threading.Event(), None

    # -- life
    def start(self):
        self._thread = threading.Thread(target=self._listen, name="other programs", daemon=True)
        self._thread.start()

    def stop(self):
        self._stopped.set()
        for guest in list(self.guests.values()):
            guest.line.close()
        if self._thread:
            self._thread.join(2)

    def _listen(self):
        while not self._stopped.is_set():
            try:
                door = socket.create_server(("127.0.0.1", PORT))
                log.info("Other Clara programs can connect")
                door.settimeout(0.5)
                while not self._stopped.is_set():
                    try:
                        sock, _ = door.accept()
                    except TimeoutError:
                        continue
                    threading.Thread(target=self._serve, args=(sock,), daemon=True).start()
                door.close()
            except OSError as e:
                log.debug("The place for other programs is taken: %s", e)
                self._stopped.wait(5)

    def _serve(self, sock):
        line = None
        try:
            sock.settimeout(5)
            line_up(sock)
            line = Line(sock)
            hello = line._in.readline(8192)
            if not hello.startswith(HELLO):
                return
            want = json.loads(hello[len(HELLO):])
            if want.get("want") == "sources":
                line.tell({"sources": self.offered(str(want.get("who") or ""))})
            elif want.get("want") == "feed":
                self._feed(line, want)
            elif want.get("give") == "programme":
                self._guest(line, want)
        except (OSError, ValueError, KeyError, TypeError) as e:
            log.debug("Another program is gone: %r", e)
        finally:
            if line:
                line.close()
            else:
                sock.close()

    # -- what is here for them
    def offered(self, who: str = "") -> list:
        engine = self.engine
        out = [{"id": PROGRAM, "name": "The programme", "kind": PROGRAM, "computer": "", "sound": True, "picture": True}]

        def add(entry, computer=""):
            kind = entry["kind"]
            if not (who and str(entry["id"]).startswith(f"clara:{who}:")):      # its own picture
                out.append({"id": entry["id"], "name": entry["name"], "kind": kind, "computer": computer, "sound": kind not in ("camera", "overlay"), "picture": kind != "audio"})
        for entry in engine.sharing.entries().values():
            add(entry)
        for spec in list(engine.conf["overlays"]):
            add({"id": f"overlay:{spec['id']}", "name": spec["name"], "kind": "overlay"})
        for other in engine.sharing.others:
            for entry in other["sources"] or []:
                add(entry, other["computer"])
        return out

    def _entry(self, source: str, computer: str) -> dict:
        if source == PROGRAM and not computer:
            return {"id": source, "name": "The programme", "kind": PROGRAM}
        if source.startswith("overlay:") and not computer:
            spec = next((s for s in list(self.engine.conf["overlays"]) if f"overlay:{s['id']}" == source), None)
            return spec and {"id": source, "name": spec["name"], "kind": "overlay"}
        if computer:
            return self.engine.sharing.remote(computer, source)
        return self.engine.sharing.entries().get(source)

    def _feed(self, line, want):
        entry = None
        while not entry and not self._stopped.is_set():     # a camera that is plugged in later, or a computer that is switched on later
            try:
                entry = self._entry(str(want["source"]), str(want.get("computer") or ""))
            except Problem:
                entry = None
            if not entry:
                line.tell({"error": "This source is not there"})
                self._stopped.wait(1)
        if not entry:
            return
        feed = Feed(self.engine.sharing, want, entry)
        self.engine.sharing.add_feed(feed)
        try:
            feed.send_to(line)
        finally:
            self.engine.sharing.remove_feed(feed)

    # -- their programme
    def _guest(self, line, want):
        guest = Guest(str(want["id"])[:100], str(want["name"])[:100], line)
        old, self.guests[guest.id] = self.guests.get(guest.id), guest
        if old:
            old.open = False
            old.line.close()
        self.engine.on_change()
        try:
            guest.read()
        finally:
            guest.open = False
            if self.guests.get(guest.id) is guest:
                del self.guests[guest.id]
            self.engine.on_change()

    def devices(self) -> list:
        return [{"id": f"clara:{g.id}", "kind": "clara", "name": g.name, "device": g.id} for g in list(self.guests.values())]
