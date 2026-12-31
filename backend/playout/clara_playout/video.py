"""An output with pictures: a screen of this computer, or a stream server. It follows the programme like every other output,
with its own lead. The pictures are made by a program next to the engine, see picture.py."""
import json
import logging
import os
import queue
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlsplit

from clara_studio import gst

from . import assets, config
from .clock import RATE
from .config import Problem
from .editions import CLEAN
from .outputs import AHEAD, BLOCK, LATE, LIVE, Output
from .plan import samples
from .render import Head
from .sound import VIDEO
from .sources import key_of, want

log = logging.getLogger("playout")

SIZES = {"1080": (1920, 1080), "720": (1280, 720)}
SILENT = 10             # seconds without a sign of life
LIVE_AFTER = (LIVE + LATE) / RATE      # seconds that live sound takes to go out: the picture waits for it
LOOKS = 0.15            # seconds between two small pictures


def location(url: str, key: str = "") -> str:
    """The whole address of a stream server."""
    url, key = url.strip().rstrip("/"), key.strip()
    parts = urlsplit(url)
    if parts.scheme not in ("rtmp", "rtmps", "srt") or not parts.hostname or any(c.isspace() for c in url + key):
        raise Problem("The address must start with rtmp://, rtmps:// or srt://")
    if parts.scheme == "srt":
        if not parts.port:
            raise Problem("The address must look like srt://server:port")
        return url + (("&" if parts.query else "?") + "streamid=" + quote(key, safe="") if key else "")
    if not key and parts.path.strip("/").count("/") < 1:
        raise Problem("The stream key is missing")
    return url + (f"/{key}" if key else "")


def live(source: dict) -> dict:
    """A source of Clara Frames Studio, as the program of the pictures wants it."""
    return {"film": f"live:{key_of(source)}", "live": want(source, audio=False), "delay": LIVE_AFTER}


def still_of(spec: dict):
    """The picture for when there is only sound, or None."""
    return config.home() / "stills" / f"{spec['id']}-{spec['still']}.jpg" if spec.get("still") else None


