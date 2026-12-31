"""What is seen while something sounds: an asset of Clara Frames, so an animation in HTML, a video or a picture.

On the scenes of Clara Frames it is the asset itself: this program only tells what is seen when. For its own video outputs it
makes a video of it beforehand, so nothing has to load on air. Without internet the sound goes on and those videos too."""
import json
import logging
import os
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

from . import accounts, browser, config
from .clock import RATE
from .config import WEB, Problem
from .editions import CLEAN
from .sound import VIDEO

log = logging.getLogger("playout")

KINDS = ("html", "video", "image")
LARGEST = 100 * 2**20
LONGEST = 120           # seconds of a page at most
AHEAD = 20              # seconds before, a scene hears of it
AGAIN = 5               # seconds between two times that the same is told
BLIND = 15              # seconds that something without an end is seen when nothing is told any more
LATER = 300             # seconds before something that failed is tried again


def read(row: dict) -> dict:
    """The asset of a sound, or nothing."""
    return json.loads(row["asset"]) if row.get("asset") else {}


class Assets:
    def __init__(self, engine):
        self.engine = engine
        self.busy, self.trouble = {}, {}        # asset -> how far (0 to 1), asset -> (why not, when)
        self._stop = threading.Event()
        self._known = (None, {})        # (version of the database, media -> its asset)
        self._told, self._told_at = [], 0.0
        self._waits, self._shown, self._over_here = {}, {}, set()       # per cue: how much later it begins and ends for who listens, see _seen

    def start(self):
        for run, pause in ((self._tell, 0.2), (self._make, 1)):
            threading.Thread(target=self._keep, args=(run, pause), name=f"assets {run.__name__}", daemon=True).start()

    def stop(self):
        self._stop.set()

    def _keep(self, run, pause):
        while not self._stop.wait(pause):
            try:
                run()
            except (OSError, Problem, ValueError) as e:
                log.info("Assets: %r", e)
                self._stop.wait(3)
            except Exception:  # noqa: BLE001 - the sound goes on
                log.exception("The assets")
                self._stop.wait(10)

    def state(self) -> dict:
        return {"linked": bool(self.key), "busy": dict(self.busy), "trouble": {k: v[0] for k, v in self.trouble.items()}}

    # -- which there are
    @property
    def key(self) -> str:
        """Of this Clara Studio itself."""
        return browser.KEY if WEB else self.engine.conf["remote"]["key"]

    def list(self, key: str = "", id: str = "") -> list:
        key = key or self.key
        if not key:
            raise Problem("Sign in first to see the assets of Clara Frames")
        return accounts.online(lambda: accounts.ask("clara-studio/assets" + (f"?{urllib.parse.urlencode({'id': id})}" if id else ""), key=key))[0]

    def find(self, id: str, key: str = "") -> dict:
        """What is kept with a sound. It comes from Clara Frames, never from a page."""
        found = next((a for a in self.list(key, str(id)) if a["id"] == id), None)
        if not found or found["kind"] not in KINDS:
            raise Problem("This asset is no longer in Clara Frames")
        self.trouble.pop(id, None)
        return {k: str(found[k]) for k in ("id", "kind", "name", "url")}

    def of(self, media: str) -> dict:
        version = self.engine.library.version
        if self._known[0] != version:
            self._known = (version, {})
        known = self._known[1]
        if media not in known:
            try:
                row = self.engine.library.get(media)
                found = read(row)
                known[media] = {**found, "loop": bool(row["clip_loop"])} if found and row["kind"] != "video" else {}
            except Problem:
                known[media] = {}
        return known[media]

    def block(self) -> dict:
        """The asset over a whole block of commercials, or nothing."""
        return self.engine.conf["ads"].get("video") or {}

    # -- the scenes of Clara Frames
    @property
    def late(self) -> int:
        """How many samples later listeners hear what somebody starts by hand: a stream cannot send that beforehand."""
        engine = self.engine
        on = [o.spec for o in list(engine.outputs.values()) if o.stream and o.spec["kind"] == "icecast" and o.state == "running"]
        return max((round(float(s.get("lead") or 0) * RATE) for s in on), default=0)

    def _seen(self, id, asset, start, begin, end, joins, action, now) -> tuple:
        """From when until when it is seen. `begin`: where the asset itself begins, `start`: where its sound does."""
        late, near = self.late, round(0.3 * RATE)
        if id not in self._waits:       # what starts by itself is on time everywhere, a press on a button or a cart is not
            self._waits[id] = [late if joins is None or action and abs(action[1] - start) < near and not any(abs(j - start) < 2 for j in joins) else 0] * 2
        wait = self._waits[id]
        if joins and any(start < j <= end + near for j in joins):
            wait[1] = 0                 # the next one starts by itself: there the stream is on time again
        elif action and start + near < action[1] <= end + 2 * near and action[1] > now - RATE:
            wait[1] = late              # somebody ended it, and listeners hear that later
        return begin + wait[0], end + wait[1]

    def _cues(self) -> list:
        engine = self.engine
        now, found = engine.clock.samples(), {}
        with engine.lock:
            plan, carts = engine.plan, list(engine.carts_now)
        over, blocks = self.block(), {}
        for v in plan.voices:
            if v.block and over:
                start, end = blocks.get(v.block, (v.start, 0))
                blocks[v.block] = min(start, v.start), max(end, v.end)
        for (key, began), (start, end) in blocks.items():
            found[f"{key}@{began}"[-80:]] = (over, min(start, began), began, end, plan.joins)
        for v in [*plan.voices, *carts]:
            if not (v.block and over) and (asset := self.of(v.media)):
                found[f"{v.key}@{v.start - v.offset}"[-80:]] = (asset, v.start, v.start - v.offset, v.end, None if v in carts else plan.joins)
        cues = {}
        for id, (asset, start, begin, end, joins) in found.items():
            if start > now + AHEAD * RATE or end <= now and id not in self._shown:
                continue
            begin, end = self._seen(id, asset, start, begin, end, joins, plan.action, now)
            cues[id] = {"id": id, "asset": asset["id"], "loop": bool(asset.get("loop")), "under": bool(asset.get("under")), "from": begin, "to": end}
        for id, cue in self._shown.items():     # it is over here, but not yet for who listens
            if id not in found and cue["to"] > now and cue["from"] - self._waits[id][0] <= now:     # one that never began is simply gone
                cues[id] = {**cue, "to": min(cue["to"], now + self._waits[id][1]) if id not in self._over_here else cue["to"]}
                self._over_here.add(id)
        self._shown = {id: c for id, c in cues.items() if c["to"] > now}
        self._waits = {id: w for id, w in self._waits.items() if id in found or id in self._shown}
        self._over_here &= set(self._shown)
        rows = sorted(self._shown.values(), key=lambda c: c["from"])[:20]
        return [{**c, "starts": round((c["from"] - now) / RATE, 3), "ends": round(BLIND if c["to"] - now > 86400 * RATE else (c["to"] - now) / RATE, 3)} for c in rows]

    def _tell(self):
        key = self.key
        if not key or self.engine.sync.following:       # the location that leads tells it
            self._told = []
            return
        cues = self._cues()
        what = [(c["id"], c["asset"], c["from"], c["to"], c["loop"], c["under"]) for c in cues]
        if what == self._told and (not cues or time.monotonic() - self._told_at < AGAIN):
            return
        accounts.ask("clara-studio/overlays", {"cues": [{k: v for k, v in c.items() if k not in ("from", "to")} for c in cues]}, key, timeout=5)
        self._told, self._told_at = what, time.monotonic()

    # -- the videos for the outputs of this program
    def _make(self):
        library, engine = self.engine.library, self.engine
        if WEB or engine.sync.following or not engine.conf["video"]:
            return
        over = self.block()
        for row in [*([None] if over and not library.rows("id=?", over["clip"]) else []), *library.rows("asset<>'' AND clip='' AND kind<>'video' AND state='ok'")]:
            asset = read(row) if row else over
            if asset["id"] in self.trouble and time.monotonic() - self.trouble[asset["id"]][1] < LATER:
                continue
            longest = 0 if asset["kind"] != "html" else min(LONGEST, round(row["cue_out"] + 1)) if row else LONGEST
            made = json.dumps({"id": asset["id"], "kind": asset["kind"], "longest": longest})
            there = library.rows("kind='video' AND asset=?", made)
            if there:
                library.give_clip(row["id"], row["asset"], there[0]["id"]) if row else self._over(asset, there[0]["id"])
                continue
            path = library.files / f"{uuid.uuid4().hex[:12]}.mp4"
            self.busy[asset["id"]] = 0.0
            engine.on_change()
            try:
                path = self._fetch(asset, path) if asset["kind"] == "video" else self._draw(asset, path, longest)
                if row:
                    library.give_clip(row["id"], row["asset"], None, path, asset["name"], made)
                else:
                    self._over(asset, library.add_clip(path, asset["name"], made))
                self.trouble.pop(asset["id"], None)
            except (OSError, RuntimeError, ValueError) as e:
                path.unlink(missing_ok=True)
                if self._stop.is_set():
                    return
                log.warning("%s: %s", asset["name"], e)
                self.trouble[asset["id"]] = (str(e) if type(e) is RuntimeError else "The asset does not come in. Is there internet?", time.monotonic())
            finally:
                self.busy.pop(asset["id"], None)
                engine.on_change()
        library.drop_clips(self.block().get("clip", ""))

    def _over(self, asset: dict, clip: str):
        """The video over a block is ready. When somebody chose another one meanwhile, it goes again by itself."""
        with self.engine.lock:
            if self.block().get("id") == asset["id"] and self.block()["url"] == asset["url"]:
                self.engine.conf["ads"]["video"] = {**self.block(), "clip": clip}
                config.save(self.engine.conf)
        self.engine.library._changed()

    def _fetch(self, asset: dict, path: Path) -> Path:
        suffix = Path(urllib.parse.urlsplit(asset["url"]).path).suffix.lower()
        if asset["kind"] == "video":
            path = path.with_suffix(suffix if suffix in VIDEO else ".webm")      # what is in it counts, not the name
        else:
            path = path.with_suffix(suffix if suffix[1:].isalnum() else ".png")
        if urllib.parse.urlsplit(asset["url"]).scheme not in ("http", "https"):
            raise RuntimeError("This asset has no address")
        part = path.with_name(path.name + ".part")
        try:
            with urllib.request.urlopen(urllib.request.Request(asset["url"], headers={"User-Agent": "Clara Studio"}), timeout=30) as r, open(part, "wb") as f:
                size, whole = 0, int(r.headers.get("Content-Length") or 0)
                while piece := r.read(1 << 20):
                    size += len(piece)
                    if size > LARGEST or self._stop.is_set():
                        raise RuntimeError("This asset is too large")
                    f.write(piece)
                    self.busy[asset["id"]] = size / whole if whole else 0
                if whole and size != whole:
                    raise OSError("The connection was lost")
            os.replace(part, path)
        finally:
            part.unlink(missing_ok=True)
        return path

    def _draw(self, asset: dict, path: Path, longest: float) -> Path:
        """In a program of its own that gives way to everything that is on air."""
        picture = self._fetch(asset, path) if asset["kind"] == "image" else None
        order = {"target": str(path), **({"picture": str(picture)} if picture else {"url": asset["url"], "longest": longest})}
        flags = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS} if sys.platform == "win32" else {"preexec_fn": lambda: os.nice(10)}
        import clara_studio
        paths = os.pathsep.join(str(Path(m.__file__).parent.parent) for m in (config, clara_studio))
        env = {**CLEAN, "PYTHONPATH": os.pathsep.join(x for x in (paths, CLEAN.get("PYTHONPATH", "")) if x)}
        process = subprocess.Popen([sys.executable, "-m", "clara_playout", "draw", json.dumps(order)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=env, **flags)
        late = threading.Timer(1800, process.kill)
        late.start()
        try:
            told = {}
            for line in process.stdout:
                if self._stop.is_set():
                    raise RuntimeError("Stopped")
                if line.startswith("{"):
                    told = json.loads(line)
                    if "part" in told:
                        self.busy[asset["id"]] = told["part"]
            if not told.get("done"):
                raise RuntimeError(told.get("error") or "This asset cannot be drawn")
        finally:
            late.cancel()
            process.stdout.close()
            if process.poll() is None:
                process.terminate()
            process.wait(10)
            if picture:
                picture.unlink(missing_ok=True)
        return path
