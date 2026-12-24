"""Shows: a drawn flow that runs cameras, overlays, the player, screens and sound by itself.

A show has blocks with lines between them. A run follows the lines: it has one or more paths, and
every path is at one block. This file knows the rules and nothing about the database; server.py gives
`step` an `io` that carries out the blocks. All times are in milliseconds.
"""
import uuid
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

MAX_BLOCKS, MAX_LINES = 300, 1000
ANSWER_WITHIN = 8000    # how long a Studio gets to answer
CATCH_UP = 120_000      # a start on the clock that was missed by less than this still counts
MAX_LOG = 40

_ID = r"^[\w-]{1,64}$"
_CLOCK = r"^([01]\d|2[0-3]):[0-5]\d$"


class Problem(Exception):
    """Why a block can't do its work. The show goes on without it."""


class Block(BaseModel):
    """One block. Which fields count depends on `type` and `do`."""
    id: str = Field(pattern=_ID)
    type: Literal["start", "camera", "overlay", "player", "screens", "flow", "sound", "broadcast", "wait", "check"]
    x: float = Field(0, ge=-1e6, le=1e6)
    y: float = Field(0, ge=-1e6, le=1e6)
    name: str = Field("", max_length=100)
    do: Literal["", "hand", "times", "every", "data",            # start
                "cut", "follow", "black",                        # camera
                "show", "hide", "back",                          # overlay, player, screens
                "play", "stop",                                  # flow
                "on", "off", "volume",                           # sound, broadcast
                "seconds", "time", "quiet", "talking"] = ""      # wait, check (also hand and data)
    # start, wait and check: the clock
    times: List[str] = Field([], max_length=200)
    minutes: int = Field(15, ge=1, le=1440)
    begin: str = Field("", pattern=r"^$|" + _CLOCK)
    end: str = Field("", pattern=r"^$|" + _CLOCK)
    days: List[int] = Field([], max_length=7)  # 0 = Sunday
    # start, wait and check: a field of a source
    source_id: str = Field("", max_length=64)
    field: str = Field("", max_length=200)
    match: Literal["change", "equals", "contains"] = "change"
    value: str = Field("", max_length=500)
    # camera, sound and broadcast: an input or output of the Studio, or of the vMix next to it
    computer: str = Field("", max_length=200)
    target: str = Field("", max_length=200)
    target_name: str = Field("", max_length=200)
    vmix: bool = False
    fade: bool = False
    volume: int = Field(100, ge=0, le=100)
    # overlay and player
    kind: Literal["overlay", "now_playing", "video", "image"] = "overlay"
    scene_id: str = Field("", max_length=64)
    ref: str = Field("", max_length=64)
    url: str = Field("", max_length=2000)
    texts: Dict[str, str] = {}  # text element -> what it says this time
    fit: Literal["cover", "contain"] = "contain"
    sound: bool = False
    over_talk: bool = False     # also while somebody speaks
    # screens
    wall_id: str = Field("", max_length=64)
    screen_id: str = Field("", max_length=64)  # empty: all screens together
    # flow
    flow_id: str = Field("", max_length=64)
    # how long it stays (0: until something else changes it), and whether the show waits for that
    seconds: float = Field(0, ge=0, le=86400)
    go_on: bool = False


class Line(BaseModel):
    from_: str = Field(alias="from", pattern=_ID)
    port: Literal["out", "yes", "no"] = "out"
    to: str = Field(pattern=_ID)


STUDIO_TYPES = ("camera", "sound", "broadcast")
SHOWS_SOMETHING = ("overlay", "player")


def uses_studio(show: dict) -> bool:
    return any(b["type"] in STUDIO_TYPES for b in show.get("blocks") or [])


def clean_lines(blocks: List[dict], lines: List[dict]) -> List[dict]:
    """Only lines between blocks that exist, each once, and none into a start."""
    types, seen, out = {b["id"]: b["type"] for b in blocks}, set(), []
    for line in lines:
        a, port, b = line["from"], line["port"], line["to"]
        ports = ("yes", "no") if types.get(a) == "check" else ("out",)
        if a in types and types.get(b, "start") != "start" and port in ports and (a, port, b) not in seen:
            seen.add((a, port, b))
            out.append({"from": a, "port": port, "to": b})
    return out


