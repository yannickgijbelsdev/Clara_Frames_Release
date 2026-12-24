"""Tells Clara Frames which input is live, so a presenter can see it on another device."""
import json
import logging
import socket
import threading
import time
import urllib.error
import urllib.request

from . import __version__

log = logging.getLogger("studio")

LOOK = 0.2      # seconds between two looks at the mixer
REPEAT = 5      # seconds after which the same news is told again, so Clara Frames knows the Studio still runs


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):  # the key must not travel to another address
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def tell(url: str, key: str, news: dict):
    request = urllib.request.Request(f"{url}/api/studio/live", json.dumps(news).encode(), method="POST", headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": f"ClaraFramesStudio/{__version__}"})
    with OPENER.open(request, timeout=10) as answer:
        answer.read()


class Reporter:
    def __init__(self, engine):
        self.engine = engine
        self.stopped = threading.Event()

    def start(self):
        threading.Thread(target=self._loop, name="live for Clara Frames", daemon=True).start()

    def stop(self):
        self.stopped.set()

    def news(self) -> dict:
        engine = self.engine
        names = {s["id"]: s["name"] for s in list(engine.conf["inputs"])}
        return {"computer": socket.gethostname()[:200], "camera": names.get(engine.live), "next": names.get(engine.preview),
                "on_air": any(o.state == "running" and o.kind != "record" for o in list(engine.outputs.values()))}

    def _loop(self):
        told, told_at, failed = None, 0, False
        while not self.stopped.wait(LOOK):
            link = self.engine.conf["frames"]
            if not link:
                told = None
                continue
            news = (link["key"], self.news())
            if news == told and time.monotonic() - told_at < REPEAT:
                continue
            try:
                tell(link["url"], *news)
                told, told_at, failed = news, time.monotonic(), False
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):  # the Studio page connects it again
                    log.info("Clara Frames no longer knows this Studio")
                    self.engine.forget_frames(link["key"])
                else:
                    self.stopped.wait(REPEAT)
            except Exception as e:  # noqa: BLE001 - no internet must never touch the broadcast
                if not failed:
                    log.warning("Clara Frames cannot be told what is live: %s", e)
                failed = True
                self.stopped.wait(2)
