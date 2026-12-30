"""The pictures of one video output, in a program of its own: whatever a graphics card or a decoder does, the sound goes on.

The engine (video.py) tells which file has to be seen from which moment, on the same clock as the sound. All moments here
are seconds of the clock of the computer (monotonic). A picture is given to the screen or the encoder with the moment at which
it has to be seen, so it does not matter how long it took to make it."""
import json
import logging
import math
import os
import struct
import sys
import threading
import time
from collections import deque

from clara_studio import link
from clara_studio.gst import Gst, has, quote, set_props

log = logging.getLogger("playout")

HEAD = struct.Struct("<cI")         # what it is (J: json, A: sound, P: a small picture) and how long
EARLY = 0.1             # seconds that a picture is made before it is seen
READY = 12              # pictures of a file that wait, decoded
HOLD = 1.0              # seconds that the picture before stays when a file is not ready yet
JUMP = 1.0              # seconds: further than this it searches in the file
SMALL = (320, 180)
STALE = 2.0             # seconds that the last picture of a source stays when nothing comes any more
STUCK = 10              # seconds
# Hardware first. Only the ones that this computer has are registered by GStreamer.
ENCODERS = (("nvh264enc", {"rc_mode": "cbr", "bframes": 0, "zerolatency": "true"}, 1, "gop-size"),
            ("qsvh264enc", {"rate_control": "cbr", "b_frames": 0}, 1, "gop-size"),
            ("amfh264enc", {"rate_control": "cbr", "b_frames": 0}, 1, "gop-size"),
            ("vtenc_h264", {"allow_frame_reordering": "false", "realtime": "true"}, 1, "max-keyframe-interval"),
            ("x264enc", {"speed_preset": "veryfast", "bframes": 0, "b_adapt": "false", "rc_lookahead": 10, "pass": "cbr"}, 1, "key-int-max"),
            ("mfh264enc", {"rc_mode": "cbr", "bframes": 0}, 1, "gop-size"),
            ("openh264enc", {"rate_control": "bitrate", "complexity": "low"}, 1000, "gop-size"))
AAC = {"fdkaacenc": 2048, "avenc_aac": 1024, "voaacenc": 1600, "mfaacenc": 1024}     # with how many samples of silence it puts before the sound


def pack(kind: bytes, data: bytes) -> bytes:
    return HEAD.pack(kind, len(data)) + data


def unpack(stream):
    """The next message, or None when the other side is gone."""
    head = stream.read(HEAD.size)
    if len(head) < HEAD.size:
        return None
    kind, size = HEAD.unpack(head)
    data = stream.read(size)
    return (kind, data) if len(data) == size else None


def _caps(size) -> str:
    return f"video/x-raw,format=I420,width={size[0]},height={size[1]},pixel-aspect-ratio=1/1,colorimetry=bt709"


def _again(buffer):
    """The same picture with times of its own. Buffer.copy() of the newest GStreamer gives the same one back."""
    return buffer.copy_region(Gst.BufferCopyFlags.MEMORY | Gst.BufferCopyFlags.META, 0, buffer.get_size())


