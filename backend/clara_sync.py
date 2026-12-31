"""Two (or more) Clara Studios at different places that keep the same playlist and the same music.

One of them leads: it plans, and what it knows goes to the others. The others play along from their own disk. This server
passes that on and says who leads. Everything it passes on is encrypted with a key that only the Clara Studios have, so
it doesn't know what is in it. The rooms are in memory: after a restart the places tell everything again."""
import asyncio
import secrets
import time
from dataclasses import dataclass, field

SILENT = 10                 # seconds without news before another place may lead or take over a stream
GONE = 7 * 86400            # a place that was not heard for this long is no longer shown
MAX_PLACES = 6
MAX_DOC = 8 * 2**20
MAX_DOCS = 8
MAX_MAIL = 2 * 2**20
MAX_LETTERS = 200
WAIT = 8                    # seconds that a question waits for something new


class Refused(Exception):
    pass


@dataclass
class Place:
    name: str = ""
    version: str = ""
    first: bool = False             # the main location: it leads when nobody does
    ready: bool = False             # it has what it needs to lead
    watch: bool = False             # only monitors and records: it never leads
    sending: list = field(default_factory=list)     # streams that leave from here now
    seen: float = float("-inf")
    mail: list = field(default_factory=list)
    size: int = 0

    @property
    def here(self) -> bool:
        return time.monotonic() - self.seen < SILENT


class Room:
    def __init__(self):
        self.boot = secrets.token_hex(8)    # another one after a restart of this server
        self.since = time.monotonic()
        self.places = {}
        self.leader = None
        self.docs = {}              # name -> (number, data)
        self.number = 0
        self.news = asyncio.Event()

    def _tell(self):
        self.news.set()
        self.news = asyncio.Event()

    def _lead(self, id: str, leads: bool, take: bool):
        """Who leads. It stays the same as long as that place is heard, also when the main location is back."""
        me, leader = self.places[id], self.places.get(self.leader)
        if self.leader == id or (leader and leader.here and not take):
            return
        waited = time.monotonic() - self.since > SILENT      # after a restart everybody first gets the time to say who led
        if take or leads or (me.first and me.ready and (leader or waited or not any(p.here for i, p in self.places.items() if i != id))) or (waited and me.ready):
            self.leader = id
            self.docs = {}          # from another leader
            self._tell()

    def tell(self, id: str, name="", version="", first=False, ready=False, leads=False, take=False, sending=(), docs=None, mail=(), watch=False):
        """What a place says."""
        now = time.monotonic()
        if id not in self.places:
            for old in [i for i, p in self.places.items() if now - p.seen > GONE]:
                del self.places[old]
            if len(self.places) >= MAX_PLACES:
                raise Refused(f"Not more than {MAX_PLACES} locations can work together")
            self.places[id] = Place()
        me = self.places[id]
        if watch:       # whatever it says
            first = ready = leads = take = False
        new = (name, version, first, list(sending)) != (me.name, me.version, me.first, me.sending) or not me.here
        me.name, me.version, me.first, me.ready, me.sending, me.seen, me.watch = name, version, first, ready, list(sending), now, watch
        self._lead(id, leads, take)
        if docs and self.leader == id:
            for key, data in docs.items():
                if len(data) > MAX_DOC or (key not in self.docs and len(self.docs) >= MAX_DOCS):
                    raise Refused("This is too large")
                self.number += 1
                self.docs[key] = (self.number, data)
            new = True
        for letter in mail:
            to = self.places.get(self.leader if letter["to"] == "leader" else letter["to"])
            size = len(letter["data"])
            if to and to is not me and to.here and len(to.mail) < MAX_LETTERS and to.size + size <= MAX_MAIL:
                to.mail.append({"from": id, "data": letter["data"]})
                to.size += size
                new = True
        if new:
            self._tell()

    def answer(self, id: str, have: int, boot: str, known: str) -> dict:
        """What this place does not know yet. `have`: the last number that it has. `known`: who led, as far as it knew."""
        me = self.places[id]
        fresh = {} if self.leader == id else {k: (n, d) for k, (n, d) in self.docs.items() if n > have or boot != self.boot}
        mail, me.mail, me.size = me.mail, [], 0
        return {"boot": self.boot, "leader": self.leader, "number": self.number, "docs": fresh, "mail": mail, "new": bool(fresh or mail or known != self.leader),
                "places": [{"id": i, "name": p.name, "version": p.version, "first": p.first, "sending": p.sending, "here": p.here, "watch": p.watch,
                            "ago": round(time.monotonic() - p.seen, 1)} for i, p in self.places.items()]}

    async def wait(self, id: str, have: int, boot: str, known: str, seconds: float) -> dict:
        end = time.monotonic() + min(WAIT, max(0, seconds))
        while True:
            news, answer = self.news, self.answer(id, have, boot, known)
            left = end - time.monotonic()
            if answer["new"] or left <= 0:
                return answer
            try:
                await asyncio.wait_for(news.wait(), left)
            except asyncio.TimeoutError:
                return self.answer(id, have, boot, known)

    def leave(self, id: str):
        self.places.pop(id, None)
        if self.leader == id:
            self.leader = None
        self._tell()


class Rooms:
    def __init__(self):
        self._rooms = {}

    def of(self, group: str) -> Room:
        return self._rooms.setdefault(group, Room())

    def close(self, group: str):
        self._rooms.pop(group, None)


ROOMS = Rooms()
