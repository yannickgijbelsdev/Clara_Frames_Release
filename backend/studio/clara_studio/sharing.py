"""The cameras and microphones of this computer for the Studio on other computers of the same account.

Clara Frames knows what is here (`offered`) and tells which of them somebody uses (`told`). Only those are compressed and
sent. A camera that is already in this Studio is used from there, because most cameras can only be opened once."""
import http.client
import json
import logging
import threading
import time
import uuid
from collections import deque
from urllib.parse import quote

from .feed import DELTA, KEY, SOUND, SOUND_CAPS, Line, pack
from .gst import Gst, set_props
from .outputs import APPSRC, h264_text, pick_encoder, set_encoder
from .problem import Problem
from .runner import CLOCK, Runner
from .sources import Source

log = logging.getLogger("studio")

EPOCH = CLOCK.get_time()
PIECE = 0.2             # seconds between two pieces
BEHIND = 2.5            # seconds that may wait to be sent
SILENT = 3
FORGET = 12             # seconds without news of Clara Frames
LOOK_FOR_DEVICES = 15
LOWEST = 800            # kbps


def place(spec: dict) -> str:
    """The name of a source for other computers. The same as in devices.py, so an input is found from its device."""
    kind = spec["kind"]
    if kind in ("camera", "audio"):
        return spec["device_id"]
    return f"{kind}:{spec['device']}" if kind in ("sdi", "ndi", "clara") else f"input:{spec['id']}"


def quality(fmt) -> int:
    """kbps for pictures of this size and speed. More would only fill the internet connection of the other computer."""
    width, height, num, den = fmt
    return int((6000 if height > 720 else 3500) * (1.4 if num / den > 30 else 1))


class Tapped:
    """Something that gets every picture and sound of one source. It uses the input with this source, or else opens the source
    itself. Two that want the same source share it, because most cameras can only be opened once."""
    def __init__(self, sharing, source_id: str, entry: dict, computer: str = ""):
        self.sharing, self.engine = sharing, sharing.engine
        self.id, self.entry, self.kind, self.computer = source_id, entry, entry["kind"], computer
        self.source, self.trouble = None, ""

    def attend(self):
        found = self._find()
        if found is None:
            self.trouble = self._why_not()
            found = None if self.trouble else self.sharing.open_hidden(self)
        if found is not self.source:
            self._leave()
            if found:
                self.source, self.trouble = found, ""
                found.taps = (*found.taps, self._tap)

    def _find(self):
        """Where this source is already."""
        if self.kind == "program":
            return self.engine.programme
        if self.kind == "overlay":
            return self.engine.sources.get(self.id.partition(":")[2])
        return next((s for s in list(self.engine.sources.values())
                     if s.kind != "overlay" and (s.spec.get("computer") or "") == self.computer
                     and (s.spec["device_id"] if self.computer else place(s.spec)) == self.id), None)

    @property
    def hidden(self):
        """The source, when it was opened for others alone."""
        return self.source if self.source in self.sharing._hidden.values() else None

    def _why_not(self) -> str:
        if self.id.startswith("input:") or self.kind == "overlay":
            return "This input no longer exists"
        if self.kind == "sdi" and not self.computer and any(s["kind"] == "sdi" and s["id"] in self.engine.outputs and s["device"] == self.entry["device"]
                                                            for s in list(self.engine.conf["outputs"])):
            return "This SDI connection is used for a broadcast"
        return ""

    def _leave(self):
        source, self.source = self.source, None
        if source:
            source.taps = tuple(t for t in source.taps if t != self._tap)

    def _tap(self, is_video, sample, made):
        raise NotImplementedError


