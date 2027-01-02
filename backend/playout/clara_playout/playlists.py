"""Whole playlists that are kept under a name, to use them again on another day.

Not the template of a show in the scheduler: that one says which kind of music comes, this one is the playlist itself. Times are
kept as the clock on the wall, and the days after the first one, so a playlist of New Year's Eve fits every other evening."""
import copy
import json
import threading
import time
import uuid
from datetime import date, datetime

from . import plan as planning
from .config import Problem
from .scheduler import _at, _day

MOST = 50               # playlists
LONGEST = 1000          # items in one
HOURS = 48              # of the history in one
PAUSE = 20 * 60         # seconds without anything from the playlist: there one broadcast ends and the next one begins
OWN = "template/"       # a block of commercials that came from here, and not from the planning
KEPT = ("linked", "live_link", "over", "gap", "mix", "bend", "part", "show", "source", "ad")
FILE = ("title", "artist", "kind")
TIMES = ("hard", "ends")


def about(item: dict) -> dict:
    """What somebody made of this item in the playlist, besides which file it is."""
    return {k: copy.deepcopy(item[k]) for k in (*KEPT, *TIMES) if item.get(k) is not None}


def _wall(at: float, first: date) -> list:
    """(days after the first day, seconds of that day) on the clock on the wall."""
    d = datetime.fromtimestamp(at)
    return [(d.date() - first).days, d.hour * 3600 + d.minute * 60 + d.second + round(at % 1, 3)]


def _moment(wall, first: date) -> float:
    days, seconds = wall
    return _at(date.fromordinal(first.toordinal() + days), int(seconds)) + seconds % 1


