"""The database: every song, jingle, voice track, commercial and video, and what was on air."""
import json
import logging
import os
import queue
import random
import re
import shutil
import sqlite3
import threading
import time
import uuid
from collections import OrderedDict
from pathlib import Path

from . import sound
from .config import EDITION, WEB, Problem, home, music

log = logging.getLogger("playout")

KINDS = ("song", "jingle", "voice", "commercial", "video", "filler", "emergency", "news")
FIELDS = ("id", "path", "title", "artist", "kind", "category", "year", "seconds", "cue_in", "cue_out", "next", "intro", "gain", "trim", "lufs",
          "added", "played", "state", "error", "clip", "clip_loop", "asset")      # clip: the video that is seen while this sounds, asset: what it was made of, see assets.py
CHANGE = {"title": str, "artist": str, "kind": str, "category": str, "year": int, "cue_in": float, "cue_out": float, "next": float,
          "intro": float, "gain": float, "clip": str, "asset": str, "clip_loop": lambda v: int(bool(v))}
TRIM = 12               # dB louder or softer at most
KEEP = (4 if WEB else 40) * 2**30       # bytes of decoded sound at most
LATER = 5               # urgency of a file that only has to be read once, see prepare
IN_MEMORY = 20 * 60     # seconds. Longer files are read from the disk while they play