def reach(show: dict) -> Dict[str, set]:
    """For every block: the blocks that a path can still come to from there."""
    after: Dict[str, list] = {b["id"]: [] for b in show["blocks"]}
    for line in show["lines"]:
        after[line["from"]].append(line["to"])
    out = {}
    for start in after:
        found, todo = set(), list(after[start])
        while todo:
            block = todo.pop()
            if block not in found:
                found.add(block)
                todo += after[block]
        out[start] = found
    return out


def takes_time(block: dict, flow_seconds: Dict[str, Optional[float]]) -> bool:
    kind, do = block["type"], block["do"]
    if kind == "wait":
        return do != "quiet" and (do != "seconds" or block["seconds"] >= 0.5)
    if kind == "flow":
        return do == "play" and not block["go_on"] and (flow_seconds.get(block["flow_id"]) or 0) >= 0.5
    return kind in (*SHOWS_SOMETHING, "screens") and do == "show" and not block["go_on"] and block["seconds"] >= 0.5


def endless(show: dict, flow_seconds: Dict[str, Optional[float]]) -> List[str]:
    """Blocks in a loop that never takes any time. Such a show would cut and flash without end."""
    quick = [b for b in show["blocks"] if not takes_time(b, flow_seconds)]
    ids = {b["id"] for b in quick}
    found = reach({"blocks": quick, "lines": [x for x in show["lines"] if x["from"] in ids and x["to"] in ids]})
    return [i for i in found if i in found[i]]


# ---- What starts it ----

def clock_minute(text: str) -> int:
    hours, minutes = text.split(":")
    return int(hours) * 60 + int(minutes)


def between(minute: int, begin: str, end: str) -> bool:
    a, b = clock_minute(begin) if begin else 0, clock_minute(end) if end else 1439
    return a <= minute <= b if a <= b else minute >= a or minute <= b


def clock_due(block: dict, zone: str, since: int, now: int) -> Optional[int]:
    """The last moment after `since` at which the clock starts this block, or None."""
    at = now // 60_000 * 60_000
    while at > max(since, now - CATCH_UP):
        local = datetime.fromtimestamp(at / 1000, ZoneInfo(zone))
        minute = local.hour * 60 + local.minute
        if not block["days"] or local.isoweekday() % 7 in block["days"]:
            if block["do"] == "times" and any(clock_minute(t) == minute for t in block["times"]):
                return at
            if block["do"] == "every" and minute % block["minutes"] == 0 and between(minute, block["begin"], block["end"]):
                return at
        at -= 60_000
    return None


def next_clock(text: str, zone: str, now: int) -> int:
    """When the clock says this for the next time."""
    at, want = now // 60_000 * 60_000 + 60_000, clock_minute(text)
    for _ in range(2 * 1440):
        local = datetime.fromtimestamp(at / 1000, ZoneInfo(zone))
        if local.hour * 60 + local.minute == want:
            return at
        at += 60_000
    return at


def _plain(value: Any) -> str:
    return str("" if value is None else value).strip()


def data_is(block: dict, value: Any) -> bool:
    has, want = _plain(value).lower(), block["value"].strip().lower()
    if block["match"] == "change":  # as a question: is there anything in it
        return bool(has)
    return bool(want) and (has == want if block["match"] == "equals" else want in has)


def data_fires(block: dict, before: Any, value: Any) -> bool:
    """The same rule as dataFires in frontend/src/lib/flow.js. `before` None: the first look."""
    if before is None or _plain(before) == _plain(value):
        return False
    return data_is(block, value) and (block["match"] == "change" or not data_is(block, before))


# ---- How a flow with overlays counts ----

def flow_seconds(flow: Optional[dict]) -> Optional[float]:
    """How long one run of a flow takes, or None when it goes on until somebody stops it. The same as
    flowSeconds in frontend/src/lib/flow.js."""
    if not flow or not flow.get("pancarte_ids"):
        return 0
    if (flow.get("after") or flow.get("repeat") or ("once" if flow.get("loop") is False else "loop")) == "loop":
        return None

    def part(name, usual):
        p = flow.get(name) or {}
        if not (p.get("url") or p.get("pancarteId")):
            return 0
        return max(0.2, float(p["seconds"] if p.get("seconds") is not None else usual))
    count, durations = len(flow["pancarte_ids"]), flow.get("durations") or []
    each = [durations[i] if i < len(durations) and durations[i] else None for i in range(count)]
    interval = flow["interval"] if flow.get("interval") is not None else 5
    rounds, change = flow.get("rounds") or 1, part("transition", 1)
    return (part("intro", 3) + part("outro", 3) + rounds * sum(max(0.2, d if d and d > 0 else interval) for d in each)
            + (rounds * count - 1) * change)


