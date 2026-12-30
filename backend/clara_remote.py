"""Clara Studio in the browser of another computer.

The program in the studio tells what it does, only while somebody looks, and asks which commands there are. The browser asks
what is new and gives commands. It is all in memory. The program itself decides what somebody may do: this server only says
who it is."""
import asyncio
import secrets
import time

SILENT = 25             # seconds without a question before a program counts as off
WATCHED = 15            # seconds after the last question that somebody still looks
WAIT = 8
MAX_STATE = 6 * 2**20
MAX_COMMANDS = 50


class Away(Exception):
    pass


class Desk:
    """One edition of Clara Studio."""
    def __init__(self):
        self.parts, self.number, self.now, self.got = {}, time.time_ns() // 10**6, 0, 0
        self.version, self.seen, self.looked = "", float("-inf"), float("-inf")
        self.commands, self.answers = [], {}
        self.news, self.work = asyncio.Event(), asyncio.Event()

    @property
    def here(self) -> bool:
        return time.monotonic() - self.seen < SILENT

    @property
    def watched(self) -> bool:
        return time.monotonic() - self.looked < WATCHED

    async def _wait(self, name: str, seconds: float):
        try:
            await asyncio.wait_for(getattr(self, name).wait(), max(0.0, seconds))
        except asyncio.TimeoutError:
            pass

    def _tell(self, name: str):
        getattr(self, name).set()
        setattr(self, name, asyncio.Event())

    # -- the program
    def tell(self, version: str, now: float, parts: dict, answers: list):
        self.version, self.seen = version, time.monotonic()
        for a in answers:
            waiting = self.answers.pop(a["id"], None)
            if waiting and not waiting.done():
                waiting.set_result({"ok": a["ok"], "result": a.get("result"), "error": a.get("error")})
        if parts:
            self.parts.update(parts)
            self.number += 1
            self.now, self.got = now, time.monotonic()
            self._tell("news")

    async def orders(self, knows: bool, seconds: float) -> dict:
        """`knows`: the program knows already that somebody looks."""
        end = time.monotonic() + min(WAIT, seconds)
        while not self.commands and self.watched == knows and time.monotonic() < end:
            await self._wait("work", min(2, end - time.monotonic()))
        commands, self.commands = self.commands, []
        self.seen = time.monotonic()
        return {"watched": self.watched, "commands": commands}

    # -- the browser
    async def look(self, have: int, seconds: float) -> dict:
        if not self.here:
            raise Away()
        if not self.watched:        # what is here is old
            self.parts = {}
            have = self.number
            self.looked = time.monotonic()
            self._tell("work")
        end = time.monotonic() + min(WAIT, seconds)
        while True:
            self.looked = time.monotonic()
            if self.parts and self.number != have:
                return {"number": self.number, "version": self.version, "now": self.now + time.monotonic() - self.got, "parts": self.parts}
            if not self.here:
                raise Away()
            if time.monotonic() >= end:
                return {"number": have}
            await self._wait("news", min(2, end - time.monotonic()))

    async def order(self, who: dict, cmd: str, args: dict, seconds: float = 15) -> dict:
        if not self.here or len(self.commands) >= MAX_COMMANDS:
            raise Away()
        id, waiting = secrets.token_hex(8), asyncio.get_running_loop().create_future()
        self.answers[id] = waiting
        self.commands.append({"id": id, "who": who, "cmd": cmd, "args": args})
        self._tell("work")
        try:
            return await asyncio.wait_for(waiting, seconds)
        except asyncio.TimeoutError:
            return {"ok": False, "error": "Clara Studio does not answer. Look in the playlist if it was done"}
        finally:
            self.answers.pop(id, None)


DESKS = {}


def desk(id: str) -> Desk:
    return DESKS.setdefault(id, Desk())