class Library:
    def __init__(self, folder: Path = None, own: Path = None):
        """`folder` has the media, also of other editions. `own` has what was on air and the planning of this one."""
        own = own or folder or home()
        self.folder = folder or music()
        own.mkdir(parents=True, exist_ok=True)
        self.files, self.cache = self.folder / "media", self.folder / "sound"
        for f in (self.files, self.cache):
            f.mkdir(parents=True, exist_ok=True)
        for f in self.cache.glob("*.part"):
            try:
                if f.stat().st_mtime < time.time() - 600:   # else another edition is busy with it
                    f.unlink(missing_ok=True)
            except OSError:
                pass
        self._lock = threading.RLock()
        self._db = sqlite3.connect(own / "library.db", check_same_thread=False, timeout=15)
        self._db.row_factory = sqlite3.Row
        # A shared table is found by its name alone, because the own database then has no table with that name.
        self.shared = "main" if own == self.folder else "music"
        if self.shared == "music":
            self._db.execute("ATTACH ? AS music", (str(self.folder / "library.db"),))
        self._db.executescript(f"""
            PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA {self.shared}.journal_mode=WAL; PRAGMA {self.shared}.synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS {self.shared}.media (id TEXT PRIMARY KEY, path TEXT, title TEXT, artist TEXT, kind TEXT, category TEXT DEFAULT '',
              year INTEGER, seconds REAL DEFAULT 0, cue_in REAL DEFAULT 0, cue_out REAL DEFAULT 0, next REAL DEFAULT 0, intro REAL DEFAULT 0,
              gain REAL DEFAULT 0, trim REAL DEFAULT 0, lufs REAL, added REAL, played REAL, state TEXT, error TEXT DEFAULT '', wave BLOB, owner TEXT DEFAULT '', hash TEXT DEFAULT '', synced INTEGER DEFAULT 0, clip TEXT DEFAULT '', clip_loop INTEGER DEFAULT 0, asset TEXT DEFAULT '');
            CREATE TABLE IF NOT EXISTS {self.shared}.categories (kind TEXT, name TEXT COLLATE NOCASE, moved TEXT, PRIMARY KEY (kind, name));
            CREATE TABLE IF NOT EXISTS log (at REAL, media TEXT, title TEXT, artist TEXT, kind TEXT, seconds REAL, note TEXT, more TEXT DEFAULT '');
            CREATE INDEX IF NOT EXISTS log_at ON log (at);
            CREATE INDEX IF NOT EXISTS log_media ON log (media, at);
            CREATE TABLE IF NOT EXISTS shows (id TEXT PRIMARY KEY, data TEXT);
            CREATE TABLE IF NOT EXISTS hours (key TEXT PRIMARY KEY, start REAL, data TEXT);
            CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, data TEXT);
        """)
        if "more" not in {r["name"] for r in self._all("PRAGMA main.table_info(log)")}:       # not in the first version
            self._do("ALTER TABLE main.log ADD COLUMN more TEXT DEFAULT ''")
        have = {r["name"] for r in self._all(f"PRAGMA {self.shared}.table_info(media)")}
        for name, kind in (("hash", "TEXT DEFAULT ''"), ("synced", "INTEGER DEFAULT 0"), ("clip", "TEXT DEFAULT ''"), ("clip_loop", "INTEGER DEFAULT 0"), ("asset", "TEXT DEFAULT ''")):       # not in the first version
            if name not in have:
                self._do(f"ALTER TABLE {self.shared}.media ADD COLUMN {name} {kind}")
        self._sounds = OrderedDict()    # media id -> samples, the ones that play soon
        # What is needed soon never waits for files that are only imported: both have their own threads.
        self._todo, self._new = queue.PriorityQueue(), queue.PriorityQueue()
        self._busy = set()
        self._held = {}         # media id -> until when it stays in memory, because somebody waited for it
        self._waiting = set()
        self._count = 0
        self._stop = threading.Event()
        self.on_change = self.on_ready = lambda: None
        self.keep = None        # the storage, when this runs on the server, see browser.py
        self.version = 0
        self._seen = self._others()

    def start(self):
        for row in self._all("SELECT id FROM media WHERE state='new'"):
            self.prepare(row["id"], LATER)
        for todo, count in ((self._todo, 2), (self._new, 2 if (os.cpu_count() or 1) > 3 else 1)):
            for _ in range(count):
                threading.Thread(target=self._work, args=(todo,), name="library", daemon=True).start()
        threading.Thread(target=self._look, name="library-others", daemon=True).start()

    def stop(self):
        self._stop.set()

    # -- the database
    def _all(self, sql, *args):
        with self._lock:
            return [dict(r) for r in self._db.execute(sql, args)]

    def _do(self, sql, *args):
        with self._lock, self._db:
            self._db.execute(sql, args)

    def _others(self) -> int:
        """Another number as soon as another edition changed the database."""
        return self._all(f"PRAGMA {self.shared}.data_version")[0]["data_version"]

    def _look(self):
        while not self._stop.wait(1):
            try:
                seen = self._others()
            except sqlite3.Error:
                continue
            if seen != self._seen:
                self._seen = seen
                self._changed()

    def _changed(self):
        self.version += 1
        self.on_change()

    def get(self, media: str) -> dict:
        found = self._all(f"SELECT {','.join(FIELDS)} FROM media WHERE id=?", media)
        if not found:
            raise Problem("This file is no longer in the database")
        return found[0]

    def search(self, text="", kind="", category="", loose=False, offset=0, limit=100) -> dict:
        where, args = ["1" if kind == "news" else "kind<>'news'", "NOT (kind='video' AND asset<>'')"], []       # finished bulletins, and videos of an asset, come and go by themselves
        for word in str(text).split()[:8]:
            where.append("(title LIKE ? ESCAPE '\\' OR artist LIKE ? ESCAPE '\\')")
            args += ["%" + re.sub(r"([\\%_])", r"\\\1", word) + "%"] * 2
        for name, value in (("kind", kind), ("category", category)):
            if value:
                where.append(f"{name}=?")
                args.append(value)
        if loose:       # without a category
            where.append("category=''")
        where = " AND ".join(where)
        rows = self._all(f"SELECT {','.join(FIELDS)} FROM media WHERE {where} ORDER BY title COLLATE NOCASE LIMIT ? OFFSET ?",
                         *args, min(500, int(limit)), int(offset))
        return {"rows": rows, "total": self._all(f"SELECT COUNT(*) n FROM media WHERE {where}", *args)[0]["n"],
                "categories": self.categories(kind or "song")}

    # -- categories: own names per kind, also without a file in them. `moved`: what became of an old name, NULL for one that is there.
    def categories(self, kind: str) -> list:
        """With how many files are in each. A category that only the files know, from another location or a first version, counts as well."""
        found = {r["name"]: 0 for r in self._all("SELECT name FROM categories WHERE kind=? AND moved IS NULL", kind)}
        found.update({r["category"]: r["n"] for r in self._all("SELECT category, COUNT(*) n FROM media WHERE kind=? AND category<>'' GROUP BY category", kind)})
        return [{"name": name, "count": found[name]} for name in sorted(found, key=str.lower)]

    def _known(self, kind: str, name: str) -> str:
        """The name as it is written already, or empty."""
        return next((c["name"] for c in self.categories(kind) if c["name"].lower() == name.lower()), "")

    def save_category(self, kind: str, name: str, old: str = "") -> str:
        """Makes one, or gives `old` another name. Its files go along."""
        name = " ".join(str(name).split())[:60]
        if kind not in KINDS:
            raise Problem("Unknown kind")
        if not name:
            raise Problem("Give the category a name")
        if old and not self._known(kind, old):
            raise Problem("This category no longer exists")
        there = self._known(kind, name)
        if there and there.lower() != str(old).lower():
            raise Problem(f"{there} already exists")
        with self._lock, self._db:
            if old:
                self._db.execute("UPDATE media SET category=? WHERE kind=? AND category=? COLLATE NOCASE", (name, kind, old))
                self._db.execute("INSERT OR REPLACE INTO categories VALUES (?,?,?)", (kind, old, name))
            self._db.execute("INSERT OR REPLACE INTO categories VALUES (?,?,NULL)", (kind, name))
        self._changed()
        return name

    def remove_category(self, kind: str, name: str):
        """Only the category. Its files stay in the database, without a category."""
        with self._lock, self._db:
            self._db.execute("UPDATE media SET category='' WHERE kind=? AND category=? COLLATE NOCASE", (kind, name))
            self._db.execute("INSERT OR REPLACE INTO categories VALUES (?,?,'')", (kind, name))
        self._changed()

    def set_category(self, media: list, category: str = "") -> int:
        """Puts files in a category, or takes them out of it."""
        done = 0
        with self._lock:
            kinds = {}
            for id in list(media)[:5000]:
                for row in self._all("SELECT kind FROM media WHERE id=?", id):
                    kinds.setdefault(row["kind"], []).append(id)
            for kind, ids in kinds.items():
                name = category and self._known(kind, category)
                if category and not name:
                    raise Problem("This category no longer exists")
                with self._db:
                    self._db.executemany("UPDATE media SET category=? WHERE id=?", [(name, id) for id in ids])
                done += len(ids)
        self._changed()
        return done

    def category_now(self, kind: str, name: str) -> str:
        """What a template that still has an old name means: another edition or location can have changed it."""
        for _ in range(20):
            row = name and self._all("SELECT name,moved FROM categories WHERE kind=? AND name=?", kind, name)
            if not row:
                break
            if row[0]["moved"] is None:
                return row[0]["name"]
            name = row[0]["moved"]
        return name

    def of_kind(self, kind: str, owner: str = EDITION) -> list:
        """What one edition made itself."""
        return self._all("SELECT id,added FROM media WHERE kind=? AND owner=?", kind, owner)

    def busy(self) -> int:
        return self._all("SELECT COUNT(*) n FROM media WHERE state='new'")[0]["n"]

    def add(self, path: Path, name: str, kind="song", category="", title="", artist="") -> str:
        kind = kind if kind in KINDS else "song"
        if path.suffix.lower() not in sound.AUDIO | sound.VIDEO:
            raise Problem(f"{name}: this is not a sound or video file")
        if kind == "song" and path.suffix.lower() in sound.VIDEO:
            kind = "video"
        media = uuid.uuid4().hex[:12]
        if not title:
            title, artist = self._named(name, artist)
        self._do("INSERT INTO media (id,path,title,artist,kind,category,added,state,owner) VALUES (?,?,?,?,?,?,?,'new',?)",
                 media, str(path), title[:200], artist[:200], kind, str(category)[:60], time.time(), EDITION)
        self.prepare(media, LATER)
        self._changed()
        return media

    @staticmethod
    def _named(name: str, artist="") -> tuple:
        """Title and artist from the name of the file, until the tags are read."""
        stem = Path(name).stem.replace("_", " ").strip()
        left, dash, right = stem.partition(" - ")
        return (right, artist or re.sub(r"^\d+\s+", "", left)) if dash else (stem, artist)

    def add_all(self, paths: list, kind="song", category="") -> int:
        """Files that stay where they are. What is in the database already is skipped."""
        kind = kind if kind in KINDS else "song"
        known = {r["path"] for r in self._all("SELECT path FROM media")}
        rows = []
        for path in paths:
            if str(path) not in known:
                title, artist = self._named(path.name)
                rows.append((uuid.uuid4().hex[:12], str(path), title[:200], artist[:200], "video" if kind == "song" and path.suffix.lower() in sound.VIDEO else kind,
                             str(category)[:60], time.time(), EDITION))
        with self._lock, self._db:
            self._db.executemany("INSERT INTO media (id,path,title,artist,kind,category,added,state,owner) VALUES (?,?,?,?,?,?,?,'new',?)", rows)
        for row in rows:
            self.prepare(row[0], LATER)
        if rows:
            self._changed()
        return len(rows)

    def update(self, media: str, **changes):
        old = self.get(media)
        new = {k: CHANGE[k](v) for k, v in changes.items() if k in CHANGE and v is not None}
        if new.get("kind", "song") not in KINDS:
            raise Problem("Unknown kind")
        both = {**old, **new}
        if new.get("clip") and (new["clip"] == media or not self.film(new["clip"])):
            raise Problem("Choose a video")
        if new.get("category"):
            new["category"] = self._known(both["kind"], new["category"]) or new["category"][:60]
        if old["seconds"] and not 0 <= both["cue_in"] < both["next"] <= both["cue_out"] <= old["seconds"] + 0.01:
            raise Problem("The points have to be in this order: start, next, end")
        if new:
            self._do(f"UPDATE media SET {','.join(k + '=?' for k in new)} WHERE id=?", *new.values(), media)
            self._changed()
        return self.get(media)

    def film(self, media: str) -> bool:
        """Is this a file with pictures?"""
        try:
            return Path(self.get(media)["path"]).suffix.lower() in sound.VIDEO
        except Problem:
            return False

    def give_clip(self, media: str, asset: str, clip: str = None, path: Path = None, name: str = "", made: str = ""):
        """The video of an asset is ready: it belongs to this sound, unless somebody chose another one meanwhile."""
        with self._lock:
            row = self.rows("id=? AND asset=? AND clip=''", media, asset)
            if not row:
                if path:
                    path.unlink(missing_ok=True)
                return
            self._do("UPDATE media SET clip=? WHERE id=?", clip or self.add_clip(path, name, made), media)
        self._changed()

    def add_clip(self, path: Path, name: str, made: str) -> str:
        clip = uuid.uuid4().hex[:12]
        self._do("INSERT INTO media (id,path,title,artist,kind,category,added,state,owner,asset) VALUES (?,?,?,'','video','',?,'new',?,?)", clip, str(path), name[:200], time.time(), EDITION, made)
        self.prepare(clip, LATER)
        return clip

    def drop_clips(self, used: str = ""):
        """Videos of an asset that nothing has any more, except the one that is `used`."""
        for row in self._all("SELECT id FROM media WHERE kind='video' AND asset<>'' AND added<? AND id<>? AND id NOT IN (SELECT clip FROM media)", time.time() - 60, used):
            self.remove(row["id"])

    def clips(self) -> set:
        """The videos that belong to a sound."""
        return {r["clip"] for r in self._all("SELECT DISTINCT clip FROM media WHERE clip<>''")}

    def set_trim(self, media: str, trim: float) -> dict:
        """Louder or softer than it was made by itself, in dB. The file does not change. `gain` is both together."""
        row, trim = self.get(media), round(max(-TRIM, min(TRIM, float(trim))) * 2) / 2
        if row["state"] != "ok":
            raise Problem("Wait until this file is read")
        self._do("UPDATE media SET gain=round(gain-trim+?,2), trim=? WHERE id=?", trim, trim, media)
        self._changed()
        return self.get(media)

    def remove(self, media: str):
        row = self.get(media)
        self._do("DELETE FROM media WHERE id=?", media)
        self._do("UPDATE media SET clip='' WHERE clip=?", media)
        self._sounds.pop(media, None)
        try:
            self._pcm(media).unlink(missing_ok=True)
        except OSError:     # Windows, while it is read: it goes when room is needed
            pass
        if Path(row["path"]).parent == self.files:      # only our own copy, never a file of the user
            try:
                Path(row["path"]).unlink(missing_ok=True)
            except OSError:     # Windows, while another edition reads it
                log.warning("%s stays on the disk", row["path"])
            if self.keep and row["kind"] != "news":
                self.keep.drop(Path(row["path"]))
        self._changed()

    def wave(self, media: str) -> bytes:
        found = self._all("SELECT wave FROM media WHERE id=?", media)
        return (found and found[0]["wave"]) or b""

    # -- sound that is ready to play
    def _pcm(self, media) -> Path:
        return self.cache / f"{media}.pcm"

    def ready(self, media: str) -> bool:
        return media in self._sounds

    def sound(self, media: str):
        """The samples, or None when they are not in memory yet. Never waits: an output calls this."""
        return self._sounds.get(media)

    def prepare(self, media: str, urgency: int = 1):
        """Decode it and keep it in memory. The lowest number goes first."""
        with self._lock:
            if media in self._sounds or (media, urgency) in self._waiting:
                return
            self._waiting.add((media, urgency))
            self._count += 1
            (self._todo if urgency < LATER else self._new).put((urgency, self._count, media))

    def wait_for(self, media: str, seconds: float = 5) -> bool:
        """Loads it now and waits until it can play. Not for an output, and not while the playlist is locked."""
        end = time.monotonic() + seconds
        self._held[media] = end + 10
        while not self.ready(media):
            if time.monotonic() > end or self.get(media)["state"] in ("error", "away"):
                return False
            self.prepare(media, 0)
            time.sleep(0.01)
        return True

    def decoded(self, media: str, wait: float = 60) -> Path:
        """The file with its plain sound, also when it has to be made again."""
        pcm, end = self._pcm(media), time.monotonic() + wait
        while not (pcm.exists() and self.get(media)["seconds"]):
            if self.get(media)["state"] == "error" or time.monotonic() > end:
                raise RuntimeError("This sound cannot be read")
            self.prepare(media, 1)
            time.sleep(0.05)
        pcm.touch()
        return pcm

    def keep_only(self, wanted: set):
        with self._lock:
            now = time.monotonic()
            self._held = {m: until for m, until in self._held.items() if until > now}
            for media in [m for m in self._sounds if m not in wanted and m not in self._held]:
                del self._sounds[media]

    def _work(self, todo):
        while not self._stop.is_set():
            try:
                urgency, _, media = todo.get(timeout=1)
            except queue.Empty:
                continue
            with self._lock:
                self._waiting.discard((media, urgency))
                busy = media in self._busy
                if busy:        # another thread reads this file right now
                    self._waiting.add((media, urgency))
                else:
                    self._busy.add(media)
            if busy:
                time.sleep(0.02)
                self._count += 1
                todo.put((urgency, self._count, media))
                continue
            try:
                self._ready(media, urgency)
            except Problem:
                pass
            except Exception as e:  # noqa: BLE001 - one bad file never stops the others
                if self._stop.is_set():
                    return
                log.warning("%s: %s", media, e)
                self._do("UPDATE media SET state='error', error=? WHERE id=?", str(e) or type(e).__name__, media)
                self._changed()
            finally:
                with self._lock:
                    self._busy.discard(media)

    def _ready(self, media, urgency):
        row = self.get(media)
        if row["state"] == "away":
            return      # it still has to come from another location
        pcm = self._pcm(media)
        if not pcm.exists():
            path = Path(row["path"])
            if not path.exists() and not (self.keep and row["kind"] != "news" and self._fetched(path)):
                raise RuntimeError("The file is gone")
            self._room(path.stat().st_size * 12)
            tags = sound.decode(path, pcm, self._stop.is_set)
            if row["state"] == "new" and tags.get("title"):
                self._do("UPDATE media SET title=?, artist=? WHERE id=?", tags["title"], tags.get("artist", row["artist"]), media)
            if self.keep and row["kind"] != "news":      # it stays in the storage
                path.unlink(missing_ok=True)
        if not row["seconds"] or not self.wave(media):
            data = sound.load(pcm, False)
            found = sound.analyse(data, row["kind"])
            if row["seconds"]:      # it came from another location with its own points: only the drawing is made here
                found = {"wave": found["wave"]}
            self._do("UPDATE media SET " + ",".join(f"{k}=?" for k in found) + ", state='ok', error='' WHERE id=?", *found.values(), media)
            self._changed()
        elif row["state"] != "ok":
            self._do("UPDATE media SET state='ok', error='' WHERE id=?", media)
            self._changed()
        if urgency < LATER and media not in self._sounds:
            pcm.touch()
            self._sounds[media] = sound.load(pcm, pcm.stat().st_size < IN_MEMORY * 48000 * 4)
            self.on_ready()

    def _fetched(self, path: Path) -> bool:
        try:
            return self.keep.fetch(path)
        except OSError as e:
            log.warning("%s does not come from the storage: %s", path.name, e)
            self._stop.wait(1)
            raise Problem("The storage does not answer") from None      # nothing is wrong with the file itself: whoever needs it asks again

    def copy(self, path: Path):
        """The whole database in one file, while it is used."""
        path.unlink(missing_ok=True)
        with self._lock:
            made = sqlite3.connect(path)
            try:
                self._db.backup(made)
            finally:
                made.close()

    def changes(self) -> int:
        with self._lock:
            return self._db.total_changes

    def _room(self, needed):
        """The sound that was not used for the longest time makes room."""
        files = sorted((f.stat().st_mtime, f.stat().st_size, f) for f in self.cache.glob("*.pcm"))
        total = sum(size for _, size, _ in files)
        free = shutil.disk_usage(self.cache).free
        for _, size, f in files:
            if total + needed < KEEP and free > needed + 2**30:
                return
            if f.stem not in self._sounds:
                try:
                    f.unlink()
                    total, free = total - size, free + size
                except OSError:
                    pass
        if free < needed:
            raise RuntimeError("The disk is full")

    # -- another location with the same files, see sync.py
    def rows(self, where: str = "1", *args) -> list:
        return self._all(f"SELECT {','.join(FIELDS)},owner,hash,synced FROM media WHERE {where}", *args)

    def set(self, media: str, **values):
        """Without telling anybody: the caller does that once at the end."""
        self._do(f"UPDATE media SET {','.join(k + '=?' for k in values)} WHERE id=?", *values.values(), media)

    def put(self, row: dict):
        """A file of another location. State `away`: it still has to come."""
        self._do(f"INSERT OR REPLACE INTO media ({','.join(row)}) VALUES ({','.join('?' * len(row))})", *row.values())

    def rename(self, old: str, new: str):
        """The same file is known under another id at the other location."""
        self._do("UPDATE media SET id=? WHERE id=?", new, old)
        self._do("UPDATE media SET clip=? WHERE clip=?", new, old)
        self._sounds.pop(old, None)
        try:
            self._pcm(old).replace(self._pcm(new))
        except OSError:
            pass    # it is made again

    def planning(self, since: float) -> dict:
        return {"shows": self._all("SELECT * FROM shows"), "hours": self._all("SELECT * FROM hours WHERE start>=?", since), "categories": self._all("SELECT kind,name,moved FROM categories"), "playlists": self._all("SELECT * FROM playlists")}

    def set_planning(self, planning: dict, since: float):
        with self._lock, self._db:
            self._db.execute("DELETE FROM shows")
            self._db.execute("DELETE FROM hours WHERE start>=?", (since,))
            self._db.executemany("INSERT OR REPLACE INTO shows VALUES (?,?)", [(r["id"], r["data"]) for r in planning["shows"]])
            self._db.executemany("INSERT OR REPLACE INTO hours VALUES (?,?,?)", [(r["key"], r["start"], r["data"]) for r in planning["hours"]])
            if "playlists" in planning:
                self._db.execute("DELETE FROM playlists")
                self._db.executemany("INSERT OR REPLACE INTO playlists VALUES (?,?)", [(r["id"], r["data"]) for r in planning["playlists"]])
            if "categories" in planning:
                self._db.execute("DELETE FROM categories")
                self._db.executemany("INSERT OR REPLACE INTO categories VALUES (?,?,?)", [(r["kind"], r["name"], r["moved"]) for r in planning["categories"]])

    # -- choices
    def pick(self, kind: str, category: str = "", artist_since: float = 0, song_since: float = 0, avoid=(), avoid_artists=(), longest=None, never=()):
        """The one that was not heard for the longest time, with some luck, and that follows the rules. The rules give way when nothing is left."""
        rows = self._all("SELECT id,title,artist,seconds,played FROM media WHERE kind=? AND state='ok' AND (?='' OR category=?)", kind, category, category)
        rows = [r for r in rows if (longest is None or r["seconds"] <= longest) and r["id"] not in never]
        if not rows:
            return None
        recent = {r["artist"].lower() for r in self._all("SELECT DISTINCT artist FROM log WHERE at>? AND artist<>''", artist_since)}
        recent |= {a.lower() for a in avoid_artists if a}
        played = {r["media"] for r in self._all("SELECT DISTINCT media FROM log WHERE at>?", song_since)} | set(avoid)
        for ok in (lambda r: r["id"] not in played and r["artist"].lower() not in recent, lambda r: r["id"] not in played, lambda r: True):
            left = [r for r in rows if ok(r)]
            if left:
                left.sort(key=lambda r: r["played"] or 0)
                return random.choice(left[:max(1, len(left) // 3)])["id"]

    def was_played(self, item: dict, at: float, seconds: float, note: str = "", more: dict = None):
        """more: what somebody made of it in the playlist, see playlists.py."""
        if self._all("SELECT 1 FROM log WHERE at=? AND media IS ? AND note=?", at, item.get("media"), note):
            return      # another location told it again
        self._do("INSERT INTO log (at,media,title,artist,kind,seconds,note,more) VALUES (?,?,?,?,?,?,?,?)", at, item.get("media"), item["title"], item["artist"], item["kind"], seconds, note, json.dumps(more) if more else "")
        self._do("UPDATE media SET played=? WHERE id=?", at, item.get("media"))

    def times_played(self, media: str, since: float) -> int:
        return self._all("SELECT COUNT(*) n FROM log WHERE media=? AND at>=? AND seconds>0 AND note<>'skipped'", media, since)[0]["n"]

    def history(self, limit=50, text: str = "", kinds=None) -> list:
        """What was heard, the last one first. `there`: it can play again."""
        kinds = list(kinds or [])
        words = [f"%{w}%" for w in str(text).lower().split()[:8]]
        where = "".join(" AND lower(log.title||' '||log.artist) LIKE ?" for _ in words) + (f" AND log.kind IN ({','.join('?' * len(kinds))})" if kinds else "")
        return [{**r, "there": bool(r["there"])} for r in self._all(
            f"SELECT log.at,log.media,log.title,log.artist,log.kind,log.seconds,log.note, media.state='ok' there FROM log LEFT JOIN media ON media.id=log.media WHERE log.seconds>0 AND log.note<>'skipped' AND log.kind<>'live'{where} ORDER BY log.at DESC LIMIT ?",
            *words, *kinds, max(1, min(1000, int(limit))))]

    def log(self, first: float, last: float, newest: int = 0) -> list:
        """What came from the playlist between these moments, the first one first. Carts, news and the watchdog do not belong to it."""
        rows = self._all("SELECT * FROM log WHERE at>=? AND at<? AND seconds>0 AND note NOT IN ('skipped','cart','emergency') AND kind NOT IN ('emergency','news') ORDER BY at DESC, rowid DESC LIMIT ?",
                         first, last, newest or -1)
        return rows[::-1]

    # -- playlists with a name, see playlists.py
    def playlists(self) -> list:
        return sorted((json.loads(r["data"]) for r in self._all("SELECT data FROM playlists")), key=lambda p: p["name"].casefold())

    def save_playlist(self, playlist: dict):
        self._do("INSERT OR REPLACE INTO playlists VALUES (?,?)", playlist["id"], json.dumps(playlist))
        self._changed()

    def remove_playlist(self, id: str):
        self._do("DELETE FROM playlists WHERE id=?", id)
        self._changed()

    def states(self, media) -> set:
        """Which of these are in the database and can play."""
        have = {r["id"] for r in self._all("SELECT id FROM media WHERE state<>'error'")}
        return have & set(media)

    # -- shows and planned hours, for the scheduler
    def shows(self) -> list:
        return [json.loads(r["data"]) for r in self._all("SELECT data FROM shows")]

    def save_show(self, show: dict):
        self._do("INSERT OR REPLACE INTO shows VALUES (?,?)", show["id"], json.dumps(show))
        self._changed()

    def remove_show(self, show: str):
        self._do("DELETE FROM shows WHERE id=?", show)
        self._changed()

    def planned(self, first: float, last: float) -> list:
        return [{"key": r["key"], "start": r["start"], **json.loads(r["data"])}
                for r in self._all("SELECT * FROM hours WHERE start>=? AND start<? ORDER BY start", first, last)]

    def save_planned(self, key: str, start: float, data: dict):
        self._do("INSERT OR REPLACE INTO hours VALUES (?,?,?)", key, start, json.dumps(data))
        self._changed()

    def remove_planned(self, key: str):
        self._do("DELETE FROM hours WHERE key=?", key)
        self._changed()
