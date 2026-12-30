"""The mixer: which input is live, the fades, the overlays and the sound."""
import logging
import re
import sys
import threading
import time
import uuid
from urllib.parse import urlsplit

import numpy as np

from . import processing
from .autocut import Director
from .clara import ClaraOutput
from .clips import Clips
from .clara_link import ClaraError, call
from .config import FORMATS, allowed_origins
from .devices import Devices, capabilities
from .frames import Reporter
from .gst import Gst
from .local import Local, Programme
from .outputs import SECRET, Encoder, Output, rtmp_location, srt_location
from .problem import Problem
from .processing import BLOCK, LATENCY, RATE, Processor
from .runner import CLOCK, Runner, peaks
from .sharing import Sharing, place
from .sources import AUDIO_CAPS, Source
from .vmix import HOST, Vmix

log = logging.getLogger("studio")

MAX_INPUTS, MAX_OVERLAYS = 10, 4
MOST_DELAY = 3000   # milliseconds that the sound of an input can wait
MIX_LATENCY = 80 * Gst.MSECOND
KINDS = ("camera", "audio", "ndi", "sdi", "url", "test", "clara")
OUTPUTS = ("rtmp", "srt", "clara", "record", "ndi", "sdi")
OVERLAY_PATH = re.compile(r"/api/public/(scene|overlay)/[\w-]+/overlay")


class Slot:
    """A place in the mixer. All places exist from the start, because changing a running mixer
    could disturb the broadcast."""
    def __init__(self, index, video, audio, video_pad, audio_pad):
        self.index, self.video, self.audio = index, video, audio
        self.video_pad, self.audio_pad = video_pad, audio_pad
        self.owner = None


