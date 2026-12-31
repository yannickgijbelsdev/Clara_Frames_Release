"""What plays when. From the playlist to pieces of sound with an exact start, end and volume.

All times are samples since 1970 of the programme as a listener should hear it. Only calculations here: the same
playlist always gives the same plan, so after a restart everything goes on at the right place."""
import math
from bisect import bisect_right
from dataclasses import dataclass, field

import numpy as np

from .clock import RATE

FOREVER = 10 * 24 * 3600 * RATE
FADE = 2.0          # seconds, when something has to make room
CUT = 0.01          # seconds, so a cut does not click
SHORTEST = 10.0     # seconds. A song that would play shorter before a hard start is skipped
MISSED = 1.5        # seconds after which a hard start is over
MODES = ("auto", "assist", "manual")


def samples(seconds: float) -> int:
    return round(seconds * RATE)


@dataclass(frozen=True)
class Voice:
    """One piece of sound. `env`: times and volumes, with straight lines between them."""
    key: str
    media: str
    start: int
    end: int
    offset: int             # sample in the file that sounds at `start`
    env: tuple
    loop: int = 0           # samples after which the file starts again at `offset`
    role: str = "item"
    letter: str = ""        # of its player
    block: tuple = None     # of a commercial: (which block, sample at which that block began)

    def gain(self, first: int, count: int):
        times, gains = zip(*self.env)
        if first >= times[-1]:
            return gains[-1]
        if first + count <= times[0] or (len(set(gains)) == 1):
            return gains[0]
        i = bisect_right(times, first)
        if i and i < len(times) and first + count <= times[i] and gains[i - 1] == gains[i]:
            return gains[i]
        base = times[0]     # small numbers, so nothing is lost
        return np.interp(np.arange(first - base, first - base + count), [t - base for t in times], gains)


@dataclass
class Plan:
    voices: tuple = ()
    rows: dict = field(default_factory=dict)    # item id -> what the playlist shows
    joins: tuple = ()       # times where an item starts by itself: a stream can catch up there
    action: tuple = None    # (number, time): the last thing somebody did by hand
    ends: int = None        # when the sound stops, if it does
    lives: tuple = ()       # the sources of Clara Frames Studio: (key, source, start, end)

    def at(self, first: int, count: int) -> list:
        return [v for v in self.voices if v.start < first + count and v.end > first]


def db(value: float) -> float:
    return 10 ** (value / 20)


def length(item) -> float:
    return max(0.05, item["cue_out"] - item["cue_in"])


def linked(item, mode="auto") -> bool:
    """Does the next item start by itself after this one? In Live only where somebody linked them; commercials stay together anyway."""
    return bool(item["linked"] if mode == "auto" else mode == "assist" and item.get("live_link"))


def hard_time(item, mode="auto"):
    """The time at which this item must start, whatever is playing."""
    if mode == "manual":
        return None
    if item.get("ends") is not None:
        return samples(item["ends"]) - samples(length(item))
    return samples(item["hard"]) if item.get("hard") is not None else None


def _value(env, t):
    if t <= env[0][0]:
        return env[0][1]
    for (a, x), (b, y) in zip(env, env[1:]):
        if t <= b:
            return y if b == a else x + (y - x) * (t - a) / (b - a)
    return env[-1][1]


def _times(one, two):
    """Two lines of volumes multiplied. The points are close enough together that straight lines will do."""
    points = sorted({t for t, _ in one} | {t for t, _ in two})
    return tuple((t, _value(one, t) * _value(two, t)) for t in points)


def bends(points, longest: float) -> list:
    """The volume that somebody drew for an item: (seconds after cue_in, volume), far enough apart not to click."""
    found = []
    for t, v in sorted(((float(t), float(v)) for t, v in points), key=lambda p: p[0]):
        if not (math.isfinite(t) and math.isfinite(v)):
            raise ValueError("not a number")
        t = max(min(max(t, 0.0), longest), found[-1][0] + CUT if found else 0.0)
        found.append([round(t, 3), round(min(1.0, max(0.0, v)), 4)])
    return found


