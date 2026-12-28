"""Where the broadcast goes: streams (RTMP, SRT), a recording, NDI and SDI."""
import logging
import re
import threading
import time
from collections import deque
from datetime import datetime
from pathlib import Path
from urllib.parse import quote as urlquote, urlsplit

from .gst import Gst, has, quote, set_props
from .runner import Runner
from .sources import AUDIO_CAPS

log = logging.getLogger("studio")

APPSRC = "is-live=true format=time"
EARLY = 500     # pieces of sound, about ten seconds

# Hardware first. Only the ones that this computer has are registered by GStreamer.
ENCODERS = [
    ("nvh264enc", dict(rc_mode="cbr", bframes=0, zerolatency="true"), "bitrate", 1, "gop-size"),
    ("qsvh264enc", dict(rate_control="cbr", b_frames=0), "bitrate", 1, "gop-size"),
    ("amfh264enc", dict(rate_control="cbr", b_frames=0), "bitrate", 1, "gop-size"),
    ("vtenc_h264", dict(allow_frame_reordering="false", realtime="true"), "bitrate", 1, "max-keyframe-interval"),
    ("x264enc", dict(speed_preset="veryfast", bframes=0, b_adapt="false", sliced_threads="false", rc_lookahead=10,
                     pass_="cbr"), "bitrate", 1, "key-int-max"),
    ("mfh264enc", dict(rc_mode="cbr", bframes=0), "bitrate", 1, "gop-size"),
    ("openh264enc", dict(rate_control="bitrate", complexity="low"), "bitrate", 1000, "gop-size"),
]
AAC = ("fdkaacenc", "avenc_aac", "voaacenc", "mfaacenc")

SDI_MODES = {(1920, 1080, 25): "1080p25", (1920, 1080, 30): "1080p30", (1920, 1080, 50): "1080p50",
             (1920, 1080, 60): "1080p60", (1280, 720, 50): "720p50", (1280, 720, 60): "720p60"}

SECRET = "key"
NO_ANSWER_AFTER = 20
STALLED_AFTER = 10


def rtmp_location(url: str, key: str) -> str:
    parts = urlsplit(url.strip())
    if parts.scheme not in ("rtmp", "rtmps") or not parts.hostname:
        raise ValueError("The server address must start with rtmp:// or rtmps://")
    key = key.strip()
    if not key and parts.path.strip("/").count("/") < 1:
        raise ValueError("The stream key is missing")
    return url.strip().rstrip("/") + (f"/{key}" if key else "")


def srt_location(url: str, key: str) -> str:
    parts = urlsplit(url.strip())
    if parts.scheme != "srt" or not parts.port:
        raise ValueError("The address must look like srt://server:port")
    url = url.strip()
    if key.strip():
        url += ("&" if parts.query else "?") + "streamid=" + urlquote(key.strip(), safe="")
    return url


def pick_encoder(broken: set) -> tuple:
    """The best H.264 encoder that works here, as a row of ENCODERS, and the AAC encoder."""
    options = [e for e in ENCODERS if has(e[0]) and e[0] not in broken]
    if not options:
        broken.clear()
        raise RuntimeError("This computer has no working H.264 encoder")
    aac = next((a for a in AAC if has(a)), None)
    if not aac:
        raise RuntimeError("This computer has no AAC encoder")
    return options[0], aac


def h264_text(encoder: tuple, name: str) -> str:
    """The part of a pipeline from any picture to H.264, with the time of the mixer."""
    profile = "" if encoder[0] in ("openh264enc", "mfh264enc") else ",profile=high"
    return (f"videoconvert n-threads=2 ! {encoder[0]} name={name} ! video/x-h264{profile} ! h264parse config-interval=-1 ! "
            # x264 counts from 1000 hours. A single segment brings that back to the time of the mixer.
            "video/x-h264,stream-format=byte-stream,alignment=au ! identity single-segment=true ! ")


def set_encoder(element, encoder: tuple, kbps: int, keyframe_every: int):
    _, props, rate_prop, rate_mult, gop_prop = encoder
    set_props(element, **{k.rstrip("_"): v for k, v in props.items()})
    set_props(element, **{rate_prop: int(kbps) * rate_mult, gop_prop: keyframe_every})


