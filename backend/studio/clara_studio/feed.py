"""Pictures and sound from the Studio on another computer. They come through Clara Frames, so it works from anywhere.

A piece holds a fraction of a second: for every picture or bit of sound its kind, its time on the clock of the other
computer, its size and the data itself (H.264, or AAC with ADTS headers)."""
import http.client
import json
import logging
import struct
import threading
import time
import urllib.request
from urllib.parse import quote, urlsplit

from . import __version__
from .gst import Gst, has
from .runner import CLOCK

log = logging.getLogger("studio")

HEAD = struct.Struct(">cqI")
KEY, DELTA, SOUND = b"K", b"V", b"A"    # a picture where a receiver can begin, any other picture, sound
VIDEO_CAPS = "video/x-h264,stream-format=byte-stream,alignment=au"
SOUND_CAPS = "audio/mpeg,mpegversion=4,stream-format=adts"

FIRST_LEAD, MOST_LEAD = 0.3, 2.5    # seconds that a piece comes before it is needed
LATE = 0.05
CALM = 20               # seconds without a late piece before the delay becomes smaller
OTHER_CLOCK = 8         # seconds: a jump like this means that the other Studio started again
NO_INTERNET_AFTER = 5
NOTHING_AFTER = 15


def pack(records) -> bytes:
    return b"".join(HEAD.pack(kind, at, len(data)) + data for kind, at, data in records)


def unpack(piece: bytes) -> list:
    out, at = [], 0
    while at < len(piece):
        kind, pts, size = HEAD.unpack_from(piece, at)
        at += HEAD.size
        if at + size > len(piece):
            raise ValueError("This piece is not complete")
        out.append((kind, pts, piece[at:at + size]))
        at += size
    return out


class Line:
    """One connection with Clara Frames that stays open: a new one for every piece would take too long."""
    def __init__(self, url: str, key: str, timeout: float):
        self._to, self._timeout = urlsplit(url), timeout
        self._headers = {"Authorization": f"Bearer {key}", "User-Agent": f"ClaraFramesStudio/{__version__}",
                         "Content-Type": "application/octet-stream"}
        self._open = None

    def _connect(self):
        to = self._to
        if to.scheme != "https":
            return http.client.HTTPConnection(to.hostname, to.port, timeout=self._timeout)
        proxy = urllib.request.getproxies().get("https")
        if not proxy or urllib.request.proxy_bypass(to.hostname):
            return http.client.HTTPSConnection(to.hostname, to.port, timeout=self._timeout)
        way = urlsplit(proxy if "://" in proxy else f"http://{proxy}")
        line = http.client.HTTPSConnection(way.hostname, way.port, timeout=self._timeout)
        line.set_tunnel(to.hostname, to.port or 443)
        return line

    def ask(self, method: str, path: str, body: bytes = None):
        """Returns the status, the headers and the data."""
        while True:
            used, line = self._open is not None, self._open or self._connect()
            self._open = None
            try:
                line.request(method, path, body, self._headers)
                answer = line.getresponse()
                data = answer.read()
            except (OSError, http.client.HTTPException):
                line.close()
                if used:    # the other side closes a line that was quiet for a while
                    continue
                raise
            if answer.will_close:
                line.close()
            else:
                self._open = line
            return answer.status, answer.headers, data

    def close(self):
        if self._open:
            self._open.close()
            self._open = None


def detail(data: bytes, status: int) -> str:
    """The reason in an answer of Clara Frames."""
    try:
        found = json.loads(data)["detail"]
        return found if isinstance(found, str) else f"Clara Frames answers {status}"
    except (ValueError, KeyError, TypeError):
        return f"Clara Frames answers {status}"