class _Row:
    def __init__(self, item, at, mode="auto"):
        self.item, self.at, self.linked = item, at, linked(item, mode)
        self.offset = item.get("offset") or 0.0     # seconds after cue_in, for something that was paused
        self.end = at + (FOREVER if item["kind"] in ("emergency", "live") else samples(length(item) - self.offset))
        # As loud as the file itself, unless somebody bent the line in the mix editor.
        self.env = tuple((at + samples(t - self.offset), v) for t, v in item.get("bend") or ()) or ((at, 1.0),)
        self.note = ""
        self.skipped = False

    def next_at(self):
        """Where the next item may start by itself."""
        i = self.item
        return self.at + samples(min(max(i["next"], i["cue_in"] + self.offset + 0.05), i["cue_out"]) - i["cue_in"] - self.offset)

    def stop(self, start, end):
        if end < self.end:
            start = max(start, self.at)
            self.env = _times(self.env, ((start, 1.0), (max(end, start + 1), 0.0)))
            self.end = end


def _join(prev: _Row, item: dict) -> int:
    """Where `item` starts after `prev`."""
    mix = item.get("mix") or {}
    if mix.get("overlap") is not None:
        # Never before the item before it, and never so early that this one is over first.
        back = min(samples(mix["overlap"]), prev.end - prev.at, samples(length(item)))
        return prev.end - back
    intro = item.get("intro") or 0
    if prev.item["kind"] == "voice" and item["kind"] == "song" and intro >= 3:
        return max(prev.at + samples(0.5), prev.end - samples(intro - 0.3))     # the voice ends where the singing starts
    return prev.next_at()


def make(items: list, now: int, mode: str = "auto", fills: dict = None, action: tuple = None) -> Plan:
    """items: from the one that plays now. fills: per kind the media that fill a gap, as (id, cue_in, seconds, gain)."""
    fills = fills or {}
    rows, voices, joins = [], [], []
    free = now      # where the next one would start if nobody waits: only for what the playlist shows
    known = True    # does the sound go on by itself until here?
    last_hard = 0
    for at, item in enumerate(items):
        started, hard = item.get("started"), hard_time(item, mode)
        prev = next((r for r in reversed(rows) if not r.skipped), None)
        note = ""
        block = bool(prev and item.get("ad") and prev.item.get("ad") == item["ad"])     # commercials of one block are never split
        block = block or bool(prev and item.get("dog") and prev.item.get("dog"))      # the watchdog goes on in every mode
        before = "ads" if prev and prev.item.get("ad") else "news" if prev and prev.item.get("news") and item.get("show") else ""
        after = bool(hard is not None and started is None and (item.get("show") or item.get("news")) and before and prev.known
                     and (prev.at <= hard or prev.note.startswith("after")) and hard < prev.end and mode != "manual")
        if after:       # a show or the news does not cut off the commercials, nor a show the news: it starts right after them
            note, hard = f"after {before}", None
        if hard is not None and started is None and (hard < now - samples(MISSED) or hard <= last_hard):
            note, hard = "missed", None
        if started is not None:
            start, known = started, True
            on_time = hard_time(item, mode)
            if prev and on_time is not None and abs(started - on_time) < samples(0.1):     # what made room for it does not come back
                _make_room(rows, item, started, voices, fills, True, now)
        elif hard is not None:
            last_hard = start = hard
            joins.append(hard)
            if prev:
                _make_room(rows, item, hard, voices, fills, known, now)
            known = True
        elif prev is None:
            start, known = free, False
        elif item.get("paused"):
            start, known = max(free, now), False
        elif known and (block or after or prev.linked) and prev.item["kind"] not in ("emergency", "live"):
            start = _join(prev, item)
            joins.append(start)
        else:
            start, known = max(now, prev.end if prev.item["kind"] not in ("emergency", "live") else now), False
        row = _Row(item, start, mode)
        row.note, row.known = note, known
        row.hard = hard is not None
        if item.get("cut"):
            row.stop(item["cut"]["at"], item["cut"]["at"] + samples(item["cut"]["fade"]))
        rows.append(row)
        if known and prev and not item.get("cut"):
            _blend(rows, prev, row)
        free = row.end if item["kind"] not in ("emergency", "live") else row.at
    began = {}
    for row in rows:
        if row.known and not row.skipped and row.item.get("media") and row.end > row.at:
            if ad := row.item.get("ad"):        # what played before is no longer in the playlist
                began.setdefault(ad, row.item.get("ad_began") or row.at)
            voices.append(_voice(row, (ad, began[ad]) if ad else None))
    shown = {r.item["id"]: {"at": r.at / RATE, "end": min(r.end, r.at + FOREVER) / RATE, "sure": r.known, "note": r.note, "hard": r.hard,
                            "short": round(max(0.0, length(r.item) - r.offset - (r.end - r.at) / RATE), 1) if r.known and not r.skipped else 0}
             for r in rows}
    voices.sort(key=lambda v: v.start)
    going = [r for r in rows if r.known and not r.skipped]
    lives = tuple((r.item["id"], r.item["source"], r.at, r.end) for r in going if r.item.get("source"))
    return Plan(tuple(voices), shown, tuple(sorted(joins)), action, max((r.end for r in going), default=None), lives)


