"""Inputs: every camera, NDI source, SDI input, stream or overlay runs in a pipeline of its own.
If one fails, the broadcast goes on and only that input restarts."""
import sys
import time

from PIL import Image

from .browser import ScreencastBrowser, plain_colours
from .feed import Receiver, pipeline_text
from .link import PICTURE
from .gst import Gst, has, quote, set_props
from .runner import CLOCK, Runner, peaks

THUMB = "video/x-raw,width=320,height=180,pixel-aspect-ratio=1/1,colorimetry=1:4:0:0"
AUDIO_CAPS = "audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved,channel-mask=(bitmask)0x3"
NO_PICTURE_AFTER = 3
RESTART_AFTER = 15


def video_tail(fmt, thumbs=True, alpha=False, steady=True) -> str:
    """From any picture to the size and speed of the broadcast. A source that is not `steady` only
    sends changes: videorate would hold every change back until the next one."""
    width, height, num, den = fmt
    rate, speed = ("videorate skip-to-first=true ! ", f"framerate={num}/{den},") if steady else ("", "")
    # An overlay fills the picture, a camera keeps its shape and gets black bars.
    thumb = (f"t. ! queue leaky=downstream max-size-buffers=1 ! videorate drop-only=true ! video/x-raw,framerate=[0/1,8/1] ! "
             f"videoconvertscale add-borders=true ! {THUMB} ! jpegenc quality=70 ! "
             "appsink name=thumb sync=false max-buffers=1 drop=true emit-signals=true " if thumbs else "")
    # GStreamer 1.28 makes a picture half see-through when it goes straight from I420 to A420. Many cameras and all
    # streams give I420, and were half as bright. By way of NV12 it goes well.
    solid = "" if alpha else f"video/x-raw,format=NV12,width={width},height={height},pixel-aspect-ratio=1/1,colorimetry=bt709 ! videoconvert ! "
    return (f"videoconvertscale n-threads=2 add-borders={'false' if alpha else 'true'} ! {solid}{rate}"
            f"video/x-raw,format=A420,width={width},height={height},{speed}pixel-aspect-ratio=1/1,colorimetry=bt709 ! "
            "identity single-segment=true ! tee name=t "
            "t. ! queue max-size-buffers=3 ! appsink name=video sync=true max-buffers=3 drop=true emit-signals=true "
            + thumb)


AUDIO_TAIL = (f"audioconvert ! audioresample ! {AUDIO_CAPS} ! level interval=100000000 ! identity single-segment=true ! "
              "appsink name=audio sync=true max-buffers=50 drop=true emit-signals=true ")