class Playlists:
    def __init__(self, engine):
        self.engine, self.library = engine, engine.library
        self._lock = threading.Lock()

    # -- what there is
    def playlists(self) -> list:
        found = []
        for p in self.library.playlists():
            there = self.library.states({i["media"] for i in p["items"] if i.get("media")})
            timed = [i[k] for i in p["items"] for k in TIMES if i.get(k)]
            found.append({"id": p["id"], "name": p["name"], "made": p["made"], "count": len(p["items"]), "seconds": p["seconds"], "timed": len(timed), "first": min(timed, default=None),
                          "ads": len({i["ad"] for i in p["items"] if i.get("ad")}), "gone": [i["title"] for i in p["items"] if i.get("media") and i["media"] not in there][:20]})
        return found

    def _find(self, id: str) -> dict:
        found = next((p for p in self.library.playlists() if p["id"] == id), None)
        if not found:
            raise Problem("This template no longer exists")
        return found

    # -- to keep one
    def save_playlist(self, name: str, first: float = None, last: float = None, replace: bool = False) -> dict:
        """The playlist as it is now, or with `first` and `last` what was played between those moments."""
        name = str(name).strip()[:80]
        if not name:
            raise Problem("Give the template a name")
        if first is None:
            with self.engine.lock:
                chosen = [i for i in self.engine.items if not i.get("dog") and i["kind"] not in ("emergency", "news")]
                items = [{**{k: i.get(k) for k in ("media", *FILE)}, **about(i), "seconds": round(planning.length(i), 2)} for i in chosen]
                starts = [r["at"] for i in chosen if (r := self.engine.plan.rows.get(i["id"]))]
            began = min(starts, default=self.engine.clock.now())
        else:
            items = self._played(float(first), float(last))
            began = items[0]["at"] if items else 0
        if not items:
            raise Problem("There is nothing in the playlist to keep" if first is None else "Nothing was played between these times")
        if len(items) > LONGEST:
            raise Problem(f"This is too long. A template has at most {LONGEST} items")
        timed = [i[k] for i in items for k in TIMES if i.get(k)]
        day = datetime.fromtimestamp(min(timed, default=began)).date()
        for i in items:
            i.pop("at", None)
            for k in TIMES:
                if i.get(k):
                    i[k] = _wall(i[k], day)
        with self._lock:
            have = self.library.playlists()
            old = next((p for p in have if p["name"].casefold() == name.casefold()), None)
            if old and not replace:
                raise Problem(f"There is a template with the name {old['name']} already")
            if not old and len(have) >= MOST:
                raise Problem(f"There are {MOST} templates already. Remove one first")
            id = old["id"] if old else uuid.uuid4().hex[:8]
            self.library.save_playlist({"id": id, "name": name, "made": time.time(), "seconds": round(sum(i["seconds"] for i in items)), "items": items})
        return {"id": id, "count": len(items)}

    def rename_playlist(self, id: str, name: str):
        name = str(name).strip()[:80]
        if not name:
            raise Problem("Give the template a name")
        with self._lock:
            found = self._find(id)
            if any(p["name"].casefold() == name.casefold() and p["id"] != id for p in self.library.playlists()):
                raise Problem(f"There is a template with the name {name} already")
            self.library.save_playlist({**found, "name": name})

    def remove_playlist(self, id: str):
        self.library.remove_playlist(id)

    # -- what was played
    def played_playlist(self, first: float = None, last: float = None) -> dict:
        """What a template of these hours would have in it. Without times: the last broadcast."""
        if first is None:
            rows = self.library.log(time.time() - 400 * 86400, time.time() + 86400, newest=LONGEST)
            if not rows:
                return {"first": None, "last": None, "items": []}
            at = len(rows) - 1
            while at and rows[at]["at"] - (rows[at - 1]["at"] + rows[at - 1]["seconds"]) < PAUSE and rows[-1]["at"] - rows[at - 1]["at"] < HOURS * 1800:
                at -= 1
            first, last = rows[at]["at"], rows[-1]["at"] + rows[-1]["seconds"]
        items = self._played(float(first), float(last))
        there = self.library.states({i["media"] for i in items if i.get("media")})
        return {"first": first, "last": last, "items": [{**{k: i[k] for k in (*FILE, "at", "seconds", "linked")}, "hard": bool(i.get("hard")), "ends": bool(i.get("ends")), "ad": bool(i.get("ad")),
                                                         "there": not i.get("media") or i["media"] in there} for i in items]}

    def _played(self, first: float, last: float) -> list:
        """The playlist again, from the history. Before 1.13.0 that only knew what was heard and exactly when: the rest follows from those times."""
        if last <= first:
            raise Problem("The end has to be after the start")
        if last - first > HOURS * 3600:
            raise Problem(f"Choose at most {HOURS} hours")
        rows = self.library.log(first, last)
        found = []
        for n, r in enumerate(rows):
            more = json.loads(r["more"]) if r["more"] else None
            item = {"media": r["media"], **{k: r[k] for k in FILE}, "at": r["at"], "seconds": round(r["seconds"], 2), **(more or {"linked": True})}
            if more is None:
                after, end = rows[n + 1] if n + 1 < len(rows) else None, r["at"] + r["seconds"]
                if after and after["at"] - end > 1:      # it was quiet, so the next one did not start by itself
                    item["linked"] = False
                own = self._own(rows[n - 1], r) if n else None     # how much longer both were heard than Clara Studio does by itself
                if own is not None and abs(own[0]) < 0.0005:
                    pass        # it started by itself, right where it always does
                elif abs(r["at"] - round(r["at"])) < 0.0002:       # exactly on a second of the clock: that only happens with a start time
                    item["hard"] = float(round(r["at"]))
                elif abs(end - round(end / 60) * 60) < 0.0002:
                    item["ends"] = float(round(end))
                elif own is not None and abs(own[0]) > 0.05:
                    item["mix"] = {"overlap": round(own[1], 3)}
            found.append(item)
        self._blocks(found, rows)
        return found

    def _blocks(self, items, rows):
        """Commercials that were played after each other are one block again, with the sounds around them."""
        sounds = {m: part for part, m in self.engine.conf["ads"]["sounds"].items() if m}
        old = [r["more"] == "" and (r["kind"] == "commercial" or r["media"] in sounds) for r in rows]
        n = 0
        while n < len(items):
            end = n
            while end < len(items) and old[end] and (end == n or items[end]["at"] - items[end - 1]["at"] - items[end - 1]["seconds"] < 1):
                end += 1
            if any(i["kind"] == "commercial" for i in items[n:end]):
                for i in items[n:end]:
                    i.update(ad=f"old{n}", part="spot" if i["kind"] == "commercial" else sounds[i["media"]])
                for i, part in ((items[n], "in"), (items[end - 1], "out")):     # the same sound can be for both
                    if i["part"] != "spot":
                        i["part"] = part
            n = max(end, n + 1)

    def _own(self, before, row):
        """(how much longer both were heard than by itself, how long), for something that started while the one before it was heard to its end."""
        try:
            one, two = (self.library.get(r["media"]) for r in (before, row))
        except Problem:
            return None
        over = before["at"] + before["seconds"] - row["at"]
        if not -0.001 <= over <= 60 or abs(before["seconds"] - planning.length(one)) > 0.05:      # that one was stopped earlier
            return None
        alone = planning._Row({**one, "linked": True}, 0)
        return over - (alone.end - planning._join(alone, two)) / planning.RATE, max(0.0, over)

    # -- to the playlist
    def use_playlist(self, id: str, day: str = None, times: bool = True, ads: bool = True, replace: bool = False) -> dict:
        """day: on which its start times are. replace: instead of what waits in the playlist, and Undo brings that back."""
        engine, found = self.engine, self._find(id)
        first = _day(day) if day else datetime.fromtimestamp(engine.clock.now()).date()
        items, gone, blocks = [], [], {}
        for i in found["items"]:
            if i.get("ad") and not ads:
                continue
            kept = {k: copy.deepcopy(i[k]) for k in KEPT if i.get(k) is not None}
            if kept.get("ad"):
                kept["ad"] = blocks.setdefault(kept["ad"], f"{OWN}{uuid.uuid4().hex[:8]}")
            for k in TIMES:
                if i.get(k) and times:
                    kept[k] = _moment(i[k], first)
            if not i.get("media"):
                items.append({"id": uuid.uuid4().hex[:10], "media": None, "title": i["title"], "artist": "", "kind": "live", "cue_in": 0.0, "cue_out": 60.0, "next": 60.0, "intro": 0, "gain": 0, "linked": False, **kept})
                continue
            try:
                row = self.library.get(i["media"])
                if row["state"] == "error":
                    raise Problem(row["error"])
            except Problem:
                gone.append(i["title"])
                continue
            items.append(engine._new(row, **kept))
        if not items:
            raise Problem("None of these files are in the database any more")
        timed = [planning.hard_time(i) / planning.RATE for i in items if planning.hard_time(i) is not None]
        now = engine.clock.now()
        if timed and min(timed) < now:
            raise Problem("Some start times are already over on this day. Choose another day, or switch the start times off")
        if timed and max(timed) > now + 400 * 86400:
            raise Problem("This day is too far away")
        with engine.lock:
            if replace:
                waiting = [i for i in engine.items if i.get("started") is None]
                playing = {i.get("ad") for i in engine.items if i.get("started") is not None and i.get("ad")}
                waiting = [i for i in waiting if i.get("ad") not in playing]       # a block that is on air goes on
                if waiting:
                    engine.removed.append([(i, None) for i in waiting])
                engine.items = [i for i in engine.items if i not in waiting]
            # What waits with a later start time stays behind it.
            at = next((n for n, i in enumerate(engine.items) if timed and i.get("started") is None and (planning.hard_time(i) or 0) > min(timed) * planning.RATE), len(engine.items))
            while 0 < at < len(engine.items) and engine.items[at].get("ad") and engine.items[at]["ad"] == engine.items[at - 1].get("ad"):
                at -= 1
            engine.items[at:at] = items
            engine._changed()
        return {"items": len(items), "gone": gone}
