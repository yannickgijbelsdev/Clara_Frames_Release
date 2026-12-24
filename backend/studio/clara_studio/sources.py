"""Inputs: every camera, NDI source, SDI input, stream or overlay runs in a pipeline of its own.
If one fails, the broadcast goes on and only that input restarts."""
import sys
import time

from .browser import ScreencastBrowser
from .gst import Gst, has, quote, set_props
from .runner import Runner, peaks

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
    return (f"videoconvertscale n-threads=2 add-borders={'false' if alpha else 'true'} ! {rate}"
            f"video/x-raw,format=A420,width={width},height={height},{speed}pixel-aspect-ratio=1/1,colorimetry=bt709 ! "
            "identity single-segment=true ! tee name=t "
            "t. ! queue max-size-buffers=3 ! appsink name=video sync=true max-buffers=3 drop=true emit-signals=true "
            + thumb)


AUDIO_TAIL = (f"audioconvert ! audioresample ! {AUDIO_CAPS} ! level interval=100000000 ! identity single-segment=true ! "
              "appsink name=audio sync=true max-buffers=50 drop=true emit-signals=true ")


class Source(Runner):
    """`slot` is where the pictures and sound go: an object with video and audio appsrc elements."""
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

    # -- pipelines per kind
    def build(self):
        kind, fmt, device = self.kind, self.engine.fmt, self.spec.get("device")
        self._last_frame = time.monotonic()
        if kind == "test":
            text = (f"videotestsrc is-live=true pattern={self.spec.get('pattern', 'smpte')} ! {video_tail(fmt)} "
                    f"audiotestsrc is-live=true volume=0.1 ! {AUDIO_TAIL}")
        elif kind == "sdi":
            if not has("decklinkvideosrc"):
                raise RuntimeError("SDI needs the Blackmagic Desktop Video driver")
            text = (f"decklinkvideosrc name=src device-number={int(device)} mode=auto connection=sdi drop-no-signal-frames=true ! "
                    f"queue ! deinterlace fields=all ! {video_tail(fmt)} "
                    f"decklinkaudiosrc device-number={int(device)} connection=embedded channels=2 ! queue ! {AUDIO_TAIL}")
        elif kind == "ndi":
            if not has("ndisrc"):
                raise RuntimeError("NDI is not available on this computer")
            text = (f"ndisrc name=src ! ndisrcdemux name=d d.video ! queue ! deinterlace fields=all ! {video_tail(fmt)} "
                    f"d.audio ! queue ! {AUDIO_TAIL}")
        elif kind == "url":
            text = (f"uridecodebin name=src uri={quote(device)} d. ! queue ! deinterlace fields=all ! {video_tail(fmt)} "
                    f"d. ! queue ! {AUDIO_TAIL}").replace("d. !", "src. !")
        elif kind == "camera":
            text = f"decodebin name=in ! queue ! {video_tail(fmt)}"
        elif kind == "audio":
            text = f"queue name=in ! {AUDIO_TAIL}"
        elif kind == "overlay":
            text = self._overlay(fmt, device)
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
        if self._browser:  # before the start: the pipeline only plays after the first picture
            self._browser.start(pipeline.get_by_name("page"))
        return pipeline

    def _overlay(self, fmt, url):
        width, height, num, den = fmt
        if sys.platform == "win32" and has("webview2src"):
            # The browser gives colours that are already multiplied by their transparency.
            return (f"webview2src location={quote(url)} ! "
                    f"video/x-raw(memory:D3D11Memory),width={width},height={height},framerate={num}/{den} ! "
                    "d3d11convert src-alpha-mode=premultiplied dest-alpha-mode=straight ! "
                    # With the same pixels in and out it would skip the transparency, so not BGRA here.
                    "video/x-raw(memory:D3D11Memory),format=RGBA ! d3d11download ! "
                    + video_tail(fmt, thumbs=False, alpha=True))
        self._browser = ScreencastBrowser(url, width, height)
        return ("appsrc name=page is-live=true do-timestamp=true format=time max-buffers=2 leaky-type=downstream "
                f"caps=video/x-raw,format=RGBA,width={width},height={height},framerate=0/1 ! " + video_tail(fmt, thumbs=False, alpha=True, steady=False))

    # -- pictures and sound to the mixer
    def _connect(self, pipeline):
        for name, appsrc in (("video", self.slot.video), ("audio", self.slot.audio)):
            sink = pipeline.get_by_name(name)
            if sink is not None and appsrc is not None:
                sink.connect("new-sample", self._forward, appsrc, name == "video")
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
            offset = base - self.engine.base_time + sink.get_latency()
            if not is_video:
                offset += self.spec.get("delay_ms", 0) * Gst.MSECOND
            pad = appsrc.get_static_pad("src")
            if abs(pad.get_offset() - offset) > Gst.MSECOND:
                pad.set_offset(offset)
            appsrc.emit("push-sample", sample)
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
        if self.kind == "audio":
            return
        silent = now - self._last_frame
        self.picture = silent < NO_PICTURE_AFTER
        # An SDI input waits for a signal by itself. An overlay only sends changes.
        if silent > RESTART_AFTER and self.kind not in ("sdi", "overlay"):
            raise RuntimeError("No picture")

    def _teardown(self):
        self.picture, self.level, self.thumb = False, [], None
        if self._browser:
            self._browser.stop()
            self._browser = None
        super()._teardown()

    def status(self) -> dict:
        state = self.state
        waited = time.monotonic() - self._last_frame > NO_PICTURE_AFTER
        if state in ("starting", "running") and waited and self.kind not in ("audio", "overlay"):
            state = "no_signal"
        return {"state": state, "error": self.error if state != "running" else ""}