class Source(Runner):
    """`slot` is where the pictures and sound go: an object with video and audio appsrc elements. None: only to `taps`,
    functions that get every picture and sound too (see sharing.py)."""
    def __init__(self, engine, spec: dict, slot):
        super().__init__(f"input {spec['name']}")
        self.engine, self.spec, self.slot = engine, spec, slot
        self.kind = spec["kind"]
        self.picture = False
        self.thumb = None
        self.level = []
        self._level_at = 0
        self._last_frame = 0
        self._browser = None
        self._page = None
        self.taps = ()
        self.last = None        # the newest picture of an overlay, that only sends what changes
        self._guest = self._gave = None
        self.remote = bool(spec.get("computer"))    # comes from the Studio on another computer
        self._receiver = None
        if self.remote or self.kind == "clara":     # the other side stops sending when nobody asks for longer
            self.MAX_BACKOFF = 5

    # -- pipelines per kind
    def build(self):
        kind, fmt, device = self.kind, self.engine.fmt, self.spec.get("device")
        self._last_frame = time.monotonic()
        tail = video_tail(fmt, thumbs=self.slot is not None)
        if self.remote:
            pipeline = Gst.parse_launch(pipeline_text(kind, tail, AUDIO_TAIL))
            self._connect(pipeline)
            self._receiver = Receiver(self.engine, self.spec, pipeline)
            self._receiver.start()
            return pipeline
        if kind == "test":
            text = (f"videotestsrc is-live=true pattern={self.spec.get('pattern', 'smpte')} ! {tail} "
                    f"audiotestsrc is-live=true volume=0.1 ! {AUDIO_TAIL}")
        elif kind == "sdi":
            if not has("decklinkvideosrc"):
                raise RuntimeError("SDI needs the Blackmagic Desktop Video driver")
            text = (f"decklinkvideosrc name=src device-number={int(device)} mode=auto connection=sdi drop-no-signal-frames=true ! "
                    f"queue ! deinterlace fields=all ! {tail} "
                    f"decklinkaudiosrc device-number={int(device)} connection=embedded channels=2 ! queue ! {AUDIO_TAIL}")
        elif kind == "ndi":
            if not has("ndisrc"):
                raise RuntimeError("NDI is not available on this computer")
            text = (f"ndisrc name=src ! ndisrcdemux name=d d.video ! queue ! deinterlace fields=all ! {tail} "
                    f"d.audio ! queue ! {AUDIO_TAIL}")
        elif kind == "url":
            text = (f"uridecodebin name=src uri={quote(device)} d. ! queue ! deinterlace fields=all ! {tail} "
                    f"d. ! queue ! {AUDIO_TAIL}").replace("d. !", "src. !")
        elif kind == "camera":
            text = f"decodebin name=in ! queue ! {tail}"
        elif kind == "audio":
            text = f"queue name=in ! {AUDIO_TAIL}"
        elif kind == "overlay":
            text = self._overlay(fmt, device)
        elif kind == "clara":       # another Clara program on this computer, see local.py
            text = (f"appsrc name=gv is-live=true format=time max-buffers=30 max-bytes=0 leaky-type=downstream ! {tail} "
                    f"appsrc name=ga is-live=true format=time max-bytes=0 max-time=3000000000 leaky-type=downstream caps={AUDIO_CAPS} ! {AUDIO_TAIL}")
        else:
            raise RuntimeError(f"Unknown kind of input: {kind}")

        pipeline = Gst.parse_launch(text)
        if kind == "ndi":
            set_props(pipeline.get_by_name("src"), ndi_name=device, connect_timeout=10000, timeout=5000)
        if kind in ("camera", "audio"):
            source, caps = self.engine.devices.source(self.spec["device_id"], fmt[0], fmt[1], fmt[2] / fmt[3])
            pipeline.add(source)
            ok = source.link_filtered(pipeline.get_by_name("in"), caps) if caps else source.link(pipeline.get_by_name("in"))
            if not ok:
                raise RuntimeError("This device gives a picture or sound that cannot be read")
        self._connect(pipeline)
        if kind == "clara":
            self._visit(pipeline)
        if self._browser:  # before the start: the pipeline only plays after the first picture
            self._browser.start(pipeline.get_by_name("page"))
        return pipeline

    def _overlay(self, fmt, url):
        width, height, num, den = fmt
        # Every changed picture comes in here, with plain colours (see plain_colours).
        page = ("appsrc name=page is-live=true do-timestamp=true format=time max-buffers=2 leaky-type=downstream "
                f"caps=video/x-raw,format=RGBA,width={width},height={height},framerate=0/1 ! "
                + video_tail(fmt, thumbs=False, alpha=True, steady=False))
        if sys.platform == "win32" and has("webview2src"):
            return (f"webview2src location={quote(url)} ! "
                    f"video/x-raw(memory:D3D11Memory),format=BGRA,width={width},height={height},framerate={num}/{den} ! "
                    "d3d11download ! video/x-raw,format=BGRA ! "
                    "appsink name=raw sync=false async=false max-buffers=1 drop=true emit-signals=true " + page)
        self._browser = ScreencastBrowser(url, width, height)
        return page

    def _on_page(self, sink, appsrc):
        """A picture of the browser in Windows. Most are the same as the one before: skip those."""
        sample = sink.emit("pull-sample")
        if sample:
            buf = sample.get_buffer()
            data = buf.extract_dup(0, buf.get_size())
            if data != self._page:
                self._page = data
                picture = Image.frombuffer("RGBa", self.engine.fmt[:2], data, "raw", "BGRa", 0, 1)
                appsrc.emit("push-buffer", Gst.Buffer.new_wrapped(plain_colours(picture)))
        return Gst.FlowReturn.OK

    def _visit(self, pipeline):
        """Pictures and sound come a little before they have to be seen and heard, with the moment. So they stay exactly together."""
        guest = self.engine.local.guests.get(self.spec["device"])
        if not guest:
            raise RuntimeError("Clara Studio is not open, or gives no picture to this program")
        zero = CLOCK.get_time()
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        pipeline.set_base_time(zero)
        shift = zero / Gst.SECOND + time.monotonic() - CLOCK.get_time() / Gst.SECOND
        video, sound, shown = pipeline.get_by_name("gv"), pipeline.get_by_name("ga"), [None]

        def gave(what, at, size, data):
            pts = round((at - shift) * Gst.SECOND)
            if pts < 0:
                return
            buffer = Gst.Buffer.new_wrapped(data)
            buffer.pts = pts
            if what == PICTURE:
                if size != shown[0]:
                    shown[0] = size
                    video.set_property("caps", Gst.Caps.from_string(f"video/x-raw,format=I420,width={size[0]},height={size[1]},framerate=0/1,pixel-aspect-ratio=1/1,colorimetry=bt709"))
                video.emit("push-buffer", buffer)
            else:
                buffer.duration = len(data) // 8 * Gst.SECOND // 48000
                sound.emit("push-buffer", buffer)
        self._guest, self._gave = guest, gave
        guest.take(gave)

    # -- pictures and sound to the mixer
    def _connect(self, pipeline):
        slot = self.slot
        for name, appsrc in (("video", slot and slot.video), ("audio", slot and slot.audio)):
            sink = pipeline.get_by_name(name)
            if sink is not None:
                sink.connect("new-sample", self._forward, appsrc, name == "video")
        raw = pipeline.get_by_name("raw")
        if raw is not None:
            self._page = None
            raw.connect("new-sample", self._on_page, pipeline.get_by_name("page"))
        thumb = pipeline.get_by_name("thumb")
        if thumb is not None:
            thumb.connect("new-sample", self._on_thumb)

    def _forward(self, sink, appsrc, is_video):
        sample = sink.emit("pull-sample")
        if sample is None:
            return Gst.FlowReturn.EOS
        if is_video:
            self._last_frame = time.monotonic()
        # The time in this pipeline, moved to the time of the mixer. A frame may be shown as soon as
        # it is here, which is `latency` after it was made.
        base = self.pipeline.get_base_time() if self.pipeline else None
        if base is not None:
            made = base + sink.get_latency()
            if is_video and self.kind == "overlay":
                self.last = sample
            for tap in self.taps:
                tap(is_video, sample, made)
            if appsrc is None:
                return Gst.FlowReturn.OK
            offset = made - self.engine.base_time
            if not is_video:
                offset += self.spec.get("delay_ms", 0) * Gst.MSECOND
            pad = appsrc.get_static_pad("src")
            if abs(pad.get_offset() - offset) > Gst.MSECOND:
                pad.set_offset(offset)
            appsrc.emit("push-sample", sample)
            self.engine.clips.push(self.spec["id"], is_video, sample, offset)
        return Gst.FlowReturn.OK

    def _on_thumb(self, sink):
        sample = sink.emit("pull-sample")
        if sample:
            buf = sample.get_buffer()
            self.thumb = buf.extract_dup(0, buf.get_size())
            self.engine.on_thumb(self.spec["id"], self.thumb)
        return Gst.FlowReturn.OK

    # -- state
    def on_playing(self):
        self.state, self.error = "running", ""

    def on_message(self, msg):
        found = peaks(msg)
        if found is not None:
            self.level, self._level_at = found, time.monotonic()

    def tick(self):
        now = time.monotonic()
        if now - self._level_at > 1:
            self.level = []
        if self._browser:
            self._browser.check()
        if self._receiver:
            self._receiver.check()
        if self._guest and not self._guest.open:
            raise RuntimeError("Clara Studio is closed")
        if self.kind == "audio":
            return
        silent = now - self._last_frame
        self.picture = silent < NO_PICTURE_AFTER
        # An SDI input waits for a signal by itself. An overlay only sends changes.
        if silent > RESTART_AFTER and self.kind not in ("sdi", "overlay"):
            raise RuntimeError("No picture")

    def _teardown(self):
        self.picture, self.level, self.thumb, self.last = False, [], None, None
        if self._guest:
            self._guest.leave(self._gave)
            self._guest = None
        if self._browser:
            self._browser.stop()
            self._browser = None
        if self._receiver:
            self._receiver.stop()
            self._receiver = None
        super()._teardown()

    def status(self) -> dict:
        state = self.state
        waited = time.monotonic() - self._last_frame > NO_PICTURE_AFTER
        if state in ("starting", "running") and waited and self.kind not in ("audio", "overlay"):
            state = "no_signal"
        return {"state": state, "error": self.error if state != "running" else ""}
