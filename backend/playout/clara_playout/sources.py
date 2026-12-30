"""Everything that Clara Frames Studio on this computer can show: cameras, NDI, SDI, streams, overlays, its own programme, and what
its other computers share. A Live item can take one of them, with its sound. The pictures go straight to the program that makes
the picture (picture.py), only the sound comes here.

Clara Frames Studio is another program. When it is closed or stands still, this one only misses a source."""
import json
import logging
import threading
import time

from clara_studio import link

from . import config
from .config import Problem
from .routing import Input

log = logging.getLogger("playout")

LOOK = 2.0          # seconds between two looks at what there is
SOON = 3            # so many items ahead the sound is opened
NOTHING = 3         # seconds without a word


def clean(source: dict) -> dict:
    """A source as the page gives it."""
    try:
        out = {k: str(source.get(k) or "")[:500] for k in ("id", "computer", "name", "kind")} | {k: bool(source.get(k)) for k in ("sound", "picture")}
    except AttributeError:
        out = {"id": ""}
    if not out["id"]:
        raise Problem("Choose a source")
    return out


def key_of(source: dict) -> str:
    return f"{source['computer']}|{source['id']}"


def want(source: dict, **more) -> dict:
    return {"want": "feed", "source": source["id"], "computer": source["computer"], "who": config.EDITION, **more}


class SourceSound(Input):
    """The sound of one source, on the clock of the computer like every other input."""
    AGAIN = 0.5

    def __init__(self, source, on_change):
        super().__init__({"id": key_of(source), "name": source["name"], "source": source, "on": True, "when": "live"}, on_change)
        self.wanted_at = time.monotonic()

    def _run(self):
        try:
            line = link.call(want(self.spec["source"], video=False), NOTHING)
        except OSError:
            raise RuntimeError(link.NOT_THERE) from None
        try:
            last = time.monotonic()
            while not self._stop.is_set():
                if time.monotonic() - last > NOTHING:
                    self._set("retrying", self.error or "No sound comes in")
                try:
                    found = line.read()
                except OSError:
                    found = None
                if not found:
                    raise RuntimeError("Clara Frames Studio stopped")
                kind, at, _, data = found
                if kind == link.SOUND:
                    self.give(at, data)
                    self._set("running")
                    last = time.monotonic()
                elif kind == link.TELL and (error := json.loads(data).get("error")):
                    self._set("retrying", error)
        finally:
            line.close()


class Sources:
    def __init__(self, engine):
        self.engine = engine
        self.rows, self.there = [], False
        self.sounds = {}        # key -> SourceSound
        self._stop = threading.Event()

    def start(self):
        threading.Thread(target=self._loop, name="sources", daemon=True).start()

    def stop(self):
        self._stop.set()
        for s in list(self.sounds.values()):
            s._stop.set()

    def _loop(self):
        looked = 0.0
        while not self._stop.wait(0.2):
            try:
                if not self.engine.conf["video"]:
                    self._none()
                    continue
                if time.monotonic() - looked > LOOK:
                    looked = time.monotonic()
                    self._look()
                self._open()
            except Exception:  # noqa: BLE001 - the sound goes on
                log.exception("The sources of Clara Frames Studio")

    def _look(self):
        try:
            found = ([s for s in link.sources(config.EDITION)], True)
        except (OSError, ValueError):
            found = ([], False)
        if found != (self.rows, self.there):
            self.rows, self.there = found
            self.engine.on_change()

    def _none(self):
        self.rows, self.there = [], False
        for key in list(self.sounds):
            self.sounds.pop(key).stop()

    def _open(self):
        """The sound of what is on air or almost."""
        now = time.monotonic()
        with self.engine.lock:
            soon = [i["source"] for n, i in enumerate(self.engine.items) if i.get("source") and i["source"]["sound"] and (n < SOON or i.get("started") is not None)]
        for source in soon:
            key = key_of(source)
            if key not in self.sounds:
                self.sounds[key] = SourceSound(source, self.engine.on_input)
                self.sounds[key].start()
            self.sounds[key].wanted_at = now
        for key in [k for k, s in self.sounds.items() if now - s.wanted_at > 5]:
            self.sounds.pop(key).stop()

    def trouble(self, source: dict) -> str:
        """What the playlist shows about a source that does not work."""
        if not self.engine.conf["video"]:
            return "Video is off in the settings"
        if not self.there:
            return link.NOT_THERE
        found = self.sounds.get(key_of(source)) if source["sound"] else None
        if found and found.state == "retrying":
            return found.error
        return "" if any(key_of(r) == key_of(source) for r in self.rows) else "This source is not there"

    def state(self) -> dict:
        return {"there": self.there, "rows": self.rows}
