"""The week: which show is on when, and which songs, jingles and commercials are in it."""
import contextlib
import json
import logging
import re
import threading
import time
import urllib.request
import uuid
from datetime import date, datetime, timedelta

from . import config, plan as planning
from .browser import own_site
from .config import DEFAULTS, Problem
from .library import KINDS

log = logging.getLogger("playout")

EARLY = 600             # seconds before its start that a show goes to the playlist
AHEAD = 2 * 3600        # the same for commercials and news, in what is in the playlist already
REFRESH = 3600
MAX_ANSWER = 5_000_000


def _seconds(text) -> int:
    match = re.fullmatch(r"(\d\d?):(\d\d)", str(text or ""))
    if not match or int(match[1]) > 24 or int(match[2]) > 59:
        raise Problem("Write a time like 19:30")
    return int(match[1]) * 3600 + int(match[2]) * 60


def _day(text) -> date:
    try:
        return date.fromisoformat(str(text))
    except ValueError:
        raise Problem("Unknown day") from None


def _at(day: date, seconds: int) -> float:
    """That time on the clock on the wall, also on the days when the clock changes."""
    return datetime(day.year, day.month, day.day).replace().timestamp() if not seconds else \
        (datetime(day.year, day.month, day.day) + timedelta(seconds=seconds)).timestamp()


def clean_slots(slots) -> list:
    clean = [{"kind": s["kind"], "category": str(s.get("category") or "")[:60]} for s in (slots or [])[:60]]
    if not clean or any(s["kind"] not in KINDS for s in clean):
        raise Problem("Choose at least one kind of music")
    return clean