class Encoder(Runner):
    """Compresses the broadcast once, for all streams and the recording together."""
    def __init__(self, engine):
        super().__init__("encoder")
        self.engine = engine
        self.broken = set()
        self.used = ""
        self._video = self._audio = None

    def build(self):
        width, height, num, den = self.engine.fmt
        encoder, aac = pick_encoder(self.broken)
        pipeline = Gst.parse_launch(
            f"appsrc name=v {APPSRC} max-buffers=30 leaky-type=downstream ! queue max-size-buffers=5 ! {h264_text(encoder, 'enc')}"
            "appsink name=vout sync=false emit-signals=true "
            f"appsrc name=a {APPSRC} max-buffers=200 leaky-type=downstream ! queue ! audioconvert ! audioresample ! "
            f"{aac} name=aenc ! aacparse ! audio/mpeg,mpegversion=4,stream-format=raw ! identity single-segment=true ! appsink name=aout sync=false emit-signals=true")
        set_encoder(pipeline.get_by_name("enc"), encoder, self.engine.conf["bitrate"], round(2 * num / den))
        set_props(pipeline.get_by_name("aenc"), bitrate=160000)
        pipeline.get_by_name("vout").connect("new-sample", self._out, True)
        pipeline.get_by_name("aout").connect("new-sample", self._out, False)
        self.used = encoder[0]
        self._video, self._audio = pipeline.get_by_name("v"), pipeline.get_by_name("a")
        return pipeline

    def push(self, sample, is_video):
        appsrc = self._video if is_video else self._audio
        if appsrc is not None:
            appsrc.emit("push-sample", sample)

    def _out(self, sink, is_video):
        sample = sink.emit("pull-sample")
        if sample:
            for output in self.engine.outputs_running:
                if output.encoded:
                    output.push(sample, is_video)
        return Gst.FlowReturn.OK

    def on_playing(self):
        self.state, self.error = "running", ""

    def failed(self, message):
        self.broken.add(self.used)

    def _teardown(self):
        self._video = self._audio = None
        super()._teardown()


