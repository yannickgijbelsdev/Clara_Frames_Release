"""The same programme at two places.

One location leads: it plans, and tells the others its playlist, settings and database. The others play the same at the same
moment, because the playlist says at which sample of the clock everything starts. Each plays from its own disk. When the
leader disappears another one goes on with what it has, and takes over the streams.

A stream leaves from one location only. Whoever sends it goes on, also without internet to the cloud. Another location only
starts when the cloud says that nobody sends it any more. If the cloud is wrong about that, the stream server refuses the
second one, because a mount can have one source.

Everything goes through Clara Frames, encrypted with a key that only the locations have."""
import base64
import hashlib
import hmac
import http.client
import json
import logging
import os
import secrets
import threading
import time
import urllib.parse
import urllib.request
import zlib
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import __version__, config
from .clock import RATE
from .config import Problem
from .plan import Voice

log = logging.getLogger("playout")

CLOUD = os.environ.get("CLARA_SYNC_URL", "https://frames.koodh.com").rstrip("/")
PREFIX = "clarasync-"
LOST = 15               # seconds without the cloud or the leader before this location goes on by itself
IDLE = 10               # seconds that nobody sends a stream before another location does
ANSWER = 8              # seconds that a command to the other location may take
PIECE = 4 * 2**20       # files are encrypted in pieces
LARGEST = 5 * 2**30 - 2**20
CONF = ("mode", "carts", "templates", "schedule", "ads", "news", "rules", "warn")
DOG_ON = ("silence", "empty")       # when the watchdog starts: the same at every location
ROW = ("id", "title", "artist", "kind", "category", "year", "seconds", "cue_in", "cue_out", "next", "intro", "gain", "trim", "lufs", "added", "owner", "hash")
LATER = ("clip", "clip_loop", "asset")       # a location with an older version does not tell these
# What changes the programme happens at the location that leads. All the rest is about this computer.
LEADER = {"add", "add_live", "move", "remove", "undo", "clear", "link", "set_start", "set_mix", "set_bend", "play", "pause", "stop_item", "back_to_playlist", "set_mode",
          "cart", "give_back", "save_cart", "save_bank", "test_watchdog", "set_rules", "set_warning", "update_media", "remove_media", "set_trim", "save_category", "remove_category", "set_category",
          "save_show", "remove_show", "save_template", "fill", "save_hour", "clear_hour", "push_hour", "load_hour", "record_in_hour", "save_playlist", "rename_playlist", "remove_playlist", "use_playlist",
          "save_ad_sounds", "save_ad_time", "remove_ad_time", "save_ad_spot", "remove_ad_spot", "save_ad_block", "save_ad_video",
          "save_news", "save_news_source", "trust_news_server", "save_news_time", "remove_news_time", "refresh_news"}


RECORDS = {"add", "remove", "move", "set_mix", "set_bend", "set_trim", "update_media", "remove_media", "record_in_hour"}      # what a computer that only monitors and records may ask
DAY = 86400
ELSEWHERE = "This computer only monitors and records. Do this at the computer that is on air"


def only_voice(engine, name: str, args: dict):
    """A computer that only monitors and records: its voice tracks, and the mix around them. Nothing else changes from there."""
    def voice(*media):
        return bool(media) and all(engine.library.get(m)["kind"] == "voice" for m in media)

    def items(*ids):
        return bool(ids) and all(any(i["id"] == x and i["kind"] == "voice" for i in engine.items) for x in ids)
    ok = False
    if name == "add":
        ok = set(args) <= {"media", "before"} and voice(*args["media"])
    elif name in ("set_trim", "update_media", "remove_media", "record_in_hour"):
        ok = voice(args["media"]) and args.get("kind", "voice") == "voice"
    elif name in ("remove", "move"):
        ok = items(*(args.get("ids") or [args.get("id")]))
    elif name in ("set_mix", "set_bend"):
        with engine.lock:
            at = next((n for n, i in enumerate(engine.items) if i["id"] == args["id"]), None)
            ok = at is not None and any(i["kind"] == "voice" for i in engine.items[max(0, at - 1):at + 2])
    if not ok:
        raise Problem(ELSEWHERE)