class Share(Tapped, Runner):
    """One source on its way to Clara Frames. The pipeline compresses it, a thread sends what comes out."""
    def __init__(self, sharing, source_id: str, entry: dict):
        Runner.__init__(self, f"share {entry['name']}")
        Tapped.__init__(self, sharing, source_id, entry)
        self.broken = set()
        self.used = ""
        self.most = self.kbps = quality(self.engine.fmt)
        self._in = {}
        self._waiting, self._guard = deque(), threading.Lock()
        self._came_at = time.monotonic()

    def start(self):
        super().start()
        threading.Thread(target=self._send_loop, name=self.name, daemon=True).start()

    def stop(self, wait: float = 10):
        self._leave()
        super().stop(wait)

    def _tap(self, is_video, sample, offset):
        appsrc = self._in.get(is_video)
        if appsrc is not None:
            pad, offset = appsrc.get_static_pad("src"), offset - EPOCH
            if abs(pad.get_offset() - offset) > Gst.MSECOND:
                pad.set_offset(offset)
            appsrc.emit("push-sample", sample)

    # -- compressing
    def build(self):
        encoder, aac = pick_encoder(self.broken)
        text = ""
        if self.kind != "audio":
            text += (f"appsrc name=v {APPSRC} max-buffers=5 leaky-type=downstream ! {h264_text(encoder, 'enc')}"
                     "appsink name=vout sync=false async=false emit-signals=true ")
        if self.kind != "camera":
            text += (f"appsrc name=a {APPSRC} max-buffers=200 max-bytes=0 leaky-type=downstream ! queue ! audioconvert ! audioresample ! "
                     f"{aac} name=aenc ! aacparse ! {SOUND_CAPS} ! identity single-segment=true ! "
                     "appsink name=aout sync=false async=false emit-signals=true")
        pipeline = Gst.parse_launch(text)
        get = pipeline.get_by_name
        if self.kind != "audio":
            _, _, num, den = self.engine.fmt
            set_encoder(get("enc"), encoder, self.kbps, round(num / den))    # a place to begin every second
            if encoder[0] == "x264enc":
                set_props(get("enc"), tune="zerolatency", speed_preset="superfast", rc_lookahead=0)
            get("vout").connect("new-sample", self._out, True)
            self.used = encoder[0]
        if self.kind != "camera":
            set_props(get("aenc"), bitrate=160000)
            get("aout").connect("new-sample", self._out, False)
        self._in = {True: get("v"), False: get("a")}
        return pipeline

    def _out(self, sink, is_video):
        sample = sink.emit("pull-sample")
        if sample:
            buf = sample.get_buffer()
            kind = SOUND if not is_video else DELTA if buf.has_flags(Gst.BufferFlags.DELTA_UNIT) else KEY
            with self._guard:
                self._came_at = time.monotonic()
                self._waiting.append((kind, buf.pts, buf.extract_dup(0, buf.get_size())))
        return Gst.FlowReturn.OK

    def on_playing(self):
        self.state, self.error = "running", ""

    def failed(self, message):
        self.broken.add(self.used)

    def _teardown(self):
        self._in = {}
        super()._teardown()

    # -- sending
    def _take(self) -> list:
        """What can go now: up to the next place where a receiver can begin."""
        with self._guard:
            waiting = self._waiting
            if waiting and (waiting[-1][1] - waiting[0][1]) / Gst.SECOND > BEHIND:
                self._too_slow()
            out = []
            while waiting and not (out and waiting[0][0] == KEY):
                out.append(waiting.popleft())
            return out

    def _too_slow(self):
        """This internet connection can't follow. Skip to the newest place to begin, and make smaller pictures."""
        newest = self._waiting[-1][1]
        keys = [i for i, r in enumerate(self._waiting) if r[0] == KEY]
        begin = keys[-1] if keys else next(i for i, r in enumerate(self._waiting) if newest - r[1] < Gst.SECOND)
        for _ in range(begin):
            self._waiting.popleft()
        self._set_quality(max(LOWEST, int(self.kbps * 0.7)))

    def _set_quality(self, kbps):
        self.kbps, self._calm_at = kbps, time.monotonic()
        pipeline = self.pipeline
        encoder = pipeline and pipeline.get_by_name("enc")
        if encoder:
            set_props(encoder, bitrate=kbps * (1000 if self.used == "openh264enc" else 1))

    def _send_loop(self):
        link, reporter = self.engine.conf["frames"], self.engine.reporter
        if not link:
            return
        line, pictures_at, self._calm_at = Line(link["url"], link["key"], 10), 0, time.monotonic()
        told_at = 0
        while not self._stop.wait(PIECE):
            path = f"/api/studio/feed?computer={quote(reporter.computer, safe='')}&source={quote(self.id, safe='')}"
            try:
                while records := self._take():
                    now = time.monotonic()
                    if any(r[0] != SOUND for r in records):
                        pictures_at = now
                    start = records[0][0] == KEY or now - pictures_at > 2   # only sound: anywhere
                    self._post(line, f"{path}&start={int(start)}", pack(records))
                now = time.monotonic()
                if now - self._came_at > SILENT and now - told_at > SILENT:
                    told_at = now
                    self._post(line, f"{path}&error={quote(self._what_is_wrong(), safe='')}", b"")
                if self.kbps < self.most and now - self._calm_at > 30:
                    self._set_quality(min(self.most, int(self.kbps * 1.15)))
            except (OSError, http.client.HTTPException, ValueError) as e:
                log.debug("%s: %s", self.name, e)
                self._stop.wait(1)
        line.close()

    def _post(self, line, path, body):
        status, _, data = line.ask("POST", path, body)
        if status != 200:
            raise OSError(f"Clara Frames answers {status}")
        if not json.loads(data).get("wanted"):
            self.sharing.no_longer(self.id)

    def _what_is_wrong(self) -> str:
        source = self.source
        if self.trouble or not source:
            return self.trouble or "Not connected"
        error = source.status()["error"]
        if error and self.kind != "url":    # the error of a stream can hold its address, with a password
            return error[:300]
        return self.error[:300] or ("No sound" if self.kind == "audio" else "No picture")