class Film:
    """The pictures of one file, decoded a little ahead. It opens in the background."""
    def __init__(self, path: str, at: float, size: tuple):
        self.path, self.at, self.size = path, at, size
        self.now = self._next = None        # (seconds in the file, buffer)
        self.sink = self.pipeline = None
        self.failed = self._closed = False
        self._lock = threading.Lock()
        threading.Thread(target=self._open, daemon=True).start()

    def _open(self):
        pipeline = None
        try:
            pipeline = Gst.parse_launch(
                f'filesrc location={quote(self.path)} ! decodebin name=d expose-all-streams=false caps="video/x-raw(ANY)" '
                f"d. ! queue max-size-buffers=3 ! deinterlace mode=auto ! videoflip video-direction=auto ! videoconvertscale add-borders=true n-threads=4 ! "
                f"{_caps(self.size)} ! appsink name=out sync=false max-buffers={READY}")
            pipeline.set_state(Gst.State.PAUSED)
            if pipeline.get_state(15 * Gst.SECOND)[0] not in (Gst.StateChangeReturn.SUCCESS, Gst.StateChangeReturn.NO_PREROLL):
                raise RuntimeError("no picture")
            if self.at > 0.01:
                pipeline.seek_simple(Gst.Format.TIME, Gst.SeekFlags.FLUSH | Gst.SeekFlags.ACCURATE, round(self.at * Gst.SECOND))
                pipeline.get_state(15 * Gst.SECOND)
            pipeline.set_state(Gst.State.PLAYING)
        except Exception as e:  # noqa: BLE001 - then the sound goes on without a picture
            log.warning("%s has no picture: %s", self.path, e)
            self.failed = True
        with self._lock:
            if self.failed or self._closed:
                if pipeline:
                    pipeline.set_state(Gst.State.NULL)
                return
            self.pipeline, self.sink = pipeline, pipeline.get_by_name("out")

    def _pull(self):
        sample = self.sink.emit("try-pull-sample", 0)
        if not sample:
            return None
        buffer = sample.get_buffer()
        return sample.get_segment().to_stream_time(Gst.Format.TIME, buffer.pts) / Gst.SECOND, buffer

    def picture(self, at: float, slack: float):
        """The picture that belongs to this moment of the file, or None when it is not there yet."""
        if not self.sink:
            return None
        while True:
            if not self._next:
                self._next = self._pull()
            if not self._next or self._next[0] > at + (slack if self.now else 0.05):
                break
            self.now, self._next = self._next, None
        return self.now and self.now[1]

    def far(self, at: float) -> bool:
        """Is this moment so far away that searching is quicker than decoding until there?"""
        if not self.sink:
            return False
        return bool(self.now and (at < self.now[0] - JUMP or (self._next and at > self._next[0] + JUMP)))

    def close(self):
        with self._lock:
            self._closed = True
            pipeline, self.pipeline, self.sink = self.pipeline, None, None
        if pipeline:    # stopping can take a while, the next picture cannot wait for it
            threading.Thread(target=pipeline.set_state, args=(Gst.State.NULL,), daemon=True).start()


class Live:
    """A source of Clara Frames Studio. It shows the picture of a moment ago, so that it stays together with its sound."""
    failed = False

    def __init__(self, want: dict, delay: float, size: tuple):
        self.want, self.delay = want, delay
        self._frames, self._closed = deque(maxlen=120), False
        self._line = None
        self.pipeline = Gst.parse_launch(f"appsrc name=in format=time max-buffers=3 leaky-type=downstream ! videoconvertscale add-borders=true n-threads=4 ! {_caps(size)} ! "
                                         "appsink name=out sync=false max-buffers=5 drop=true emit-signals=true")
        self._source = self.pipeline.get_by_name("in")
        self.pipeline.get_by_name("out").connect("new-sample", self._made)
        self.pipeline.set_state(Gst.State.PLAYING)
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while not self._closed:
            try:
                self._line = line = link.call(self.want, 3)
                self._read(line)
            except (OSError, ValueError):
                pass
            finally:
                if self._line:
                    self._line.close()
                    self._line = None
            time.sleep(0.5)

    def _read(self, line):
        known = None
        while not self._closed and (found := line.read()):
            kind, at, size, data = found
            if kind != link.PICTURE:
                continue
            if size != known:
                known = size
                self._source.set_property("caps", Gst.Caps.from_string(f"{_caps(size)},framerate=0/1"))
            buffer = Gst.Buffer.new_wrapped(data)
            buffer.pts = round(at * Gst.SECOND)
            self._source.emit("push-buffer", buffer)

    def _made(self, sink):
        buffer = sink.emit("pull-sample").get_buffer()
        self._frames.append((buffer.pts / Gst.SECOND, buffer))
        return Gst.FlowReturn.OK

    def picture(self, at: float, slack: float):
        at -= self.delay
        frames = self._frames
        while len(frames) > 1 and frames[1][0] <= at + slack:
            frames.popleft()
        return frames[0][1] if frames and frames[0][0] <= at + slack and at - frames[0][0] < STALE else None

    def far(self, _at) -> bool:
        return False

    def close(self):
        self._closed = True
        if self._line:
            self._line.close()
        threading.Thread(target=self.pipeline.set_state, args=(Gst.State.NULL,), daemon=True).start()


