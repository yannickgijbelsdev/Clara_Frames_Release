"""The news: gets the recordings from a server, puts music under them and a sound between them, and has the bulletin
ready in the playlist at its time. A bulletin is mixed to one file in advance, so on air it is as safe as a song."""
import fnmatch
import hashlib
import logging
import re
import threading
import time
import uuid
import wave
from datetime import date, datetime, timedelta
from pathlib import Path, PurePosixPath

import numpy as np

from . import config, sound
from .ads import _days, _hour
from .clock import RATE
from .config import Problem
from .plan import db
from .scheduler import AHEAD, EARLY, _at

log = logging.getLogger("playout")

SOUNDS = ("open", "between", "close")
FIXED = 20          # seconds before its time that a bulletin no longer changes
LARGEST = 300 * 2**20
MOST = 40           # recordings in one bulletin
LONGEST = 20 * 60   # seconds
LEAD = 0.8          # the music is heard alone for so long before somebody speaks
PAUSE = 0.35        # between two recordings without a sound between them
OUT = 1.2           # the music fades out in so many seconds
LOUDER = 6          # dB that the music is louder while nobody speaks


# -- where the recordings come from
class Folder:
    """A folder on this computer or in the network."""
    def __init__(self, conf, folder):
        self.path = Path(folder)

    def __enter__(self):
        if not self.path.is_dir():
            raise Problem("This folder does not exist, or Clara Studio may not open it")
        return self

    def __exit__(self, *_):
        pass

    def list(self):
        return [(f.name, f.stat().st_size, f.stat().st_mtime) for f in self.path.iterdir() if f.is_file()]

    def get(self, name, target):
        with open(self.path / name, "rb") as source, open(target, "wb") as f:
            while data := source.read(1 << 20):
                f.write(data)


class Sftp:
    def __init__(self, conf, folder):
        self.conf, self.folder = conf, folder

    def __enter__(self):
        import paramiko
        source, known = self.conf["source"], self.conf["source"].get("key", "")
        seen = []

        class Check(paramiko.MissingHostKeyPolicy):
            def missing_host_key(self, client, hostname, key):
                seen.append(f"{key.get_name()} {hashlib.sha256(key.asbytes()).hexdigest()}")
                if known and seen[0] != known:      # before the password is sent
                    raise Problem("The server identifies itself differently than before. Ask its owner if that is right, then press Trust this server again")
        self.client = paramiko.SSHClient()
        self.client.set_missing_host_key_policy(Check())
        try:
            self.client.connect(source["host"], int(source["port"]), source["user"], source["password"], timeout=10, banner_timeout=10,
                                auth_timeout=15, look_for_keys=False, allow_agent=False)
            self.sftp = self.client.open_sftp()
            self.sftp.get_channel().settimeout(20)
        except Problem:
            self.client.close()
            raise
        except paramiko.AuthenticationException:
            self.client.close()
            raise Problem("The server does not accept this user name and password") from None
        except (OSError, EOFError, paramiko.SSHException) as e:
            self.client.close()
            log.info("The news server: %r", e)
            raise Problem("The news server does not answer") from None
        if not known:       # the first time: this is the server from now on
            source["key"] = seen[0]
        return self

    def __exit__(self, *_):
        self.client.close()

    def list(self):
        import stat
        try:
            return [(a.filename, a.st_size or 0, a.st_mtime or 0) for a in self.sftp.listdir_attr(self.folder or ".") if stat.S_ISREG(a.st_mode or 0)]
        except FileNotFoundError:
            raise Problem("This folder does not exist on the news server") from None
        except PermissionError:
            raise Problem("This user may not open the folder on the news server") from None

    def get(self, name, target):
        self.sftp.get(str(PurePosixPath(self.folder or ".") / name), str(target))


def natural(name: str):
    return [(0, int(p), "") if p.isdigit() else (1, 0, p) for p in re.split(r"(\d+)", name.lower()) if p]