class Pace:
    """When a picture of the other computer is shown here. As soon as possible, but late enough that the next pieces are
    in time. Its clock and ours are never the same, and run at a slightly different speed."""
    def __init__(self):
        self.shift = None       # from the time there to the time here
        self.lead = FIRST_LEAD
        self._spare, self._since = float("inf"), 0

    def arrived(self, now: float, first: float, last: float):
        """A piece came in at `now`, with pictures and sound from `first` to `last`. All in seconds."""
        early = first + self.shift - now if self.shift is not None else None
        if early is None or abs(early) > OTHER_CLOCK:
            # The very first piece can be a long one. The next ones are short.
            self.shift = now + self.lead - max(first, last - 0.3)
            self._spare, self._since = float("inf"), now
        elif early < LATE:
            self.lead = min(MOST_LEAD, self.lead + (LATE - early) / 2)
            self.shift += LATE - early + 0.1
            self._spare, self._since = float("inf"), now
        else:
            self._spare = min(self._spare, early)
            if now - self._since > CALM:
                if self._spare > self.lead + 0.15:
                    self.shift -= self._spare - self.lead
                else:
                    self.lead = max(FIRST_LEAD, self.lead * 0.95)
                self._spare, self._since = float("inf"), now


def pipeline_text(kind: str, video_tail: str, audio_tail: str) -> str:
    text = ""
    if kind != "audio":
        decoder = "avdec_h264 thread-type=slice" if has("avdec_h264") else "openh264dec"
        text += (f"appsrc name=rv is-live=true format=time max-bytes=0 caps={VIDEO_CAPS} ! h264parse ! {decoder} ! {video_tail} ")
    if kind != "camera":
        decoder = next((d for d in ("avdec_aac", "fdkaacdec") if has(d)), "decodebin")
        text += f"appsrc name=ra is-live=true format=time max-bytes=0 caps={SOUND_CAPS} ! aacparse ! {decoder} ! {audio_tail}"
    return text


class Receiver:
    """Asks for the pieces of one source, one after another, and puts them in the pipeline of an input."""
    def __init__(self, engine, spec: dict, pipeline):
        self.engine, self.spec = engine, spec
        self.trouble = ""
        self.came_at = time.monotonic()
        self._stopped = threading.Event()
        self._video, self._sound = pipeline.get_by_name("rv"), pipeline.get_by_name("ra")
        self._zero = CLOCK.get_time()
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        pipeline.set_base_time(self._zero)

    def start(self):
        threading.Thread(target=self._loop, name=f"from {self.spec['computer']}", daemon=True).start()

    def stop(self):
        self._stopped.set()

    def check(self):
        if self.trouble:
            raise RuntimeError(self.trouble)
        if time.monotonic() - self.came_at > NOTHING_AFTER:
            raise RuntimeError(f"Nothing comes in from {self.spec['computer']}")

    def _loop(self):
        link = self.engine.conf["frames"]
        if not link:
            self.trouble = "This computer is not connected to Clara Frames"
            return
        line, pace, number, works_at = Line(link["url"], link["key"], 15), Pace(), 0, time.monotonic()
        path = (f"/api/studio/feed?computer={quote(self.spec['computer'], safe='')}"
                f"&source={quote(self.spec['device_id'], safe='')}&after=")
        while not self._stopped.is_set():
            try:
                status, headers, data = line.ask("GET", f"{path}{number}")
                if status >= 500:
                    raise OSError(f"Clara Frames answers {status}")
            except (OSError, http.client.HTTPException) as e:
                log.debug("No piece from %s: %s", self.spec["computer"], e)
                if time.monotonic() - works_at > NO_INTERNET_AFTER:
                    self.trouble = "Clara Frames cannot be reached"
                    break
                self._stopped.wait(0.5)
                continue
            works_at = time.monotonic()
            if status == 204:
                continue
            if status != 200:
                self.trouble = f"{self.spec['computer']}: {detail(data, status)}"
                break
            number = int(headers["X-Piece"])
            try:
                self._take(unpack(data), pace)
            except (ValueError, struct.error):
                log.warning("A piece from %s was damaged", self.spec["computer"])
        line.close()

    def _take(self, records, pace):
        if not records or self._stopped.is_set():
            return
        self.came_at = time.monotonic()
        times = [at / Gst.SECOND for _, at, _ in records]
        pace.arrived((CLOCK.get_time() - self._zero) / Gst.SECOND, min(times), max(times))
        for kind, at, data in records:
            to = self._sound if kind == SOUND else self._video
            pts = at + int(pace.shift * Gst.SECOND)
            if to is None or pts < 0:
                continue
            buf = Gst.Buffer.new_wrapped(data)
            buf.pts = pts
            to.emit("push-buffer", buf)