class Given:
    """The picture and the sound for Clara Frames Studio, that has them as a source. It only gets them while it uses them."""
    def __init__(self, hello: dict, size: tuple):
        self.hello, self.size = hello, size
        self.bytes = size[0] * size[1] * 3 // 2
        self.taken = None       # None: not there, else if it uses this
        self._todo, self._came = deque(maxlen=60), threading.Event()
        threading.Thread(target=self._loop, daemon=True).start()

    def give(self, kind, at, data):
        if self.taken:
            self._todo.append((kind, at, data))
            self._came.set()

    def _loop(self):
        while True:
            line = None
            try:
                line = link.call(self.hello, 5)
                threading.Thread(target=self._hear, args=(line,), daemon=True).start()
                self.taken = False
                told = 0.0
                while self.taken is not None:
                    self._came.wait(0.2)
                    self._came.clear()
                    if time.monotonic() - told > 1:
                        told = time.monotonic()
                        line.tell({})
                    while self._todo and self.taken:
                        kind, at, data = self._todo.popleft()
                        if kind == link.PICTURE:
                            if at < time.monotonic() - 0.2:     # too late to be of use
                                continue
                            data = data.extract_dup(0, self.bytes)
                        line.send(kind, data, at, self.size if kind == link.PICTURE else (0, 0))
            except (OSError, ValueError):
                pass
            self.taken = None
            self._todo.clear()
            if line:
                line.close()
            time.sleep(1)

    def _hear(self, line):
        try:
            while told := line.told():
                self.taken = bool(told.get("wanted"))
        except (OSError, ValueError):
            pass
        self.taken = None


class Small:
    """A small picture for the page, only when somebody looks."""
    def __init__(self, size, send):
        self.pipeline = Gst.parse_launch(f"appsrc name=in caps={_caps(size)},framerate=0/1 format=time max-buffers=1 leaky-type=upstream ! videoconvertscale add-borders=true ! "
                                         f"video/x-raw,width={SMALL[0]},height={SMALL[1]} ! jpegenc quality=75 ! appsink name=out sync=false emit-signals=true")
        self._send, self._source = send, self.pipeline.get_by_name("in")
        self.pipeline.get_by_name("out").connect("new-sample", self._done)
        self.pipeline.set_state(Gst.State.PLAYING)

    def make(self, buffer):
        self._source.emit("push-buffer", _again(buffer))

    def _done(self, sink):
        buffer = sink.emit("pull-sample").get_buffer()
        self._send(b"P", buffer.extract_dup(0, buffer.get_size()))
        return Gst.FlowReturn.OK


