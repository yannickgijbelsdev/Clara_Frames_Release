"""Where the sound goes: sound cards and webstreams. Each has its own thread, its own lead and its own sound processing."""
import logging
import queue
import sys
import threading
import time

import numpy as np
from clara_studio import processing
from clara_studio.gst import Gst, has, set_props

from .clock import RATE
from .icecast import Icecast
from .plan import Plan
from .render import Head, render

log = logging.getLogger("playout")

CLOCK = Gst.SystemClock.obtain()
BLOCK = processing.BLOCK
AHEAD = round(0.2 * RATE)       # sound that is always ready, so a busy computer is not heard
BEHIND = round(0.1 * RATE)      # so much too late: the computer stood still
LATE = round(processing.LATENCY * RATE)
CAPS = f"audio/x-raw,format=F32LE,rate={RATE},channels=2,layout=interleaved"
SMOOTH = BLOCK / RATE / 0.4     # the meter of the stereo width takes 0.4 seconds to follow
QUIET = 10 ** (-55 / 20)
MP3 = ("lamemp3enc", "avenc_libmp3lame", "mfmp3enc")
AAC = ("fdkaacenc", "avenc_aac", "voaacenc", "mfaacenc")


def devices() -> list:
    """The sound cards that can play, as {id, name}."""
    monitor = Gst.DeviceMonitor.new()
    monitor.add_filter("Audio/Sink", None)
    if not monitor.start():
        return []
    try:
        found = {}
        for d in monitor.get_devices() or []:
            props = d.get_properties()
            api = (props.get_string("device.api") if props else "") or ""
            if sys.platform == "win32" and api and "wasapi2" not in api and any("wasapi2" in x for x in found):
                continue
            found.setdefault(d.get_display_name(), d)
        return [{"id": name, "name": name, "device": d} for name, d in found.items()]
    finally:
        monitor.stop()


def _sink(name: str):
    """The element that plays on this sound card. An empty name is the one Windows uses itself."""
    if name == "test":
        return Gst.parse_launch("fakesink name=test sync=true signal-handoffs=true")
    if name:
        device = next((d["device"] for d in devices() if d["id"] == name), None)
        if device is None:
            raise RuntimeError("The sound card is gone")
        sink = device.create_element(None)
    else:
        sink = Gst.ElementFactory.make(next((s for s in ("wasapi2sink", "pulsesink", "osxaudiosink") if has(s)), "autoaudiosink"), None)
    if sink is None:
        raise RuntimeError("The sound card does not work")
    # Sound is stretched very slightly to stay exact on the clock, instead of a jump now and then.
    set_props(sink, slave_method="resample", low_latency="false")
    return sink


