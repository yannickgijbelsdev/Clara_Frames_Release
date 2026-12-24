"""One GStreamer pipeline in its own thread, that restarts itself after an error."""
import logging
import threading
import time

from .gst import Gst

log = logging.getLogger("studio")

CLOCK = Gst.SystemClock.obtain()


class Runner:
    """States: starting, running, retrying (after an error), stopped."""
    MAX_BACKOFF = 15

    def __init__(self, name: str):
        self.name = name
        self.state = "stopped"
        self.error = ""
        self.pipeline = None
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread = None

    # -- for subclasses
    def build(self) -> Gst.Pipeline:
        raise NotImplementedError

    def on_message(self, msg: Gst.Message):
        pass

    def on_playing(self):
        pass

    def tick(self):
        """Called about ten times a second. Raise RuntimeError to restart."""

    def finish(self):
        """Called before a wanted stop, while the pipeline still runs."""

    def failed(self, message: str):
        """Called after an error, before the next attempt."""

    # -- control
    def start(self):
        self._stop.clear()
        self.state = "starting"
        self._thread = threading.Thread(target=self._loop, name=self.name, daemon=True)
        self._thread.start()

    def stop(self, wait: float = 10):
        self._stop.set()
        self._wake.set()
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(wait)

    @property
    def stopping(self) -> bool:
        return self._stop.is_set()

    def _loop(self):
        backoff = 1
        while not self._stop.is_set():
            started = time.monotonic()
            try:
                self._run_once()
            except Exception as e:  # noqa: BLE001 - whatever went wrong, the broadcast goes on
                self.error = str(e) or type(e).__name__
                log.warning("%s: %s", self.name, self.error)
                self.failed(self.error)
            finally:
                self._teardown()
            if self._stop.is_set():
                break
            self.state = "retrying"
            backoff = 1 if time.monotonic() - started > 30 else min(backoff * 2, self.MAX_BACKOFF)
            self._wake.wait(backoff)
        self.state = "stopped"

    def _run_once(self):
        self.pipeline = pipeline = self.build()
        pipeline.use_clock(CLOCK)
        bus = pipeline.get_bus()
        if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            self._raise_error(bus)
        playing = False
        while not self._stop.is_set():
            msg = bus.timed_pop(100 * Gst.MSECOND)
            while msg:
                if msg.type == Gst.MessageType.ERROR:
                    raise RuntimeError(self._error_text(msg))
                if msg.type == Gst.MessageType.EOS:
                    raise RuntimeError("The source ended")
                if msg.type == Gst.MessageType.STATE_CHANGED and msg.src == pipeline and not playing:
                    if msg.parse_state_changed()[1] == Gst.State.PLAYING:
                        playing = True
                        self.on_playing()
                self.on_message(msg)
                msg = bus.pop()
            self.tick()
        self.finish()

    def _raise_error(self, bus):
        msg = bus.timed_pop_filtered(Gst.SECOND, Gst.MessageType.ERROR)
        raise RuntimeError(self._error_text(msg) if msg else "Could not start")

    @staticmethod
    def _error_text(msg) -> str:
        err, debug = msg.parse_error()
        log.debug("%s", debug)
        return err.message

    def _teardown(self):
        if self.pipeline:
            self.pipeline.set_state(Gst.State.NULL)
            self.pipeline = None


def peaks(msg: Gst.Message):
    """The loudest sample per channel in dB, from a message of a level element."""
    s = msg.get_structure()
    if not s or s.get_name() != "level":
        return None
    return [max(-90.0, round(v, 1)) for v in s.get_value("peak")]