class Sharing:
    def __init__(self, engine):
        self.engine = engine
        self.stopped = threading.Event()
        self.shares = {}        # source -> Share
        self.feeds = ()         # for other programs on this computer, see local.py
        self._hidden = {}       # (computer, source) -> Source that no input has
        self._others, self._wanted, self._told_at = [], set(), float("-inf")
        self._guard = threading.RLock()     # never ask for the lock of the engine while you hold this one
        self._fmt = None

    def start(self):
        self._fmt = self.engine.fmt
        threading.Thread(target=self._loop, name="sharing", daemon=True).start()

    def stop(self):
        self.stopped.set()
        self._close_all()

    @property
    def on(self) -> bool:
        return bool(self.engine.conf["share"])

    @property
    def sending(self) -> list:
        """The names of what other computers use now."""
        return [s.entry["name"] for s in list(self.shares.values())]

    @property
    def others(self) -> list:
        """The other computers with a Studio, and what they have."""
        return self._others if time.monotonic() - self._told_at < FORGET else []

    def entries(self) -> dict:
        """Everything on this computer that another one can use. An input has the name that it got in the Studio."""
        out = {d["id"]: d for d in self.engine.all_devices()}
        for spec in list(self.engine.conf["inputs"]):
            if not spec.get("computer"):
                source = place(spec)
                out[source] = {**out.get(source, {"device": spec.get("device")}), "id": source, "kind": spec["kind"], "name": spec["name"]}
        return {i: e for i, e in out.items() if len(i) <= 500}

    def open_hidden(self, tapped):
        """A source for others alone. It closes when nobody uses it any more."""
        key = (tapped.computer, tapped.id)
        if key not in self._hidden:
            entry = tapped.entry
            spec = {"id": f"shared:{uuid.uuid4().hex}", "name": entry["name"], "kind": tapped.kind, "device": entry.get("device"), "device_id": tapped.id}
            if tapped.computer:
                spec["computer"] = tapped.computer
            source = self._hidden[key] = Source(self.engine, spec, None)
            source.start()
        return self._hidden[key]

    def _close_hidden(self, all=False):
        for key in [k for k, s in self._hidden.items() if all or not s.taps]:
            self._hidden.pop(key).stop()

    def add_feed(self, feed):
        with self._guard:
            self.feeds = (*self.feeds, feed)
            feed.attend()

    def remove_feed(self, feed):
        with self._guard:
            self.feeds = tuple(f for f in self.feeds if f is not feed)
            feed._leave()

    def offered(self) -> list:
        return [{"id": e["id"], "name": e["name"][:300], "kind": e["kind"]} for e in list(self.entries().values())[:200]] if self.on else []

    def told(self, answer: dict):
        """News of Clara Frames: the other computers, and which sources of this one they use."""
        if "studios" in answer:
            self._others, self._wanted, self._told_at = answer["studios"], set(answer["wanted"]), time.monotonic()

    def no_longer(self, source):
        self._wanted = self._wanted - {source}

    def release(self, spec: dict):
        """An input or output opens this device now, so it must be free."""
        if spec["kind"] not in ("camera", "audio", "sdi", "ndi"):
            return
        with self._guard:
            hidden = self._hidden.pop(("", place(spec)), None)
            if hidden:
                for t in (*self.shares.values(), *self.feeds):
                    if t.source is hidden:
                        t._leave()
                hidden.stop()

    def _close_all(self):
        with self._guard:
            shares, self.shares = self.shares, {}
            for share in shares.values():
                share.stop()
            for feed in self.feeds:
                feed._leave()
            self._close_hidden(all=True)

    def _loop(self):
        looked_at = time.monotonic()
        while not self.stopped.wait(0.2):
            try:
                self._step()
                if time.monotonic() - looked_at > LOOK_FOR_DEVICES and self.on and self.engine.conf["frames"]:
                    looked_at = time.monotonic()
                    self.engine.device_list = self.engine.devices.refresh()
            except Exception:  # noqa: BLE001 - the broadcast goes on
                log.exception("Sharing failed")

    def _step(self):
        engine = self.engine
        wanted = self._wanted if self.on and engine.conf["frames"] and time.monotonic() - self._told_at < FORGET else set()
        if self._fmt != engine.fmt:
            self._fmt = engine.fmt
            self._close_all()
        with self._guard:
            if self.stopped.is_set():
                return
            for source in [s for s in self.shares if s not in wanted]:
                self.shares.pop(source).stop()
            missing = [s for s in wanted if s not in self.shares]
            entries = self.entries() if missing else {}
            for source in missing:
                if source in entries:
                    self.shares[source] = Share(self, source, entries[source])
                    self.shares[source].start()
            for t in (*self.shares.values(), *self.feeds):
                t.attend()
            self._close_hidden()

    def remote(self, computer, source) -> dict:
        """The source of another computer that somebody chose."""
        found = next((s for o in self.others if o["computer"] == computer for s in o["sources"] or [] if s["id"] == source), None)
        if not found:
            raise Problem("This computer or its source is no longer there")
        return found
