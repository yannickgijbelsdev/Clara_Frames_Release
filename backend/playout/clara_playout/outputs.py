"""Where the sound goes: sound cards and webstreams. Each has its own thread, its own lead and its own sound processing."""
import json
import logging
import queue
import threading
import time

import numpy as np
from clara_studio import processing
from clara_studio.gst import Gst, has, set_props

from . import config
from .clock import RATE
from .devices import element
from .browser import Private
from .icecast import Icecast
from .plan import Plan
from .render import Head, render
from .routing import CARTS, PLAYERS, PLAYLIST
from .sources import key_of

log = logging.getLogger("playout")

CLOCK = Gst.SystemClock.obtain()
BLOCK = processing.BLOCK
AHEAD = round(0.2 * RATE)       # sound that is always ready, so a busy computer is not heard
BEHIND = round(0.1 * RATE)      # so much too late: the computer stood still
LATE = round(processing.LATENCY * RATE)
CAPS = f"audio/x-raw,format=F32LE,rate={RATE},channels=2,layout=interleaved"
SMOOTH = BLOCK / RATE / 0.4     # the meter of the stereo width takes 0.4 seconds to follow
LIVE = AHEAD + 2 * BLOCK + RATE // 10      # so much later live sound goes out: it is safe against a busy computer too
OLD = 1.5       # seconds that a piece for a server may wait on top of that
SPOKEN = 10 ** (-35 / 20)      # an open microphone is louder than this when somebody uses it
QUIET = 10 ** (-55 / 20)
MP3 = ("lamemp3enc", "avenc_libmp3lame", "mfmp3enc")
AAC = ("fdkaacenc", "avenc_aac", "voaacenc", "mfaacenc")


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
        self._levels = {}
        self._heard = {}
        self.on_backup = False
        self.voices = None          # only of the headphones: what they play
        self._both = self._side = 0.0
        self.wide = 0
        self._stop = threading.Event()
        self._thread = None
        self._title = None
        self.sender = None          # what sends to a server now
        self._sent = self._last_sent()      # until where the server has the programme, also from before a restart

    @property
    def target(self) -> int:
        """How much earlier than on the clock the programme has to leave here."""
        return 0 if self.engine.routing.with_live(self.spec["id"]) else round(float(self.spec.get("lead") or 0) * RATE)

    # -- the delay of a stream stays the same after a hole. Players of listeners go on with what they have when nothing
    #    comes, and are that much less behind after it. So the server gets what it missed, as fast as it takes it.
    @property
    def _keeps(self) -> int:
        """How many samples a stream may catch up: never more than its listeners are behind."""
        return round(min(60.0, float(self.spec.get("lead") or 0)) * RATE) if self.stream else 0

    @property
    def _note(self):
        return config.home() / f"sent-{self.spec['id']}.json"

    def _where(self) -> str:
        return f"{self.spec['url']}#{self.spec.get('sid', 1)}"

    def _last_sent(self):
        if self.spec["kind"] != "icecast":
            return None
        try:
            note = json.loads(self._note.read_text("utf-8"))
            return int(note["at"]) if note["to"] == self._where() else None
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def _keep_sent(self, offset):
        if self.sender and self.sender.at:
            self._sent = round((self.sender.at + offset) * RATE)
            try:
                config.write(self._note, {"to": self._where(), "at": self._sent}, safe=False)
            except OSError:     # a full disk does not stop a stream
                pass

    def _first(self, offset) -> int:
        """The first sample to send: where the server stopped, or as much as listeners are behind."""
        now = round((time.monotonic() + offset) * RATE) + AHEAD
        return max(min(self._sent or 0, now), now - self._keeps, round(offset * RATE))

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
            because = self._standby()
            if because:     # another location sends this stream
                self.state, self.error, self.head, self.wall, self.beat = "standby", because, None, None, time.monotonic()
                self._stop.wait(1)
                continue
            began = time.monotonic()
            try:
                self._to_browser() if self.spec["kind"] == "browser" else self._run()
            except Exception as e:  # noqa: BLE001 - whatever went wrong, it starts again
                self.error = "The server does not answer" if isinstance(e, OSError) and not isinstance(e, Private) else str(e) or type(e).__name__
                log.info("%s: %r", self.spec["name"], e)
                if self.state == "running":
                    self.drops += 1
                    self.engine.event("stream" if self.stream else "device", f"{self.spec['name']} dropped", self.error)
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

    @property
    def stream(self) -> str:
        """The address, when it goes to a server: only one location sends to it."""
        return self.spec["url"] if self.spec["kind"] == "icecast" else ""

    def _standby(self) -> str:
        return self.engine.sync.standby(self) if self.stream else ""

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
            chain.append(element(self.engine.device_for(self)))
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
                sender = self.sender = _Sender(icecast, lambda: self._keeps / RATE)
                sink.connect("new-sample", sender.take)
            elif sink.get_name() == "test":
                sink.connect("handoff", self.engine.on_test_sound, self)
            # Times in the pipeline are those of the clock itself, so a sample leaves exactly when it should.
            pipeline.use_clock(CLOCK)
            pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
            pipeline.set_base_time(0)
            offset = self.engine.clock.offset
            self.head = Head(self._pcm, self.target)
            self.wall = self._first(offset)
            if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
                self._raise(pipeline)
            bus, began, kept = pipeline.get_bus(), time.monotonic(), time.monotonic()

            def push(at, sound):
                data = Gst.Buffer.new_wrapped(sound)
                data.pts = round(at * Gst.SECOND)
                data.duration = BLOCK * Gst.SECOND // RATE
                source.emit("push-buffer", data)
            while not self._stop.is_set():
                self.beat = time.monotonic()
                self._fill(offset, push)
                running = time.monotonic() - began
                if not sender and running > 0.8 and self._stuck(source, sink, running):
                    raise RuntimeError("The sound card stood still")
                msg = bus.pop_filtered(Gst.MessageType.ERROR | Gst.MessageType.EOS)
                if msg:
                    self._raise(pipeline, msg)
                if sender:
                    sender.check()
                    if time.monotonic() - kept > 1:
                        kept = time.monotonic()
                        self._keep_sent(offset)
                    if self._standby():
                        return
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
                self._keep_sent(offset)
                self.sender = None
                sender.close()

    def _to_browser(self):
        """There is no card here: every page that listens gets the samples with the moment they belong to, and plays them itself."""
        offset = self.engine.clock.offset
        self.head = Head(self._pcm, self.target)
        self.wall = round((time.monotonic() + offset) * RATE) + AHEAD
        self.state, self.error, self.since = "running", "", time.time()
        self.engine.output_works(self)
        phones = self.voices is not None

        def push(at, sound):
            if self.engine.ears and (not phones or any(v.end > self.wall for v in self.voices)):
                data = (np.frombuffer(sound, "<f4").clip(-1, 1) * 32767).round().astype("<i2").tobytes()
                for ear in list(self.engine.ears):
                    ear(phones, at + offset, data)
        while not self._stop.is_set():
            self.beat = time.monotonic()
            self._fill(offset, push)
            self._stop.wait(0.008)

    def _fill(self, offset, push):
        """Makes the sound that has to be ready now. push(when it leaves, in seconds of the computer, the samples)."""
        now = round((time.monotonic() + offset) * RATE)
        if self.wall < now + min(BEHIND, AHEAD - self._keeps):
            self.drops += 1
            log.warning("%s: %.0f ms too late", self.spec["name"], (now + AHEAD - self.wall) / RATE * 1000)
            self.wall = now + AHEAD - self._keeps
        while self.wall < now + AHEAD + BLOCK and not self._stop.is_set():
            self.beat = time.monotonic()
            out = self._block(offset)
            push(self.wall / RATE - offset, out.T.astype("<f4").tobytes())
            self.wall += BLOCK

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
        routing = self.engine.routing
        route = routing.routes.get(self.spec["id"], {PLAYLIST: 1.0, CARTS: 1.0})
        # The playlist always goes on, also where it is not heard now.
        apart = any(route.get(p) or self._levels.get(p) for p in PLAYERS.values())
        self.head.split = apart
        made = self.head.block(at, BLOCK, self.engine.plan, target)
        whole = made.sum(axis=0) if apart else made
        out = self._loud(PLAYLIST, route.get(PLAYLIST, 0.0), whole)
        if apart:
            for sound, p in zip(made, PLAYERS.values()):
                self._levels.setdefault(p, 0.0)
                out = out + self._loud(p, route.get(p, 0.0), sound)
        self.missing = self._missed
        carts = self.engine.carts_now
        if carts:
            out = out + self._loud(CARTS, route.get(CARTS, 0.0), render(carts, at, BLOCK, self.engine.library.sound))
        quiet = np.abs(whole if apart else out).max() < QUIET       # a player that waits for its turn is not a silence
        for id, i in list(routing.inputs.items()):
            gain = self.engine.guarded(id, route.get(id, 0.0) if routing.is_open(id) else 0.0, route.get(PLAYLIST, 0.0))
            if gain or self._levels.get(id):
                live = self._loud(id, gain, i.read(self.wall - round(offset * RATE) - LIVE, BLOCK))
                out = out + live
                quiet = quiet and np.abs(live).max() < (QUIET if id == self.engine.conf["watchdog"]["source"] else SPOKEN)
        for key, _source, gain in self._lives(at + self.head.lead):
            i = self.engine.sources.sounds.get(key)
            gain *= route.get(PLAYLIST, 0.0)
            if i and (gain or self._levels.get(key)):
                live = self._loud(key, gain, i.read(self.wall - round(offset * RATE) - LIVE, BLOCK))
                out = out + live
                quiet = quiet and i.state != "running"      # who listens in an interview is not a silence, a source that is gone is
        late = self.wall < round((time.monotonic() + offset) * RATE)     # it catches up: this is no silence of now
        self.silent = self.silent + BLOCK if quiet and not late else self.silent if late else 0
        out = self.processor.process(out)
        self._measure(out)
        return out

    def _lives(self, first: int) -> list:
        """The sources of Clara Frames Studio that sound at this sample of the programme, or did just before."""
        on = {} if self.engine.sync.following else {key_of(s): s for _, s, start, end in self.head.plan.lives if start < first + BLOCK and end > first and s["sound"]}
        self._heard = {**{k: s for k, s in self._heard.items() if self._levels.get(k)}, **on}
        return [(k, s, float(k in on)) for k, s in self._heard.items()]

    def _loud(self, id, gain, sound):
        """As loud as its link says, without a click when that changes."""
        before = self._levels.get(id, gain)
        self._levels[id] = gain
        return sound * np.linspace(before, gain, BLOCK) if before != gain else sound if gain == 1 else sound * gain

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
                "user": s.get("user", ""), "has_password": bool(s.get("password")), "format": s.get("format"), "bitrate": s.get("bitrate"), "server": s.get("server", "icecast"), "sid": s.get("sid", 1), "listen": s.get("listen", ""), "check": s.get("check", True), "quality": self.engine.monitor.about(s["id"]),
                "lead": s.get("lead", 0), "measured": s.get("measured"), "on": s.get("on", True), "processing": self.processor.settings, "state": self.state, "error": self.error,
                "since": self.since, "with_live": self.engine.routing.with_live(s["id"]), "catching_up": lead is not None and abs(lead - self.target / RATE) > 0.1, "backup": self.on_backup,
                "main": self is self.engine.main}


