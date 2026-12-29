"""Tells Clara Frames which input is live and shows a small picture of it, for a presenter on another device."""
import io
import json
import logging
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image

from . import __version__
from .problem import Problem

log = logging.getLogger("studio")

LOOK = 0.2      # seconds between two looks at the mixer
REPEAT = 2      # seconds after which the same news is told again, so Clara Frames knows the Studio still runs
PICTURE = 0.2   # seconds between two pictures. Small ones, the broadcast needs the connection more
PICTURE_SIZE = (480, 270)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):  # the key must not travel to another address
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def tell(url: str, key: str, path: str, body: bytes, kind: str) -> dict:
    request = urllib.request.Request(url + path, body, method="POST", headers={
        "Authorization": f"Bearer {key}", "Content-Type": kind, "User-Agent": f"ClaraFramesStudio/{__version__}"})
    with OPENER.open(request, timeout=10) as answer:
        return json.loads(answer.read() or b"{}")


def ask(url: str, key: str, path: str) -> list:
    request = urllib.request.Request(url + path, headers={
        "Authorization": f"Bearer {key}", "User-Agent": f"ClaraFramesStudio/{__version__}"})
    with OPENER.open(request, timeout=30) as answer:
        return json.loads(answer.read())


def smaller(jpeg: bytes) -> bytes:
    out = io.BytesIO()
    with Image.open(io.BytesIO(jpeg)) as picture:
        picture.draft("RGB", PICTURE_SIZE)
        picture.resize(PICTURE_SIZE).save(out, "JPEG", quality=60)
    return out.getvalue()


class Reporter:
    def __init__(self, engine):
        self.engine = engine
        self.stopped = threading.Event()
        self.watched = threading.Event()    # someone looks at the picture
        self.reached = None     # did the last message to Clara Frames arrive? None: nothing sent yet

    @property
    def computer(self) -> str:
        return self.engine.conf["computer"] or socket.gethostname()[:200]

    def start(self):
        threading.Thread(target=self._loop, name="live for Clara Frames", daemon=True).start()
        threading.Thread(target=self._picture_loop, name="picture for Clara Frames", daemon=True).start()
        threading.Thread(target=self._cue_loop, name="shows of Clara Frames", daemon=True).start()

    def stop(self):
        self.stopped.set()

    def news(self) -> dict:
        engine = self.engine
        names = {s["id"]: s["name"] for s in list(engine.conf["inputs"])}
        return {"computer": self.computer, "studio": engine.conf["studio"], "sources": engine.sharing.offered(), "camera": names.get(engine.live), "next": names.get(engine.preview),
                "talking": engine.talking, "hands_on": engine.hands_on, "can": engine.usable(),
                "on_air": any(o.state == "running" and o.kind != "record" for o in list(engine.outputs.values()))}

    def _told(self, answer):
        (self.watched.set if answer.get("watched") else self.watched.clear)()
        if answer.get("name_taken"):    # always the same name, because shows remember it
            self.engine.rename_computer(f"{socket.gethostname()[:190]} {self.engine.conf['studio'][:4]}")
        self.engine.sharing.told(answer)

    def _loop(self):
        told, told_at, failed = None, 0, False
        while not self.stopped.wait(LOOK):
            link = self.engine.conf["frames"]
            if not link:
                told = self.reached = None
                self.watched.clear()
                continue
            news = (link["key"], self.news())
            if news == told and time.monotonic() - told_at < REPEAT:
                continue
            try:
                self._told(tell(link["url"], link["key"], "/api/studio/live", json.dumps(news[1]).encode(), "application/json"))
                told, told_at, failed = news, time.monotonic(), False
                self.reached = True
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):  # the Studio page connects it again
                    log.info("Clara Frames no longer knows this Studio")
                    self.engine.forget_frames(link["key"])
                else:
                    self.reached = False
                    self.stopped.wait(REPEAT)
            except Exception as e:  # noqa: BLE001 - no internet must never touch the broadcast
                if not failed:
                    log.warning("Clara Frames cannot be told what is live: %s", e)
                failed, self.reached = True, False
                self.stopped.wait(2)

    def _picture_loop(self):
        """Only while someone looks. One at a time, so a slow connection gets fewer pictures and no queue."""
        sent = None
        while not self.stopped.wait(PICTURE):
            if not self.watched.wait(1):
                continue
            link, picture = self.engine.conf["frames"], self.engine.picture
            if not link or not picture or picture is sent:
                continue
            try:
                path = f"/api/studio/picture?computer={urllib.parse.quote(self.computer, safe='')}"
                self._told(tell(link["url"], link["key"], path, smaller(picture), "image/jpeg"))
                sent = picture
            except Exception:  # noqa: BLE001 - the other thread tells what is wrong
                log.debug("No picture for Clara Frames", exc_info=True)
                self.stopped.wait(2)

    def _cue_loop(self):
        """Shows run in Clara Frames. What they want here comes in this way, one after another."""
        while not self.stopped.is_set():
            path = f"/api/studio/cues?computer={urllib.parse.quote(self.computer, safe='')}"
            link = self.engine.conf["frames"]
            if not link:
                self.stopped.wait(1)
                continue
            try:
                cues = ask(link["url"], link["key"], path)
            except Exception:  # noqa: BLE001 - the other thread tells what is wrong
                log.debug("No shows from Clara Frames", exc_info=True)
                self.stopped.wait(2)
                continue
            for cue in cues:
                if cue.get("type") == "broadcast":  # can take seconds, a cut must not wait for it
                    threading.Thread(target=self._cue, args=(link, cue), daemon=True).start()
                else:
                    self._cue(link, cue)

    def _cue(self, link, cue):
        cue = dict(cue)
        path = f"/api/studio/cues/{cue.pop('id')}"
        try:
            answer = self.engine.cue(**cue)
        except Problem as e:
            answer = {"error": str(e)}
        except Exception as e:  # noqa: BLE001 - the broadcast goes on
            log.exception("A block of a show failed")
            answer = {"error": str(e)[:500] or "This did not work"}
        try:
            tell(link["url"], link["key"], path, json.dumps(answer).encode(), "application/json")
        except Exception:  # noqa: BLE001 - the show goes on without the answer
            log.debug("The answer did not arrive", exc_info=True)