class Program(Runner):
    def __init__(self, engine):
        super().__init__("mixer")
        self.engine = engine
        self.slots, self.overlay_slots = [], []
        self.level = []
        self.ready = threading.Event()

    def build(self):
        width, height, num, den = self.engine.fmt
        size = f"width={width},height={height},framerate={num}/{den},pixel-aspect-ratio=1/1"
        parts = [
            f"compositor name=mix background=black force-live=true ignore-inactive-pads=true latency={MIX_LATENCY} ! video/x-raw,format=A420,{size},colorimetry=bt709 ! "
            # The compositor only keeps overlays see-through when its own output has transparency too.
            f"videoconvert ! video/x-raw,format=I420,{size},colorimetry=bt709 ! tee name=t "
            "t. ! queue max-size-buffers=5 ! appsink name=video sync=false emit-signals=true max-buffers=5 drop=true "
            "t. ! queue leaky=downstream max-size-buffers=1 ! videorate drop-only=true ! video/x-raw,framerate=[0/1,25/1] ! "
            "videoconvertscale ! video/x-raw,width=960,height=540,colorimetry=1:4:0:0 ! jpegenc quality=75 ! "
            "appsink name=thumb sync=false emit-signals=true max-buffers=1 drop=true "
            f"audiomixer name=amix force-live=true ignore-inactive-pads=true latency={MIX_LATENCY} output-buffer-duration=10000000 ! {AUDIO_CAPS} ! queue ! "
            "appsink name=raw async=false sync=false emit-signals=true max-buffers=100 "
            # In between, processing.py works on the sound.
            f"appsrc name=done is-live=true format=time ! {AUDIO_CAPS} ! level interval=100000000 ! "
            "queue ! appsink name=audio async=false sync=false emit-signals=true max-buffers=100 drop=true "
            # Black and silence, so there is always a broadcast, also without any input.
            f"videotestsrc is-live=true pattern=black ! video/x-raw,format=A420,{size},colorimetry=bt709 ! queue ! mix. "
            f"audiotestsrc is-live=true wave=silence ! {AUDIO_CAPS} ! queue ! amix. "]
        for i in range(MAX_INPUTS):
            parts.append(f"appsrc name=v{i} is-live=true format=time max-buffers=4 leaky-type=downstream ! mix. "
                         f"appsrc name=a{i} is-live=true format=time max-bytes=0 max-time={(MOST_DELAY + 1000) * Gst.MSECOND} leaky-type=downstream ! amix. ")
        for i in range(MAX_OVERLAYS):
            parts.append(f"appsrc name=o{i} is-live=true format=time max-buffers=4 leaky-type=downstream ! mix. ")
        pipeline = Gst.parse_launch("".join(parts))
        get = pipeline.get_by_name
        pad = lambda el: el.get_static_pad("src").get_peer()  # noqa: E731
        self.slots = [Slot(i, get(f"v{i}"), get(f"a{i}"), pad(get(f"v{i}")), pad(get(f"a{i}"))) for i in range(MAX_INPUTS)]
        self.overlay_slots = [Slot(i, get(f"o{i}"), None, pad(get(f"o{i}")), None) for i in range(MAX_OVERLAYS)]
        for s in self.slots:
            s.video_pad.set_property("alpha", 0.0)
            s.audio_pad.set_property("volume", 0.0)
        self.sound = Processor(self.engine.conf["processing"], self.volume)
        self.done = get("done")
        self.done.set_property("caps", Gst.Caps.from_string(AUDIO_CAPS))
        self._rest, self._sound_at = b"", None
        get("raw").connect("new-sample", self._process)
        for i, s in enumerate(self.overlay_slots):
            s.video_pad.set_property("alpha", 0.0)
            s.video_pad.set_property("zorder", 100 + i)
        get("video").connect("new-sample", self._out, True)
        get("audio").connect("new-sample", self._out, False)
        get("thumb").connect("new-sample", self._thumb)
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        self.engine.base_time = CLOCK.get_time()
        pipeline.set_base_time(self.engine.base_time)
        return pipeline

    @property
    def volume(self) -> float:
        return 0.0 if self.engine.conf["muted"] else self.engine.conf["volume"]

    def set_sound(self):
        self.sound.set(self.engine.conf["processing"], self.volume)

    def _process(self, sink):
        sample = sink.emit("pull-sample")
        if not sample:
            return Gst.FlowReturn.OK
        buf = sample.get_buffer()
        size = BLOCK * 8    # two channels of four bytes
        held = len(self._rest) // 8 * Gst.SECOND // RATE
        if self._sound_at is None or abs(buf.pts - held - self._sound_at) > 5 * Gst.MSECOND:
            self._rest, held, self._sound_at = b"", 0, buf.pts
        data = self._rest + buf.extract_dup(0, buf.get_size())
        for start in range(0, len(data) - size + 1, size):
            block = np.frombuffer(data, "<f4", BLOCK * 2, start).reshape(-1, 2).T
            out = Gst.Buffer.new_wrapped(self.sound.process(block).T.astype("<f4").tobytes())
            # It comes out a bit late, so it gets the time of when it went in.
            pts, self._sound_at = self._sound_at - int(LATENCY * Gst.SECOND), self._sound_at + BLOCK * Gst.SECOND // RATE
            if pts >= 0:
                out.pts, out.duration = pts, BLOCK * Gst.SECOND // RATE
                self.done.emit("push-buffer", out)
        self._rest = data[len(data) // size * size:]
        return Gst.FlowReturn.OK

    def on_playing(self):
        self.state, self.error = "running", ""
        self.ready.set()

    def on_message(self, msg):
        found = peaks(msg)
        if found is not None:
            self.level = found

    def _out(self, sink, is_video):
        sample = sink.emit("pull-sample")
        if sample:
            self.engine.on_program(sample, is_video)
        return Gst.FlowReturn.OK

    def _thumb(self, sink):
        sample = sink.emit("pull-sample")
        if sample:
            buf = sample.get_buffer()
            self.engine.picture = buf.extract_dup(0, buf.get_size())
            self.engine.on_thumb("program", self.engine.picture)
        return Gst.FlowReturn.OK

    def failed(self, message):
        self.ready.clear()
        threading.Thread(target=self.engine.mixer_failed, daemon=True).start()


class Engine:
    def __init__(self, store):
        self.store = store
        self.conf = store.load()
        self.devices = Devices()
        self.device_list = []
        self.capabilities = {}
        self.base_time = 0
        self.lock = threading.RLock()
        self.program = None
        self.encoder = None
        self.sources = {}           # input or overlay id -> Source
        self.outputs = {}           # output id -> Output that was started
        self.outputs_running = ()   # the same as a tuple, for the threads that handle pictures
        self.live = None
        self.preview = None
        self.overlays_on = set()
        self._gains = {}            # input id -> [now, target] picture and sound of an input, 0 to 1
        self._overlay_gains = {}
        self._fade = 0
        self._mixing = threading.Event()
        self.auto_cut = False       # off after a start: somebody has to choose it
        self.director = Director()
        self._cut_at = 0
        self.talking = None         # somebody speaks, or did just now. None: no microphone to listen to
        self._heard_at = float("-inf")
        self.vmix_levels = {}       # vMix input -> dB, for the inputs that can be heard there
        self._manual_at = float("-inf")     # the last cut by hand
        self._manual_time = 0               # the same as the clock on the wall
        self._black = False         # somebody chose black, so the automatic cuts leave it
        self.picture = None         # the newest JPEG of the broadcast itself
        self.reporter = Reporter(self)
        self.vmix = Vmix(self)
        self.clips = Clips(self)
        self.sharing = Sharing(self)
        self.local = Local(self)        # the other Clara programs on this computer
        self.programme = Programme()    # what they get of the broadcast itself
        self.on_thumb = lambda name, jpeg: None
        self.on_change = lambda: None

    @property
    def fmt(self):
        return FORMATS[self.conf["format"]]

    # -- start and stop
    def start(self):
        self.devices.start()
        self.scan()
        with self.lock:
            self._start_mixer()
        threading.Thread(target=self._mix_loop, name="fades", daemon=True).start()
        threading.Thread(target=self._auto_cut_loop, name="auto cut", daemon=True).start()
        self.reporter.start()
        self.vmix.start()
        self.clips.start()
        self.sharing.start()
        self.local.start()

    def scan(self):
        self.device_list = self.devices.refresh()
        self.capabilities = capabilities()

    def all_devices(self) -> list:
        return [*self.device_list, *self.local.devices()]

    def _start_mixer(self):
        self.program = Program(self)
        self.program.start()
        if not self.program.ready.wait(15):
            raise RuntimeError(f"The mixer does not start: {self.program.error}")
        for spec in self.conf["inputs"]:
            self._open(spec, self.program.slots)
        for spec in self.conf["overlays"]:
            self._open(spec, self.program.overlay_slots)

    def _stop_mixer(self):
        self._stop_all(self.sources.values())
        self.sources = {}
        if self.program:
            self.program.stop()

    def mixer_failed(self):
        """The mixer restarts itself, the inputs have to be connected to the new one."""
        if not self.program.ready.wait(30):
            return
        with self.lock:
            self._stop_all(self.sources.values())
            self.sources = {}
            for spec in self.conf["inputs"]:
                self._open(spec, self.program.slots)
            for spec in self.conf["overlays"]:
                self._open(spec, self.program.overlay_slots)
            self._stop_all([o for o in self.outputs.values() if not o.encoded])
            for o in self.outputs.values():
                if not o.encoded:
                    o.start()
            if self.encoder:
                self.encoder.stop()
                self.encoder.start()

    def stop(self):
        self.local.stop()
        self.sharing.stop()
        self.clips.stop()
        with self.lock:
            self._mixing.set()
            self.reporter.stop()
            self.vmix.stop()
            self._stop_all(list(self.outputs.values()))
            self.outputs_running = ()
            if self.encoder:
                self.encoder.stop()
            self._stop_mixer()
            self.devices.stop()

    @staticmethod
    def _stop_all(runners):
        threads = [threading.Thread(target=r.stop, kwargs={"wait": 15}) for r in runners]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

    def _open(self, spec, slots):
        slot = next((s for s in slots if s.owner is None), None)
        if not slot:
            raise Problem(f"The studio is full: {len(slots)} is the maximum")
        slot.owner = spec["id"]
        source = Source(self, spec, slot)
        self.sources[spec["id"]] = source
        if not source.remote:
            self.sharing.release(spec)
        source.start()

    def _close(self, source_id):
        source = self.sources.pop(source_id, None)
        if source:
            source.stop()
            source.slot.video_pad.set_property("alpha", 0.0)
            if source.slot.audio_pad:
                source.slot.audio_pad.set_property("volume", 0.0)
            source.slot.owner = None

    def _save(self):
        self.store.save(self.conf)
        self.on_change()

    def _spec(self, group, item_id):
        spec = next((s for s in self.conf[group] if s["id"] == item_id), None)
        if not spec:
            raise Problem("This item no longer exists")
        return spec

    # -- inputs
    def add_input(self, kind, name, device=None, device_id=None, computer=None, **_):
        if kind not in KINDS:
            raise Problem("Unknown kind of input")
        spec = {"id": uuid.uuid4().hex, "kind": kind, "name": text(name) or "Input", "volume": 1.0, "muted": False,
                "follow": kind != "audio", "delay_ms": 0}
        if computer:
            found = self.sharing.remote(computer, device_id)
            spec.update(kind=found["kind"], computer=computer, device_id=device_id, follow=found["kind"] != "audio")
        elif kind in ("camera", "audio"):
            if not isinstance(device_id, str):
                raise Problem("Choose a device")
            spec["device_id"] = device_id
        elif kind == "sdi":
            spec["device"] = int(device)
        elif kind in ("ndi", "clara"):
            spec["device"] = text(device)
        elif kind == "url":
            url = text(device, 1000)
            if urlsplit(url).scheme not in ("rtsp", "rtsps", "srt", "http", "https", "rtmp", "rtmps"):
                raise Problem("The address must start with rtsp://, srt://, rtmp:// or https://")
            spec["device"] = url
        with self.lock:
            same = [s for s in self.conf["inputs"] if (s.get("computer"), place_of(s)) == (spec.get("computer"), place_of(spec))
                    and (computer or kind not in ("test", "url"))]
            if same:
                raise Problem(f"This is already in the studio as {same[0]['name']}")
            self._open(spec, self.program.slots)
            self.conf["inputs"].append(spec)
            self._save()
        return spec["id"]

    def update_input(self, id, **changes):
        with self.lock:
            spec = self._spec("inputs", id)
            if "name" in changes:
                spec["name"] = text(changes["name"]) or spec["name"]
            if "volume" in changes:
                spec["volume"] = clamp(changes["volume"], 0, 2)
            if "delay_ms" in changes:
                spec["delay_ms"] = int(clamp(changes["delay_ms"], 0, MOST_DELAY))
            for flag in ("muted", "follow"):
                if flag in changes:
                    spec[flag] = bool(changes[flag])
            self._save()

    def remove_input(self, id):
        with self.lock:
            spec = self._spec("inputs", id)
            if self.live == id and self.on_air:
                raise Problem("This input is live. Switch to another input first")
            self._close(id)
            self.conf["inputs"].remove(spec)
            self._gains.pop(id, None)
            auto = self.conf["auto_cut"]
            auto["links"] = {sound: camera for sound, camera in auto["links"].items() if id not in (sound, camera)}
            auto["wide"] = "" if auto["wide"] == id else auto["wide"]
            self.auto_cut = self.auto_cut and bool(auto["links"])
            talk = self.conf["talk"]
            talk["mics"] = talk["mics"] and [m for m in talk["mics"] if m != id]
            clips = self.conf["clips"]
            for group in ("cameras", "sounds"):
                clips[group] = clips[group] and [i for i in clips[group] if i != id]
            self.live = None if self.live == id else self.live
            self.preview = None if self.preview == id else self.preview
            self._save()

    def restart_input(self, id):
        with self.lock:
            source = self.sources.get(id)
            if source:
                source.stop()
                source.start()

    # -- switching
    def set_preview(self, id):
        self._spec("inputs", id)
        self.preview = id
        self.on_change()

    def take(self, id=None, fade=False):
        """Put an input live: at once, or with a fade. Whoever does this takes over: the automatic cuts pause."""
        with self.lock:
            self._cut(id, fade)
            self.manual_cut()

    def cue(self, type, do, target="", vmix=False, fade=False, volume=100, forced=False) -> dict:
        """One block of a show that runs in Clara Frames. Whoever cuts by hand goes before the show."""
        if type == "camera" and self.hands_on and not forced:
            return {"busy": True}
        if vmix:
            self.vmix.cue(type, do, target, fade, volume)
        elif type == "camera":
            with self.lock:
                if do == "follow":
                    self.set_auto_cut(on=True)
                elif do == "black":
                    self._black = True
                    self.auto_cut = False
                    self.preview, self.live = self.live or self.preview, None
                    self._fade = self.conf["transition_ms"] / 1000 if fade else 0
                else:
                    self._cut(target, fade, keep_preview=True)
                    self.auto_cut = False   # the show decides, until a block says that the camera follows the voice
                self.on_change()
        elif type == "sound":
            self.update_input(target, **({"volume": volume / 100} if do == "volume" else {"muted": do == "off"}))
        elif type == "broadcast":
            (self.start_output if do == "on" else self.stop_output)(target)
        else:
            raise Problem("Clara Frames Studio is too old for this block")
        return {}

    def _cut(self, id, fade, keep_preview=False):
        with self.lock:
            target = id or self.preview
            if target is None:
                raise Problem("Choose an input for the preview first")
            if self._spec("inputs", target)["kind"] == "audio":
                raise Problem("This input has no picture")
            old, self.live, self._black = self.live, target, False
            self._cut_at = time.monotonic()
            if old != target:
                if not keep_preview or self.preview in (None, target):
                    self.preview = old
                old_slot = self.sources[old].slot if old in self.sources else None
                for source in self.sources.values():
                    if source.kind != "overlay":
                        # The new input fades in on top of the old one, which stays until it is covered.
                        source.slot.video_pad.set_property(
                            "zorder", 50 if source.slot is self.sources[target].slot else 40 if source.slot is old_slot else 1)
            self._fade = self.conf["transition_ms"] / 1000 if fade else 0
            self.on_change()

    def fade_to_black(self):
        with self.lock:
            self.manual_cut()
            self._black = True
            self.preview, self.live = self.live or self.preview, None
            self._fade = self.conf["transition_ms"] / 1000
            self.on_change()

    def set_volume(self, volume=None, muted=None, **_):
        """Of the whole broadcast, for all outputs together."""
        with self.lock:
            if volume is not None:
                self.conf["volume"] = clamp(volume, 0, 1.5)
            if muted is not None:
                self.conf["muted"] = bool(muted)
            self.program.set_sound()
            self._save()

    def set_processing(self, **changes):
        """The sound processing of the whole broadcast."""
        with self.lock:
            try:
                self.conf["processing"] = processing.clean(changes, self.conf["processing"])
            except ValueError:
                raise Problem("These settings for the sound do not exist") from None
            self.program.set_sound()
            self._save()

    def set_transition(self, ms):
        with self.lock:
            self.conf["transition_ms"] = int(clamp(ms, 100, 5000))
            self._save()

    # -- automatic cuts: the camera follows who is speaking
    def set_auto_cut(self, on=None, **changes):
        with self.lock:
            sounds = {s["id"] for s in self.conf["inputs"]}
            cameras = {s["id"] for s in self.conf["inputs"] if s["kind"] != "audio"}
            auto = auto_cut_rules(self.conf["auto_cut"], sounds, cameras, **changes)
            on = self.auto_cut if on is None else bool(on)
            if on and not auto["links"]:
                raise Problem("Choose a camera for at least one microphone first")
            if on and not self.auto_cut:
                self.director, self._black = Director(), False
                self.end_pause()
            self.conf["auto_cut"], self.auto_cut = auto, on
            self._save()

    def set_vmix(self, on=None, host=None, **changes):
        """The automatic cuts in vMix, and on which computer vMix runs."""
        with self.lock:
            conf, vmix = dict(self.conf["vmix"]), self.vmix
            if host is not None:
                conf["host"] = text(host, 253) or "127.0.0.1"
                if not HOST.fullmatch(conf["host"]):
                    raise Problem("This is not the address of a computer")
            if changes:
                inputs = vmix.seen["inputs"] if vmix.seen else None
                if inputs is None:
                    raise Problem("vMix is not connected")
                conf = auto_cut_rules(conf, {i["id"] for i in inputs if i["sound"]}, {i["id"] for i in inputs if i["picture"]}, **changes)
            on = vmix.auto if on is None else bool(on)
            if on and not conf["links"]:
                raise Problem("Choose a camera for at least one microphone first")
            if on and not vmix.auto:
                vmix.director = Director()
                self.end_pause()
            moved = conf["host"] != self.conf["vmix"]["host"]
            self.conf["vmix"], vmix.auto = conf, on
            self._save()
        if moved:
            vmix.reconnect()

    # -- overlays wait while somebody speaks
    def talk_mics(self) -> list:
        """The inputs that count as a microphone. Not chosen yet: those of the automatic cuts, or every sound input."""
        chosen = self.conf["talk"]["mics"]
        if chosen is None:
            chosen = [*self.conf["auto_cut"]["links"], *self.conf["vmix"]["links"]] or [s["id"] for s in list(self.conf["inputs"]) if s["kind"] == "audio"]
        return chosen

    def manual_cut(self):
        """Somebody cut by hand, here or in vMix. Automatic cuts and overlays leave the picture alone for a while."""
        self._manual_at, self._manual_time = time.monotonic(), int(time.time())
        self.on_change()

    def end_pause(self):
        self._manual_at = float("-inf")
        self.on_change()

    @property
    def hands_on(self) -> bool:
        return time.monotonic() - self._manual_at < self.conf["talk"]["after_cut"]

    def set_talk(self, on=None, mics=None, threshold=None, quiet=None, after_cut=None, **_):
        with self.lock:
            talk = dict(self.conf["talk"])
            if on is not None:
                talk["on"] = bool(on)
            if mics is not None:
                known = {s["id"] for s in self.conf["inputs"]} | {i["id"] for i in self.vmix.state()["inputs"] if i["sound"]} | set(self.vmix_levels) | set(self.talk_mics())
                talk["mics"] = [m for m in dict.fromkeys(mics) if m in known]
            if threshold is not None:
                talk["threshold"] = clamp(threshold, -60, -10)
            if quiet is not None:
                talk["quiet"] = clamp(quiet, 1, 30)
            if after_cut is not None:
                talk["after_cut"] = int(clamp(after_cut, 0, 3600))
            self.conf["talk"] = talk
            self._save()

    def heard_levels(self) -> dict:
        """The dB of everything that can be heard, here and in vMix."""
        levels = dict(self.vmix_levels)
        levels.update({i: max(s.level or [-90]) for i, s in dict(self.sources).items() if s.kind != "overlay" and not s.spec["muted"]})
        return levels

    # -- conversations are recorded by themselves
    def set_clips(self, **changes):
        self.clips.set(**changes)

    def conversation_text(self, id):
        return self.clips.text(id)

    def open_conversation(self, id):
        self.clips.open(id)

    def delete_conversation(self, id):
        self.clips.delete(id)

    def _listen_step(self, now):
        """Any sound counts at once: an overlay that waits for a cough is better than one over a voice."""
        talk, levels = self.conf["talk"], self.heard_levels()
        heard = [levels[m] for m in self.talk_mics() if m in levels] if talk["on"] else []
        if any(db >= talk["threshold"] for db in heard):
            self._heard_at = now
        self.talking = now - self._heard_at < talk["quiet"] if heard else None

    def _auto_cut_loop(self):
        while not self._mixing.wait(0.1):
            try:
                self._listen_step(time.monotonic())
                self._auto_cut_step(time.monotonic())
            except Problem:  # the input was removed just now
                pass
            except Exception:  # noqa: BLE001 - the broadcast goes on
                log.exception("Automatic cut failed")

    def _auto_cut_step(self, now):
        auto = self.conf["auto_cut"]
        if not self.auto_cut or self._black:
            return
        sources = dict(self.sources)
        works = {i for i, s in sources.items() if s.state == "running" and (s.picture or s.kind == "audio")}
        levels = {i: max(sources[i].level or [-90]) for i in auto["links"] if i in works and not sources[i].spec["muted"]}
        links = {s: c for s, c in auto["links"].items() if c in works}
        wide = auto["wide"] if auto["wide"] in works else ""
        target = self.director.look(now, levels, links, wide, self.live, auto["threshold"])
        if target and target != self.live and not self.hands_on and (now - self._cut_at >= auto["min_shot"] or self.live not in works):
            with self.lock:
                if self.auto_cut and not self._black and not self.hands_on:  # nobody took over in the meantime
                    self._cut(target, auto["fade"], keep_preview=True)

    def _mix_loop(self):
        """Moves pictures and sound to where they should be, 200 times a second at most."""
        last, awake = time.monotonic(), False
        while not self._mixing.wait(0.005):
            now = time.monotonic()
            passed, last = now - last, now
            step = passed / self._fade if self._fade else 1
            sound_step = passed / max(self._fade, 0.03)  # a few hundredths, so a cut does not click
            if awake != (self.on_air or self.conf["clips"]["on"] or bool(self.sharing.shares)):
                awake = not awake
                keep_awake(awake)
            covered = self._gains.get(self.live, [0, 0])[0] >= 1
            for source in list(self.sources.values()):
                spec, slot = source.spec, source.slot
                if source.kind == "overlay":
                    on = 1 if spec["id"] in self.overlays_on else 0
                    gain = move(self._overlay_gains.get(spec["id"], 0), on, passed / 0.3)
                    self._overlay_gains[spec["id"]] = gain
                    setp(slot.video_pad, "alpha", gain)
                    continue
                gains = self._gains.setdefault(spec["id"], [0, 0])
                is_live = spec["id"] == self.live
                if is_live:
                    gains[0] = move(gains[0], 1, step)
                elif self.live is None:
                    gains[0] = move(gains[0], 0, step)
                elif covered:
                    gains[0] = 0
                setp(slot.video_pad, "alpha", gains[0])
                heard = 0 if spec["muted"] else 1 if is_live or not spec["follow"] else 0
                gains[1] = move(gains[1], heard, sound_step)
                setp(slot.audio_pad, "volume", gains[1] * spec["volume"])

    # -- overlays
    def add_overlay(self, name, url, scene_id=None, **_):
        parts = urlsplit(url if isinstance(url, str) else "")
        if f"{parts.scheme}://{parts.netloc}" not in allowed_origins() or not OVERLAY_PATH.fullmatch(parts.path):
            raise Problem("Only overlays from Clara Frames can be used")
        spec = {"id": uuid.uuid4().hex, "kind": "overlay", "name": text(name) or "Overlay", "device": url,
                "scene_id": text(scene_id)}
        with self.lock:
            if any(s["device"] == url for s in self.conf["overlays"]):
                raise Problem("This overlay is already in the studio")
            self._open(spec, self.program.overlay_slots)
            self.conf["overlays"].append(spec)
            self._save()
        return spec["id"]

    def show_overlay(self, id, on):
        self._spec("overlays", id)
        (self.overlays_on.add if on else self.overlays_on.discard)(id)
        self.on_change()

    def remove_overlay(self, id):
        with self.lock:
            spec = self._spec("overlays", id)
            self.overlays_on.discard(id)
            self._close(id)
            self.conf["overlays"].remove(spec)
            self._save()

    def usable(self) -> dict:
        """What a show can use here. Clara Frames remembers it, so a show can be drawn on any computer."""
        conf, seen = self.conf, self.vmix.seen
        return {"inputs": [{"id": s["id"], "name": s["name"], "picture": s["kind"] != "audio", "sound": True} for s in list(conf["inputs"])],
                "outputs": [{"id": s["id"], "name": s["name"]} for s in list(conf["outputs"])],
                "vmix": [{"id": i["id"][:200], "name": i["name"][:300], "picture": i["picture"], "sound": i["sound"]}
                         for i in seen["inputs"][:1000]] if seen else None}

    # -- outputs
    @property
    def on_air(self) -> bool:
        return bool(self.outputs)

    def save_output(self, kind=None, name=None, id=None, url=None, key=None, device=None, interlaced=None,
                    site=None, endpoint=None, endpoint_name=None, **_):
        with self.lock:
            spec = dict(self._spec("outputs", id)) if id else {"id": uuid.uuid4().hex, "kind": kind}
            if spec["kind"] not in OUTPUTS:
                raise Problem("Unknown kind of output")
            if id in self.outputs:
                raise Problem("Stop this output before you change it")
            spec["name"] = text(name) or spec.get("name") or spec["kind"].upper()
            if spec["kind"] in ("rtmp", "srt"):
                spec["url"] = text(url, 1000) or spec.get("url", "")
                if key:  # an empty key keeps the saved one
                    spec[SECRET] = text(key, 1000)
                try:
                    (rtmp_location if spec["kind"] == "rtmp" else srt_location)(spec["url"], spec.get(SECRET, ""))
                except ValueError as e:
                    raise Problem(str(e)) from None
            if spec["kind"] == "clara":
                spec["site"] = text(site) or spec.get("site", "")
                spec["endpoint"] = text(endpoint) or spec.get("endpoint", "")
                spec["endpoint_name"] = text(endpoint_name) or spec.get("endpoint_name", "")
                self._clara_key(spec["site"])
                if not spec["endpoint"]:
                    raise Problem("Choose a video endpoint")
                if any(s["kind"] == "clara" and s["endpoint"] == spec["endpoint"] and s["id"] != spec["id"] for s in self.conf["outputs"]):
                    raise Problem("There is already an output to this video endpoint")
            if spec["kind"] == "sdi":
                spec["device"] = int(device if device is not None else spec["device"])
                spec["interlaced"] = bool(interlaced if interlaced is not None else spec.get("interlaced"))
            if id:
                self.conf["outputs"][self.conf["outputs"].index(self._spec("outputs", id))] = spec
            else:
                self.conf["outputs"].append(spec)
            self._save()
        return spec["id"]

    def remove_output(self, id):
        with self.lock:
            if id in self.outputs:
                raise Problem("Stop this output before you remove it")
            self.conf["outputs"].remove(self._spec("outputs", id))
            self._save()

    def start_output(self, id):
        with self.lock:
            spec = self._spec("outputs", id)
            if id in self.outputs:
                return
            if spec["kind"] == "sdi" and any(
                    s["kind"] == "sdi" and not s.get("computer") and s["device"] == spec["device"] for s in self.conf["inputs"]):
                raise Problem("This SDI connection is already used as an input")
            output = (ClaraOutput(self, spec, self._clara_key(spec["site"])) if spec["kind"] == "clara"
                      else Output(self, spec))
            if output.encoded and not self.encoder:
                self.encoder = Encoder(self)
                self.encoder.start()
            self.outputs[id] = output
            self.sharing.release(spec)
            output.start()
            self.outputs_running = tuple(self.outputs.values())
            self.on_change()

    def stop_output(self, id):
        with self.lock:
            output = self.outputs.get(id)
            if not output:
                return
            output.stop(wait=20)
            del self.outputs[id]
            self.outputs_running = tuple(self.outputs.values())
            if self.encoder and not any(o.encoded for o in self.outputs_running):
                encoder, self.encoder = self.encoder, None
                encoder.stop()
            self.on_change()

    def on_program(self, sample, is_video):
        encoder = self.encoder
        if encoder:
            encoder.push(sample, is_video)
        for tap in self.programme.taps:
            tap(is_video, sample, self.base_time)
        for output in self.outputs_running:
            if not output.encoded:
                output.push(sample, is_video)

    # -- the video endpoints of Clara
    def _clara_key(self, site) -> str:
        found = next((c for c in self.conf["clara"] if c["id"] == site), None)
        if not found:
            raise Problem("Connect this site of Clara first")
        return found["key"]

    def connect_clara(self, key):
        """Connect the site that the key belongs to. A new key for a known site takes the place of the old one."""
        key = text(key, 200)
        site = self._ask_clara(key)["site"]
        with self.lock:
            self.conf["clara"] = [c for c in self.conf["clara"] if c["id"] != site["id"]] + [
                {"id": site["id"], "name": site["name"], "key": key}]
            self._save()
        return site["id"]

    def disconnect_clara(self, site):
        with self.lock:
            if any(s["kind"] == "clara" and s["site"] == site for s in self.conf["outputs"]):
                raise Problem("Remove the outputs to this site first")
            self.conf["clara"] = [c for c in self.conf["clara"] if c["id"] != site]
            self._save()

    def clara_endpoints(self, site):
        return self._ask_clara(self._clara_key(site))["endpoints"]

    def add_clara_endpoint(self, site, name):
        return self._ask_clara(self._clara_key(site), "POST", "/endpoints", {"name": text(name) or "Live"})

    @staticmethod
    def _ask_clara(key, method="GET", path="", data=None):
        try:
            return call(key, method, path, data)
        except ClaraError as e:
            raise Problem(f"{e}. Make a new one in Clara" if e.code == 401 else str(e)) from None

    # -- the account in Clara Frames that hears which input is live
    def connect_frames(self, url, key, account):
        url, key = text(url, 200).rstrip("/"), text(key, 200)
        if url not in allowed_origins() or not key.isascii() or not key.isprintable() or not key:
            raise Problem("This is not Clara Frames")
        with self.lock:
            self.conf["frames"] = {"url": url, "key": key, "account": text(account, 100)}
            self._save()

    def set_project(self, name):
        with self.lock:
            self.conf["project"] = text(name, 100)
            self._save()

    def set_share(self, on):
        """May other computers of this account use the cameras and microphones of this one?"""
        with self.lock:
            self.conf["share"] = bool(on)
            self._save()

    def rename_computer(self, name):
        """Another computer with a Studio has the same name."""
        with self.lock:
            self.conf["computer"] = name
            self._save()

    def forget_frames(self, key):
        with self.lock:
            if self.conf["frames"] and self.conf["frames"]["key"] == key:
                self.conf["frames"] = None
                self._save()

    # -- settings
    def set_format(self, format=None, bitrate=None, record_dir=None, **_):
        with self.lock:
            if self.on_air:
                raise Problem("Stop all outputs before you change the broadcast format")
            if bitrate is not None:
                self.conf["bitrate"] = int(clamp(bitrate, 500, 50000))
            if record_dir is not None:
                self.conf["record_dir"] = text(record_dir, 500) or self.conf["record_dir"]
            if format is not None and format != self.conf["format"]:
                if format not in FORMATS:
                    raise Problem("Unknown broadcast format")
                self.conf["format"] = format
                self._stop_mixer()
                self._start_mixer()
            self._save()

    # -- what Clara Frames shows
    def state(self) -> dict:
        def view(spec):
            source = self.sources.get(spec["id"])
            return {**spec, **(source.status() if source else {"state": "stopped", "error": ""})}

        def view_output(spec):
            output = self.outputs.get(spec["id"])
            shown = {k: v for k, v in spec.items() if k != SECRET}
            idle = {"state": "stopped", "error": "", "sent": 0, "dropped": 0, "since": None, "file": ""}
            return {**shown, "has_key": bool(spec.get(SECRET)), **(output.status() if output else idle)}

        conf = self.conf
        return {
            "format": conf["format"], "formats": list(FORMATS), "bitrate": conf["bitrate"],
            "record_dir": conf["record_dir"], "transition_ms": conf["transition_ms"],
            "volume": conf["volume"], "muted": conf["muted"], "processing": processing.clean({}, conf["processing"]),
            "live": self.live, "preview": self.preview,
            "auto_cut": {**conf["auto_cut"], "on": self.auto_cut, "speaking": list(self.director.speaking) if self.auto_cut else []},
            "talk": {**conf["talk"], "mics": self.talk_mics(), "talking": self.talking, "hands_on": self.hands_on},
            "inputs": [view(s) for s in list(conf["inputs"])],
            "overlays": [{**view(s), "on": s["id"] in self.overlays_on} for s in list(conf["overlays"])],
            "outputs": [view_output(s) for s in list(conf["outputs"])],
            "clips": self.clips.state(),
            "encoder": {"name": self.encoder.used, "state": self.encoder.state, "error": self.encoder.error} if self.encoder else None,
            "clara": [{"id": c["id"], "name": c["name"]} for c in conf["clara"]],
            "vmix": self.vmix.state(),
            "paused_until": self._manual_time + conf["talk"]["after_cut"] if self.hands_on else None,
            "frames": conf["frames"] and conf["frames"]["account"], "project": conf["project"],
            "computer": self.reporter.computer, "studios": self.sharing.others,
            "share": self.sharing.on, "sending": self.sharing.sending,
            "devices": self.all_devices(), "can": self.capabilities,
        }

    def levels(self) -> dict:
        out = {i: s.level for i, s in list(self.sources.items()) if s.level}
        out["program"] = self.program.level if self.program else []
        out["processing"] = self.program.sound.stats if self.program and self.conf["processing"].get("on") else {}
        out.update({i: [db] for i, db in self.vmix_levels.items()})
        return out


def place_of(spec: dict) -> str:
    return spec["device_id"] if spec.get("computer") else place(spec)


def auto_cut_rules(rules: dict, sounds: set, cameras: set, links=None, wide=None, min_shot=None, threshold=None, fade=None, **_) -> dict:
    """The rules of the automatic cuts with these changes, for inputs that exist."""
    rules = dict(rules)
    if links is not None:
        rules["links"] = {s: c for s, c in dict(links).items() if s in sounds and c in cameras}
    if wide is not None:
        rules["wide"] = wide if wide in cameras else ""
    if min_shot is not None:
        rules["min_shot"] = clamp(min_shot, 1, 60)
    if threshold is not None:
        rules["threshold"] = clamp(threshold, -60, -10)
    if fade is not None:
        rules["fade"] = bool(fade)
    return rules


def keep_awake(on: bool):
    """Windows must not go to sleep during a broadcast, or while it waits for a conversation. This counts for the thread that asks it."""
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | (0x3 if on else 0))


def text(value, longest=120) -> str:
    return value.strip()[:longest] if isinstance(value, str) else ""


def clamp(value, low, high) -> float:
    value = float(value)
    if value != value:
        raise ValueError("not a number")
    return min(max(value, low), high)


def move(now, target, step):
    return min(now + step, target) if now < target else max(now - step, target)


def setp(pad, name, value):
    if abs(pad.get_property(name) - value) > 1e-6:
        pad.set_property(name, float(value))