class Scheduler:
    def __init__(self, engine):
        self.engine, self.library = engine, engine.library
        self.lock = threading.RLock()
        self.asked = 0
        self.error = ""
        self.about = {"now": None, "next": None, "slots": {}}      # for the page: which show the playlist is for

    # -- shows
    def refresh(self, first: str = None):
        """The programme of Clara. Without internet the last one stays."""
        base = self.engine.conf["schedule"]
        if not base:
            return
        day = _day(first) if first else date.today()
        try:
            with own_site() if base == DEFAULTS["schedule"] else contextlib.nullcontext(), urllib.request.urlopen(urllib.request.Request(
                    f"{base.rstrip('/')}/range?from={day}&to={day + timedelta(days=7)}", headers={"User-Agent": "Clara Studio"}), timeout=10) as answer:
                raw = json.loads(answer.read(MAX_ANSWER))
            days = raw["days"]
            shows = []
            for d in days:
                for s in d["shows"]:
                    start, end = _seconds(s["start_time"]), _seconds(s["end_time"])
                    # Clara often ends a show at 23:59 and starts the next one at 00:01.
                    start, end = 0 if start == 60 else start, 86400 if end == 86340 or end <= start else end
                    shows.append({"id": f"clara-{_day(d['date'])}-{start}", "title": str(s["title"])[:100], "date": d["date"], "from": start, "to": end})
        except (OSError, ValueError, KeyError, TypeError) as e:
            log.info("The programme of Clara cannot be read: %s", e)
            self.error = "The programme of Clara cannot be read now"
            return
        with self.lock:
            self.error = ""
            dates = {str(_day(d["date"])) for d in days}
            new = {s["id"] for s in shows}
            for old in self.library.shows():
                if old["id"].startswith("clara-") and (old["date"] in dates and old["id"] not in new or old["date"] < str(date.today() - timedelta(days=31))):
                    self.library.remove_show(old["id"])
            known = {s["id"]: s for s in self.library.shows()}
            for s in shows:
                if known.get(s["id"]) != s:
                    self.library.save_show(s)

    def _blocks(self, day: date) -> list:
        found = []
        for s in self.library.shows():
            if s.get("date") == str(day) or (not s.get("date") and day.weekday() in s.get("days", [])):
                found.append({"key": f"{day}/{s['id']}", "show": s["id"], "title": s["title"], "own": not s["id"].startswith("clara-"),
                              "start": _at(day, s["from"]), "end": _at(day, s["to"]), "from": s["from"], "to": s["to"]})
        return sorted(found, key=lambda b: b["start"])

    def week(self, first: str = None) -> dict:
        if time.monotonic() - self.asked > REFRESH or not self.asked:
            self.asked = time.monotonic()
            # In the background: without internet the page does not have to wait.
            threading.Thread(target=self.refresh, args=(first,), daemon=True).start()
        day = _day(first) if first else date.today()
        planned = {p["key"]: p for p in self.library.planned(_at(day, 0), _at(day + timedelta(days=8), 0))}
        days = []
        for n in range(7):
            blocks = self._blocks(day + timedelta(days=n))
            for b in blocks:
                p = planned.get(b["key"])
                b["count"] = len(p["items"]) if p else 0
                b["short"] = max(0, round(b["end"] - b["start"] - p["seconds"])) if p else None
            days.append({"date": str(day + timedelta(days=n)), "shows": blocks})
        return {"days": days, "error": self.error}

    def save_show(self, title: str, start: str, end: str, id: str = None, days: list = None, date: str = None):
        title = str(title).strip()[:100]
        first, last = _seconds(start), _seconds(end)
        if not title:
            raise Problem("Give the show a name")
        if last <= first:
            raise Problem("The end has to be after the start. A show past midnight is two shows")
        show = {"id": id or uuid.uuid4().hex[:8], "title": title, "from": first, "to": last}
        if date:
            show["date"] = str(_day(date))
        else:
            show["days"] = sorted({int(d) for d in days or [] if 0 <= int(d) <= 6})
            if not show["days"]:
                raise Problem("Choose at least one day")
        self.library.save_show(show)
        return show["id"]

    def remove_show(self, id: str):
        self.library.remove_show(id)

    def save_template(self, title: str, slots: list = None):
        """What a show is filled with, again and again until it is full. No slots: the same as other shows."""
        templates = self.engine.conf["templates"]
        if slots is None and title:
            templates.pop(title, None)
        else:
            templates[str(title)[:100]] = clean_slots(slots)
        config.save(self.engine.conf)
        self.engine.on_change()

    # -- what is in a show
    def _block(self, key: str) -> dict:
        found = next((b for b in self._blocks(_day(key.split("/")[0])) if b["key"] == key), None)
        if not found:
            raise Problem("This show no longer exists")
        return found

    def _planned(self, block):
        return next((p for p in self.library.planned(block["start"] - 1, block["end"]) if p["key"] == block["key"]), None)

    def hour(self, key: str) -> dict:
        block, items = self._block(key), []
        planned = self._planned(block)
        rows = []
        for n, i in enumerate(planned["items"] if planned else []):
            try:
                rows.append(self.engine._new(self.library.get(i["media"]), **{k: v for k, v in i.items() if k != "media"}) | {"id": str(n)})
            except Problem:
                continue
        if rows:
            start = planning.samples(block["start"])
            made = planning.make([{**rows[0], "started": start}, *rows[1:]], start)
            items = [{"n": int(r["id"]), "media": r["media"], "title": r["title"], "artist": r["artist"], "kind": r["kind"], "seconds": round(planning.length(r), 1),
                      "linked": r["linked"], "hard": r.get("hard"), "at": made.rows[r["id"]]["at"], "end": made.rows[r["id"]]["end"]} for r in rows]
        live = block["start"] <= self.engine.clock.now() < block["end"]
        with self.engine.lock:
            there = any(i.get("slot") == key for i in self.engine.items) if live else block["start"] <= self.engine.fed
            return {**block, "items": items, "fed": there, "live": live, "sends": len(self._left(block, items)) if live else 0}

    def _left(self, block, items) -> list:
        """What is left of a show that already goes on: from the item that would start about when the one on air is over."""
        now = self.engine.clock.now()
        playing = [i for i in self.engine.items if i.get("started") is not None and not i.get("cut")]
        last = playing[-1] if playing else None
        if last and last["kind"] not in ("emergency", "live") and not last.get("dog"):
            now = max(now, min(self.engine.plan.rows.get(last["id"], {}).get("end", now), block["end"]))
        if not items or items[-1]["end"] <= now:
            return []
        return items[min(range(len(items)), key=lambda n: abs(items[n]["at"] - now)):]

    def push_hour(self, key: str) -> dict:
        """A show that already goes on, to the playlist: right after what is on air. What waited there stays, after it."""
        engine, hour = self.engine, self.hour(key)
        if not hour["live"]:
            raise Problem("This show does not go on now. It goes to the playlist by itself")
        if not hour["items"]:
            raise Problem("There is nothing in this show yet. Fill it first")
        with engine.lock:
            left = self._left(hour, hour["items"])
            if not left:
                raise Problem("What is in this show would be over by now. Add something first")
            soon = engine.clock.now() + 1
            made = [engine._new(self.library.get(i["media"]), linked=i["linked"], slot=key, **({"hard": i["hard"]} if i["hard"] and i["hard"] > soon else {})) for i in left]
            items = [i for i in engine.items if i.get("slot") != key or i.get("started") is not None]
            at = max((n + 1 for n, i in enumerate(items) if i.get("started") is not None), default=0)
            while 0 < at < len(items) and items[at].get("ad") and items[at]["ad"] == items[at - 1].get("ad"):
                at += 1         # not in the commercials that are on air
            engine.items = self._put(items, at, made, hour["end"])
            engine.fed = max(engine.fed, hour["start"])
            engine._changed()
        log.info("%s goes on in the playlist with %s items", hour["title"], len(made))
        return {"items": len(made)}

    def _put(self, items: list, at: int, made: list, end: float) -> list:
        """The playlist with this show in it from place `at` on. What belongs after its end stays there."""
        timed = planning.hard_time
        later = next((n for n in range(at, len(items)) if (timed(items[n]) or 0) >= planning.samples(end)), len(items))
        fixed, loose = [], []       # commercials and news with their own time go back to that time
        for i in items[at:later]:
            if fixed and i.get("ad") and i["ad"] == fixed[-1][0].get("ad"):
                fixed[-1].append(i)
            elif timed(i) is not None:
                fixed.append([i])
            else:
                loose.append(i)
        items = items[:at] + made + loose + items[later:]
        for unit in fixed:
            n = max(at, self.engine.planner._place(items, timed(unit[0]) / planning.RATE, True))
            items[n:n] = unit
        return items

    def save_hour(self, key: str, items: list):
        block = self._block(key)
        clean = []
        for i in items[:500]:
            self.library.get(i["media"])
            hard = i.get("hard")
            if hard is not None and not block["start"] - 1 <= float(hard) < block["end"]:
                raise Problem("This time is not in this show")
            clean.append({"media": i["media"], "linked": bool(i.get("linked", True)), **({"hard": float(hard)} if hard is not None else {})})
        self._save(block, clean)

    def record_in_hour(self, key: str, media: str, before: int = None, next: str = None):
        """A voice track in a show that is not in the playlist yet. before: the place of what comes after it, and `next` which file that is."""
        with self.lock:
            block, row = self._block(key), self.library.get(media)
            if row["kind"] != "voice":
                raise Problem("This is not a voice track")
            with self.engine.lock:
                if block["start"] <= self.engine.fed:
                    raise Problem("This show is already in the playlist. Record it on the page On air")
            planned = self._planned(block)
            items = list(planned["items"]) if planned else []
            at = len(items) if before is None else int(before)
            if before is not None and not (0 <= at < len(items) and items[at]["media"] == next):
                raise Problem("This show was changed by somebody else. The voice track is in the database, look again where it goes")
            items.insert(at, {"media": media, "linked": True})
            self._save(block, items)
        self.engine.on_change()

    def _save(self, block, items):
        seconds, media = 0.0, {}
        for i in items:
            row = media.setdefault(i["media"], self.library.get(i["media"]))
            seconds += row["next"] - row["cue_in"]
        self.library.save_planned(block["key"], block["start"], {"items": items, "seconds": round(seconds, 1)})

    def clear_hour(self, key: str):
        self.library.remove_planned(key)

    def fill(self, first: str = None, key: str = None) -> dict:
        """Fills one show, or every empty show of a week, with the template and the rules."""
        with self.lock:
            if key:
                blocks = [self._block(key)]
            else:
                blocks = [b for n in range(7) for b in self._blocks((_day(first) if first else date.today()) + timedelta(days=n))
                          if b["end"] > time.time() and not self._planned(b)]
            done = sum(self._fill(b) for b in blocks)
        if not done and blocks:
            raise Problem("There are no songs in the database for this yet")
        return {"filled": done}

    def _fill(self, block) -> bool:
        rules, templates = self.engine.conf["rules"], self.engine.conf["templates"]
        slots = templates.get(block["title"]) or templates[""]
        wanted, seconds, items = block["end"] - block["start"], 0.0, []
        # What was planned before this show counts as heard.
        near = max(rules["song_hours"] * 3600, rules["artist_minutes"] * 60)
        before = [(p["start"], i["media"]) for p in self.library.planned(block["start"] - near, block["end"]) if p["key"] != block["key"] for i in p["items"]]
        heard = []
        for start, media in before:
            try:
                heard.append((start, media, self.library.get(media)["artist"]))
            except Problem:
                pass
        misses, n = 0, 0
        while seconds < wanted and len(items) < 500 and misses < len(slots):
            slot, now = slots[n % len(slots)], block["start"] + seconds
            n += 1
            media = self.library.pick(slot["kind"], self.library.category_now(slot["kind"], slot["category"]), now - rules["artist_minutes"] * 60, now - rules["song_hours"] * 3600,
                                      [m for at, m, _ in heard if at > now - (rules["song_hours"] * 3600 if slot["kind"] == "song" else 600)],
                                      [a for at, _, a in heard if at > now - rules["artist_minutes"] * 60] if slot["kind"] == "song" else (),
                                      never=self.engine.never())      # pub in and out, and the sounds of the news
            if not media:
                misses += 1
                continue
            row = self.library.get(media)
            misses = 0 if slot["kind"] in ("song", "video") else misses
            items.append({"media": media, "linked": True})
            heard.append((now, media, row["artist"]))
            seconds += max(1.0, row["next"] - row["cue_in"])
        if items:
            self._save(block, items)
        return bool(items)

    # -- to the playlist
    def _coming(self) -> list:
        """The shows of today and tomorrow that are not in the playlist yet and have something in them, or a template of their own."""
        now = self.engine.clock.now()
        day = datetime.fromtimestamp(now).date()
        blocks = [b for b in self._blocks(day) + self._blocks(day + timedelta(days=1)) if b["start"] > self.engine.fed and b["start"] >= now - 1]
        return [b for b in blocks if self.engine.conf["templates"].get(b["title"]) or self._planned(b)]

    def until(self) -> float:
        """The playlist is about the time before this moment: there the first show starts that is not in it."""
        return next((b["start"] for b in self._coming()), float("inf"))

    def feed(self):
        """Shows that start soon go to the playlist. The first item of a show starts exactly on time."""
        for block in self._coming():
            if block["start"] <= self.engine.clock.now() + EARLY:
                self._load(block)
        self._tell()

    def load_hour(self, key: str) -> dict:
        """Somebody wants a show in the playlist now, before it goes there by itself."""
        block = self._block(key)
        if block["start"] <= self.engine.clock.now():
            return self.push_hour(key)
        if block["start"] <= self.engine.fed:
            raise Problem(f"{block['title']} is in the playlist already")
        first = next(iter(self._coming()), None)
        if first and first["start"] < block["start"]:
            raise Problem(f"{first['title']} comes first. Send that one to the playlist first")
        made = self._load(block) if first else 0
        if not made:
            raise Problem(f"There is nothing in {block['title']} yet. Fill it in the scheduler first")
        self._tell()
        return {"items": made}

    def _load(self, block) -> int:
        planned = self._planned(block) or (self._fill(block) and self._planned(block))
        items = []
        for i in planned["items"] if planned else []:
            try:
                items.append(self.engine._new(self.library.get(i["media"]), linked=i["linked"], hard=i.get("hard"), slot=block["key"]))
            except Problem:
                self.engine.event("file", f"{block['title']}: a file is gone", "Skipped")
        if not items:
            return 0
        items[0].update(hard=block["start"], show=block["title"])
        engine = self.engine
        with engine.lock:
            if block["start"] <= engine.fed:       # it was just sent
                return 0
            waiting = [n for n, i in enumerate(engine.items) if i.get("started") is None]
            at = next((n for n in waiting if (planning.hard_time(engine.items[n]) or 0) >= planning.samples(block["start"])), len(engine.items))
            engine.items = self._put(engine.items, at, items, block["end"])
            engine.fed = block["start"]
            engine._changed()
        log.info("%s is in the playlist with %s items", block["title"], len(items))
        return len(items)

    def over(self, key: str, now: float) -> bool:
        try:
            return self._block(key)["end"] <= now
        except Problem:
            return True

    def _tell(self):
        """Which show is on now, and which one is next."""
        engine, now = self.engine, self.engine.clock.now()
        day = datetime.fromtimestamp(now).date()
        blocks = [b for n in (-1, 0, 1) for b in self._blocks(day + timedelta(days=n))]
        with engine.lock:
            slots = {i["slot"] for i in engine.items if i.get("slot")}
            playing = [i for i in engine.items if i.get("started") is not None and not i.get("cut")]
            fed = engine.fed
        slot = playing[-1].get("slot") if playing else None     # a show that takes longer is still that show
        current = next((b for b in blocks if b["key"] == slot), None) or max((b for b in blocks if b["start"] <= now < b["end"]), key=lambda b: (b["own"], b["start"]), default=None)     # one that somebody made goes before the programme of Clara
        after = next((b for b in blocks if b["start"] >= max(now, current["start"] + 1 if current else 0)), None)

        def shown(b):
            planned = self._planned(b)
            loaded = b["key"] in slots or b["start"] > now and b["start"] <= fed
            return {**{k: b[k] for k in ("key", "title", "start", "end", "from", "to")}, "loaded": loaded,
                    "full": bool(planned and planned["items"]) or b["start"] > now and bool(engine.conf["templates"].get(b["title"]))}
        about = {"now": current and shown(current), "next": after and shown(after), "early": EARLY,
                 "slots": {b["key"]: {k: b[k] for k in ("title", "from", "to")} for b in blocks if b["key"] in slots}}
        if about != self.about:
            self.about = about
            engine.on_change()
