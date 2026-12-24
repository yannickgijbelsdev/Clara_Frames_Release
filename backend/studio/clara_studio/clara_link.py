"""The API of Clara for live video. Without GStreamer, so the Clara Frames server uses it too (cloud.py)."""
import json
import logging
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import deque

from . import __version__

log = logging.getLogger("studio")

PIECE_SECONDS = 4       # two keyframes
MAX_WAITING = 6         # pieces that may wait for a slow connection
OPENER = urllib.request.build_opener()


def clara_url() -> str:
    """The address of Clara. Only change this for development."""
    return os.environ.get("CLARA_URL", "https://clr.koodh.com").rstrip("/")


class ClaraError(Exception):
    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


def call(key: str, method: str, path: str = "", data=None, **params):
    """One request to Clara. Raises ClaraError with a text for the user."""
    if not key.isascii() or not key.isprintable():
        raise ClaraError("This is not a connection key of Clara", 401)
    url = f"{clara_url()}/api/video-link{path}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
    headers = {"Authorization": f"Bearer {key}", "User-Agent": f"ClaraFramesStudio/{__version__}",
               "Content-Type": "video/mp2t" if isinstance(data, bytes) else "application/json"}
    body = data if isinstance(data, bytes) or data is None else json.dumps(data).encode()
    try:
        with OPENER.open(urllib.request.Request(url, body, headers, method=method), timeout=15) as answer:
            text = answer.read()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read())["detail"]
        except (ValueError, KeyError, TypeError, OSError):
            detail = None
        raise ClaraError(detail if isinstance(detail, str) else f"Clara answered with error {e.code}", e.code) from None
    except ValueError:
        raise ClaraError("Clara gave an answer that the Studio does not understand") from None
    except OSError:  # no internet, a timeout, a broken connection
        raise ClaraError("Clara cannot be reached. Check the internet connection") from None


class Sender:
    """Sends the pieces in their own order. One that fails is sent again, until it is too old to be live."""

    def __init__(self, output):
        self.output, self.run = output, uuid.uuid4().hex
        self.count = 0
        self.waiting = deque()
        self.more, self.stop, self.last = threading.Event(), threading.Event(), threading.Event()
        self.thread = threading.Thread(target=self._loop, name=f"{output.name} sender", daemon=True)
        self.thread.start()

    def add(self, data: bytes, seconds: float):
        if data and seconds > 0:
            self.waiting.append((self.count, seconds, data))
            self.count += 1
        while len(self.waiting) > MAX_WAITING:
            _, lost, _ = self.waiting.popleft()
            _, _, num, den = self.output.engine.fmt
            self.output.dropped += round(lost * num / den)
        self.more.set()

    def finish(self, wait: float):
        self.last.set()
        self.more.set()
        self.thread.join(wait)
        self.stop.set()

    def _loop(self):
        out, path = self.output, f"/endpoints/{urllib.parse.quote(self.output.spec['endpoint'], safe='')}"
        failures = 0
        while not self.stop.is_set():
            self.more.clear()
            piece = self.waiting[0] if self.waiting else None
            if not piece:
                if self.last.is_set():
                    break
                self.more.wait(1)
                continue
            number, seconds, data = piece
            try:
                call(out.key, "PUT", f"{path}/pieces/{self.run}/{number}", data, source=out.spec["id"], seconds=f"{seconds:.3f}")
            except ClaraError as e:
                if self.stop.is_set() or self.last.is_set():
                    break
                failures += 1
                out.state, out.error = "retrying", str(e)
                log.warning("%s: %s", out.name, e)
                self.stop.wait(min(failures, 5))
                continue
            failures = 0
            if self.waiting and self.waiting[0] is piece:
                self.waiting.popleft()
            if self.stop.is_set():
                return
            out.sent += len(data)
            out.live_since = out.live_since or time.time()
            out.state, out.error = "running", ""
        if self.last.is_set():
            try:  # tells the viewers that it is over
                call(out.key, "POST", f"{path}/stop", source=out.spec["id"])
            except ClaraError as e:
                log.warning("%s: %s", out.name, e)
