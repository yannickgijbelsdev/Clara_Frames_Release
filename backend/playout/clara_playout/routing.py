"""Which sound goes where. Sources: the playlist, the carts, inputs (a microphone, a line of the mixer) and virtual outputs.
Destinations: the real outputs and the virtual ones, so a virtual output is both. A sound never goes round."""
import logging
import threading
import time
import uuid

import numpy as np
from clara_studio.gst import Gst

from . import config
from .clock import RATE
from .config import Problem
from .plan import db

log = logging.getLogger("playout")

PLAYLIST, CARTS = "playlist", "carts"
PLAYERS = {x: f"player-{x.lower()}" for x in "ABCD"}       # one player alone, for a fader of its own on a mixing console
OWN = [{"id": PLAYLIST, "level": 0}, {"id": CARTS, "level": 0}]     # what a new output gets
KEEP = 4 * RATE         # sound of an input that is remembered
HEARD = 10 ** (-50 / 20)        # louder than the noise of a line on which nothing plays


class Input:
    """Records all the time, so it is there at once when it opens. Kept by the clock of the computer."""
    AGAIN = 2       # seconds after a mistake

    def __init__(self, spec: dict, on_change=lambda: None):
        self.spec, self.on_change = spec, on_change
        self.state, self.error = "starting", ""
        self.level = -90.0
        self._ring = np.zeros((KEEP, 2), np.float32)
        self._end, self._drift = None, 0.0
        self.heard = self.loud = time.monotonic()       # when there was sound for the last time, and since when it goes on
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name=f"input {spec['name']}", daemon=True)

    def start(self):
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread.is_alive():
            self._thread.join(5)

    def _set(self, state, error=""):
        if (state, error) != (self.state, self.error):
            self.state, self.error = state, error
            self.on_change()

    def _loop(self):
        while not self._stop.is_set():
            try:
                self._run()
            except Exception as e:  # noqa: BLE001 - it is tried again
                log.info("%s: %r", self.spec["name"], e)
                self._set("retrying", str(e) or type(e).__name__)
            self._end, self.level = None, -90.0
            self._stop.wait(self.AGAIN)

    def _run(self):
        from .devices import element
        pipeline = Gst.Pipeline.new(None)
        source = element(self.spec["device"], "Source")
        rest = Gst.parse_bin_from_description(f"queue ! audioconvert ! audioresample ! audio/x-raw,format=F32LE,rate={RATE},channels=2,layout=interleaved ! "
                                              "appsink name=out sync=false max-buffers=200 drop=true", True)
        pipeline.add(source)
        pipeline.add(rest)
        if not source.link(rest):
            raise RuntimeError("This input does not work")
        sink = rest.get_by_name("out")
        pipeline.use_clock(Gst.SystemClock.obtain())
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        pipeline.set_base_time(0)
        try:
            pipeline.set_state(Gst.State.PLAYING)
            last = time.monotonic()
            while not self._stop.is_set():
                sample = sink.emit("try-pull-sample", 200 * Gst.MSECOND)
                if sample:
                    buffer = sample.get_buffer()
                    self._take(buffer.pts, np.frombuffer(buffer.extract_dup(0, buffer.get_size()), "<f4").reshape(-1, 2))
                    last = time.monotonic()
                    self._set("running")
                    continue
                msg = pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR)
                if msg:
                    raise RuntimeError(msg.parse_error()[0].message)
                if time.monotonic() - last > 5:
                    raise RuntimeError("No sound comes in")
        finally:
            pipeline.set_state(Gst.State.NULL)

    def give(self, at: float, data: bytes):
        """Sound that comes from another program, with its moment in seconds."""
        self._take(at * Gst.SECOND, np.frombuffer(data, "<f4").reshape(-1, 2))

    def _take(self, pts, data):
        at = pts / Gst.SECOND * RATE
        if self._end is None or abs(at - self._end) > RATE // 20:
            gap = min(KEEP, max(0, round(at) - self._end)) if self._end is not None else KEEP
            self._ring[np.arange(round(at) - gap, round(at)) % KEEP] = 0      # what is missing is silent, not the sound of ten seconds ago
            self._end, self._drift = round(at), 0.0
        self._drift += (at - self._end - self._drift) * 0.02
        if abs(self._drift) > RATE / 1000 and len(data) > 100:
            # The crystal of the sound card is not the clock of the computer: one sample more or less, too little to hear.
            count = len(data) + (1 if self._drift > 0 else -1)
            place = np.linspace(0, len(data) - 1, count)
            data = np.stack([np.interp(place, np.arange(len(data)), data[:, c]) for c in (0, 1)], axis=1).astype(np.float32)
        place = np.arange(self._end, self._end + len(data)) % KEEP
        self._ring[place] = data
        self._end += len(data)
        top = float(np.abs(data).max()) if len(data) else 0.0
        if top > HEARD:
            now = self._end / RATE
            if now - self.heard > 2:
                self.loud = now
            self.heard = now
        self.level = max(round(20 * np.log10(max(top, 3e-5)), 1), self.level - 60 * len(data) / RATE)      # falls slower than it rises

    def quiet(self) -> float:
        """How many seconds nothing was heard."""
        return max(0.0, time.monotonic() - self.heard)

    def back(self) -> float:
        """How many seconds there is sound again, without a break."""
        return time.monotonic() - self.loud if self.quiet() < 1 else 0.0

    def read(self, first: int, count: int) -> np.ndarray:
        """The sound from this sample of the computer clock on. What is not there is silent."""
        end = self._end
        if end is None or first >= end or first < end - KEEP + RATE // 10:
            return np.zeros((2, count))
        out = self._ring[np.arange(first, first + count) % KEEP].T.astype(np.float64)
        if first + count > end:
            out[:, end - first:] = 0
        return out