class Output(Runner):
    encoded = True

    def __init__(self, engine, spec: dict):
        super().__init__(f"output {spec['name']}")
        self.engine, self.spec, self.kind = engine, spec, spec["kind"]
        self.encoded = self.kind in ("rtmp", "srt", "record")
        self.sent = 0
        self.dropped = 0
        self.file = ""
        self.live_since = None
        self._video = self._audio = None
        self._offset = None
        self._early = deque(maxlen=EARLY)   # sound that came before the first picture
        self._order = threading.Lock()      # pictures and sound come from different threads
        self._waiting = True
        self._arrived = 0
        self._arrived_at = 0

    def build(self):
        self._arrived_at = time.monotonic()
        if not self.encoded:
            return self._build_raw()
        self._offset, self._waiting, self._arrived = None, True, 0
        self._early.clear()
        inputs = (f"appsrc name=v {APPSRC} ! h264parse config-interval=-1 ! queue max-size-time=0 max-size-bytes=0 max-size-buffers=0 ! mux. "
                  f"appsrc name=a {APPSRC} ! aacparse ! queue max-size-time=0 max-size-bytes=0 max-size-buffers=0 ! mux. ")
        spec = self.spec
        if self.kind == "rtmp":
            location = rtmp_location(spec["url"], spec.get(SECRET, ""))
            text = inputs + ("flvmux name=mux streamable=true ! rtmp2sink name=out sync=false async=false")
        elif self.kind == "srt":
            location = srt_location(spec["url"], spec.get(SECRET, ""))
            text = inputs + "mpegtsmux name=mux alignment=7 ! srtsink name=out sync=false async=false"
        else:
            self.file = location = str(self.new_file())
            # Written in parts of two seconds, so a power cut costs two seconds, not the recording.
            text = inputs + "mp4mux name=mux fragment-duration=2000 ! filesink name=out sync=false async=false"
        pipeline = Gst.parse_launch(text)
        out = pipeline.get_by_name("out")
        out.set_property("uri" if self.kind == "srt" else "location", location)
        out.get_static_pad("sink").add_probe(Gst.PadProbeType.BUFFER | Gst.PadProbeType.BUFFER_LIST, self._count)
        self._video, self._audio = pipeline.get_by_name("v"), pipeline.get_by_name("a")
        return pipeline

    def new_file(self) -> Path:
        folder = Path(self.engine.conf["record_dir"])
        folder.mkdir(parents=True, exist_ok=True)
        return folder / f"Broadcast {datetime.now():%Y-%m-%d %H.%M.%S}.mp4"

    def _build_raw(self):
        width, height, num, den = self.engine.fmt
        # Newest pictures win: a receiver that cannot follow must not slow anything down.
        video = f"appsrc name=v {APPSRC} max-buffers=5 leaky-type=downstream ! queue ! videoconvert n-threads=2 ! "
        audio = f"appsrc name=a {APPSRC} max-buffers=100 leaky-type=downstream ! queue ! audioconvert ! "
        if self.kind == "ndi":
            if not has("ndisink"):
                raise RuntimeError("NDI is not available on this computer")
            text = (f"{video} video/x-raw,format=UYVY ! mux.video {audio} audio/x-raw,format=F32LE ! mux.audio "
                    "ndisinkcombiner name=mux ! ndisink name=out")
        elif self.kind == "sdi":
            if not has("decklinkvideosink"):
                raise RuntimeError("SDI needs the Blackmagic Desktop Video driver")
            mode, interlace = SDI_MODES.get((width, height, round(num / den))), ""
            if self.spec.get("interlaced"):
                if (width, height, num, den) != (1920, 1080, 50, 1):
                    raise RuntimeError("SDI as 1080i50 needs the broadcast format 1080p50")
                mode, interlace = "1080i50", "interlace field-pattern=1:1 top-field-first=true ! "
            if not mode:
                raise RuntimeError("SDI does not support this broadcast format")
            device = int(self.spec["device"])
            text = (f"{video} {interlace} video/x-raw,format=UYVY ! decklinkvideosink name=out device-number={device} mode={mode} "
                    f"{audio} audio/x-raw,format=S16LE ! decklinkaudiosink device-number={device}")
        else:
            raise RuntimeError(f"Unknown kind of output: {self.kind}")
        pipeline = Gst.parse_launch(text)
        if self.kind == "ndi":
            set_props(pipeline.get_by_name("out"), ndi_name=self.spec["name"])
        pipeline.get_by_name("out").get_static_pad("sink").add_probe(Gst.PadProbeType.BUFFER, self._count)
        self._arrived = 0
        # Same zero point as the mixer, so pictures and sound go out at the right moment.
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        pipeline.set_base_time(self.engine.base_time)
        self._video, self._audio = pipeline.get_by_name("v"), pipeline.get_by_name("a")
        return pipeline

    def push(self, sample, is_video):
        with self._order:
            self._push(sample, is_video)

    def _push(self, sample, is_video):
        appsrc, audio = self._video if is_video else self._audio, self._audio
        if appsrc is None or audio is None or self.stopping:
            return
        if self.encoded:
            buf = sample.get_buffer()
            if is_video:
                keyframe = not buf.has_flags(Gst.BufferFlags.DELTA_UNIT)
                # More than four seconds behind: the connection is too slow. Skip to a next keyframe.
                if not self._waiting and self._behind() > 4 and self.kind != "record":
                    self._waiting = True
                if self._waiting:
                    if not keyframe or self._behind() > 1:
                        if self._offset is not None:
                            self.dropped += 1
                        return
                    self._waiting = False
                    if self._offset is None:
                        self._offset = buf.pts
                        for src in (appsrc, audio):
                            src.get_static_pad("src").set_offset(-buf.pts)
                        # A slow encoder gives the picture later than its sound. Without that sound the
                        # file or stream would start with what comes next, so all sound would be too early.
                        for early in self._early:
                            if early.get_buffer().pts >= buf.pts:
                                audio.emit("push-sample", early)
                        self._early.clear()
            elif self._offset is None:
                self._early.append(sample)
                return
            elif buf.pts < self._offset or (self._waiting and self._behind() > 4):
                return
        appsrc.emit("push-sample", sample)

    def tick(self):
        """A connection can die without a word, for example when a router loses its power."""
        if self.kind not in ("rtmp", "srt"):
            return
        silent = time.monotonic() - self._arrived_at
        if self.state != "running" and silent > NO_ANSWER_AFTER:
            raise RuntimeError("No answer from the server")
        if self.state == "running" and silent > STALLED_AFTER:
            raise RuntimeError("The connection stalled")

    def _behind(self) -> float:
        """Seconds of video that wait to be sent."""
        video = self._video
        if video is None:
            return 0
        queued = video.get_property("current-level-bytes") + (self._queued_bytes() or 0)
        return queued * 8 / (int(self.engine.conf["bitrate"]) * 1000)

    def _queued_bytes(self):
        pad = self._video.get_static_pad("src").get_peer()
        queue = pad.get_parent_element().get_static_pad("src").get_peer().get_parent_element() if pad else None
        return queue.get_property("current-level-bytes") if queue and queue.find_property("current-level-bytes") else 0

    def _count(self, _pad, info):
        buffers = info.get_buffer_list() if info.type & Gst.PadProbeType.BUFFER_LIST else None
        self.sent += buffers.calculate_size() if buffers else info.get_buffer().get_size()
        self._arrived += 1
        self._arrived_at = time.monotonic()
        # The sink takes a buffer only once it has sent the ones before, so now there is a connection.
        if self._arrived == 8:
            self.state, self.error, self.live_since = "running", "", time.time()
        return Gst.PadProbeReturn.OK

    def finish(self):
        if not self.encoded or self.state != "running":
            return
        video, audio, self._video, self._audio = self._video, self._audio, None, None
        video.emit("end-of-stream")
        audio.emit("end-of-stream")
        wait = 10 if self.kind == "record" else 2
        self.pipeline.get_bus().timed_pop_filtered(wait * Gst.SECOND, Gst.MessageType.EOS | Gst.MessageType.ERROR)

    def _teardown(self):
        self._video = self._audio = None
        self.live_since = None
        super()._teardown()

    def status(self) -> dict:
        return {"state": self.state, "error": clean(self.error, self.spec) if self.state != "running" else "",
                "sent": self.sent, "dropped": self.dropped, "since": self.live_since, "file": self.file}


def clean(text: str, spec: dict) -> str:
    """An error text can hold the address with the stream key in it."""
    key = spec.get(SECRET, "")
    text = text.replace(key, "•••") if len(key) > 3 else text
    return re.sub(r"(rtmps?|srt)://\S+", lambda m: f"{m.group(1)}://…", text)
