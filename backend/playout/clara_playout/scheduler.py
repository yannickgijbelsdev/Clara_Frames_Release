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

EARLY = 2 * 3600        # seconds before its start that a show goes to the playlist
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
        return {**block, "items": items, "fed": block["start"] <= self.engine.fed}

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
    def feed(self):
        """Shows that start soon go to the playlist. The first item of a show starts exactly on time."""
        now = self.engine.clock.now()
        day = datetime.fromtimestamp(now).date()
        for block in self._blocks(day) + self._blocks(day + timedelta(days=1)):
            if block["start"] > now + EARLY or block["start"] <= self.engine.fed or block["start"] < now - 1:
                continue
            planned = self._planned(block)
            if not planned:
                if not self.engine.conf["templates"].get(block["title"]) or not self._fill(block):
                    continue    # nothing was planned here
                planned = self._planned(block)
            items = []
            for i in planned["items"]:
                try:
                    items.append(self.engine._new(self.library.get(i["media"]), linked=i["linked"], hard=i.get("hard")))
                except Problem:
                    self.engine.event("file", f"{block['title']}: a file is gone", "Skipped")
            if not items:
                continue
            items[0].update(hard=block["start"], show=block["title"])
            with self.engine.lock:
                self.engine.items += items
                self.engine.fed = block["start"]
                self.engine._changed()
            log.info("%s is in the playlist with %s items", block["title"], len(items))