class Routing:
    def __init__(self, engine):
        self.engine = engine
        self.inputs = {}        # id -> Input
        self.routes = {}        # id of a real output -> {source: how loud}, without the virtual outputs in between
        self.live = False       # an item "Live" is on air
        self.build()

    @property
    def conf(self) -> dict:
        return self.engine.conf

    def start(self):
        for spec in self.conf["inputs"]:
            self._open(spec)

    def stop(self):
        for i in self.inputs.values():
            i._stop.set()
        for i in list(self.inputs.values()):
            i.stop()

    def _open(self, spec):
        from .listen import Stream
        made = self.inputs[spec["id"]] = (Stream if spec.get("url") else Input)(spec, self.engine.on_input)
        made.start()

    # -- the links
    def _targets(self) -> dict:
        return {t["id"]: t for t in [*self.conf["outputs"], *self.conf["buses"]]}

    @staticmethod
    def sources(target: dict) -> list:
        return target["sources"] if target.get("sources") is not None else OWN

    def build(self):
        buses = {b["id"]: b for b in self.conf["buses"]}

        def follow(target, gain, seen, found):
            for s in self.sources(target):
                level = gain * db(s["level"])
                if s["id"] in buses:
                    if s["id"] not in seen:
                        follow(buses[s["id"]], level, seen | {s["id"]}, found)
                else:
                    found[s["id"]] = found.get(s["id"], 0) + level
            return found
        self.routes = {o["id"]: follow(o, 1.0, frozenset(), {}) for o in self.conf["outputs"]}

    def plays(self, output: str) -> bool:
        """Does an output give the whole playlist?"""
        return bool(self.routes.get(output, {}).get(PLAYLIST))

    def _reaches(self, source: str, target: str) -> bool:
        """Does the sound of `source` already come in `target`?"""
        targets, todo, seen = self._targets(), [target], set()
        while todo:
            t = todo.pop()
            if t == source:
                return True
            if t not in seen and t in targets:
                seen.add(t)
                todo += [s["id"] for s in self.sources(targets[t])]
        return False

    def _name(self, id):
        return {PLAYLIST: "The playlist", CARTS: "The carts", **{p: f"Player {x}" for x, p in PLAYERS.items()}}.get(id) or next((x["name"] for x in [*self.conf["buses"], *self.conf["inputs"], *self.conf["outputs"]] if x["id"] == id), "")

    def set_link(self, source: str, target: str, on: bool = True, level: float = 0):
        with self.engine.lock:
            to = self._targets().get(target)
            if not to or source not in {PLAYLIST, CARTS, *PLAYERS.values(), *(x["id"] for x in [*self.conf["inputs"], *self.conf["buses"]])}:
                raise Problem("This output or input no longer exists")
            if on and source not in (PLAYLIST, CARTS) and self._reaches(target, source):
                raise Problem(f"This would go round: {self._name(source)} already gets its sound from {self._name(target)}" if source != target else "An output cannot go to itself")
            rows = [dict(s) for s in self.sources(to) if s["id"] != source]
            if on:
                rows.append({"id": source, "level": min(10.0, max(-40.0, float(level)))})
            to["sources"] = rows
            self._save()

    def _save(self):
        config.save(self.conf)
        self.build()
        self.engine.on_change()

    # -- virtual outputs
    def save_bus(self, name: str, id: str = None):
        name = str(name).strip()[:40]
        if not name:
            raise Problem("Give it a name")
        with self.engine.lock:
            old = next((b for b in self.conf["buses"] if b["id"] == id), None)
            if old:
                old["name"] = name
            else:
                if len(self.conf["buses"]) >= 32:
                    raise Problem("There can be 32 virtual outputs at most")
                id = uuid.uuid4().hex[:8]
                self.conf["buses"].append({"id": id, "name": name, "sources": []})
            self._save()
        return id

    def _forget(self, id):
        for t in self._targets().values():
            if any(s["id"] == id for s in self.sources(t)):
                t["sources"] = [s for s in self.sources(t) if s["id"] != id]

    def remove_bus(self, id: str):
        with self.engine.lock:
            self.conf["buses"] = [b for b in self.conf["buses"] if b["id"] != id]
            self._forget(id)
            self._save()

    # -- inputs
    def save_input(self, name: str = None, device: str = None, when: str = None, on: bool = None, id: str = None, url: str = None):
        """when: "always", or "live": only while an item Live of the playlist is on air. url: a stream instead of a sound card."""
        from .listen import address
        with self.engine.lock:
            old = next((i for i in self.conf["inputs"] if i["id"] == id), None)
            new = {"id": uuid.uuid4().hex[:8], "name": "", "device": "", "when": "live", "on": True, **(old or {})}
            before = new["device"], new.get("url")
            if name is not None:
                new["name"] = str(name).strip()[:40]
            if device is not None:
                new["device"], new["url"] = str(device)[:300], ""
            if url:
                new["device"], new["url"] = "", address(url)
                if any(new["url"] in (o.get("url"), o.get("listen")) for o in self.conf["outputs"]):
                    raise Problem("This is a stream that Clara Studio sends itself, so it would hear itself")
                if not old and sum(bool(i.get("url")) for i in self.conf["inputs"]) >= 8:
                    raise Problem("There can be 8 streams at most")
            if when is not None:
                new["when"] = "always" if when == "always" else "live"
            if on is not None:
                new["on"] = bool(on)
            if not new["name"]:
                raise Problem("Give it a name")
            if old:
                old.update(new)
            else:
                self.conf["inputs"].append(new)
            self._save()
        if not old or before != (new["device"], new.get("url")):
            if new["id"] in self.inputs:
                self.inputs.pop(new["id"]).stop()
            self._open(old or new)
        return new["id"]

    def remove_input(self, id: str):
        with self.engine.lock:
            self.conf["inputs"] = [i for i in self.conf["inputs"] if i["id"] != id]
            if self.conf["watchdog"]["source"] == id:
                self.conf["watchdog"].update(source="", only=False)
            self._forget(id)
            self._save()
        if id in self.inputs:
            self.inputs.pop(id).stop()

    def is_open(self, id: str) -> bool:
        i = self.inputs.get(id)
        return bool(i and i.spec["on"] and (i.spec["when"] == "always" or self.live or id == self.conf["watchdog"]["source"]))

    def with_live(self, output: str) -> bool:
        """Somebody can speak live on this output, so its playlist cannot be earlier than the clock."""
        return any(i in self.inputs and self.inputs[i].spec["on"] for i in self.routes.get(output, ()))

    def state(self) -> dict:
        return {"inputs": [{**i, "state": self.inputs[i["id"]].state if i["id"] in self.inputs else "starting", "error": self.inputs[i["id"]].error if i["id"] in self.inputs else "",
                            "open": self.is_open(i["id"]), "quality": self.engine.monitor.about(i["id"])} for i in self.conf["inputs"]],
                "buses": [{"id": b["id"], "name": b["name"]} for b in self.conf["buses"]],
                "links": {id: {s["id"]: s["level"] for s in self.sources(t)} for id, t in self._targets().items()}}
