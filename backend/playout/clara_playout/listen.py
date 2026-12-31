"""Listens to a stream on the internet: as a source, and to hear whether our own streams arrive the way they should."""
import collections
import logging
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from clara_studio.gst import Gst

from .browser import Private
from .clock import RATE
from .config import Problem
from .icecast import SHOUTCAST
from .routing import Input

log = logging.getLogger("playout")

BUFFER = 2.0        # seconds that a stream is behind here, so that the internet may be late
LISTS = ("mpegurl", "scpls", "x-pls")
KEPT = 60           # minutes that are remembered
WARN = 30           # seconds that nobody hears a stream before there is a warning


def address(url: str) -> str:
    url = str(url or "").strip()
    try:
        parts = urllib.parse.urlsplit(url)
        parts.port  # noqa: B018 - it raises when it is wrong
    except ValueError:
        parts = None
    if not parts or parts.scheme not in ("http", "https") or not parts.hostname or any(c.isspace() or not c.isprintable() for c in url) or len(url) > 300:
        raise Problem("The link of the stream must look like https://stream.example.com/radio.mp3")
    return url


def _open(url: str, deep=False):
    # A browser is what every server knows. Old ones answer something else to a name that they do not know.
    answer = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Clara Studio)", "Accept": "*/*"}), timeout=8)
    kind = (answer.headers.get("Content-Type") or "").lower()
    if any(x in kind for x in LISTS) or urllib.parse.urlsplit(url).path.lower().endswith((".m3u", ".pls", ".m3u8")):
        with answer:
            text = answer.read(100_000).decode("utf-8", "replace")
        if "#EXT-X" in text:
            raise RuntimeError("This link is a list of pieces (HLS). Use the link of the MP3 or AAC stream itself")
        found = next((w for line in text.splitlines() for w in [line.split("=", 1)[-1].strip() if line.lower().startswith("file") else line.strip()] if w.startswith(("http://", "https://"))), None)
        if not found or deep:
            raise RuntimeError("There is no stream in this list")
        return _open(found, True)
    if kind.startswith("text/"):
        answer.close()
        raise RuntimeError("This is a page and not a stream")
    return answer


class Stream(Input):
    """A stream as an input. What comes in is `BUFFER` later than it came."""
    AGAIN = 1

    def __init__(self, spec, on_change=lambda: None):
        super().__init__(spec, on_change)
        self.heard += 10        # connecting takes a moment
        self.got = self.gaps = 0
        self.format, self.connected = "", None

    def _run(self):
        try:
            answer = _open(self.spec["url"])
        except Private:
            raise
        except urllib.error.HTTPError as e:
            raise RuntimeError("There is no stream at this link" if e.code in (404, 410) else f"The server refuses this link ({e.code})") from None
        except OSError as e:
            if isinstance(getattr(e, "reason", None), Private):
                raise RuntimeError(str(e.reason)) from None
            raise RuntimeError("The server does not answer") from None
        kind = (answer.headers.get("Content-Type") or "").lower()
        self.format = "MP3" if "mpeg" in kind or "mp3" in kind else "AAC" if "aac" in kind or "mp4" in kind else "Ogg" if "ogg" in kind else ""
        pipeline = Gst.parse_launch("appsrc name=in format=bytes block=true max-bytes=262144 ! decodebin ! queue ! audioconvert ! audioresample ! "
                                    f"audio/x-raw,format=F32LE,rate={RATE},channels=2,layout=interleaved ! appsink name=out sync=false max-buffers=100")
        source, sink = pipeline.get_by_name("in"), pipeline.get_by_name("out")
        over = threading.Event()

        def read():
            try:
                while not over.is_set() and (data := answer.read1(16384)):
                    self.got += len(data)
                    if source.emit("push-buffer", Gst.Buffer.new_wrapped(data)) != Gst.FlowReturn.OK:
                        break
            except (OSError, ValueError, AttributeError) as e:
                log.info("%s: %r", self.spec["name"], e)
            over.set()
        reader = threading.Thread(target=read, daemon=True)
        try:
            pipeline.set_state(Gst.State.PLAYING)
            reader.start()
            last, after = time.monotonic(), None
            while not self._stop.is_set():
                now = time.monotonic()
                if after is not None and after - now > BUFFER - 0.5 and not (over.is_set() and after < now):
                    self._stop.wait(0.05)
                    continue
                sample = sink.emit("try-pull-sample", 100 * Gst.MSECOND)
                now = time.monotonic()
                if sample:
                    buffer = sample.get_buffer()
                    data = buffer.extract_dup(0, buffer.get_size())
                    if after is None or after < now + 0.05:
                        self.gaps += after is not None
                        after = now + BUFFER
                    self.give(after, data)
                    after += len(data) / 8 / RATE
                    last, self.connected = now, self.connected or now
                    self._set("running")
                    continue
                msg = pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR)
                if msg:
                    log.info("%s: %s", self.spec["name"], msg.parse_error())
                    raise RuntimeError("This is not a sound that Clara Studio knows")
                if over.is_set() and (after is None or after < now):
                    raise RuntimeError("The stream stopped")
                if now - last > 8:
                    raise RuntimeError("No sound comes in")
        finally:
            self.connected = None
            over.set()
            pipeline.set_state(Gst.State.NULL)
            threading.Thread(target=answer.close, daemon=True).start()     # it can wait for the last piece


class _Speed:
    """How many kbps really go over the line, without the first seconds: a server sends those at once."""
    def __init__(self):
        self.seen = collections.deque(maxlen=30)

    def take(self, now, count, running):
        if not running:
            self.seen.clear()
        elif not self.seen or count >= self.seen[-1][1]:
            self.seen.append((now, count))
        else:
            self.seen.clear()

    @property
    def kbps(self):
        seen = list(self.seen)[8:]
        return round((seen[-1][1] - seen[0][1]) * 8 / 1000 / (seen[-1][0] - seen[0][0])) if len(seen) > 5 else None


class _Watched:
    def __init__(self):
        self.minutes = collections.deque(maxlen=KEPT)       # [which minute, how often it broke, seconds that nothing was heard]
        self.sent, self.back = _Speed(), _Speed()
        self.ear = None             # a Stream that hears our own stream
        self.ran = False
        self.gaps = self.drops = self.deaf = 0
        self.warned = False
        self.about = {"grade": "checking", "why": ""}

    def bad(self, now, breaks=0, lost=0):
        minute = int(now // 60)
        while self.minutes and self.minutes[-1][0] < minute and len(self.minutes) and minute - self.minutes[-1][0] <= KEPT:
            self.minutes.append([self.minutes[-1][0] + 1, 0, 0])
        if not self.minutes or self.minutes[-1][0] != minute:
            self.minutes.clear()
            self.minutes.append([minute, 0, 0])
        self.minutes[-1][1] += breaks
        self.minutes[-1][2] += lost


class Monitor:
    """The quality of every stream, the ones we send and the ones we listen to. Once a second."""
    def __init__(self, engine):
        self.engine = engine
        self.streams = {}       # id of an output or an input -> _Watched
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="monitor", daemon=True)

    def start(self):
        self._thread.start()

    def stop(self):
        self._stop.set()
        for w in list(self.streams.values()):
            if w.ear:
                w.ear._stop.set()

    def about(self, id):
        w = self.streams.get(id)
        return w and w.about

    def _loop(self):
        while not self._stop.wait(1):
            try:
                self._look()
            except Exception:  # noqa: BLE001
                log.exception("The quality of the streams")

    def _look(self):
        now = self.engine.clock.now()
        outputs = {id: o for id, o in list(self.engine.outputs.items()) if o.spec["kind"] == "icecast"}
        inputs = {id: i for id, i in list(self.engine.routing.inputs.items()) if isinstance(i, Stream)}
        for id in set(self.streams) - set(outputs) - set(inputs):
            self._deaf(self.streams.pop(id))
        for id, o in outputs.items():
            self._output(now, self.streams.setdefault(id, _Watched()), o)
        for id, i in inputs.items():
            self._input(now, self.streams.setdefault(id, _Watched()), i)

    @staticmethod
    def _deaf(w):
        ear, w.ear = w.ear, None
        if ear:
            ear._stop.set()

    def _output(self, now, w, o):
        running, sender = o.state == "running", o.sender
        broke = w.ran and not running and o.state != "stopped" and o.state != "standby"
        w.drops += broke
        w.ran = running
        w.sent.take(now, sender.sent if sender else 0, running and sender is not None)
        # Where people listen on a SHOUTcast server is only known when somebody fills it in.
        link = o.spec.get("listen") or ("" if o.spec.get("server") in SHOUTCAST else o.spec["url"])
        wants = running and link and o.spec.get("check", True)
        if w.ear and (not wants or w.ear.spec["url"] != link):
            self._deaf(w)
        if wants and not w.ear and time.time() - (o.since or 0) > 4:       # the server needs a moment
            w.ear = Stream({"id": "", "name": f"{o.spec['name']}, heard back", "url": link})
            w.ear.start()
            w.gaps = 0
        ear, silent = w.ear, o.silent / RATE
        gaps = max(0, ear.gaps - w.gaps) if ear else 0
        w.gaps = ear.gaps if ear else 0
        w.back.take(now, ear.got if ear else 0, bool(ear and ear.connected))
        # Quiet on the stream while there was sound here: that is what listeners would call silence.
        lost = bool(ear) and ear.quiet() > 5 and silent < 1 and ear.quiet() > silent + 5
        w.deaf = w.deaf + 1 if lost else 0
        w.bad(now, broke + gaps, int(lost or not running and o.spec.get("on", True) and o.state != "standby"))
        behind = round(sender.queue.qsize() * (0.024 if o.spec["format"] == "mp3" else 0.0213), 1) if sender else 0
        if w.deaf == WARN and not w.warned:
            w.warned = True
            self.engine.event("stream", f"{o.spec['name']} cannot be heard", ear.error or "It is silent on the internet")
        if w.warned and ear and not w.deaf and ear.state == "running":
            w.warned = False
            self.engine.event("stream", f"{o.spec['name']} can be heard again", "")
        recent = sum(m[1] for m in w.minutes if m[0] > now // 60 - 10)
        if o.state in ("stopped", "standby"):
            grade, why = "off", ""
        elif not running:
            grade, why = "bad", o.error or "Connecting"
        elif w.deaf:
            grade, why = "bad", (f"The link to listen: {ear.error}" if ear.state != "running" and ear.error else "It is silent on the internet")
        elif behind > 3:
            grade, why = "fair", f"The connection is too slow, {behind:.0f} seconds behind"
        elif recent:
            grade, why = "fair", f"Broke {recent} {'time' if recent == 1 else 'times'} in the last 10 minutes"
        elif time.time() - (o.since or 0) < 15 or ear and ear.state != "running":
            grade, why = "checking", ""
        else:
            grade, why = "good", ""
        w.about = {"grade": grade, "why": why, "kbps": w.sent.kbps, "wanted": o.spec["bitrate"], "back": w.back.kbps, "behind": behind, "drops": w.drops, "since": o.since if running else None,
                   "heard": None if not ear else ear.state == "running" and not w.deaf, "error": ear.error if ear else "", "minutes": [m[1:] for m in w.minutes]}

    def _input(self, now, w, i):
        running, w.ran, was = i.state == "running", i.state == "running", w.ran
        broke, gaps = was and not running, max(0, i.gaps - w.gaps)
        w.drops, w.gaps = w.drops + broke, i.gaps
        w.back.take(now, i.got, bool(i.connected))
        quiet = i.quiet()
        w.bad(now, broke + gaps, int(quiet > 3))
        recent = sum(m[1] for m in w.minutes if m[0] > now // 60 - 10)
        grade, why = ("checking", "") if i.state == "starting" else ("bad", i.error) if not running else ("bad", f"Silent for {quiet:.0f} seconds") if quiet > 5 else \
            ("fair", f"Broke {recent} {'time' if recent == 1 else 'times'} in the last 10 minutes") if recent else ("good", "")
        w.about = {"grade": grade, "why": why, "back": w.back.kbps, "format": i.format, "drops": w.drops, "heard": running and quiet < 3, "error": i.error,
                   "since": now - (time.monotonic() - i.connected) if i.connected else None, "minutes": [m[1:] for m in w.minutes]}