class _Child:
    """The program that makes the pictures. A pipe that is full never holds up the sound."""
    def __init__(self, conf: dict, on_message):
        flags = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.ABOVE_NORMAL_PRIORITY_CLASS} if sys.platform == "win32" else {}
        paths = os.pathsep.join(str(Path(m.__file__).parent.parent) for m in (config, gst))
        env = {**CLEAN, "PYTHONPATH": os.pathsep.join(x for x in (paths, CLEAN.get("PYTHONPATH", "")) if x)}
        self.process = subprocess.Popen([sys.executable, "-m", "clara_playout", "picture"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, **flags)
        self._todo, self._on_message = queue.Queue(maxsize=3000), on_message
        self.heard, self.error, self.broken = time.monotonic(), "", None
        self.tell(conf)
        for run in (self._write, self._read):
            threading.Thread(target=run, daemon=True).start()

    def tell(self, order: dict):
        self.send(b"J", json.dumps(order).encode())

    def send(self, kind: bytes, data: bytes):
        from .picture import pack
        try:
            self._todo.put_nowait(pack(kind, data))
        except queue.Full:
            self.error = self.error or "The picture stood still"

    def _write(self):
        try:
            while data := self._todo.get():
                self.process.stdin.write(data)
                if self._todo.empty():
                    self.process.stdin.flush()
            self.process.stdin.close()
        except (OSError, ValueError):
            pass        # it stopped: _read tells why

    def _read(self):
        from .picture import unpack
        while message := unpack(self.process.stdout):
            self.heard = time.monotonic()
            if message[0] == b"J":
                told = json.loads(message[1])
                if "error" in told:
                    self.error, self.broken = told["error"], told.get("broken")
                    continue
                message = (b"J", told)
            self._on_message(*message)
        self.error = self.error or "The picture stopped"

    def check(self):
        if not self.error and time.monotonic() - self.heard > SILENT:
            self.error = "The picture stood still"
        if self.error:
            raise RuntimeError(self.error)

    def close(self):
        try:
            self._todo.put_nowait(None)
            self.process.wait(2)
        except (queue.Full, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait(5)


class VideoOutput(Output):
    def __init__(self, engine, spec):
        super().__init__(engine, spec)
        self._ended = 0             # where the last video of the programme stops
        self._broken = set()        # encoders that do not work here
        self._child = None
        self._cue = self._soon = None
        self._looked = self._hinted = 0.0
        self._files = (None, {})    # (version of the database, media -> its film)
        self.small = b""            # the picture of this moment, as jpeg
        self.shows = None           # the media that is seen
        self.screen = None
        self.taken = None           # Clara Frames Studio is there (False), and uses this picture (True)

    @property
    def stream(self) -> str:
        return location(self.spec["url"], self.spec.get("password", "")) if self.spec["goes"] == "stream" else ""

    # -- what has to be seen
    def _film(self, media):
        """(path, None, ..) of a file with pictures, (path, its seconds, whether it repeats, whether its last picture stays) of the video that belongs to a sound, or None."""
        library = self.engine.library
        if self._files[0] != library.version:
            self._files = (library.version, {})
        known = self._files[1]
        if media not in known:
            found = None
            try:
                row = library.get(media)
                if Path(row["path"]).suffix.lower() in VIDEO:
                    found = row["path"], None, False, False
                elif row["clip"]:
                    clip = library.get(row["clip"])
                    if clip["state"] == "ok" and Path(clip["path"]).suffix.lower() in VIDEO:
                        found = clip["path"], clip["seconds"], bool(row["clip_loop"]), assets.read(clip).get("kind") in ("html", "image")
            except Problem:
                pass
            known[media] = found
        return known[media]

    def _over(self, block):
        """(name, path, None or its seconds, whether it repeats, whether its last picture stays) of what is seen over a whole block of commercials."""
        over = self.engine.assets.block() if block else None
        if not over or not over["clip"]:
            return None
        found = self._film(over["clip"])        # its file
        if not found:
            return None
        try:
            clip = self.engine.library.get(over["clip"])
        except Problem:
            return None
        return (f"block {block[0]}", found[0], clip["seconds"], over["loop"], over["kind"] != "video") if clip["state"] == "ok" else None

    def _block(self, offset):
        out = super()._block(offset)
        first = self.wall + LATE + self.head.lead       # of the programme, in this piece
        seen = [v for v in self.head.plan.at(first, BLOCK) if self._film(v.media) or self._over(v.block)]
        voice = max(seen, key=lambda v: v.start) if seen else None
        lives = [] if self.engine.sync.following else [x for x in self.head.plan.lives if x[2] < first + BLOCK and x[3] > first and x[1]["picture"]]
        now, always = max(lives, key=lambda x: x[2], default=None), self.spec.get("shows")
        if always or (now and voice and voice.start < now[2]):
            voice = None
        cue = {"film": None}
        if voice:
            over = self._over(voice.block)
            film, path, seconds, again, stays = over or (f"{voice.key}@{voice.offset}", *self._film(voice.media))
            cue = {"film": film, "path": path, "zero": round(((voice.block[1] if over else voice.start - voice.offset) - self.head.lead) / RATE - offset, 5)}
            if seconds and again:
                cue |= {"loop": seconds, "start": 0}
            elif seconds and not voice.loop and not stays:
                cue |= {"until": seconds + 2}       # a bit shorter than the sound: the last picture stays. Much shorter: then the one for music
            elif voice.loop:
                cue |= {"loop": voice.loop / RATE, "start": voice.offset / RATE}
        elif always or now:
            cue = live(always or now[1])
        if cue != self._cue:
            self._cue, self.shows = cue, voice.media if voice else now[0] if now and not always else None
            begin = max(first, voice.start if voice else now[2] if now and not always else first)
            if cue["film"] is None:       # it ended in the piece before this one, so not a picture longer than the sound
                begin = max(first - BLOCK, min(first, self._ended))
            self._child.tell({"cue": {**cue, "from": (begin - self.head.lead) / RATE - offset}})
        if voice:
            self._ended = voice.end
        return out

    def _place(self, media, at: float) -> float:
        _path, seconds, again, _stays = self._film(media)
        return at % seconds if seconds and again else at

    def _hint(self):
        """Which files are needed soon, so that their first picture is ready."""
        here, soon = self.engine._edge(), []
        with self.engine.lock:
            soon = [live(i["source"]) for i in self.engine.items[:3] if i.get("source") and i["source"]["picture"]]
            waiting = [i for i in self.engine.items[:8] if i.get("media") and i.get("started") is None and i["kind"] != "live"]
            for i in waiting:
                if over := self._over((i["ad"],) if i.get("ad") else None):
                    if i.get("ad_began") is None and all(s.get("film") != over[0] for s in soon):
                        soon.append({"film": over[0], "path": over[1], "at": 0.0})
                elif self._film(i["media"]):
                    at = samples(i["cue_in"] + (i.get("offset") or 0.0))
                    soon.append({"film": f"{i['id']}@{at}", "path": self._film(i["media"])[0], "at": self._place(i["media"], at / RATE)})
        if self.spec.get("shows"):
            soon.insert(0, live(self.spec["shows"]))
        for v in [v for v in self.head.plan.voices if v.role != "item" and v.start > here and v.start < here + 60 * RATE and self._film(v.media)][:1]:
            soon.insert(0, {"film": f"{v.key}@{v.offset}", "path": self._film(v.media)[0], "at": self._place(v.media, v.offset / RATE)})
        soon = soon[:3]
        if soon != self._soon:
            self._soon = soon
            self._child.tell({"soon": soon})

    def picture(self) -> bytes:
        child = self._child
        if child and self.state == "running" and time.monotonic() - self._looked > LOOKS:
            self._looked = time.monotonic()
            child.tell({"look": True})
        return self.small if child else b""

    def _told(self, kind, what):
        if kind == b"P":
            self.small = what
        elif "seen" in what:
            self.engine.on_test_picture(self, *what["seen"])
        elif "closed" in what:      # somebody closed the window on the main screen
            threading.Thread(target=self.engine.switch_output, args=(self.spec["id"], False), daemon=True).start()
        elif "running" in what:
            self._works, self.taken = what["running"], what.get("taken")

    # -- one connection
    def _conf(self) -> dict:
        spec, still = self.spec, still_of(self.spec)
        conf = {"goes": spec["goes"], "name": spec["name"], "still": str(still) if still and still.exists() else ""}
        conf["idle"] = spec.get("idle") and live(spec["idle"])
        if spec["goes"] == "frames":
            both = sum(o["kind"] == "video" and o.get("goes") == "frames" for o in self.engine.conf["outputs"]) > 1
            return conf | {"size": SIZES[spec["size"]], "fps": (int(spec["fps"]), 1),
                           "give": {"give": "programme", "id": f"{config.EDITION}:{spec['id']}", "name": f"{config.name()}, {spec['name']}" if both else config.name()}}
        if spec["goes"] == "stream":
            return conf | {"size": SIZES[spec["size"]], "fps": (int(spec["fps"]), 1), "bitrate": int(spec["video_bitrate"]), "location": self.stream, "broken": sorted(self._broken)}
        if spec["screen"] == "test":
            return conf | {"screen": "test", "size": (320, 180), "fps": (50, 1)}
        from .screens import FULL_HD, fps_of, screens
        self.screen = next((s for s in screens() if s["id"] == spec["screen"]), None)
        if not self.screen:
            raise RuntimeError("This screen is not connected")
        width, height = self.screen["width"], self.screen["height"]
        shrink = min(1.0, max(FULL_HD) / max(width, height))        # the graphics card makes it as large as the screen
        return conf | {"screen": spec["screen"], "size": tuple(round(x * shrink / 2) * 2 for x in (width, height)), "fps": fps_of(self.screen["rate"])}

    def _run(self):
        self._cue = self._soon = None
        self._works, self.small = False, b""
        child = self._child = _Child(self._conf(), self._told)
        sound = self.spec["goes"] != "screen"
        try:
            offset = self.engine.clock.offset
            self.head = Head(self._pcm, self.target)
            self.wall = round((time.monotonic() + offset) * RATE) + AHEAD
            began = time.monotonic()

            def push(at, pcm):
                if sound:
                    child.send(b"A", struct.pack("<d", at) + pcm)
            while not self._stop.is_set():
                self.beat = now = time.monotonic()
                self._fill(offset, push)
                if now - self._hinted > 0.25:
                    self._hinted = now
                    self._hint()
                child.check()
                if sound and self._standby():
                    return
                if self.state != "running":
                    if self._works:
                        self.state, self.error, self.since = "running", "", time.time()
                        self.engine.output_works(self)
                    elif now - began > 30:
                        raise RuntimeError("No picture reaches the server" if sound else "This screen does not work")
                self._stop.wait(0.008)
        finally:
            if child.broken:
                self._broken.add(child.broken)
            self._child = self.shows = None
            child.close()

    def status(self) -> dict:
        s = self.spec
        size = SIZES[s["size"]] if s["goes"] != "screen" else (self.screen["width"], self.screen["height"]) if self.screen else None
        return super().status() | {"goes": s["goes"], "screen": s["screen"], "screen_name": self.screen["name"] if self.screen else "", "size": s["size"], "pixels": size,
                                   "fps": round(self.screen["rate"]) if self.screen else s["fps"], "video_bitrate": s["video_bitrate"], "still": s.get("still", 0),
                                   "idle": s.get("idle"), "shows": s.get("shows"), "taken": self.taken if s["goes"] == "frames" and self.state == "running" else None}