# ---- The run ----

def new_run(show: dict, now: int, rehearsal: bool = False) -> dict:
    """The blocks go along, so changes in the drawing never touch a show that is running."""
    return {"id": uuid.uuid4().hex, "started_at": now, "rehearsal": rehearsal, "paths": [], "log": [],
            "blocks": show["blocks"], "lines": show["lines"], "zone": show["zone"]}


def begin(run: dict, start_id: str, now: int) -> bool:
    """A path from this start, unless one is still going."""
    if any(p["root"] == start_id for p in run["paths"]):
        return False
    run["paths"].append(_path(start_id, start_id, now))
    return True


def _path(root: str, block_id: str, now: int) -> dict:
    return {"id": uuid.uuid4().hex[:12], "root": root, "block": block_id, "state": "new", "since": now}


def note(run: dict, now: int, block: dict, error: str = ""):
    run["log"] = [*run["log"], {"at": now, "block": block["id"], "error": error}][-MAX_LOG:]


def go(run: dict, path_id: str = "") -> bool:
    """Somebody pressed Next: this path (or every path) stops waiting."""
    found = [p for p in run["paths"] if not path_id or p["id"] == path_id]
    for p in found:
        p["go"] = True
    return bool(found)


async def step(run: dict, now: int, io):
    """Moves every path as far as it can go at this moment."""
    blocks = {b["id"]: b for b in run["blocks"]}
    can_reach, visited = reach(run), set()
    entries: Dict[str, int] = {}
    for line in run["lines"]:
        entries[line["to"]] = entries.get(line["to"], 0) + 1

    def follow(path, port="out"):
        run["paths"].remove(path)
        for line in run["lines"]:
            if line["from"] == path["block"] and line["port"] == port:
                run["paths"].append(_path(path["root"], line["to"], now))

    async def move(path) -> bool:
        block = blocks[path["block"]]
        if path["state"] == "new":
            path.pop("joins", None)
            here = [p for p in run["paths"] if p["root"] == path["root"] and p["block"] == block["id"] and p["state"] == "new"]
            if entries.get(block["id"], 0) > 1 and not path.get("go"):
                # Lines that come together: wait for the others, so the block does its work once.
                if any(p["root"] == path["root"] and p not in here and block["id"] in can_reach[p["block"]] for p in run["paths"]):
                    path["joins"] = True
                    return False
            if (path["root"], block["id"]) in visited:  # a loop goes round once per step
                return False
            visited.add((path["root"], block["id"]))
            for other in here:
                if other is not path:
                    run["paths"].remove(other)
            path.update(state="ready", since=now)
            path.pop("go", None)
        if path["state"] == "ready":
            path["why"] = "" if path.get("go") else await io.blocked(block)
            if path["why"]:
                return False
            forced = path.pop("go", False)
            path["since"] = now
            try:
                result = await io.perform(block, path, now, forced)
                note(run, now, block)
            except Problem as e:
                note(run, now, block, str(e))
                result = {}
            if "ask" in result:
                path.update(state="asked", ask=result["ask"])
            elif "until" in result or "for" in result:
                path.update(state="wait", until=result.get("until"), wait_for=result.get("for", ""))
            else:
                follow(path, result.get("port", "out"))
            return True
        if path["state"] == "asked":
            answer = await io.answer(path["ask"])
            if answer is None and now - path["since"] < ANSWER_WITHIN:
                return False
            if answer and answer.get("busy"):  # somebody cut by hand just before
                path.update(state="ready", why="cutting")
                return False
            if not answer or answer.get("error"):
                note(run, now, block, answer["error"] if answer else "The Studio did not answer")
            follow(path)
            return True
        if path.get("go"):
            await io.leave(block, path)
        elif path["wait_for"]:
            if not await io.happened(block, path):
                return False
        elif now < path["until"]:
            return False
        follow(path)
        return True

    busy = True
    while busy:
        busy = False
        for path in list(run["paths"]):
            if any(p is path for p in run["paths"]):
                busy = await move(path) or busy

    # Lines that wait for each other would wait forever.
    for root in {p["root"] for p in run["paths"]}:
        mine = [p for p in run["paths"] if p["root"] == root]
        if all(p.get("joins") for p in mine):
            mine[0]["go"] = True