class _Sender:
    """Sends in its own thread, so a slow connection does not hold up the sound."""
    def __init__(self, icecast, keeps=lambda: 0.0):
        self.keeps = keeps  # seconds that listeners are behind: what is older after a jam would make them later for good
        self.icecast, self.queue, self.error, self.sent = icecast, queue.Queue(maxsize=4000), None, 0
        self.at = 0.0       # until where it was sent, in seconds of the computer
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def take(self, sink):
        sample = sink.emit("pull-sample")
        if sample:
            buffer = sample.get_buffer()
            try:
                self.queue.put_nowait((buffer.extract_dup(0, buffer.get_size()), (buffer.pts + buffer.duration) / Gst.SECOND if buffer.pts != Gst.CLOCK_TIME_NONE != buffer.duration else 0.0))
            except queue.Full:
                self.error = self.error or "The connection is too slow"
        return Gst.FlowReturn.OK

    def _loop(self):
        while True:
            piece = self.queue.get()
            if piece is None:
                return
            data, at = piece
            if at and time.monotonic() - at > self.keeps() + OLD:
                continue
            try:
                self.icecast.send(data)
                self.sent += len(data)
                self.at = at or self.at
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
        super().__init__(engine, {"id": "headphones", "name": "Headphones", "kind": "browser" if config.WEB else "soundcard", "device": device})
        self.plan = Plan()
        self.voices = ()

    def _block(self, offset):
        out = render(self.voices, self.wall + LATE, BLOCK, self.engine.library.sound)
        return self.processor.process(out)