class Output:
    """States: starting, running, retrying, stopped."""
    def __init__(self, engine, spec: dict):
        self.engine, self.spec = engine, spec
        self.state, self.error = "stopped", ""
        self.since = None
        self.head = None
        self.wall = None            # the next sample that leaves
        self.beat = time.monotonic()
        self.silent = 0             # samples of the programme without sound, one after another
        self.missing = set()        # media that should sound now but are not there
        self._missed = set()
        self.drops = 0
        self.processor = processing.Processor(spec.get("processing") or {})
        self.on_backup = False
        self._both = self._side = 0.0
        self.wide = 0
        self._stop = threading.Event()
        self._thread = None
        self._title = None

    @property
    def target(self) -> int:
        """How much earlier than on the clock the programme has to leave here."""
        return round(float(self.spec.get("lead") or 0) * RATE)

    def start(self):
        self._stop.clear()
        self.state = "starting"
        self._thread = threading.Thread(target=self._loop, name=f"output {self.spec['name']}", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(8)
        self.state = "stopped"

    def _loop(self):
        wait = 0.2
        while not self._stop.is_set():
            began = time.monotonic()
            try:
                self._run()
            except Exception as e:  # noqa: BLE001 - whatever went wrong, it starts again
                self.error = "The server does not answer" if isinstance(e, OSError) else str(e) or type(e).__name__
                log.info("%s: %r", self.spec["name"], e)
                if self.state == "running":
                    self.drops += 1
                    self.engine.event("stream" if self.spec["kind"] == "icecast" else "device", f"{self.spec['name']} dropped", self.error)
                log.warning("%s: %s", self.spec["name"], self.error)
                self.engine.output_failed(self)
            if self._stop.is_set():
                break
            self.state, self.head, self.wall = "retrying", None, None
            wait = 0.2 if time.monotonic() - began > 30 else min(wait * 2, 10)
            end = time.monotonic() + wait
            while time.monotonic() < end and not self._stop.wait(0.2):
                self.beat = time.monotonic()
        self.state = "stopped"

    # -- one connection
    def _build(self):
        pipeline = Gst.Pipeline.new(None)
        source = Gst.ElementFactory.make("appsrc", None)
        set_props(source, caps=CAPS, format="time", is_live="false", max_bytes=0, block="false")
        chain = [source]
        if self.spec["kind"] == "icecast":
            chain += self._encoder()
        else:
            for name in ("audioconvert", "audioresample"):
                chain.append(Gst.ElementFactory.make(name, None))
            chain.append(_sink(self.engine.device_for(self)))
        for e in chain:
            pipeline.add(e)
        for a, b in zip(chain, chain[1:]):
            if not a.link(b):
                raise RuntimeError("The sound card does not accept this sound")
        return pipeline, source, chain[-1]

    def _encoder(self):
        mp3 = self.spec["format"] == "mp3"
        name = next((n for n in (MP3 if mp3 else AAC) if has(n)), None)
        if not name:
            raise RuntimeError(f"This computer cannot make {self.spec['format'].upper()}")
        encoder = Gst.ElementFactory.make(name, None)
        rate = int(self.spec["bitrate"])
        if name == "lamemp3enc":
            set_props(encoder, target="bitrate", cbr="true", bitrate=rate)
        else:
            set_props(encoder, bitrate=rate * 1000)
        parts = [Gst.ElementFactory.make(n, None) for n in ("audioconvert", "audioresample")] + [encoder]
        caps = "audio/mpeg,mpegversion=1,layer=3" if mp3 else "audio/mpeg,mpegversion=4,stream-format=adts"
        parts.append(Gst.ElementFactory.make("mpegaudioparse" if mp3 else "aacparse", None))
        only = Gst.ElementFactory.make("capsfilter", None)
        set_props(only, caps=caps)
        sink = Gst.ElementFactory.make("appsink", None)
        set_props(sink, sync="false", emit_signals="true")
        return parts + [only, sink]

    def _run(self):
        icecast = sender = None
        if self.spec["kind"] == "icecast":
            icecast = Icecast(self.spec)
            icecast.connect()
        try:
            pipeline, source, sink = self._build()
        except Exception:
            if icecast:
                icecast.close()
            raise
        try:
            if icecast:
                sender = _Sender(icecast)
                sink.connect("new-sample", sender.take)
            elif sink.get_name() == "test":
                sink.connect("handoff", self.engine.on_test_sound, self)
            # Times in the pipeline are those of the clock itself, so a sample leaves exactly when it should.
            pipeline.use_clock(CLOCK)
            pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
            pipeline.set_base_time(0)
            offset = self.engine.clock.offset
            self.head = Head(self._pcm, self.target)
            self.wall = round((time.monotonic() + offset) * RATE) + AHEAD
            if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
                self._raise(pipeline)
            bus, began = pipeline.get_bus(), time.monotonic()
            while not self._stop.is_set():
                self.beat = time.monotonic()
                now = round((time.monotonic() + offset) * RATE)
                if self.wall < now + BEHIND:
                    self.drops += 1
                    log.warning("%s: %.0f ms too late", self.spec["name"], (now + AHEAD - self.wall) / RATE * 1000)
                    self.wall = now + AHEAD
                while self.wall < now + AHEAD + BLOCK:
                    out = self._block(offset)
                    data = Gst.Buffer.new_wrapped(out.T.astype("<f4").tobytes())
                    data.pts = round((self.wall / RATE - offset) * Gst.SECOND)
                    data.duration = BLOCK * Gst.SECOND // RATE
                    source.emit("push-buffer", data)
                    self.wall += BLOCK
                running = time.monotonic() - began
                if not sender and running > 0.8 and self._stuck(source, sink, running):
                    raise RuntimeError("The sound card stood still")
                msg = bus.pop_filtered(Gst.MessageType.ERROR | Gst.MessageType.EOS)
                if msg:
                    self._raise(pipeline, msg)
                if sender:
                    sender.check()
                    self._send_title(icecast)
                if self.state != "running" and running > (0.5 if sender else 1.5):
                    if sender and not sender.sent:
                        if running > 10:
                            raise RuntimeError("No sound reaches the server")
                    else:
                        self.state, self.error, self.since = "running", "", time.time()
                        self.engine.output_works(self)
                self._stop.wait(0.008)
        finally:
            pipeline.set_state(Gst.State.NULL)
            if sender:
                sender.close()

    @staticmethod
    def _stuck(source, sink, running) -> bool:
        """A card that did not start at once can confuse the sink: it then waits for ever, or plays at a wrong speed."""
        if source.get_property("current-level-bytes") > (AHEAD + 4 * BLOCK + RATE // 4) * 8:
            return True
        clock = sink.provide_clock() if running > 3 else None
        if not clock:
            return False
        _, _, rate, base = clock.get_calibration()
        return abs(rate / max(1, base) - 1) > 0.02

    @staticmethod
    def _raise(pipeline, msg=None):
        msg = msg or pipeline.get_bus().timed_pop_filtered(Gst.SECOND, Gst.MessageType.ERROR)
        if msg and msg.type == Gst.MessageType.ERROR:
            log.info("%s", msg.parse_error())
            raise RuntimeError(msg.parse_error()[0].message)
        raise RuntimeError("The sound card does not start")

    def _pcm(self, media):
        found = self.engine.library.sound(media)
        if found is None:
            self._missed.add(media)
        return found

    def _block(self, offset):
        # The clock was corrected while this output runs: that is one more bit of lead, taken where an item starts.
        target = self.target + round((self.engine.clock.offset - offset) * RATE)
        self._missed = set()
        at = self.wall + LATE       # the sound processing gives it back so much later
        out = self.head.block(at, BLOCK, self.engine.plan, target)
        self.missing = self._missed
        carts = self.engine.carts_now
        if carts:
            out = out + render(carts, at, BLOCK, self.engine.library.sound)
        self.silent = self.silent + BLOCK if np.abs(out).max() < QUIET else 0
        out = self.processor.process(out)
        self._measure(out)
        return out

    def _measure(self, out):
        """How wide the sound really is: 0 is mono, 100 is as much difference between left and right as they have in common."""
        both, side = ((out[0] + out[1]) ** 2).mean(), ((out[0] - out[1]) ** 2).mean()
        self._both += (both - self._both) * SMOOTH
        self._side += (side - self._side) * SMOOTH
        self.wide = round(min(200.0, 100 * float(np.sqrt(self._side / self._both)) if self._both > 1e-9 else 200.0 if self._side > 1e-9 else 0.0))

    def _send_title(self, icecast):
        title = self.engine.title
        if title and title != self._title:
            self._title = title
            threading.Thread(target=self._title_now, args=(icecast, title), daemon=True).start()

    @staticmethod
    def _title_now(icecast, title):
        try:
            icecast.title(title)
        except (OSError, ValueError):
            pass

    def status(self) -> dict:
        s = self.spec
        lead = self.head.lead / RATE if self.head else None
        return {"id": s["id"], "name": s["name"], "kind": s["kind"], "device": s.get("device", ""), "url": s.get("url", ""),
                "user": s.get("user", ""), "has_password": bool(s.get("password")), "format": s.get("format"), "bitrate": s.get("bitrate"),
                "lead": s.get("lead", 0), "measured": s.get("measured"), "on": s.get("on", True), "processing": self.processor.settings, "state": self.state, "error": self.error,
                "since": self.since, "catching_up": lead is not None and abs(lead - self.target / RATE) > 0.1, "backup": self.on_backup,
                "main": self is self.engine.main}


class _Sender:
    """Sends in its own thread, so a slow connection does not hold up the sound."""
    def __init__(self, icecast):
        self.icecast, self.queue, self.error, self.sent = icecast, queue.Queue(maxsize=600), None, 0
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def take(self, sink):
        sample = sink.emit("pull-sample")
        if sample:
            buffer = sample.get_buffer()
            try:
                self.queue.put_nowait(buffer.extract_dup(0, buffer.get_size()))
            except queue.Full:
                self.error = self.error or "The connection is too slow"
        return Gst.FlowReturn.OK

    def _loop(self):
        while True:
            data = self.queue.get()
            if data is None:
                return
            try:
                self.icecast.send(data)
                self.sent += len(data)
            except OSError as e:
                log.info("The stream stopped: %s", e)
                self.error = "The connection was lost"
                return

    def check(self):
        if self.error:
            raise RuntimeError(self.error)

    def close(self):
        self.icecast.close()
        try:
            self.queue.put_nowait(None)
        except queue.Full:
            self.queue.get_nowait()
            self.queue.put_nowait(None)


class Headphones(Output):
    """Listening before something goes on air. It plays its own little plan, on the clock of this computer."""
    def __init__(self, engine, device: str):
        super().__init__(engine, {"id": "headphones", "name": "Headphones", "kind": "soundcard", "device": device})
        self.plan = Plan()
        self.voices = ()

    def _block(self, offset):
        out = render(self.voices, self.wall + LATE, BLOCK, self.engine.library.sound)
        return self.processor.process(out)
