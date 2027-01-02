"""Commercials: which spots are on air when, as one block with a sound before, between and after them."""
import logging
import time
import uuid
from datetime import date, datetime, timedelta

from . import config, plan as planning
from .config import Problem
from .playlists import OWN
from .scheduler import AHEAD, EARLY, _at, _day

log = logging.getLogger("playout")

SOUNDS = ("in", "between", "out")
LAST_CHANCE = 60    # seconds before its time that a block goes in, also when the playlist does not reach it


def _hour(value) -> int:
    value = int(value)
    if not 0 <= value <= 23:
        raise Problem("Choose an hour from 0 to 23")
    return value


def _days(days) -> list:
    days = sorted({int(d) for d in days or [] if 0 <= int(d) <= 6})
    if not days:
        raise Problem("Choose at least one day")
    return days


class Ads:
    def __init__(self, engine):
        self.engine, self.library = engine, engine.library

    @property
    def conf(self) -> dict:
        return self.engine.conf["ads"]

    def _save(self):
        config.save(self.engine.conf)
        self.refresh()
        self.engine.on_change()

    # -- settings
    def save_ad_sounds(self, **sounds):
        for name, media in sounds.items():
            if name in SOUNDS:
                self.conf["sounds"][name] = self.library.get(media)["id"] if media else ""
        self._save()

    def save_ad_video(self, asset: dict = None, loop: bool = True, under: bool = False):
        """An asset of Clara Frames that is seen from the first until the last sound of every block. Without one: what belongs to each commercial."""
        old = self.conf.get("video") or {}
        self.conf["video"] = {**{k: str(asset[k])[:2000] for k in ("id", "kind", "name", "url")}, "loop": bool(loop) and asset["kind"] == "video", "under": bool(under),
                              "clip": old.get("clip", "") if old.get("id") == asset["id"] and old.get("url") == asset["url"] else ""} if asset else None
        self._save()

    def save_ad_time(self, first: int, minute: int, days: list, last: int = None, exact: bool = True, id: str = None):
        """A block at one time, or every hour from `first` to `last`."""
        first, minute = _hour(first), int(minute)
        last = first if last is None else _hour(last)
        if not 0 <= minute <= 59 or last < first:
            raise Problem("Write a time like 19:58")
        row = {"id": id or uuid.uuid4().hex[:8], "first": first, "last": last, "minute": minute, "days": _days(days), "exact": bool(exact)}
        self._put("times", row)
        return row["id"]

    def save_ad_spot(self, media: str, first: str, last: str, days: list, per_day: int = 0, hours: list = None, id: str = None):
        """One commercial in a period. per_day 0: in every block."""
        if self.library.get(media)["kind"] != "commercial":
            raise Problem("Choose a commercial")
        since, until = _day(first), _day(last)
        if until < since:
            raise Problem("The last day has to be after the first day")
        begin, end = (_hour(h) for h in hours or (0, 23))
        if end < begin:
            raise Problem("The last hour has to be after the first hour")
        row = {"id": id or uuid.uuid4().hex[:8], "media": media, "first": str(since), "last": str(until), "days": _days(days),
               "hours": [begin, end], "per_day": min(99, max(0, int(per_day)))}
        self._put("spots", row)
        return row["id"]

    def _put(self, kind, row):
        rows = self.conf[kind]
        at = next((n for n, r in enumerate(rows) if r["id"] == row["id"]), None)
        if at is None:
            rows.append(row)
        else:
            rows[at] = row
        self._save()

    def remove_ad_time(self, id: str):
        self.conf["times"] = [t for t in self.conf["times"] if t["id"] != id]
        self._save()

    def remove_ad_spot(self, id: str):
        self.conf["spots"] = [s for s in self.conf["spots"] if s["id"] != id]
        self._save()

    def forget(self, media: str):
        """A file that is removed from the database."""
        self.conf["spots"] = [s for s in self.conf["spots"] if s["media"] != media]
        for name in SOUNDS:
            if self.conf["sounds"][name] == media:
                self.conf["sounds"][name] = ""

    # -- what is in a block
    def _times(self, day: date) -> list:
        found = {}
        for t in self.conf["times"]:
            if day.weekday() in t["days"]:
                for hour in range(t["first"], t["last"] + 1):
                    # Two rules for the same time are one block.
                    found.setdefault(hour * 60 + t["minute"], {"key": f"ads/{day}/{hour:02}{t['minute']:02}", "rule": t["id"], "hour": hour,
                                                               "start": _at(day, hour * 3600 + t["minute"] * 60), "exact": t["exact"]})
        return [found[m] for m in sorted(found)]

    def _blocks(self, day: date) -> list:
        blocks = self._times(day)
        for b in blocks:
            b["spots"] = []
        for n, s in enumerate(self.conf["spots"]):
            if not s["first"] <= str(day) <= s["last"] or day.weekday() not in s["days"]:
                continue
            ok = [b for b in blocks if s["hours"][0] <= b["hour"] <= s["hours"][1]]
            if s["per_day"] and s["per_day"] < len(ok):    # spread over the day, every spot at other times
                step = len(ok) / s["per_day"]
                ok = [ok[(int((k + 0.5) * step) + n) % len(ok)] for k in range(s["per_day"])]
            for b in ok:
                b["spots"].append(s["media"])
        saved = {p["key"]: p for p in self.library.planned(_at(day, 0), _at(day + timedelta(days=1), 0)) if p["key"].startswith("ads/")}
        for n, b in enumerate(blocks):
            turn = n % len(b["spots"]) if b["spots"] else 0     # not always the same one first
            b["spots"] = b["spots"][turn:] + b["spots"][:turn]
            b["own"] = b["key"] in saved
            if b["own"]:
                b["spots"] = [i["media"] for i in saved[b["key"]]["items"]]
        return blocks

    def _row(self, media):
        try:
            row = self.library.get(media) if media else None
        except Problem:
            return None
        return row if row and row["state"] != "error" else None

    def _items(self, block) -> list:
        """(part, row of the database). Without spots there is no block, so no sound before and after nothing."""
        sound = {name: self._row(self.conf["sounds"][name]) for name in SOUNDS}
        items = []
        for row in filter(None, (self._row(m) for m in block["spots"])):
            if items and sound["between"]:
                items.append(("between", sound["between"]))
            items.append(("spot", row))
        if items:
            items = [*([("in", sound["in"])] if sound["in"] else []), *items, *([("out", sound["out"])] if sound["out"] else [])]
        return items

    def _find(self, key: str) -> dict:
        try:
            day = _day(key.split("/")[1])
        except IndexError:
            raise Problem("This block no longer exists") from None
        found = next((b for b in self._blocks(day) if b["key"] == key), None)
        if not found:
            raise Problem("This block no longer exists")
        return found

    def ads(self, day: str = None) -> list:
        """The blocks of one day, for the page."""
        found = []
        for b in self._blocks(_day(day) if day else date.today()):
            items = self._items(b)
            seconds = sum(r["next"] - r["cue_in"] for _, r in items[:-1]) + (items[-1][1]["cue_out"] - items[-1][1]["cue_in"] if items else 0)
            found.append({**b, "seconds": round(seconds, 1), "over": b["start"] < self.engine.clock.now(), "fed": b["key"] in self.engine.ads_fed,
                          "items": [{"part": part, "media": r["id"], "title": r["title"], "artist": r["artist"], "seconds": round(r["cue_out"] - r["cue_in"], 1)}
                                    for part, r in items]})
        return found

    def ad_spots(self) -> list:
        found = []
        for s in self.conf["spots"]:
            row = self._row(s["media"])
            since = _at(_day(s["first"]), 0)
            found.append({**s, "title": row["title"] if row else "File is gone", "artist": row["artist"] if row else "",
                          "seconds": round(row["cue_out"] - row["cue_in"], 1) if row else 0, "played": self.library.times_played(s["media"], since)})
        return found

    def save_ad_block(self, key: str, spots: list = None):
        """Other spots, or another order, in one block. Without spots it follows the planning again."""
        if key.startswith(OWN):     # from a template: only what is in the playlist
            with self.engine.lock:
                left = list(spots or [])
                for i in [i for i in self.engine.items if i.get("ad") == key and i.get("part") == "spot" and i.get("started") is None]:
                    if i["media"] in left:
                        left.remove(i["media"])
                    else:
                        self.engine.items.remove(i)
                self.engine._changed()
            return
        block = self._find(key)
        if spots is None:
            self.library.remove_planned(key)
        else:
            for m in spots[:60]:
                self.library.get(m)
            self.library.save_planned(key, block["start"], {"items": [{"media": m} for m in spots[:60]], "seconds": 0})
        self.refresh()
        self.engine.on_change()

    # -- to the playlist
    def _new(self, block) -> list:
        made = [self.engine._new(row, ad=block["key"], part=part) for part, row in self._items(block)]
        if made and block["exact"]:
            made[0]["hard"] = block["start"]
        elif made:
            made[0]["near"] = block["start"]
        return made

    def _place(self, items, start, exact):
        """Before which of these items a block goes. None: the playlist does not reach that time yet."""
        now = self.engine._edge()
        made = planning.make(items, now, self.engine.conf["mode"], {}, None)
        ends = [made.rows[i["id"]]["at"] for i in items] + [made.ends / planning.RATE if made.ends else 0]
        free = [n for n in range(len(items) + 1) if (n == len(items) or items[n].get("started") is None)
                and not (0 < n < len(items) and items[n].get("ad") and items[n].get("ad") == items[n - 1].get("ad"))]
        if exact:
            return next((n for n in free if ends[n] >= start - 0.01), len(items))
        # Between two songs, as near to its time as possible, but not just before something that would cut it off.
        free = [n for n in free if n and (n == len(items) or items[n].get("show") or planning.hard_time(items[n]) is None)]
        if not free or ends[-1] < start - 30:
            return None
        return min(free, key=lambda n: abs(ends[n] - start))

    def feed(self):
        engine, now = self.engine, self.engine.clock.now()
        engine.ads_fed = {k: t for k, t in engine.ads_fed.items() if t > now - 86400}
        day = datetime.fromtimestamp(now).date()
        until = min(now + AHEAD, max(now + EARLY, engine.scheduler.until() - 1))      # those of the next show come with that show
        for block in self._blocks(day) + self._blocks(day + timedelta(days=1)):
            if not now - 1 < block["start"] <= until or block["key"] in engine.ads_fed:
                continue
            with engine.lock:
                made = self._new(block)
                if not made:
                    continue
                at = self._place(engine.items, block["start"], block["exact"])
                if at is None:
                    if block["start"] > now + LAST_CHANCE:
                        continue
                    at = len(engine.items)
                    made[0]["hard"] = made[0].pop("near")
                engine.items[at:at] = made
                engine.ads_fed[block["key"]] = block["start"]
                engine._changed()
            log.info("The commercials of %s are in the playlist", datetime.fromtimestamp(block["start"]).strftime("%H:%M"))
        self._follow(now)

    def _follow(self, now):
        """A block between two songs stays near its time when the playlist changes."""
        engine = self.engine
        with engine.lock:
            for first in [i for i in engine.items if i.get("near") and i.get("started") is None]:
                if first["near"] < now + LAST_CHANCE:
                    continue
                block = [i for i in engine.items if i.get("ad") == first["ad"]]
                rest = [i for i in engine.items if i.get("ad") != first["ad"]]
                at = self._place(rest, first["near"], False)
                if at is not None and engine.items.index(first) != at:
                    engine.items = rest[:at] + block + rest[at:]
                    engine._changed()

    def refresh(self):
        """The planning changed: also for a block that is already in the playlist, but not on air yet."""
        engine = self.engine
        with engine.lock:
            for key in {i["ad"] for i in engine.items if i.get("ad") and not i["ad"].startswith(OWN)}:
                old = [i for i in engine.items if i.get("ad") == key]
                if any(i.get("started") is not None or i.get("paused") for i in old):
                    continue
                try:
                    new = self._new(self._find(key))
                except Problem:
                    new = []
                if [i["media"] for i in new] == [i["media"] for i in old]:
                    continue
                if new:
                    for name in ("hard", "near"):
                        new[0].pop(name, None)
                        if old[0].get(name):
                            new[0][name] = old[0][name]
                at = engine.items.index(old[0])
                engine.items = [i for i in engine.items if i.get("ad") != key]
                engine.items[at:at] = new
                engine._changed()