class Cloud:
    """The connection with Clara Frames, kept open between two questions."""
    place = "clara-sync"

    def __init__(self, key: str):
        self.auth = hashlib.sha256(f"clara-sync auth {key}".encode()).hexdigest()
        self._secret = hashlib.sha256(f"clara-sync data {key}".encode()).digest()
        self._aes = AESGCM(self._secret)
        self._url = urllib.parse.urlsplit(CLOUD)
        self._open = threading.local()

    def _connection(self, timeout):
        made = getattr(self._open, "it", None)
        if not made:
            kind = http.client.HTTPSConnection if self._url.scheme == "https" else http.client.HTTPConnection
            made = self._open.it = kind(self._url.hostname, self._url.port, timeout=timeout)
        made.timeout = timeout
        if made.sock:
            made.sock.settimeout(timeout)
        return made

    def ask(self, path: str, body: dict, timeout=20) -> dict:
        data, fresh = json.dumps(body).encode(), not getattr(self._open, "it", None)
        while True:
            c = self._connection(timeout)
            try:
                c.request("POST", f"{self._url.path}/api/{self.place}/{path}", data,
                          {"Authorization": f"Bearer {self.auth}", "Content-Type": "application/json", "User-Agent": "Clara Studio"})
                r = c.getresponse()
                answer = r.read()
            except (OSError, http.client.HTTPException):
                c.close()
                self._open.it = None
                if fresh:
                    raise
                fresh = True        # the server closed a connection that was not used for a while
                continue
            if r.status == 200:
                return json.loads(answer)
            try:
                detail = json.loads(answer)["detail"]
            except (ValueError, KeyError, TypeError):
                detail = ""
            if r.status in (400, 401, 404, 409, 413) and isinstance(detail, str) and detail:
                problem = Problem(detail)
                problem.status = r.status
                raise problem
            raise OSError(f"Clara Frames answered {r.status}")

    # -- what only the locations can read
    def pack(self, value) -> str:
        nonce = os.urandom(12)
        return base64.b64encode(nonce + self._aes.encrypt(nonce, zlib.compress(json.dumps(value).encode(), 3), b"message")).decode()

    def unpack(self, text: str):
        data = base64.b64decode(text)
        return json.loads(zlib.decompress(self._aes.decrypt(data[:12], data[12:], b"message")))

    def name(self, what: str) -> str:
        """A name in the cloud that tells nothing about the file or the address."""
        return hmac.new(self._secret, what.encode(), "sha256").hexdigest()[:32]

    @staticmethod
    def packed_size(size: int) -> int:
        return size + 28 * max(1, -(-size // PIECE))

    def _pieces(self, path: Path, name: str, stop):
        size, number = path.stat().st_size, 0
        with open(path, "rb") as f:
            while True:
                piece = f.read(PIECE)
                last = f.tell() >= size
                nonce = os.urandom(12)
                yield nonce + self._aes.encrypt(nonce, piece, f"{name} {number} {last}".encode())
                number += 1
                if last or stop():
                    return

    def send(self, path: Path, name: str, stop=lambda: False):
        size = self.packed_size(path.stat().st_size)
        url = self.ask("files/put", {"name": name, "size": size})["url"]
        request = urllib.request.Request(url, data=self._pieces(path, name, stop), method="PUT", headers={"Content-Length": str(size), "Content-Type": ""})
        with urllib.request.urlopen(request, timeout=60):
            pass
        self.ask("files/done", {"name": name})

    def fetch(self, name: str, path: Path, stop=lambda: False) -> str:
        """The file, complete and unchanged, or an error. Returns its hash."""
        url, number, found = self.ask("files/get", {"name": name})["url"], 0, hashlib.sha256()
        part = path.with_name(path.name + ".part")
        try:
            with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
                left = int(r.headers["Content-Length"])
                while left > 0:
                    if stop():
                        raise OSError("Stopped")
                    piece = r.read(min(left, PIECE + 28))
                    left -= len(piece)
                    if len(piece) < 28 or (left > 0 and len(piece) != PIECE + 28):
                        raise OSError("The connection was lost")
                    data = self._aes.decrypt(piece[:12], piece[12:], f"{name} {number} {left == 0}".encode())
                    found.update(data)
                    f.write(data)
                    number += 1
            os.replace(part, path)
        except InvalidTag:
            raise OSError("The file is damaged") from None
        finally:
            part.unlink(missing_ok=True)
        return found.hexdigest()


def leave(conf: dict):
    """An edition that only monitored is removed: the others no longer see it."""
    try:
        Cloud(conf["key"]).ask("leave", {"place": conf["place"]}, timeout=5)
    except (KeyError, OSError, Problem, http.client.HTTPException):
        pass


def file_hash(path: Path, stop=lambda: False) -> str:
    found = hashlib.sha256()
    with open(path, "rb") as f:
        while piece := f.read(PIECE):
            if stop():
                raise OSError("Stopped")
            found.update(piece)
    return found.hexdigest()


class Sync:
    def __init__(self, engine):
        self.engine = engine
        self.cloud = Cloud(self.conf["key"]) if self.conf.get("key") else None      # from the first moment: no stream starts before it is sure
        self.leader = None
        self.places = []
        self.error = ""
        self.files = {"up": 0, "down": 0, "now": ""}
        self._lock = threading.RLock()      # what came in is used one by one
        self._stop = threading.Event()
        self._wake, self._files_wake = threading.Event(), threading.Event()
        self._reset()

    def _reset(self):
        self.leader, self.places, self.error = None, [], ""
        self._began, self._heard = time.monotonic(), None       # when the cloud answered last
        self._leader_at = None                                  # when it was sure that somebody leads
        self.allowed = True         # when this one only monitors and records: the other computer agrees
        self._boot, self._seen, self._number = "", {}, 0
        self._sent, self._library_seen = {}, None
        self._ready = False         # it knows the programme, so it can lead
        self._take = False
        self._nobody = {}           # stream -> since when nobody sends it
        self._letters, self._answers = [], {}
        self._stored, self._index, self._refused = set(), None, {}
        self._told = None, 0        # which files the leader heard of, and when
        self._tidied = time.monotonic() - 86400 + 600

    @property
    def conf(self) -> dict:
        return self.engine.conf["sync"]

    @property
    def on(self) -> bool:
        return bool(self.cloud)

    @property
    def watch(self) -> bool:
        """This computer only monitors and records: it never leads, and nothing leaves from here."""
        return bool(self.conf.get("watch"))

    @property
    def solo(self) -> bool:
        """The others only monitor and record. So this one never waits for anybody."""
        return self.on and bool(self.conf.get("made")) and not self.watch

    def _watches(self, place: str) -> bool:
        return self.solo or any(p["id"] == place and p.get("watch") for p in self.places)

    @property
    def contact(self) -> bool:
        return self._heard is not None and time.monotonic() - self._heard < LOST

    @property
    def leading(self) -> bool:
        return self.on and self.leader == self.conf["place"]

    @property
    def following(self) -> bool:
        """Another location decides what is on air."""
        if self.watch:
            return True
        if not self.on or self.solo:
            return False
        if self._heard is None:     # just started: first hear what the others do
            return time.monotonic() - self._began < LOST
        return self.contact and not self.leading and self._leader_at is not None and time.monotonic() - self._leader_at < LOST

    # -- life
    def start(self):
        self._began = time.monotonic()
        for run in (self._listen, self._speak, self._files):
            threading.Thread(target=self._keep, args=(run,), name=f"sync {run.__name__}", daemon=True).start()

    def stop(self):
        self._stop.set()
        self._wake.set()
        self._files_wake.set()

    def _keep(self, run):
        """Each of these does a little work every time. Whatever goes wrong, it is tried again, a bit later each time."""
        wait = 1
        while not self._stop.is_set():
            cloud = self.cloud
            if not cloud:
                self._stop.wait(0.5)
                continue
            try:
                run(cloud)
                wait = 1
            except Exception as e:  # noqa: BLE001
                if cloud is self.cloud:
                    if not isinstance(e, (OSError, Problem, http.client.HTTPException)):
                        log.exception("The sync has a problem")
                    self.error = str(e) if isinstance(e, Problem) else "No connection with Clara Frames" if isinstance(e, (OSError, http.client.HTTPException)) else "Something went wrong. It is tried again"
                    if self.watch and getattr(e, "status", 0) == 401 and self.allowed:       # it was turned off at the other computer
                        self.allowed = False
                        with self.engine.lock:
                            self.engine.items, self.engine.carts_now = [], ()
                            self.engine._replan()
                            self.engine._changed()
                    self.engine.on_change()
                self._stop.wait(wait)
                wait = min(wait * 2, 8)

    def wake(self):
        self._wake.set()

    # -- the settings
    def join_sync(self, key: str, name: str, first: bool = False, made: str = ""):
        if self.watch:
            raise Problem("This computer only monitors and records")
        key, name = str(key).strip(), str(name).strip()[:40]
        if not name:
            raise Problem("Give this location a name")
        if not key.startswith(PREFIX) or len(key) < 40:
            raise Problem("This is not a complete key. Copy it again from Clara Frames")
        cloud, place = Cloud(key), self.conf["place"] or secrets.token_hex(8)
        try:
            found = cloud.ask("turn", {"place": place, "name": name, "version": __version__})
        except (OSError, http.client.HTTPException):
            raise Problem("Clara Frames cannot be reached. Is there internet?") from None
        if first and any(p["first"] and p["here"] and p["id"] != place for p in found["places"]):
            raise Problem("Another location is already the main location")
        self.engine.conf["sync"] = {"key": key, "name": name, "first": bool(first), "place": place, "led": False, "watch": False, "made": made}
        config.save(self.engine.conf)
        self._reset()
        self.cloud = cloud
        self._take_in(cloud, {**found, "docs": {}, "mail": []})
        self._number = 0
        self.engine.on_change()

    def leave_sync(self):
        """This location goes on alone, with everything that it has now."""
        if self.watch:
            raise Problem("This computer only monitors and records. Remove this edition if you do not need it any more")
        cloud, self.cloud = self.cloud, None
        if cloud:
            try:
                cloud.ask("leave", {"place": self.conf["place"]}, timeout=5)
            except (OSError, Problem, http.client.HTTPException):
                pass
        self.engine.conf["sync"] = {**config.DEFAULTS["sync"], "place": self.conf["place"]}
        config.save(self.engine.conf)
        for row in self.engine.library.rows("state='away'"):       # it will not come any more
            self.engine.library.remove(row["id"])
        self.engine.library._do("UPDATE media SET synced=0")
        self._reset()
        self.engine._changed()

    def sync_key(self) -> str:
        """For the next location. It is only shown when somebody asks for it."""
        if self.watch or self.solo:
            raise Problem("This key is only for computers that monitor and record. Turn that off first")
        return self.conf["key"]

    def take_lead(self):
        if not self.on:
            raise Problem("This location works alone")
        if self.watch:
            raise Problem("This computer only monitors and records")
        if not self.contact:
            raise Problem("There is no connection with Clara Frames")
        if not self._ready:
            raise Problem("This location does not know the playlist yet")
        self._take = True
        self.wake()

    def _led(self, yes: bool):
        if self.conf["led"] != yes:
            self.conf["led"] = yes
            config.save(self.engine.conf)

    # -- talking with the others
    def _sending(self) -> list:
        outputs = list(self.engine.outputs.values())
        return [self.cloud.name(o.stream) for o in outputs if o.stream and o.state == "running"]

    def _turn(self, cloud, wait=0, docs=None, mail=(), take=False) -> dict:
        conf = self.conf
        answer = cloud.ask("turn", {"place": conf["place"], "name": conf["name"], "version": __version__, "first": conf["first"], "ready": (self._ready or conf["first"]) and not self.watch, "watch": self.watch,
                                    "leads": conf["led"], "take": take, "sending": self._sending(), "docs": docs or {}, "mail": list(mail),
                                    "have": self._number, "boot": self._boot, "leader": self.leader or "", "wait": wait}, timeout=wait + 12)
        if cloud is self.cloud:
            self._take_in(cloud, answer)
        return answer

    def _take_in(self, cloud, answer: dict):
        with self._lock:
            now = time.monotonic()
            if answer["boot"] != self._boot:
                self._boot, self._seen, self._number, self._sent, self._library_seen = answer["boot"], {}, 0, {}, None
            before, me = self.leader, self.conf["place"]
            self._heard, self.error = now, ""
            self.leader, self.places = answer["leader"], answer["places"]
            if self.leader != before:
                self._sent, self._library_seen = {}, None
                if self.leader == me:
                    self._ready = True
                    if any(p["id"] != me for p in self.places) and before:
                        self.engine.event("sync", f"{self.conf['name']} leads now", "The programme goes on from here")
                elif self.leader:
                    self.engine.event("sync", f"{self._name(self.leader)} leads now", "")
                self._files_wake.set()
            if self.leader:
                self._led(self.leader == me)
                if any(p["id"] == self.leader and (p["here"] or p["id"] == me) for p in self.places):
                    self._leader_at = now
            for p in self.places:
                if p["id"] != me and p["here"]:
                    for s in p["sending"]:
                        self._nobody.pop(s, None)
            for key, (number, data) in sorted(answer["docs"].items(), key=lambda d: ("conf", "library", "plan", "live").index(d[0]) if d[0] in ("conf", "library", "plan", "live") else 9):
                if self.leader != me and number > self._seen.get(key, 0):
                    self._seen[key] = number
                    self._use(key, cloud.unpack(data))
            self._number = max([self._number, *(n for n, _ in answer["docs"].values())])
        for letter in answer["mail"]:
            threading.Thread(target=self._read, args=(cloud, letter), daemon=True).start()      # a command can take a while
        if self.leader != before:
            self.engine._changed()

    def _name(self, place: str) -> str:
        return next((p["name"] for p in self.places if p["id"] == place), "") or "Another location"

    def _listen(self, cloud):
        """Asks all the time what is new. The answer comes at once when something changes elsewhere."""
        def seen():
            return self.leader, [(p["id"], p["name"], p["here"], p["sending"]) for p in self.places]
        before = seen()
        self._turn(cloud, wait=6)
        if before != seen():
            self.engine.on_change()
        self._stop.wait(0.02)

    def _speak(self, cloud):
        """Tells the others what changed here."""
        self._wake.wait(0.5)
        self._wake.clear()
        if not self.contact and self._heard is not None:
            return self._stop.wait(0.5)
        with self._lock:
            letters, self._letters = self._letters, []
        docs = self._docs(cloud) if self.leading else {}
        take, self._take = self._take, False
        if docs or letters or take:
            try:
                self._turn(cloud, docs={k: d for k, (_, d) in docs.items()}, mail=letters, take=take)
            except Exception:
                self._take, self._library_seen = take, None
                raise
            if self.leading:
                self._sent.update({k: mark for k, (mark, _) in docs.items()})

    # -- what the leader tells
    def _docs(self, cloud) -> dict:
        engine, found = self.engine, {}
        with engine.lock:
            live = {"items": [{k: v for k, v in i.items() if k != "letter"} for i in engine.items], "follows": engine.follows, "emergency": engine.emergency, "fed": engine.fed,
                    "ads_fed": engine.ads_fed, "count": engine.count, "action": engine._action, "title": engine.title, "fill": getattr(engine, "_fill", {}),
                    "carts": [[v.key, v.media, v.start, v.end, v.offset, v.env, v.loop, v.role] for v in engine.carts_now if v.end > engine.clock.samples()]}
            conf = {"conf": {k: engine.conf[k] for k in CONF}, "silence": engine.conf["watchdog"]["silence"], "dog": {k: engine.conf["watchdog"][k] for k in ("plays", "template")}, "dog_on": {k: engine.conf["watchdog"]["on"][k] for k in DOG_ON}, "news": engine.news.status if engine.news else None, "many": engine.conf["many"]}
            live, conf = json.dumps(live), json.dumps(conf)
        parts = {"live": live, "conf": conf}
        version = engine.library.version
        if version != self._library_seen and time.monotonic() - getattr(self, "_library_at", -99) > 2:
            self._library_at = time.monotonic()
            parts["plan"] = json.dumps(engine.library.planning(engine.clock.now() - 86400))
            parts["library"] = json.dumps([[r[k] for k in ROW] + [Path(r["path"]).suffix.lower()] + [r[k] for k in LATER] for r in engine.library.rows("state IN ('ok','away')" + ("" if self.solo else " AND hash<>''"))])
            self._library_seen = version
        for key, text in parts.items():
            mark = hashlib.sha256(text.encode()).digest()
            if self._sent.get(key) != mark:
                found[key] = (mark, cloud.pack(json.loads(text)))
        return found

    # -- what the others do with it
    def _use(self, key: str, value):
        engine = self.engine
        if key == "conf":
            self.allowed = value.get("many", True)
        if key == "live" and self.watch and not self.allowed:
            value = {**value, "items": [], "carts": []}
        if key == "live":
            with engine.lock:
                letters = {i["id"]: i.get("letter") for i in engine.items}
                engine.items = [{**i, "letter": letters.get(i["id"])} for i in value["items"]]
                engine.follows, engine.emergency, engine.fed, engine.ads_fed = value["follows"], value["emergency"], value["fed"], value["ads_fed"]
                engine.count, engine._action, engine.title = value["count"], value["action"] and tuple(value["action"]), value["title"]
                engine._fill = {k: [tuple(x) for x in v] for k, v in value["fill"].items()}
                engine.carts_now = tuple(Voice(k, m, s, e, o, tuple(tuple(x) for x in env), loop, role) for k, m, s, e, o, env, loop, role in value["carts"])
                engine._replan()
                engine._changed()
        elif key == "conf":
            with engine.lock:
                engine.conf.update({k: v for k, v in value["conf"].items() if k in CONF})
                engine.conf["watchdog"].update(value.get("dog") or {}, silence=value["silence"])
                engine.conf["watchdog"]["on"].update({k: bool(v) for k, v in (value.get("dog_on") or {}).items() if k in DOG_ON})      # a location with an older version does not tell it
                if engine.news and value["news"]:
                    engine.news.status = value["news"]
                config.save(engine.conf)
                engine._changed()
        elif key == "plan":
            engine.library.set_planning(value, engine.clock.now() - 86400)
            engine.library._changed()
        elif key == "library":
            self._index = [dict(zip((*ROW, "suffix", *LATER), r)) for r in value]
            self._files_wake.set()

    # -- commands for the leader
    def do(self, name: str, args: dict):
        if name in LEADER and self.following:
            if self.watch:
                if not self.allowed:
                    raise Problem("The other computer does not allow this any more")
                if name not in RECORDS:
                    raise Problem(ELSEWHERE)
                only_voice(self.engine, name, args)
            if name in ("add", "record_in_hour"):
                self._bring(args["media"] if name == "add" else [args["media"]])
            return self._order(name, args)
        if name == "set_watchdog" and self.following:       # when it starts and what it plays is that of the leader, the rest is about this computer
            shared = {k: args[k] for k in ("silence", "plays", "template") if args.get(k) is not None}
            on = args.get("on") or {}
            if any(k in DOG_ON for k in on):
                shared["on"] = {k: v for k, v in on.items() if k in DOG_ON}
            if shared:
                if self.watch:
                    raise Problem(ELSEWHERE)
                self._order(name, shared)
            args = {**{k: v for k, v in args.items() if k not in ("silence", "plays", "template")}, "on": {k: v for k, v in on.items() if k not in DOG_ON}}
        return getattr(self.engine, name)(**args)

    def _bring(self, media: list):
        """Files that only this computer has go to the leader first, so it knows them."""
        library, cloud, rows = self.engine.library, self.cloud, []
        for id in media:
            if not library.rows("synced=0 AND id=?", id):
                continue
            row, ends = library.rows("id=?", id)[0], time.monotonic() + 20
            while row["state"] not in ("ok", "error") and time.monotonic() < ends:
                time.sleep(0.05)
                row = library.rows("id=?", id)[0]
            if row["state"] != "ok":
                raise Problem(f"{row['title']}: {row['error'] or 'it is still being read. Try it again'}")
            if not row["hash"]:
                library.set(id, hash=file_hash(Path(row["path"])))
                row = library.rows("id=?", id)[0]
            rows.append(row)
        if not rows:
            return
        try:
            there = set(cloud.ask("files/have", {"names": [cloud.name(r["hash"]) for r in rows]})["have"])
            for row in rows:
                if cloud.name(row["hash"]) not in there:
                    cloud.send(Path(row["path"]), cloud.name(row["hash"]))
                self._stored.add(row["hash"])
        except (OSError, http.client.HTTPException):
            raise Problem("There is no connection with Clara Frames. The recording stays in the database here") from None
        self._order("_files", {"rows": [self._told_row(r) for r in rows]})

    @staticmethod
    def _told_row(row) -> dict:
        return {**{k: row[k] for k in ROW}, "suffix": Path(row["path"]).suffix.lower()}

    def _order(self, name: str, args: dict):
        if not self._ready or not self.leader:
            raise Problem("The other location is not known yet. Try again in a few seconds")
        cloud, id, done = self.cloud, secrets.token_hex(8), threading.Event()
        self._answers[id] = [done, None]
        letter = {"to": "leader", "data": cloud.pack({"id": id, "cmd": name, "args": args, "at": time.time()})}
        try:
            with self._lock:
                self._letters.append(letter)
            self.wake()
            if not done.wait(ANSWER):
                raise Problem(f"{self._name(self.leader)} does not answer. Look in the playlist if it was done")
            answer = self._answers[id][1]
        finally:
            self._answers.pop(id, None)
        if not answer["ok"]:
            raise Problem(answer["error"])
        return answer["result"]

    def _read(self, cloud, letter: dict):
        try:
            data = cloud.unpack(letter["data"])
        except (InvalidTag, ValueError, zlib.error):
            return log.warning("A message that nobody can read")
        if "answer" in data:
            if data["answer"] in self._answers:
                self._answers[data["answer"]][1] = data
                self._answers[data["answer"]][0].set()
            return
        reply = {"answer": data["id"], "ok": True, "result": None}
        try:
            if not self.leading:
                raise Problem("Another location leads now. Try again")
            watches = self._watches(letter["from"])
            if watches and not self.engine.conf["many"]:
                raise Problem("The other computer does not allow this any more")
            if data["cmd"] == "_files":
                self._others_files([r for r in data["args"]["rows"] if not watches or r["kind"] == "voice"])
            elif data["cmd"] in LEADER or data["cmd"] == "set_watchdog" and not watches:
                if watches:
                    only_voice(self.engine, data["cmd"], data["args"])
                reply["result"] = getattr(self.engine, data["cmd"])(**data["args"])
            else:
                raise Problem("The other location does not know this. Does it have the same version?")
        except Problem as e:
            reply.update(ok=False, error=str(e))
        except Exception:  # noqa: BLE001
            log.exception("A command of another location failed")
            reply.update(ok=False, error="The other location did not understand this")
        with self._lock:
            self._letters.append({"to": letter["from"], "data": cloud.pack(reply)})
        self.wake()

    # -- streams
    def standby(self, output) -> str:
        """Why this stream does not leave from here now, or nothing."""
        cloud = self.cloud
        if self.watch:
            return "This computer only monitors and records"
        if not cloud or self.solo:
            return ""
        me, stream = self.conf["place"], cloud.name(output.stream)
        mine = output.state == "running"
        if not self.contact:
            if mine or (self.conf["led"] and time.monotonic() - self._began > LOST):
                return ""       # the server refuses it if another location sends it already
            return "Waits for the connection with the other location"
        sender = next((p for p in self.places if p["id"] != me and p["here"] and stream in p["sending"]), None)
        if sender:
            self._nobody.pop(stream, None)
            return "" if mine and self.leading else f"{sender['name']} sends this stream"
        if mine or self.leading:
            return ""
        since = self._nobody.setdefault(stream, time.monotonic())
        return "" if time.monotonic() - since > IDLE else "Ready to take over"

    # -- files
    def _path(self, row) -> Path:
        return self.engine.library.files / f"{row['id']}{row['suffix']}"

    def _files(self, cloud):
        self._files_wake.wait(3)
        self._files_wake.clear()
        library, stop = self.engine.library, lambda: self._stop.is_set() or self.cloud is not cloud
        if not self.contact:
            return
        wanted = self._wanted() if self.solo or self.watch else None        # not the whole database, only what somebody can hear soon
        new = [r for r in library.rows("hash='' AND state='ok'") if wanted is None or r["id"] in wanted or self.watch]
        for row in new[:50]:
            path = Path(row["path"])
            try:
                if path.stat().st_size <= LARGEST:
                    library.set(row["id"], hash=file_hash(path, stop))
                    library.version += 1
            except OSError as e:
                log.info("%s is not shared: %s", row["title"], e)
            if stop():
                return
        if len(new) > 50:
            self._files_wake.set()
        index, self._index = self._index, None
        if index is not None and not self.leading:
            self._use_index(library, index)
        self._send_files(cloud, library, stop, wanted)
        self._fetch_files(cloud, library, stop, wanted if self.watch else None)
        if self.leading and time.monotonic() - self._tidied > 86400:
            self._tidied = time.monotonic()
            cloud.ask("files/tidy", {"names": [cloud.name(r["hash"]) for r in library.rows("hash<>''")]}, timeout=60)

    def _wanted(self) -> set:
        """What is in the playlist, on the carts and in the shows of the next day."""
        engine, now = self.engine, self.engine.clock.now()
        with engine.lock:
            found = {i["media"] for i in engine.items if i.get("media")} | {s["media"] for b in engine.conf["carts"] for s in b["slots"] if s}
        return found | {i["media"] for p in engine.library.planned(now - DAY / 4, now + DAY) for i in p["items"]}

    def _use_index(self, library, index: list):
        """The database becomes the one of the leader. Files that only this location has are kept, and go to the leader."""
        mine = {r["id"]: r for r in library.rows()}
        theirs = {r["id"] for r in index}
        gone = [r for r in mine.values() if r["synced"] and r["id"] not in theirs]
        if len(gone) > 20 and len(gone) > len([r for r in mine.values() if r["synced"]]) / 2:
            # Nobody throws half of the music away on purpose. Then they are given back instead.
            self.engine.event("sync", f"{len(gone)} files are missing at {self._name(self.leader)}", "They stay here and go back to it")
            for r in gone:
                library.set(r["id"], synced=0)
            gone = []
        same, changed = {r["hash"]: r for r in mine.values() if r["hash"] and not r["synced"]}, bool(gone)
        for r in gone:
            library.remove(r["id"])
        for row in index:
            old, new = mine.get(row["id"]), {k: row[k] for k in (*ROW, *LATER) if k in row}
            if not old and row["hash"] in same:
                old = same.pop(row["hash"])
                library.rename(old["id"], row["id"])
            if not old:
                library.put({**new, "path": str(self._path(row)), "state": "away", "synced": 1})
            elif old["synced"] and all(old[k] == v for k, v in new.items()):
                continue
            else:
                library.set(row["id"], **{k: v for k, v in new.items() if k != "id"}, synced=1)
            changed = True
        if changed:
            library._changed()
        self._ready = True

    def _others_files(self, rows: list):
        """Files that another location has and this one, that leads, does not."""
        library = self.engine.library
        known = {r["id"] for r in library.rows()}
        hashes = {r["hash"] for r in library.rows("hash<>''")}
        for row in rows:
            if row["id"] not in known and row["hash"] not in hashes and set(row) == {*ROW, "suffix"} and str(row["id"]).isalnum() and str(row["suffix"])[1:].isalnum():
                library.put({**{k: row[k] for k in ROW}, "path": str(self._path(row)), "state": "away", "synced": 1})
        library._changed()
        self._files_wake.set()

    def _send_files(self, cloud, library, stop, wanted=None):
        every = library.rows("hash<>'' AND state='ok'" + ("" if self.leading else " AND synced=0"))
        if wanted is not None:
            every = [r for r in every if (r["kind"] == "voice" if self.watch else r["id"] in wanted)]
        rows = [r for r in every if r["hash"] not in self._stored]
        if not rows:
            self.files["up"] = 0
            return self._tell_files(every)
        names = {cloud.name(r["hash"]): r["hash"] for r in rows}
        self._stored |= {names[n] for n in cloud.ask("files/have", {"names": list(names)}, timeout=60)["have"]}
        rows.sort(key=lambda r: self._hurry(r["id"]))
        todo = [r for r in rows if r["hash"] not in self._stored and self._refused.get(r["hash"], 0) < time.monotonic()]
        ends = time.monotonic() + 30        # then first look if something else has more hurry
        for n, row in enumerate(todo):
            self.files.update(up=len(todo) - n, now=row["title"])
            if row["hash"] in self._stored:
                continue
            try:
                cloud.send(Path(row["path"]), cloud.name(row["hash"]), stop)
                self._stored.add(row["hash"])
            except Problem as e:
                self._refused[row["hash"]] = time.monotonic() + 600
                self.files["error"] = str(e)
            except FileNotFoundError:
                self._refused[row["hash"]] = time.monotonic() + 600
            if stop():
                return
            if time.monotonic() > ends:
                self._files_wake.set()
                break
        else:
            self.files["up"] = 0
        self.engine.on_change()
        if self.leading:        # from now on, what another location removes goes here too
            for r in rows:
                if r["hash"] in self._stored and not r["synced"]:
                    library.set(r["id"], synced=1)
        else:
            self._tell_files(every)

    def _tell_files(self, rows: list):
        """The leader puts them in its database, and that comes back here. Until then it is told again: an answer can get lost, or somebody else leads."""
        mine = [self._told_row(r) for r in rows if r["hash"] in self._stored]
        what = self.leader, {r["id"] for r in mine}
        if not mine or not self.following or not self._ready or (what == self._told[0] and time.monotonic() - self._told[1] < 15):
            return
        for i in range(0, len(mine), 200):
            self._order("_files", {"rows": mine[i:i + 200]})
        self._told = what, time.monotonic()

    def _hurry(self, media: str) -> int:
        """What is on air first comes first, then what makes noise at a fixed moment, then the music."""
        engine = self.engine
        if not hasattr(self, "_order_of") or time.monotonic() - self._order_at > 2:
            self._order_at = time.monotonic()
            with engine.lock:
                self._order_of = {i["media"]: n for n, i in reversed(list(enumerate(engine.items))) if i.get("media")}
        if media in self._order_of:
            return self._order_of[media]
        return 10**6 if engine.library.get(media)["kind"] == "song" else 10**5

    def _fetch_files(self, cloud, library, stop, wanted=None):
        away = [r for r in library.rows("state='away' AND hash<>''") if wanted is None or r["id"] in wanted]
        self.files["down"] = len(away)
        if not away:
            return
        away.sort(key=lambda r: self._hurry(r["id"]))
        names = {cloud.name(r["hash"]): r["hash"] for r in away}
        there = set(cloud.ask("files/have", {"names": list(names)}, timeout=60)["have"])
        ends = time.monotonic() + 30
        for row in away:
            if cloud.name(row["hash"]) not in there or self._refused.get(row["id"], 0) > time.monotonic():
                continue
            path = Path(row["path"])
            self.files["now"] = row["title"]
            try:
                if cloud.fetch(cloud.name(row["hash"]), path, stop) != row["hash"]:
                    raise OSError("The file is damaged")
            except Problem:
                self._refused[row["id"]] = time.monotonic() + 60
                continue
            library.set(row["id"], state="ok")
            library.prepare(row["id"], 5)
            self.files["down"] -= 1
            library._changed()
            if stop() or time.monotonic() > ends or self._index is not None:
                self._files_wake.set()
                return

    # -- what the page shows
    def state(self) -> dict:
        conf = self.conf
        if not self.on:
            return {"on": False}
        me = conf["place"]
        return {"on": True, "watch": self.watch, "solo": self.solo, "allowed": self.allowed, "name": conf["name"], "first": conf["first"], "me": me, "leader": self.leader, "leading": self.leading, "following": self.following, "contact": self.contact,
                "alone": self._heard is not None and not self.leading and not self.following, "error": self.error, "files": dict(self.files),
                "places": [{"id": p["id"], "name": p["name"], "here": p["here"], "first": p["first"], "watch": self.solo and p["id"] != me or bool(p.get("watch")), "version": p["version"], "sending": len(p["sending"]),
                            "ago": round(p["ago"])} for p in self.places]}
