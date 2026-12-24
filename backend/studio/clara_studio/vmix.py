"""vMix on this computer or on the network: notices who cuts there, hears who is speaking, and cuts by itself.

Uses the TCP API of vMix (https://www.vmix.com/help26/TCPAPI.html). vMix does not tell its sound levels by
itself, so its whole state is asked ten times a second over one connection."""
import logging
import math
import re
import socket
import threading
import time
import xml.etree.ElementTree as ElementTree

from .autocut import Director

log = logging.getLogger("studio")

PORT = 8099
LOOK = 0.1              # seconds between two looks
RETRY = 5
LONGEST = 16 * 1024 * 1024
FADE_MS = 1000
HOST = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?")


def decibels(amplitude: str) -> float:
    """vMix gives 0 to 1. On some computers with a comma."""
    try:
        value = float((amplitude or "0").replace(",", "."))
    except ValueError:
        return -90
    return max(-90.0, round(20 * math.log10(value), 1)) if value > 0 else -90


def read(xml: bytes) -> dict:
    """What matters in the state of vMix. An input is known by its key, because its number can change."""
    root = ElementTree.fromstring(xml)
    if root.tag != "vmix":
        raise ValueError("this is not vMix")
    numbers, inputs, levels = {}, [], {}
    for i in root.iterfind("inputs/input"):
        key = i.get("key")
        if not key:
            continue
        numbers[i.get("number")] = key
        sound = i.get("meterF1") is not None
        inputs.append({"id": key, "name": i.get("title") or f"Input {i.get('number')}", "number": i.get("number"),
                       "sound": sound, "picture": i.get("type") not in ("Audio", "AudioFile")})
        if sound and i.get("muted") != "True":
            levels[key] = max(decibels(i.get("meterF1")), decibels(i.get("meterF2")))
    return {"version": root.findtext("version", ""), "inputs": inputs, "levels": levels,
            "live": numbers.get(root.findtext("active", "")), "black": root.findtext("fadeToBlack") == "True"}


class Vmix:
    def __init__(self, engine):
        self.engine = engine
        self.auto = False           # off after a start: somebody has to choose it
        self.director = Director()
        self.seen = None            # the last look, None without a connection
        self._socket = self._file = None
        self._own = None            # the cut that was asked here: (key, until)
        self._cut_at = 0
        self._stopped, self._again = threading.Event(), threading.Event()

    @property
    def conf(self) -> dict:
        return self.engine.conf["vmix"]

    def start(self):
        threading.Thread(target=self._loop, name="vMix", daemon=True).start()

    def stop(self):
        self._stopped.set()
        self._again.set()

    def reconnect(self):
        """After a change of the address."""
        self._again.set()

    # -- the connection
    def _loop(self):
        while not self._stopped.is_set():
            self._again.clear()
            try:
                self._connect()
                while not self._again.wait(LOOK):
                    self.look(self._ask(), time.monotonic())
            except (OSError, ValueError, ElementTree.ParseError) as e:
                if self.seen:
                    log.warning("vMix: %s", e)
            except Exception:  # noqa: BLE001 - the broadcast goes on
                log.exception("vMix")
            finally:
                self._close()
            self._again.wait(RETRY)

    def _connect(self):
        self._socket = socket.create_connection((self.conf["host"], PORT), timeout=3)
        self._socket.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self._file = self._socket.makefile("rb")

    def _close(self):
        if self.seen:
            self.engine.vmix_levels = {}
        self.seen = self._own = None
        for thing in (self._file, self._socket):
            if thing:
                thing.close()
        self._socket = self._file = None

    def _ask(self) -> dict:
        self._socket.sendall(b"XML\r\n")
        while True:
            line = self._file.readline(4096)
            if not line:
                raise OSError("the connection was closed")
            word, _, rest = line.decode("utf-8", "replace").strip().partition(" ")
            if word == "XML":
                size = int(rest.split(" ")[0])
                if not 0 < size <= LONGEST:
                    raise ValueError("an answer that is too long")
                data = self._file.read(size)
                if len(data) < size:
                    raise OSError("the connection was closed")
                return read(data)
            if word == "FUNCTION" and rest.startswith("ER"):
                log.warning("vMix refused a cut: %s", rest)

    # -- who cuts
    def look(self, seen: dict, now: float):
        before, self.seen = self.seen, seen
        self.engine.vmix_levels = seen["levels"]
        if self._own and now > self._own[1]:
            self._own = None
        if before:
            cut = seen["live"] and before["live"] and seen["live"] != before["live"]
            mine = cut and self._own and self._own[0] == seen["live"]
            if cut:
                self._cut_at, self._own = now, None
            if (cut and not mine) or (seen["black"] and not before["black"]):
                self.engine.manual_cut()
        if self.auto:
            self._auto_step(now)

    def _auto_step(self, now):
        conf, seen = self.conf, self.seen
        here = {i["id"] for i in seen["inputs"]}
        links = {s: c for s, c in conf["links"].items() if c in here}
        levels = {s: db for s, db in seen["levels"].items() if s in links}
        target = self.director.look(now, levels, links, conf["wide"] if conf["wide"] in here else "", seen["live"], conf["threshold"])
        if (not target or target == seen["live"] or seen["black"] or self._own or self.engine.hands_on
                or now - self._cut_at < conf["min_shot"]):
            return
        self._own = (target, now + 2 + FADE_MS / 1000)
        self._send(f"Fade Input={target}&Duration={FADE_MS}" if conf["fade"] else f"CutDirect Input={target}")

    def _send(self, function: str):
        self._socket.sendall(f"FUNCTION {function}\r\n".encode())

    def state(self) -> dict:
        seen, conf = self.seen, self.conf
        return {**conf, "connected": bool(seen), "on": self.auto, "live": seen and seen["live"],
                "inputs": seen["inputs"] if seen else [],
                "speaking": list(self.director.speaking) if self.auto and seen else []}