class Picture:
    def __init__(self, conf: dict, send):
        """conf: goes, size, fps, still, and what the screen or the stream needs."""
        self.conf, self.send = conf, send
        self.size, self.fps = tuple(conf["size"]), conf["fps"][0] / conf["fps"][1]
        self.stream = conf["goes"] == "stream"
        self.cues = []          # what has to be seen, from when: the first one counts now
        self.films = {}
        self._lock = threading.Lock()
        self._zero = None       # the moment of the first picture of a stream
        self._look = False
        self._small = None
        self._bytes = 0
        self.failure = None     # (text, the encoder that did it)
        self.late = 0
        self.used = ""
        width, height = self.size
        part = ((width + 1) // 2) * ((height + 1) // 2)
        self.black = Gst.Buffer.new_wrapped(b"\x10" * (width * height) + b"\x80" * (2 * part))
        self.still = Film(conf["still"], 0, self.size) if conf.get("still") else None
        self._last = self.black
        self.given = Given(conf["give"], self.size) if conf["goes"] == "frames" else None
        self.idle = self._open(conf["idle"], 0) if conf.get("idle") else None

    def _open(self, cue: dict, at: float):
        return Live(cue["live"], cue["delay"], self.size) if "live" in cue else Film(cue["path"], at, self.size)

    # -- where it goes
    def _build(self):
        caps = f"{_caps(self.size)},framerate={self.conf['fps'][0]}/{self.conf['fps'][1]}"
        source = f"appsrc name=v caps={caps} format=time max-bytes=0 "
        if self.stream:
            encoder = next((e for e in ENCODERS if has(e[0]) and e[0] not in self.conf["broken"]), None)
            aac = next((a for a in AAC if has(a)), None)
            if not encoder or not aac:
                raise RuntimeError("This computer has no working H.264 or AAC encoder")
            self.used = encoder[0]
            profile = "" if self.used in ("openh264enc", "mfh264enc") else ",profile=high"
            wait = "queue max-size-time=0 max-size-bytes=0 max-size-buffers=0"
            srt = self.conf["location"].startswith("srt://")
            self._ahead = AAC[aac] / 48000
            pipeline = Gst.parse_launch(
                f"{source} ! videoconvert n-threads=2 ! {self.used} name=enc ! video/x-h264{profile} ! h264parse config-interval=-1 ! {wait} ! mux. "
                f"appsrc name=a caps=audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved format=time max-bytes=0 ! audioconvert ! audioresample ! {aac} name=aac ! aacparse ! {wait} ! mux. "
                + ("mpegtsmux name=mux alignment=7 ! srtsink name=out sync=false async=false" if srt else "flvmux name=mux streamable=true ! rtmp2sink name=out sync=false async=false"))
            out = pipeline.get_by_name("out")
            out.set_property("uri" if srt else "location", self.conf["location"])
            set_props(pipeline.get_by_name("enc"), **encoder[1], **{"bitrate": self.conf["bitrate"] * encoder[2], encoder[3]: round(2 * self.fps)})
            set_props(pipeline.get_by_name("aac"), bitrate=160000)
            out.get_static_pad("sink").add_probe(Gst.PadProbeType.BUFFER | Gst.PadProbeType.BUFFER_LIST, self._count)
            return pipeline
        if self.conf["screen"] == "test":
            pipeline = Gst.parse_launch(f"{source} ! fakesink name=out sync=true signal-handoffs=true")
            pipeline.get_by_name("out").connect("handoff", self._seen)
        else:
            from .screens import SINK, Window
            pipeline = Gst.parse_launch(f"{source} ! videoconvert ! {SINK} name=out sync=true")
            out = pipeline.get_by_name("out")
            set_props(out, force_aspect_ratio="true", processing_deadline=0, enable_navigation_events="false", draw_on_shared_texture="false")
            self.window = Window(self.conf["screen"], self.conf["name"], lambda: self.send(b"J", b'{"closed": true}'))
            out.set_window_handle(self.window.handle)
        # Times in the pipeline are those of the clock itself, so a picture is there exactly when it should.
        pipeline.use_clock(Gst.SystemClock.obtain())
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        pipeline.set_base_time(0)
        return pipeline

    def _count(self, _pad, info):
        self._bytes += info.get_buffer().get_size() if info.type & Gst.PadProbeType.BUFFER else info.get_buffer_list().calculate_size()
        return Gst.PadProbeReturn.OK

    def _seen(self, _sink, buffer, _pad):
        """For the tests: how bright the middle of the picture is that is shown now."""
        width, height = self.size
        self.send(b"J", json.dumps({"seen": [time.monotonic(), buffer.extract_dup(width * (height // 2) + width // 2, 1)[0]]}).encode())

    # -- what the engine says
    def take(self, kind: bytes, data: bytes):
        if kind == b"A" and self.given:
            self.given.give(link.SOUND, struct.unpack_from("<d", data)[0], data[8:])
            return
        if kind == b"A":
            at = struct.unpack_from("<d", data)[0] - self._ahead
            if self._zero is not None and at >= self._zero:
                buffer = Gst.Buffer.new_wrapped(data[8:])
                buffer.pts = round((at - self._zero) * Gst.SECOND)
                buffer.duration = (len(data) - 8) // 8 * Gst.SECOND // 48000
                self._sound.emit("push-buffer", buffer)
            return
        order = json.loads(data)
        with self._lock:
            if "cue" in order:
                cue = order["cue"]
                self.cues = [c for c in self.cues if c["from"] < cue["from"]] + [cue]
            if "soon" in order:
                self.soon = order["soon"]
                self._prepare()
        if "look" in order:
            self._look = True

    def _prepare(self):
        """Films that are needed soon are open. The others are closed."""
        wanted = {s["film"]: s for s in self.soon}
        used = {c["film"] for c in self.cues}
        for id in [i for i in self.films if i not in wanted and i not in used]:
            self.films.pop(id).close()
        for id, s in wanted.items():
            if id not in self.films:
                self.films[id] = self._open(s, s.get("at", 0))

    soon, _ahead = (), 0.0

    # -- the pictures
    def _picture(self, at: float):
        while len(self.cues) > 1 and self.cues[1]["from"] <= at + 1e-6:
            self.cues.pop(0)
        cue = self.cues[0] if self.cues and self.cues[0]["from"] <= at + 1e-6 else None
        if cue and cue["film"]:
            place = at - cue.get("zero", 0)
            if cue.get("loop"):
                place = cue["start"] + (place - cue["start"]) % cue["loop"]
            film = self.films.get(cue["film"])
            if film and film.far(place):
                film.close()
                film = None
            if not film:
                film = self.films[cue["film"]] = self._open(cue, max(0.0, place + 0.3 if at - cue["from"] > 0.5 else place))
            found = film.picture(place, 0.25 / self.fps)
            if found or (not film.failed and at - cue["from"] < HOLD):
                return found or self._last
        found = self.idle and self.idle.picture(at, 0)
        return found or self.still and self.still.picture(1e9, 0) or self.black

    def run(self):
        if self.given:
            return self._run_given()
        pipeline = self._build()
        log.warning("built")
        source, self._sound = pipeline.get_by_name("v"), pipeline.get_by_name("a")
        bus, step = pipeline.get_bus(), 1 / self.fps
        length = round(step * Gst.SECOND)
        if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            self._wrong(bus.timed_pop_filtered(Gst.SECOND, Gst.MessageType.ERROR))
        began = moved = time.monotonic()
        n, told, seen = math.ceil((began + 2 * EARLY) * self.fps), 0.0, -1
        if self.stream:
            self._zero = n * step
        while True:
            now, at = time.monotonic(), n * step
            if at - now > EARLY:
                time.sleep(min(0.02, at - now - EARLY))
                continue
            if at < now and not self.stream:
                skip = math.ceil((now + EARLY - at) * self.fps)     # the computer stood still
                n, self.late = n + skip, self.late + skip
                continue
            with self._lock:
                self._last = found = self._picture(at)
            data = _again(found)
            data.pts, data.dts, data.duration = round((at - (self._zero or 0)) * Gst.SECOND), Gst.CLOCK_TIME_NONE, length
            source.emit("push-buffer", data)
            if self._look:
                self._look = False
                self._small = self._small or Small(self.size, self.send)
                self._small.make(found)
            n += 1
            msg = bus.pop_filtered(Gst.MessageType.ERROR | Gst.MessageType.EOS)
            if msg:
                self._wrong(msg)
            if self.stream:
                if self._bytes != seen:
                    seen, moved = self._bytes, now
                elif now - moved > STUCK:
                    raise RuntimeError("The stream server does not take the picture")
                if source.get_property("current-level-buffers") > 3 * self.fps:
                    raise RuntimeError("This computer is too slow for this picture. Choose a smaller size")
                if pipeline.get_by_name("out").get_static_pad("sink").is_linked() and self._behind(pipeline) > 5:
                    raise RuntimeError("The connection is too slow")
            elif told and getattr(self, "window", None) and not self.window.there():
                raise RuntimeError("The screen is gone")
            if now - told > 1:
                told = now
                self.send(b"J", json.dumps({"running": bool(self._bytes) if self.stream else now - began > 0.5, "late": self.late}).encode())

    def _run_given(self):
        """Without a sink of our own: Clara Frames Studio shows them at their moment."""
        step, told = 1 / self.fps, 0.0
        n = math.ceil((time.monotonic() + 2 * EARLY) * self.fps)
        while True:
            now, at = time.monotonic(), n * step
            if at - now > EARLY:
                time.sleep(min(0.02, at - now - EARLY))
                continue
            if at < now:
                skip = math.ceil((now + EARLY - at) * self.fps)
                n, self.late = n + skip, self.late + skip
                continue
            with self._lock:
                self._last = found = self._picture(at)
            self.given.give(link.PICTURE, at, found)
            if self._look:
                self._look = False
                self._small = self._small or Small(self.size, self.send)
                self._small.make(found)
            n += 1
            if now - told > 0.5:
                told = now
                self.send(b"J", json.dumps({"running": True, "late": self.late, "taken": self.given.taken}).encode())

    @staticmethod
    def _behind(pipeline) -> float:
        """Seconds of compressed picture that wait for the connection."""
        pad = pipeline.get_by_name("mux").iterate_sink_pads()
        most = 0
        while True:
            ok, p = pad.next()
            if ok != Gst.IteratorResult.OK:
                return most / Gst.SECOND
            waiting = p.get_peer().get_parent_element()
            most = max(most, waiting.get_property("current-level-time"))

    def _wrong(self, msg):
        if msg and msg.type == Gst.MessageType.ERROR:
            error = msg.parse_error()
            log.warning("%s", error)
            name = msg.src.get_name() if msg.src else ""
            if name == "enc":
                self.failure = self.used
            raise RuntimeError("The stream server does not answer or refuses the key" if name == "out" and self.stream else error[0].message)
        raise RuntimeError("The picture stopped" if self.stream else "This screen does not work")


def main():
    # Only messages go to the engine. What a driver prints goes elsewhere. And no driver finds the pipe of the orders: on Windows
    # a DLL that asks what stdin is, waits until the read of `listen` is done, which can take forever.
    read, out = os.fdopen(os.dup(0), "rb"), os.fdopen(os.dup(1), "wb")
    nothing = os.open(os.devnull, os.O_RDWR)
    os.dup2(nothing, 0)
    try:
        os.dup2(2, 1)
    except OSError:     # the window of Windows has no stderr
        os.dup2(nothing, 1)
    lock = threading.Lock()

    def send(kind: bytes, data: bytes):
        with lock:
            try:
                out.write(pack(kind, data))
                out.flush()
            except OSError:
                os._exit(0)
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.winmm.timeBeginPeriod(1)
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000003)      # the screen stays on
    import faulthandler
    faulthandler.dump_traceback_later(8, repeat=False)
    log.warning("child begins")
    first = unpack(read)
    log.warning("child has %s", first)
    if not first:
        return
    picture = Picture(json.loads(first[1]), send)

    def listen():
        while message := unpack(read):
            try:
                picture.take(*message)
            except Exception:  # noqa: BLE001
                log.exception("The picture did not understand the engine")
        os._exit(0)     # the engine is gone
    threading.Thread(target=listen, daemon=True).start()
    try:
        picture.run()
    except Exception as e:  # noqa: BLE001 - the engine starts it again
        log.warning("The picture stopped: %r", e)
        send(b"J", json.dumps({"error": str(e) or type(e).__name__, "broken": picture.failure}).encode())
    os._exit(1)
