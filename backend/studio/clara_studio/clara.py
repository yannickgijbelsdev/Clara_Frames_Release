"""Live video to a Video Endpoint of Clara."""
import logging
import time
from collections import deque

from .clara_link import PIECE_SECONDS, Sender
from .gst import Gst
from .outputs import APPSRC, Output

log = logging.getLogger("studio")


class ClaraOutput(Output):
    """Cuts the broadcast into pieces of a few seconds and sends them to Clara one by one."""

    def __init__(self, engine, spec, key):
        super().__init__(engine, spec)
        self.encoded = True
        self.key = key
        self.sender = None
        self._opened_at = 0
        self._piece = bytearray()
        self._finished = deque()    # pieces of which the length is not known yet

    def build(self):
        self._offset, self._waiting = None, True
        self._early.clear()
        self._piece, self._finished = bytearray(), deque()
        self.sender = Sender(self)
        pipeline = Gst.parse_launch(
            f"splitmuxsink name=out muxer=mpegtsmux reset-muxer=false max-size-time={PIECE_SECONDS * Gst.SECOND} "
            f"appsrc name=v {APPSRC} ! h264parse config-interval=-1 ! queue max-size-time=0 max-size-bytes=0 max-size-buffers=0 ! out.video "
            f"appsrc name=a {APPSRC} ! aacparse ! queue max-size-time=0 max-size-bytes=0 max-size-buffers=0 ! out.audio_0")
        # In memory: Windows does not let go of a file in time to remove it.
        sink = Gst.ElementFactory.make("appsink")
        for name, value in (("sync", False), ("async", False), ("emit-signals", True)):
            sink.set_property(name, value)
        sink.connect("new-sample", self._collect)
        sink.connect("eos", self._piece_done)
        pipeline.get_by_name("out").set_property("sink", sink)
        self._video, self._audio = pipeline.get_by_name("v"), pipeline.get_by_name("a")
        return pipeline

    def _collect(self, sink):
        sample = sink.emit("pull-sample")
        if sample:
            buf = sample.get_buffer()
            self._piece += buf.extract_dup(0, buf.get_size())
        return Gst.FlowReturn.OK

    def _piece_done(self, _sink):
        self._finished.append(bytes(self._piece))
        self._piece = bytearray()

    def on_message(self, msg):
        s = msg.get_structure() if msg.type == Gst.MessageType.ELEMENT else None
        name = s.get_name() if s else ""
        if name == "splitmuxsink-fragment-opened":
            self._opened_at = s.get_value("running-time")
        elif name == "splitmuxsink-fragment-closed":
            seconds = (s.get_value("running-time") - self._opened_at) / Gst.SECOND
            if self._finished:
                self.sender.add(self._finished.popleft(), seconds)

    def finish(self):
        video, audio, self._video, self._audio = self._video, self._audio, None, None
        video.emit("end-of-stream")
        audio.emit("end-of-stream")
        bus, end = self.pipeline.get_bus(), time.monotonic() + 3
        while time.monotonic() < end:
            msg = bus.timed_pop(100 * Gst.MSECOND)
            if msg and msg.type in (Gst.MessageType.EOS, Gst.MessageType.ERROR):
                break
            if msg:
                self.on_message(msg)
        self.sender.finish(8)

    def _teardown(self):
        if self.sender:
            self.sender.stop.set()
        super()._teardown()