def fill_in(text: str, start: float) -> str:
    """{yyyy} {mm} {dd} {hh} are the date and the hour of the bulletin."""
    at = datetime.fromtimestamp(start)
    for name, value in (("{yyyy}", f"{at:%Y}"), ("{mm}", f"{at:%m}"), ("{dd}", f"{at:%d}"), ("{hh}", f"{at:%H}")):
        text = text.replace(name, value)
    return text


# -- the mixing
def _endless(data, count):
    """Music that goes round, without a click where it starts again."""
    soft = min(RATE // 10, len(data) // 4)
    if len(data) >= count or soft < 2:
        return np.resize(data, (count, 2)) if len(data) else np.zeros((count, 2), np.float32)
    ramp = np.linspace(0, 1, soft, dtype=np.float32)[:, None]
    round_ = np.concatenate((data[:soft] * ramp + data[-soft:] * (1 - ramp), data[soft:-soft]))
    rest = count - (len(data) - soft)
    return np.concatenate((data[:-soft], np.resize(round_, (rest, 2)))) if rest > 0 else data[:count]


def mix(voices: list, opening=None, between=None, close=None, bed_level: float = -16) -> np.ndarray:
    """voices: (sound, music or None, name of the music). Sounds are (samples, where the next one may start). All as loud as each other."""
    n = lambda seconds: round(seconds * RATE)       # noqa: E731
    put, beds, at = [], [], 0       # (from, samples); [from, until, fade, samples, [(speaks from, until)]]
    if opening:
        put.append((0, opening[0]))
        at = opening[1]
    for i, (voice, bed, name) in enumerate(voices):
        same = i and bed is not None and voices[i - 1][2] == name
        if bed is not None and not same:
            beds.append([at, 0, n(OUT), bed, []])
            at += n(LEAD)
        put.append((at, voice))
        end = at + len(voice)
        if bed is not None:
            beds[-1][4].append((at, end))
            beds[-1][1] = end
        last = i == len(voices) - 1
        after = close if last else between
        if after:
            begin = end + n(0.1)
            put.append((begin, after[0]))
            at = begin + (len(after[0]) if last else after[1])
        else:
            at = end if last else end + n(PAUSE)
    total = max([p + len(s) for p, s in put] + [b[1] + b[2] for b in beds] + [1])
    out = np.zeros((total, 2), np.float32)
    for p, s in put:
        out[p:p + len(s)] += s
    for start, until, fade, bed, speaks in beds:
        count = until + fade - start
        points, levels, soft = [0], [0.0], n(0.25)
        loud, low = db(min(-3, bed_level + LOUDER)), db(bed_level)
        points.append(n(0.05)); levels.append(loud)     # noqa: E702
        for a, b in speaks:
            for t, v in ((a - start - soft, loud), (a - start, low), (b - start, low), (b - start + soft, loud)):
                points.append(max(t, points[-1] + 1)); levels.append(v)     # noqa: E702
        points, levels = points[:-1], levels[:-1]       # after the last word it only fades
        points.append(max(count, points[-1] + 1)); levels.append(0.0)       # noqa: E702
        line = np.interp(np.arange(count), points, levels).astype(np.float32)
        out[start:start + count] += _endless(bed, count) * line[:, None]
    top = float(np.abs(out).max())
    return out * min(1.0, 0.89 / top) if top else out


class News:
    def __init__(self, engine):
        self.engine, self.library = engine, engine.library
        self.folder = config.home() / "news"
        self.folder.mkdir(parents=True, exist_ok=True)
        self.status = {"checked": None, "error": "", "items": [], "seconds": 0, "media": "", "start": None}
        self._made = ("", "")       # what the last bulletin was made of, and its media
        self._busy = threading.Lock()
        self._wake = threading.Event()
        self._last = (0.0, None)    # when it looked, and for which time

    @property
    def conf(self) -> dict:
        return self.engine.conf["news"]

    def start(self):
        threading.Thread(target=self._loop, name="news", daemon=True).start()

    def _save(self):
        config.save(self.engine.conf)
        self._last = (0.0, None)
        self._wake.set()
        self.engine.on_change()

    # -- settings
    def save_news_source(self, kind: str, host: str = "", port: int = 22, user: str = "", password: str = "", folder: str = "", files: str = "*"):
        if kind not in ("", "sftp", "folder"):
            raise Problem("These settings do not exist")
        old = self.conf["source"]
        host, user, folder = (str(x).strip()[:300] for x in (host, user, folder))
        host = re.sub(r"^sftp://", "", host).rstrip("/")
        new = {"kind": kind, "host": host, "port": int(port or 22), "user": user, "folder": folder, "files": str(files).strip()[:200] or "*",
               "password": str(password) or old["password"], "key": old["key"]}
        if kind == "sftp":
            if not host or not user:
                raise Problem("Fill in the server and the user name")
            if not 0 < new["port"] < 65536:
                raise Problem("The port has to be between 1 and 65535")
            if (host, new["port"]) != (old["host"], old["port"]):
                new["key"] = ""
                if old["password"] and not password:
                    raise Problem("Fill in the password again for another server")
        elif kind == "folder" and not folder:
            raise Problem("Fill in the folder")
        self.engine.conf["news"]["source"] = new
        self._save()

    def trust_news_server(self):
        self.conf["source"]["key"] = ""
        self._save()

    def save_news(self, sounds: dict = None, parts: list = None, bed: float = None, hours: float = None, one: bool = None, title: str = None,
                  silence: float = None, last: str = None):
        """sounds: before, between and after. one: the news is one recording, with a silence between the items.
        last: the part that the last item belongs to. parts: which recordings belong together, in this order, with their music."""
        conf = self.conf
        known = lambda m: self.library.get(m)["id"]     # noqa: E731
        if sounds is not None:
            conf["sounds"].update({k: known(v) if v else "" for k, v in sounds.items() if k in SOUNDS})
        if parts is not None:
            rows = [{"id": str(p.get("id") or uuid.uuid4().hex[:8])[:20], "name": str(p["name"]).strip()[:40], "words": str(p.get("words") or "").strip()[:200],
                     "beds": [known(m) for m in p.get("beds") or [] if m][:20]} for p in parts[:12]]
            if not all(r["name"] for r in rows):
                raise Problem("Give every part a name")
            if sum(not r["words"] for r in rows) != 1:
                raise Problem("One part has to be without words: it gets all other recordings")
            conf["parts"] = rows
        if bed is not None:
            conf["bed"] = min(-3.0, max(-40.0, float(bed)))
        if hours is not None:
            conf["hours"] = min(48.0, max(0.5, float(hours)))
        if one is not None:
            conf["one"] = bool(one)
        if silence is not None:
            conf["silence"] = min(5.0, max(0.3, float(silence)))
        if last is not None:
            conf["last"] = str(last) if any(p["id"] == last for p in conf["parts"]) else ""
        if title is not None:
            conf["title"] = str(title).strip()[:60] or "News"
        self._save()

    def save_news_time(self, first: int, minute: int, days: list, last: int = None, id: str = None):
        first, minute = _hour(first), int(minute)
        last = first if last is None else _hour(last)
        if not 0 <= minute <= 59 or last < first:
            raise Problem("Write a time like 19:00")
        row = {"id": id or uuid.uuid4().hex[:8], "first": first, "last": last, "minute": minute, "days": _days(days)}
        rows = self.conf["times"]
        self.conf["times"] = [row if r["id"] == row["id"] else r for r in rows] if any(r["id"] == row["id"] for r in rows) else [*rows, row]
        self._save()
        return row["id"]

    def remove_news_time(self, id: str):
        self.conf["times"] = [t for t in self.conf["times"] if t["id"] != id]
        self._save()

    def forget(self, media: str):
        for name in SOUNDS:
            if self.conf["sounds"][name] == media:
                self.conf["sounds"][name] = ""
        for p in self.conf["parts"]:
            p["beds"] = [b for b in p["beds"] if b != media]

    # -- when
    def _next(self, now: float):
        """The next bulletin, also when it has just started."""
        today = datetime.fromtimestamp(now).date()
        found = []
        for day in (today + timedelta(days=n) for n in range(8)):
            for t in self.conf["times"]:
                if day.weekday() in t["days"]:
                    found += [_at(day, h * 3600 + t["minute"] * 60) for h in range(t["first"], t["last"] + 1)]
            found = [t for t in found if t > now]
            if found:
                return min(found)
        return None

    @staticmethod
    def _key(start: float) -> str:
        return f"news/{datetime.fromtimestamp(start):%Y-%m-%d/%H%M}"

    # -- the recordings
    def _part(self, name: str) -> dict:
        name, other = name.lower(), None
        for p in self.conf["parts"]:
            words = [w.strip().lower() for w in p["words"].split(",") if w.strip()]
            if any(w in name for w in words):
                return p
            other = other or (None if words else p)
        return other or self.conf["parts"][0]

    def _choose(self, found: list, start: float) -> list:
        """The recordings of this bulletin, in the order they are heard, as (part, name, size, time)."""
        mask = fill_in(self.conf["source"]["files"], start).lower()
        oldest = start - self.conf["hours"] * 3600
        rows = [(self._part(n), n, size, at) for n, size, at in found if fnmatch.fnmatchcase(n.lower(), mask) and not n.startswith(".")
                and Path(n).suffix.lower() in sound.AUDIO and 0 < size <= LARGEST and at >= oldest]
        if self.conf["one"]:
            return [max(rows, key=lambda r: (r[3], natural(r[1])))] if rows else []
        chosen = []
        for part in self.conf["parts"]:
            own = sorted((r for r in rows if r[0] is part), key=lambda r: natural(r[1]))
            chosen += own
        return chosen[:MOST]

    def _file(self, row) -> Path:
        _, name, size, at = row
        source = self.conf["source"]
        key = hashlib.sha256(f"{source['host']}|{source['folder']}|{name}|{size}|{at}".encode()).hexdigest()[:24]
        return self.folder / f"{key}{Path(name).suffix.lower()}"

    def _fetch(self, start: float) -> list:
        source = self.conf["source"]
        reach = {"sftp": Sftp, "folder": Folder}[source["kind"]]
        had = source["key"]
        with reach(self.conf, fill_in(source["folder"], start)) as place:
            rows = self._choose(place.list(), start)
            if any(not self._file(r).exists() for r in rows):   # still being written? Then its size changes
                time.sleep(2)
                same = {r[1:] for r in rows}
                rows = [r for r in self._choose(place.list(), start) if r[1:] in same]
                if not rows:    # the bulletin of before stays until the new one is complete
                    raise Problem("The recording is still being written")
            for row in rows:
                target = self._file(row)
                if target.exists():
                    continue
                part = target.with_suffix(".part")
                place.get(row[1], part)
                if part.stat().st_size != row[2]:
                    raise Problem(f"{row[1]} did not arrive completely")
                part.replace(target)
        if source["key"] != had:
            config.save(self.engine.conf)
        return rows

    # -- the bulletin
    def _samples(self, pcm: Path, row: dict) -> np.ndarray:
        """From where it starts to where it ends, as loud as everything else."""
        data = sound.load(pcm, False)[round(row["cue_in"] * RATE):round(row["cue_out"] * RATE)]
        return data.astype(np.float32) / 32768 * db(row["gain"])

    def _own(self, media: str):
        """A jingle or music of the database."""
        if not media:
            return None
        try:
            row = self.library.get(media)
            if row["state"] == "error":
                return None
            pcm = self.library.decoded(media)
        except (Problem, RuntimeError, OSError) as e:
            log.warning("A sound of the news is missing: %s", e)
            return None
        row = self.library.get(media)
        return self._samples(pcm, row), round((row["next"] - row["cue_in"]) * RATE)

    def _voice(self, row) -> tuple:
        """(what was found in the recording, its items as (from, until) in samples)."""
        path = self._file(row)
        pcm = path.with_suffix(".pcm")
        if not pcm.exists():
            sound.decode(path, pcm)
        data = sound.load(pcm, False)
        found = {"pcm": pcm, **sound.analyse(data, "voice")}
        whole = [(round(found["cue_in"] * RATE), round(found["cue_out"] * RATE))]
        return found, self.conf["one"] and sound.pieces(data, self.conf["silence"], found["lufs"]) or whole

    def _make(self, rows: list, start: float) -> tuple:
        """(media, what is in it). The same recordings give the same bulletin."""
        conf = self.conf
        if not rows:
            return "", []
        title = f"{conf['title']} {datetime.fromtimestamp(start):%H:%M}"
        gains = [self.library.get(m) for m in {*conf["sounds"].values(), *(b for p in conf["parts"] for b in p["beds"])} if m]
        made = hashlib.sha256(repr((title, [self._file(r).name for r in rows], conf["parts"], conf["sounds"], conf["bed"], conf["one"], conf["silence"], conf["last"],
                                    sorted((g["id"], g["cue_in"], g["cue_out"], g["next"], g["gain"]) for g in gains))).encode()).hexdigest()
        if self._made[0] == made and self._still(self._made[1]):
            return self._made[1], self.status["items"]
        voices, shown, beds, turn, length = [], [], {}, {}, 0
        cuts = []       # (part, name, recording, from, until, problem)
        for row in rows:
            part, name = row[:2]
            try:
                found, parts = self._voice(row)
            except RuntimeError as e:       # one bad recording does not stop the news
                cuts.append((part, name, None, 0, 0, str(e)))
                continue
            cuts += [(part, name, found, a, b, "") for a, b in parts]
        if conf["one"] and len(cuts) > 1:       # which item is the weather cannot be heard, but it is always the last one
            last = next((p for p in conf["parts"] if p["id"] == conf["last"]), None)
            main = next(p for p in conf["parts"] if not p["words"])
            cuts = [(last or main if n == len(cuts) - 1 else main, *c[1:]) for n, c in enumerate(cuts)]
        for part, name, found, a, b, problem in cuts:
            s = {"file": name, "part": part["name"], "bed": "", "from": round(a / RATE, 1), "seconds": round((b - a) / RATE, 1), "problem": problem}
            shown.append(s)
            if problem:
                continue
            n = turn[part["id"]] = turn.get(part["id"], -1) + 1
            s["bed"] = part["beds"][n % len(part["beds"])] if part["beds"] else ""
            length += s["seconds"]
            if length > LONGEST:
                raise Problem("There are more than 20 minutes of recordings. Choose which files belong to one bulletin")
            if s["bed"] not in beds:
                beds[s["bed"]] = self._own(s["bed"])
            bed = beds[s["bed"]]
            voice = sound.load(found["pcm"], False)[a:b].astype(np.float32) / 32768 * db(found["gain"])
            soft = min(240, len(voice) // 2)        # no click where it was cut
            voice[:soft] *= np.linspace(0, 1, soft, dtype=np.float32)[:, None]
            voice[-soft:] *= np.linspace(1, 0, soft, dtype=np.float32)[:, None]
            voices.append((voice, bed and bed[0], s["bed"]))
        if not voices:
            return "", shown
        out = mix(voices, *(self._own(conf["sounds"][n]) for n in SOUNDS), conf["bed"])
        path = self.library.files / f"{uuid.uuid4().hex}.wav"
        with wave.open(str(path), "wb") as f:
            f.setnchannels(2), f.setsampwidth(2), f.setframerate(RATE)
            f.writeframes((out * 32767).astype("<i2").tobytes())
        media = self.library.add(path, path.name, "news", title=title)
        end = time.monotonic() + 60
        while self.library.get(media)["state"] == "new" and time.monotonic() < end:
            time.sleep(0.05)
        if not self._still(media):
            raise Problem("The bulletin could not be made")
        self._made = (made, media)
        return media, shown

    def _still(self, media) -> bool:
        try:
            return self.library.get(media)["state"] == "ok"
        except Problem:
            return False

    # -- the playlist
    def _place(self, start: float, media: str):
        engine, key = self.engine, self._key(start)
        now = engine.clock.now()
        if not now + 1 < start <= min(now + AHEAD, max(now + EARLY, engine.scheduler.until() - 1)):
            return
        if media and start - now < 900:     # ready before it takes the place of the one before it
            engine.library.prepare(media, 0)
            end = time.monotonic() + 10
            while not engine.library.ready(media) and time.monotonic() < end:
                time.sleep(0.02)
        with engine.lock:
            old = next((i for i in engine.items if i.get("news") == key), None)
            if old and (old.get("started") is not None or old["media"] == media):
                return
            if not media:
                if old:
                    engine.items.remove(old)
                    engine.ads_fed.pop(key, None)
                    engine._changed()
                return
            row = self.library.get(media)
            if old:
                old.update(media=media, **{k: row[k] for k in ("title", "cue_in", "cue_out", "next", "gain")})
            elif key in engine.ads_fed:     # somebody took it out
                return
            else:
                item = engine._new(row, news=key, hard=start)
                engine.items.insert(engine.planner._place(engine.items, start, True), item)
                engine.ads_fed[key] = start
            engine._changed()

    def refresh_news(self):
        """Looks on the server now, and makes the bulletin."""
        if not self.conf["source"]["kind"]:
            raise Problem("Choose first where the news comes from")
        with self._busy:
            now = self.engine.clock.now()
            start = self._next(now)
            fixed = start is not None and start - now < FIXED
            if fixed:
                return
            for_ = start or now
            self._last = (time.monotonic(), start)
            try:
                rows = self._fetch(for_)
                media, shown = self._make(rows, for_)
                error = "" if media else "None of the recordings can be played" if rows else "There are no new recordings"
                self._place(for_, media) if start else None
            except (Problem, RuntimeError, OSError) as e:
                error = str(e) if isinstance(e, (Problem, RuntimeError)) else "The connection with the news server was lost"
                log.info("The news: %r", e)
                old = self.status
                # What was made before stays, as long as it is not too old for this bulletin.
                keep = old["media"] and old["start"] and for_ - old["start"] < 1 and self._still(old["media"])
                media, shown = (old["media"], old["items"]) if keep else ("", [])
            if error and error != self.status["error"]:
                self.engine.event("news", error, "The bulletin of before stays" if media else "The playlist goes on without news")
            seconds = 0
            if media:
                row = self.library.get(media)
                seconds = round(row["cue_out"] - row["cue_in"], 1)
            self.status = {"checked": now, "error": error, "items": shown, "seconds": seconds, "media": media, "start": start}
            self._clean(now)
        self.engine.on_change()

    def _clean(self, now):
        """Bulletins and recordings of yesterday."""
        with self.engine.lock:
            used = {i.get("media") for i in self.engine.items} | {self.status["media"]}
        for row in self.library.of_kind("news"):
            if row["id"] not in used and row["added"] < time.time() - (3600 if row["id"] != self._made[1] else 86400):
                self.library.remove(row["id"])
        for f in self.folder.iterdir():
            if f.stat().st_mtime < time.time() - 3 * 86400:
                f.unlink(missing_ok=True)

    def _due(self) -> bool:
        if not self.conf["source"]["kind"] or not self.conf["times"]:
            return False
        now, (last, start) = self.engine.clock.now(), self._last
        coming = self._next(now)
        if coming is None:
            return False
        wait = 30 if coming - now < 600 else 300
        # One last time, just before it can no longer change.
        final = FIXED + 25 > coming - now > FIXED + 5 and time.monotonic() - last > 12
        return start != coming or time.monotonic() - last > wait or final

    def _loop(self):
        while not self.engine._stop.is_set():
            self._wake.wait(2)
            self._wake.clear()
            try:
                if not self.engine.sync.following and self._due():
                    self.refresh_news()
            except Problem:
                pass
            except Exception:  # noqa: BLE001
                log.exception("The news failed")
                time.sleep(5)

    def state(self) -> dict:
        source = {k: v for k, v in self.conf["source"].items() if k not in ("password", "key")}
        now = self.engine.clock.now()
        return {**self.conf, "source": {**source, "has_password": bool(self.conf["source"]["password"])}, "status": {**self.status, "start": self._next(now)}}
