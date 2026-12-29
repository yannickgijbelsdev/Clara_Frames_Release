"""Pictures and sound on their way from the Studio on one computer to the Studio on another one, wherever that is.

A Studio tells which cameras and microphones it has. Another Studio of the same account asks for one of them, and only
then the first one sends it, in pieces of a fraction of a second. The pieces stay in memory for a few seconds. This
server doesn't look inside them."""
import asyncio
import time
from collections import deque
from dataclasses import dataclass, field

KEEP = 6                    # seconds
MAX_PIECE = 4 * 2**20       # bytes
MAX_FEED = 24 * 2**20
MAX_FEEDS = 40              # for one account
WANTED = 12                 # seconds after the last question that somebody still wants it
WAIT = 5                    # seconds that a question waits for something new


class TooMany(Exception):
    pass


@dataclass
class Piece:
    number: int
    start: bool             # a receiver can begin here
    data: bytes
    at: float


@dataclass
class Feed:
    pieces: deque = field(default_factory=deque)
    # Goes up all the time, also after a restart of this server, so a receiver never waits for a number that was already there.
    number: int = field(default_factory=lambda: time.time_ns() // 10**6)
    asked_at: float = float("-inf")
    error: str = ""
    error_at: float = float("-inf")
    news: asyncio.Event = field(default_factory=asyncio.Event)

    @property
    def wanted(self) -> bool:
        return time.monotonic() - self.asked_at < WANTED

    def _tell(self):
        self.news.set()
        self.news = asyncio.Event()

    def add(self, data: bytes, start: bool):
        now = time.monotonic()
        self.number += 1
        self.pieces.append(Piece(self.number, start, data, now))
        self.error = ""
        size = sum(len(p.data) for p in self.pieces)
        while len(self.pieces) > 1 and (now - self.pieces[0].at > KEEP or size > MAX_FEED):
            size -= len(self.pieces.popleft().data)
        self._tell()

    def fail(self, error: str):
        self.error, self.error_at = error, time.monotonic()
        self._tell()

    def after(self, number: int) -> list:
        """What came after piece `number`. Whoever is new, or too far behind, begins at the newest place to begin."""
        fresh = [p for p in self.pieces if time.monotonic() - p.at < KEEP]
        if fresh and number >= fresh[0].number - 1:
            return [p for p in fresh if p.number > number]
        begin = next((i for i in range(len(fresh) - 1, -1, -1) if fresh[i].start), None)
        return [] if begin is None else fresh[begin:]


class Feeds:
    def __init__(self):
        self._feeds = {}    # (account, customer, computer, source) -> Feed

    def _clean(self):
        now = time.monotonic()
        for key, feed in list(self._feeds.items()):
            if not feed.wanted and now - max(feed.asked_at, feed.pieces[-1].at if feed.pieces else 0) > 60:
                del self._feeds[key]

    def wanted(self, *place) -> list:
        """The sources of the computer at `place` (account, customer, computer) that somebody wants now."""
        return [key[3] for key, feed in list(self._feeds.items()) if key[:3] == place and feed.wanted]

    def add(self, key: tuple, data: bytes, start: bool, error: str) -> bool:
        """Returns if it still has a use to send this."""
        feed = self._feeds.get(key)
        if not feed or not feed.wanted:
            return False
        if error:
            feed.fail(error)
        elif data:
            feed.add(data, start)
        return True

    async def ask(self, key: tuple, number: int) -> tuple:
        """The pieces after `number`, and what went wrong at the other side."""
        feed = self._feeds.get(key)
        if not feed:
            self._clean()
            if sum(k[0] == key[0] for k in self._feeds) >= MAX_FEEDS:
                raise TooMany
            feed = self._feeds[key] = Feed()
        end = time.monotonic() + WAIT
        while True:
            feed.asked_at = time.monotonic()
            found = feed.after(number)
            if found:
                return found, ""
            if feed.error and feed.asked_at - feed.error_at < WANTED:
                return [], feed.error
            news, left = feed.news, end - time.monotonic()
            if left <= 0:
                return [], ""
            try:
                await asyncio.wait_for(news.wait(), left)
            except asyncio.TimeoutError:
                pass


FEEDS = Feeds()