def _voice(row: _Row, block: tuple = None) -> Voice:
    i = row.item
    level = db(i.get("gain") or 0)
    loop = samples(length(i)) if i["kind"] == "emergency" or i.get("loop") else 0
    return Voice(i["id"], i["media"], row.at, row.end, samples(i["cue_in"] + row.offset), tuple((t, g * level) for t, g in row.env), loop,
                 "emergency" if i["kind"] == "emergency" else "item", i.get("letter") or "", block)


def _blend(rows, prev: _Row, row: _Row):
    """Nothing changes the volume by itself: what lies over an intro or an outro sounds as loud as it is."""
    if row.at >= prev.end or row.item.get("mix") or prev.item.get("mix"):
        return
    # Never three on top of each other when Clara Studio chose the mix: what was before that is gone when this one starts.
    for r in rows[:-2]:
        if not r.skipped and r is not prev and r.end > row.at + samples(0.5) and r.item.get("cut") is None:
            r.stop(row.at, row.at + samples(0.5))


def _make_room(rows, item, hard, voices, fills, known, now):
    """Everything before a hard start ends in time, and a gap is filled."""
    cut = item.get("over") == "cut"
    for i, r in enumerate(rows):
        if r.skipped or r.end <= hard:
            continue
        started = r.item.get("started") is not None
        plays = (hard - r.at) / RATE
        if not started and (plays <= 0.5 or (r.item["kind"] == "song" and plays < SHORTEST and plays < length(r.item) - r.offset - 1)):
            r.skipped, r.note = True, "skipped"
        elif r.known:
            out = samples(CUT if cut else min(FADE, max(CUT, plays / 2)))
            r.stop(hard - out, hard)
            r.note = r.note or "short"
    left = [r for r in rows if not r.skipped]
    if not left:
        return
    last = left[-1]
    # Something that lost its follower sounds on to its own end.
    gap = hard - last.end
    if not known or not last.known or not last.linked or gap < samples(0.5):
        return
    kind = "jingle" if item.get("gap") == "jingle" else "music"
    found = (fills.get(kind) or fills.get("music") or fills.get("jingle") or [None])[0]
    if kind == "jingle":
        # The longest one that fits, so it is not cut off.
        fitting = [f for f in fills.get("jingle", []) if f[2] <= gap / RATE + 0.3]
        found = max(fitting, key=lambda f: f[2]) if fitting else found
    if not found or hard <= now:
        return
    media, cue_in, seconds, gain = found
    start = max(last.next_at() if last.item.get("cut") is None else last.end, last.at)
    start = min(start, last.end)
    level = db(gain)
    out = samples(CUT if cut else min(FADE, gap / RATE / 2))
    env = ((start, level), (hard - out, level), (hard, 0.0))
    voices.append(Voice(f"fill-{item['id']}", media, start, hard, samples(cue_in), env, samples(seconds), "fill", item.get("letter") or ""))
    last.note = last.note or "filled"
