"""The heart of Clara Studio: the playlist, the players, the carts and the watchdog."""
import base64
import copy
import json
import logging
import math
import os
import threading
import time
import uuid
from collections import deque
from pathlib import Path

from clara_studio import processing

from . import config, folders, plan as planning
from .accounts import Accounts
from .assets import Assets, read
from .clock import RATE, Clock
from .config import Problem
from .console import Console
from .editions import Editions
from .icecast import SHOUTCAST, STREAMS
from .icecast import target as icecast_target
from .library import Library
from .listen import Monitor, address
from .plan import Voice, samples
from .routing import Routing
from .sources import Sources, clean
from .sound import SILENCE, VIDEO
from .playlists import Playlists, about
from .remote import Remote
from .sync import Sync
from .updates import Updates
from .watch import Watch

log = logging.getLogger("playout")

TICK = 0.02
LETTERS = "ABCD"
USES = {"music": "Music", "jingles": "Jingles", "commercials": "Commercials", "news": "News"}     # what a player can play
WARM = 15 * 60          # seconds ahead that sound is put in memory
WARM_ITEMS = 6
LAST = ("song", "jingle", "video", "voice")     # what the page shows as the last one that was played
BACK = 10               # seconds that a guarded source has to be heard again before Clara Studio gives way
SHORT = 5               # seconds before a hard start for which the watchdog no longer starts
NEAR = 0.05             # an item is fixed this long before it starts
FROM_MEDIA = ("title", "artist", "kind", "cue_in", "cue_out", "next", "intro", "gain", "trim")


class Engine:
    def __init__(self, library: Library = None, clock: Clock = None, outputs=None):
        self.conf = config.load()
        self.library = library or Library()
        self.clock = clock or Clock()
        self.lock = threading.RLock()
        saved = config.read(config.home() / "state.json", {})
        self.items = saved.get("items", [])
        self.follows = saved.get("follows", False)  # the last item had an arrow, so sound should go on
        self.emergency = saved.get("emergency")
        self.over = saved.get("over")       # took over from the source that is guarded: {since, started, name}
        self._idle, self._taking = None, False
        self.events = deque(saved.get("events", []), maxlen=100)
        self.count = saved.get("count", 0)
        self._warned = self._vain = False
        self._dogs, self._dog_at, self._dog_of = deque(), 0, None    # what the watchdog plays next, from its template
        self.last, self.played = next(iter(library.history(1, kinds=LAST)), None), 0       # what was heard last, and how often something was added to the history
        self.quiet_since = None     # clock, when sound disappeared that should be there
        self.plan = planning.Plan()
        self._past = deque([(0, self.plan)], maxlen=400)     # (from when, plan): what was on air, for measuring
        self.title = ""
        self.carts_now = ()
        self.outputs = {}
        self.headphones = None
        self.fed = saved.get("fed", 0)      # until when shows of the scheduler are in the playlist
        self.ads_fed = saved.get("ads_fed", {})     # blocks of commercials that went to the playlist -> their time
        self.routing = Routing(self)
        self.sources = Sources(self)
        self.monitor = Monitor(self)
        self.assets = Assets(self)
        self.scheduler = self.planner = self.news = self.kept = None
        self.editions = Editions(self)
        self.watch = Watch(self)
        self.updates = Updates(self)
        self.sync = Sync(self)
        self.accounts, self.remote, self.console = Accounts(self), Remote(self), Console(self)
        self._saving = threading.Lock()
        self._letter = "D"          # the player that got the last item
        self._action = None
        self._dirty = self._unsaved = True
        self._saver, self._hurry = threading.Event(), threading.Event()
        self._stop = threading.Event()
        self.beat = time.monotonic()
        self.started_at = time.time()
        self.removed = deque(maxlen=50)
        self.on_change = lambda: None
        self.ears = []              # who plays the sound in a browser: f(headphones?, clock, samples)
        self.library.on_change = self._library_changed
        self.library.on_ready = lambda: self.on_change()
        if outputs is not None:
            self.conf["outputs"] = outputs
            self.routing.build()

    # -- life
    def start(self):
        from .ads import Ads
        from .news import News
        from .scheduler import Scheduler
        self.clock.start()
        self.library.start()
        self.editions.start()
        self.updates.start()
        self.scheduler, self.planner, self.news, self.kept = Scheduler(self), Ads(self), News(self), Playlists(self)
        why, playing = os.environ.pop("CLARA_PLAYOUT_AGAIN", ""), any(i.get("started") for i in self.items)
        if why or playing:
            self.event("crash", "Clara Studio started again", ". ".join(x for x in (why, "It went on where the programme should be" if playing else "") if x))
        self._warm()
        end = time.monotonic() + 10     # what plays now has to be ready before the first sound
        while time.monotonic() < end and not all(self.library.ready(i["media"]) for i in self.items if i.get("started") and i.get("media")):
            if any(self._state(i) in ("error", "gone") for i in self.items if i.get("started")):
                break
            time.sleep(0.02)
        self._replan()
        self.routing.build()
        self.routing.start()
        self.sources.start()
        for spec in self.conf["outputs"]:
            if spec["kind"] != "video" or self.conf["video"]:
                self._open(spec)
        self._headphones()
        self.news.start()
        self.sync.start()
        self.accounts.start()
        self.remote.start()
        self.console.start()
        self.monitor.start()
        self.assets.start()
        for target in (self._loop, self._save_loop, self._slow_loop):
            threading.Thread(target=target, name=target.__name__, daemon=True).start()

    def stop(self):
        self._stop.set()
        self._saver.set()
        for o in [*self.outputs.values(), *([self.headphones] if self.headphones else [])]:
            o._stop.set()
        for o in list(self.outputs.values()):
            o.stop()
        self.monitor.stop()
        self.assets.stop()
        self.routing.stop()
        self.sources.stop()
        self.sync.stop()
        self.accounts.stop()
        self.remote.stop()
        self.console.stop()
        self.library.stop()
        self.editions.stop()
        self.updates.stop()
        self.clock.stop()
        self._save()

    def alive(self) -> bool:
        return not self.stands_still()

    def stands_still(self) -> str:
        """Which part did nothing for too long, or nothing."""
        now = time.monotonic()
        return "the playlist" if now - self.beat >= 4 else next((f"output {o.spec['name']}" for o in list(self.outputs.values()) if o.state != "stopped" and now - o.beat >= 15), "")

    # -- outputs
    def _open(self, spec):
        from .outputs import Output
        self.routing.build()
        from .video import VideoOutput
        with self.lock:     # a page can already ask for one while the engine still opens them
            output = self.outputs.get(spec["id"])
            if output and output.state != "stopped":
                return output
            output = self.outputs[spec["id"]] = (VideoOutput if spec["kind"] == "video" else Output)(self, spec)
            if spec.get("on", True):
                output.start()
        return output

    @property
    def main(self):
        """The output that buttons react to at once: the first sound card, or else the first stream."""
        running = [o for o in list(self.outputs.values()) if o.head and o.head.next]
        running.sort(key=lambda o: (not self.routing.plays(o.spec["id"]), bool(o.spec.get("feed")), config.OUTPUT_KINDS.index(o.spec["kind"])))
        return running[0] if running else None

    def _edge(self) -> int:
        """The first sample of the programme that the main output did not make yet. Without a sound card that is a stream:
        its lead does not count here, else a player starts that much later after a press on Play."""
        main = self.main
        head = main and main.head
        at = head and (head.next if main.spec["kind"] == "soundcard" else head.made)
        return at or self.clock.samples() + samples(0.25)

    def device_for(self, output) -> str:
        return self.conf["watchdog"]["backup"] if output.on_backup else output.spec.get("device", "")

    def output_failed(self, output):
        dog = self.conf["watchdog"]
        if output.spec["kind"] == "soundcard" and output is not self.headphones and dog["on"]["device"] and dog["backup"] \
                and output.spec.get("device") != dog["backup"] and not output.on_backup:
            output.on_backup = True
            self.event("device", f"{output.spec['name']}: the sound card is gone", "The backup sound card plays")
        self.on_change()

    def on_input(self):
        self.on_change()

    def output_works(self, _output):
        self.on_change()

    def on_test_sound(self, *_args):
        """For the tests: a sound card that does nothing."""

    def on_test_picture(self, *_args):
        """For the tests: a screen that does nothing."""

    def _headphones(self):
        from .outputs import Headphones
        with self.lock:
            old, self.headphones = self.headphones, None
        if old:
            old.stop()
        with self.lock:
            if self.conf["headphones"] and not self.headphones:
                self.headphones = Headphones(self, "" if self.conf["headphones"] == "default" else self.conf["headphones"])
                self.headphones.start()

    # -- the loops
    def _loop(self):
        while not self._stop.wait(TICK):
            try:
                with self.lock:
                    self._tick()
                self.beat = time.monotonic()
            except Exception:  # noqa: BLE001 - the plan that is there keeps playing
                log.exception("The playlist has a problem")
                self._stop.wait(0.5)

    def _slow_loop(self):
        fed = 0
        while not self._stop.wait(0.05):
            self._hurry.wait(1)     # something new in the playlist is loaded at once
            self._hurry.clear()
            try:
                self._warm()
                if self.scheduler and not self.sync.following and time.monotonic() - fed > 0.9:
                    fed = time.monotonic()
                    self.scheduler.feed()
                    self.planner.feed()
                    self._forget_past()
            except Exception:  # noqa: BLE001
                log.exception("Preparing failed")

    def _save_loop(self):
        while not self._stop.is_set():
            self._saver.wait(1)
            self._saver.clear()
            if self._unsaved:
                try:
                    self._save()
                except OSError as e:
                    log.warning("The playlist is not saved: %s", e)

    def _save(self):
        with self._saving:      # one at a time, so that an older playlist never replaces a newer one
            self._write_state()

    def _write_state(self):
        with self.lock:
            self._unsaved = False
            state = copy.deepcopy({"items": self.items, "follows": self.follows, "emergency": self.emergency, "over": self.over,
                                   "events": list(self.events), "count": self.count, "fed": self.fed, "ads_fed": self.ads_fed})
        config.write(config.home() / "state.json", state)

    def _changed(self):
        self._dirty = self._unsaved = True
        self._saver.set()
        self._hurry.set()
        self.sync.wake()
        self.on_change()

    def _library_changed(self):
        with self.lock:
            for item in self.items:     # a better title or start point, unless it already plays
                if item.get("media") and not item.get("started") and not item.get("paused"):
                    try:
                        row = self.library.get(item["media"])
                    except Problem:
                        continue
                    if row["seconds"]:
                        new = {k: row[k] for k in FROM_MEDIA if k != "kind"}
                        if any(item.get(k) != v for k, v in new.items()):
                            item.update(new)
                            self._dirty = self._unsaved = True
        self.on_change()

    def _state(self, item) -> str:
        """Can it play? ok, new, error or gone."""
        if not item.get("media"):
            return "ok"
        if self.library.ready(item["media"]):
            return "ok"
        try:
            return self.library.get(item["media"])["state"]
        except Problem:
            return "gone"

    def _tick(self):
        now, edge = self.clock.samples(), self._edge()
        for item in list(self.items):
            row = self.plan.rows.get(item["id"])
            if item.get("started") is not None or not row or not row["sure"] or row["note"] == "skipped" or samples(row["at"]) > edge + samples(NEAR):
                continue
            if self._state(item) in ("error", "gone") and self.conf["watchdog"]["on"]["file"] and not self.sync.following:
                self.event("file", f"{item['title']} could not play", "Skipped")
                self._drop(item)
                return
            self._begin(item, samples(row["at"]))
        self._follow_template(edge)
        for item in list(self.items):
            row = self.plan.rows.get(item["id"])
            if item.get("started") is not None and row and samples(row["end"]) <= now:
                self._finish(item, row)
        self.routing.live = not self.sync.following and any(i["kind"] == "live" and i.get("started") is not None and not i.get("cut") for i in self.items)
        self._guard()
        self._watch(now, edge)
        if self._dirty or time.monotonic() - getattr(self, "_planned", 0) > 1:
            self._replan()

    def _begin(self, item, at: int):
        """This item is on air from now on. Items before it that did not play are over."""
        i = self.items.index(item)
        for old in [x for x in self.items[:i] if x.get("started") is None]:
            self.items.remove(old)
            if old.get("media") and not old.get("dog"):
                self.library.was_played(old, self.clock.now(), 0, "skipped")
        for other in self.items:        # what is seen over a whole block of commercials goes on from here
            if item.get("ad") and other.get("ad") == item["ad"]:
                other.setdefault("ad_began", at)
        item["started"] = at
        item.pop("paused", None)
        self.quiet_since, self._warned = None, False
        self.title = " - ".join(x for x in (item["artist"], item["title"]) if x) if item["kind"] in ("song", "video") else ""
        if item.get("dog"):
            if not self.emergency:
                self.emergency = {"since": at / RATE, "started": at / RATE, "letter": None, "title": "", "test": False, "empty": True}
                self.event("silence", "Nothing was left to play", "The template of the watchdog started")
        elif item["kind"] != "emergency" and self.emergency:
            self.emergency = None
        self._changed()

    def _finish(self, item, row):
        self.items.remove(item)
        self.follows = planning.linked(item, self.mode) and item["kind"] != "emergency" and self._nothing_left()
        if item.get("media"):
            self._heard(item, item["started"] / RATE, row["end"] - item["started"] / RATE,
                        "emergency" if item["kind"] == "emergency" or item.get("dog") else item.get("why", ""), about(item))
        elif item["kind"] == "live":        # only for a template of what was played
            self.library.was_played(item, item["started"] / RATE, row["end"] - item["started"] / RATE, "", about(item))
        self._changed()

    def _heard(self, item, at: float, seconds: float, note: str, more: dict = None):
        self.library.was_played(item, at, seconds, note, more)
        self.played += 1
        if item["kind"] in LAST and seconds > 0:
            self.last = {"at": at, "media": item["media"], "title": item["title"], "artist": item["artist"], "kind": item["kind"], "seconds": seconds, "there": True}

    def _drop(self, item):
        """Something that cannot play makes room for the next one."""
        i = self.items.index(item)
        started = item.get("started")
        self.items.remove(item)
        if started is not None and i < len(self.items) and self.items[i].get("started") is None and (not self.emergency or item.get("dog")):
            self._begin(self.items[i], self._edge() + samples(0.02))
            self._act()
        self._changed()

    def _replan(self):
        self._dirty, self._planned = False, time.monotonic()
        self._letters()
        new = planning.make(self.items, self._edge(), self.mode, self._fills(), self._action)
        old = self.plan
        if (new.voices, new.joins, new.action) == (old.voices, old.joins, old.action):
            old.rows, old.ends = new.rows, new.ends     # the outputs keep the same plan
        else:
            self.plan = new
            self._past.append((self._edge(), new))

    def past(self, _first: int):
        """Which plan counted at a moment of the last minutes."""
        plans = list(self._past)

        def at(when: int):
            return next((p for since, p in reversed(plans) if since <= when), plans[0][1])
        return at

    def _fills(self) -> dict:
        """What fills a gap before a hard start. The same choice until it was used, so the plan stays the same."""
        if self.sync.following:
            return getattr(self, "_fill", {})       # what the other location chose
        if not any(planning.hard_time(i, self.mode) for i in self.items):
            return {}
        if time.monotonic() - getattr(self, "_filled", -99) > 60 and not any(v.role == "fill" and v.start < self._edge() + samples(60) for v in self.plan.voices):
            self._filled = time.monotonic()
            self._fill = {}
            for name, kind in (("music", "filler"), ("jingle", "jingle")):
                rows = [r for r in self.library.search(kind=kind, limit=30)["rows"] if r["state"] == "ok" and r["id"] not in self.never()]
                rows.sort(key=lambda r: (r["played"] or 0, r["id"]))
                self._fill[name] = [(r["id"], r["cue_in"], r["cue_out"] - r["cue_in"], r["gain"]) for r in rows]
        return getattr(self, "_fill", {})

    def never(self) -> set:
        """Sounds that only belong to commercials or the news, and videos that belong to a sound."""
        news = self.conf["news"]
        return {*self.conf["ads"]["sounds"].values(), *news["sounds"].values(), *(b for p in news["parts"] for b in p["beds"]), *self.library.clips(), self.assets.block().get("clip", "")}

    def _warm(self):
        """Everything that can be needed soon is in memory: the next items, the carts, a filler and the emergency music."""
        self._choose_dogs()
        with self.lock:
            now = self.clock.now()
            soon = [i["media"] for n, i in enumerate(self.items) if i.get("media") and
                    (n < WARM_ITEMS or self.plan.rows.get(i["id"], {}).get("at", now + 1e9) < now + WARM)][:40]
            fills = [v.media for v in self.plan.voices if v.role == "fill" and v.start / RATE < now + WARM]
            carts = [s["media"] for bank in self.conf["carts"] for s in bank["slots"] if s]
            emergency = self._emergency_media()
            dogs = [m for m, _ in self._dogs][:1]
            before = samples(now - 100)
            heard = [v.media for since, p in list(self._past)[-40:] for v in p.at(before, samples(100)) if since > before - samples(3600)]
            heard += [v.media for v in (self.headphones.voices if self.headphones else ())] + [v.media for v in self.carts_now]
        for urgency, group in enumerate((soon[:2], soon[2:], fills + dogs + ([emergency] if emergency else []) + heard, carts)):
            for media in group:
                if self._state({"media": media}) != "gone":
                    self.library.prepare(media, urgency)
        self.library.keep_only({*soon, *fills, *carts, *heard, *dogs, emergency})

    def _players(self, item) -> str:
        """The players that may play this item. A block plays as a whole, with its jingles."""
        players = self.conf["players"]
        use = "news" if item.get("news") else "commercials" if item.get("ad") or item["kind"] == "commercial" else "jingles" if item["kind"] == "jingle" else "music"
        every = LETTERS[:players["count"]]
        return "".join(x for x, uses in zip(every, players["use"]) if use in uses or item["kind"] == "emergency") or every

    def _letters(self):
        """Which player each item is in. The next items for a player keep it until they are done."""
        may = [self._players(i) for i in self.items]
        first, taken = set(), {}
        for n, (item, own) in enumerate(zip(self.items, may)):
            if len(first) == self.conf["players"]["count"]:
                break
            if sum(set(may[x]) <= set(own) for x in first) < len(own):      # there is a free player for it
                first.add(n)
                if item.get("letter") and item["letter"] in own and item["letter"] not in taken:
                    taken[item["letter"]] = n
        used = {}       # player: the last item that it got
        for n, (item, own) in enumerate(zip(self.items, may)):
            if taken.get(item.get("letter")) != n:
                last = LETTERS.index(self._letter)
                turn = [LETTERS[(last + x) % 4] for x in range(1, 5)]
                free = [x for x in turn if x in own and x not in taken] if n in first else []
                item["letter"] = free[0] if free else min((x for x in turn if x in own), key=lambda x: used.get(x, -1))
                if n in first:
                    taken.setdefault(item["letter"], n)
                    self._letter = item["letter"]
            used[item["letter"]] = n

    def set_players(self, count: int = None, use: list = None):
        """How many players the page shows, and what each one plays."""
        with self.lock:
            now = self.conf["players"]
            count = now["count"] if count is None else int(count)
            if count not in (2, 4):
                raise Problem("Choose 2 or 4 players")
            new = [[u for u in USES if u in one] for one in (now["use"] if use is None else use)]
            if len(new) != 4:
                raise Problem("Say for every player what it plays")
            for name, label in USES.items():
                if not any(name in one for one in new[:count]):
                    if use is not None:
                        raise Problem(f"{label} must play on at least one player")
                    for one in new[:count]:     # its player is gone
                        one.append(name)
            self.conf["players"] = {"count": count, "use": [[u for u in USES if u in one] for one in new]}
            config.save(self.conf)
            self._changed()

    def set_video(self, on: bool):
        """Pictures are off until somebody turns them on. What was set stays for the next time."""
        if on and self.sync.watch:
            raise Problem("This computer only monitors and records")
        with self.lock:
            self.conf["video"] = bool(on)
            config.save(self.conf)
        for spec in [o for o in self.conf["outputs"] if o["kind"] == "video"]:
            running = self.outputs.get(spec["id"])
            if on and not running:
                self._open(spec)
            elif running and not on:
                running.stop()
                self.outputs.pop(spec["id"], None)
        self.on_change()

    def show(self, id: str, source: dict = None):
        """What a video output shows now: the programme, or one source as long as somebody wants."""
        output = self._output(id)
        if output.spec["kind"] != "video":
            raise Problem("This output has no picture")
        output.spec["shows"] = clean(source) if source else None
        config.save(self.conf)
        self.on_change()

    def set_warning(self, minutes: int):
        """When commercials and news light up in the playlist. The page draws it."""
        self.conf["warn"] = min(30, max(0, int(minutes)))
        config.save(self.conf)
        self.on_change()

    # -- the watchdog
    def event(self, kind, what, then=""):
        log.info("%s: %s", what, then)
        self.events.appendleft({"at": self.clock.now(), "kind": kind, "what": what, "then": then})
        self._unsaved = True
        self.on_change()

    def _watch(self, now, edge):
        main, dog = self.main, self.conf["watchdog"]
        playing = [i for i in self.items if i.get("started") is not None and not i.get("cut")]
        if not main or self.sync.following or self.emergency and not any(i.get("dog") for i in playing):      # the location that leads decides
            return
        if main.missing and dog["on"]["player"]:
            for item in [i for i in playing if i.get("media") in main.missing]:
                if self._state(item) in ("error", "gone") or edge - item["started"] > samples(1.5):
                    self.event("player", f"{item['title']} stopped by itself", "The next item started" if len(self.items) > 1 else "")
                    self._drop(item)
                    return
        if not playing and not self.over and self._listens():     # that source is on air, see _guard
            self.quiet_since = None
            return
        # Quiet on purpose: somebody paused, or there is no arrow to the next item.
        speaks = lambda i: i["kind"] == "live" and not (i.get("source") or {}).get("sound")  # noqa: E731 - who speaks may be quiet, a stream or a camera with sound not
        expected = bool(playing) and not any(speaks(i) for i in playing) or (self.follows and not playing and self._nothing_left())
        if expected and not playing and self.quiet_since is None:
            self.quiet_since = self.clock.now()
        if not expected:
            self.quiet_since = None
        if expected and dog["on"]["silence" if playing else "empty"]:
            # Quiet before this item started does not count.
            since = max(i["started"] for i in playing) if playing else samples(self.quiet_since)
            quiet = min(main.silent, edge - since) / RATE
            if quiet >= dog["silence"] and not any(self._mute(i) for i in playing):
                self._start_emergency(playing[-1] if playing else None, quiet, empty=not playing)

    # -- guarding a source
    def _listens(self):
        """The input that is guarded."""
        found = self.routing.inputs.get(self.conf["watchdog"]["source"])
        return found if found and found.spec["on"] and not self.sync.following else None

    @property
    def held(self) -> bool:
        """The players wait until the source is silent."""
        return bool(self.conf["watchdog"]["only"] and not self.over and self._listens())

    @property
    def mode(self) -> str:
        return "auto" if self.over else "manual" if self.held else self.conf["mode"]

    def guarded(self, id: str, gain: float, playlist: float) -> float:
        """How loud an input is on an output. The guarded one is there where the playlist is, while no player plays."""
        dog = self.conf["watchdog"]
        if id != dog["source"] or self.sync.following:
            return gain
        return 0.0 if self.over else max(gain, playlist) if dog["through"] and self._idle is not None else gain

    def _passes(self) -> bool:
        """The guarded source is what people hear now."""
        source = self._listens()
        return bool(source and self.conf["watchdog"]["through"] and not self.over and source.quiet() < 5)

    def _guard(self):
        source, dog, now = self._listens(), self.conf["watchdog"], time.monotonic()
        if any(i.get("started") is not None and not i.get("cut") for i in self.items):
            self._idle = None
        elif self._idle is None:
            self._idle = now
        if not source:
            if self.over and not self.sync.following:       # nobody listens any more: the playlist goes on
                self.over = None
                self._changed()
            return
        if self._taking:
            return
        if self.over and dog["back"] and min(source.back(), self.clock.now() - self.over["started"]) >= BACK:
            self._give_way(f"{self.over['name']} is back")
        elif source.quiet() < 2:
            self._vain = False
        elif self._idle is not None and min(source.quiet(), now - self._idle) >= dog["silence"] and self._has_something():
            self._take_over(source, f"{source.spec['name']} was silent for {source.quiet():.0f} seconds")

    def _has_something(self) -> bool:
        """Can Clara Studio play anything when it takes over? With the watchdog off only the playlist."""
        dog = self.conf["watchdog"]
        return bool(dog["on"]["empty"] or dog["on"]["silence"] and dog["first"] == "watchdog" or any(i.get("started") is None for i in self.items)
                    or dog["only"] and self.scheduler and self.scheduler.about["now"])

    def _take_over(self, source, why: str):
        now = self.clock.now()
        self.over = {"since": now - source.quiet(), "started": now, "name": source.spec["name"]}
        self._taking = True
        if not self._vain:
            self.event("silence", why, "Clara Studio took over")
        self._changed()
        threading.Thread(target=self._start_guard, args=(source.quiet(),), name="take over", daemon=True).start()

    def _start_guard(self, quiet):
        """The playlist, from where it should be now, or what the watchdog plays."""
        try:
            dog = self.conf["watchdog"]
            by_dog = dog["first"] == "watchdog" and (dog["on"]["silence"] or dog["on"]["empty"])
            if not by_dog:
                try:
                    show = self.scheduler.about["now"] if self.scheduler and self.conf["watchdog"]["only"] else None
                    if show:
                        self.scheduler.push_hour(show["key"])
                except Problem:
                    pass
                try:
                    return self.play()
                except Problem as e:
                    log.info("Taking over without the playlist: %s", e)
            with self.lock:
                if self.over and (by_dog or dog["on"]["empty"]):
                    self._start_emergency(None, quiet, empty=True)
                    self._replan()
                elif self.over:         # the watchdog is off: it is tried again later, without telling it every time
                    self.over = None
                    if not self._vain:
                        self._vain = True
                        self.event("silence", "The playlist could not play", "Nothing started, the watchdog is off")
                    self._changed()
        except Exception:  # noqa: BLE001 - it is tried again
            log.exception("Taking over failed")
        finally:
            self._idle, self._taking = time.monotonic(), False

    def _give_way(self, why: str):
        """The source is on air again and the players stop."""
        at = self._act()
        for item in self.items:
            if item.get("started") is not None and not item.get("cut"):
                item["cut"], item["linked"], item["live_link"] = {"at": at, "fade": 1.5}, False, False
        self._no_dogs()
        self.over = self.emergency = None
        self.follows, self.title = False, ""
        self.event("silence", why, "Clara Studio gave way")
        self._changed()
        self._replan()

    def give_back(self):
        """Somebody wants the source on air again."""
        with self.lock:
            if not self.over:
                raise Problem("Clara Studio did not take over")
            source = self._listens()
            self._give_way(f"Back to {self.over['name']}")
            if source:
                source.heard = max(source.heard, time.monotonic())      # it gets the whole time again

    def _forget_past(self):
        """While the players only guard, shows and commercials go by without being played."""
        if not self.held:
            return
        now = self.clock.now()
        with self.lock:
            ended = lambda i: i.get("slot") and self.scheduler.over(i["slot"], now)  # noqa: E731
            late = {i.get("ad") or i["id"] for i in self.items if (i.get("ad") or i.get("news")) and i.get("started") is None and 0 < (i.get("hard") or i.get("near") or 0) < now - 30}
            left = [i for i in self.items if i.get("started") is not None or not ((i.get("ad") or i["id"]) in late or ended(i))]
            if len(left) != len(self.items):
                self.items = left
                self._changed()

    def _nothing_left(self) -> bool:
        """Nothing in the playlist, or for the template: nothing for a while."""
        hard = planning.hard_time(self.items[0], self.mode) if self.items else None
        return not self.items or hard is not None and self._by_template() and hard - self._edge() > samples(SHORT)

    def _mute(self, item) -> bool:
        """A video without sound is quiet on purpose."""
        try:
            return bool(item.get("media")) and (self.library.get(item["media"])["lufs"] or 0) <= SILENCE
        except Problem:
            return False

    def _emergency_media(self):
        found = [r for r in self.library.search(kind="emergency", limit=20)["rows"] if r["state"] == "ok"]
        found = found or [r for r in self.library.search(kind="song", limit=20)["rows"] if r["state"] == "ok"]
        return found[0]["id"] if found else None

    # -- the template of the watchdog
    def _by_template(self) -> bool:
        """Does the watchdog follow a template? Without a choice only when there is no emergency music."""
        return (self.conf["watchdog"]["plays"] or ("music" if self.library.search(kind="emergency", limit=1)["rows"] else "template")) == "template"

    def _dog_slots(self) -> list:
        return self.conf["watchdog"]["template"] or self.conf["templates"][""]

    def _choose_dogs(self):
        """What the watchdog plays next is chosen and in memory before it is needed."""
        if self.sync.following:
            return
        with self.lock:
            slots, rules, now = self._dog_slots(), self.conf["rules"], self.clock.now()
            busy = bool(self.emergency) or any(i.get("dog") for i in self.items)
            of = json.dumps([slots, self._by_template()])
            here = {i["media"] for i in self.items if i.get("media")}
            if of != self._dog_of or not busy and self._dog_at != len(self._dogs):
                self._dogs.clear()      # it starts at the top of the template
                self._dog_of, self._dog_at = of, 0
            fresh = here != getattr(self, "_dog_here", None)     # with few songs one that is in the playlist can be the only one
            self._dog_here = here
            if any(m in here and fresh or now - at > 900 or self._state({"media": m}) != "ok" for m, at in self._dogs):
                self._dog_at = max(0, self._dog_at - len(self._dogs))
                self._dogs.clear()
            if not self._by_template():
                return
            chosen, at = [m for m, _ in self._dogs], self._dog_at
            artists = [i["artist"] for i in self.items[:10] if i.get("artist")]
        found = []
        for _ in range(len(slots) + 2):
            if len(chosen) + len(found) >= 2:
                break
            slot, at = slots[at % len(slots)], at + 1
            song = slot["kind"] in ("song", "video")
            taken = {*here, *chosen, *found}
            for never in (self.never() | taken, self.never()):      # with few songs the same one can come again, but not twice in a row if there is another
                media = self.library.pick(slot["kind"], self.library.category_now(slot["kind"], slot["category"]), now - rules["artist_minutes"] * 60,
                                          now - rules["song_hours"] * 3600, taken, artists if song else (), never=never)
                if media:
                    break
            if media:
                found.append(media)
        with self.lock:
            if found and of == self._dog_of and [m for m, _ in self._dogs] == chosen:     # nobody else chose meanwhile
                self._dogs += [(m, now) for m in found]
                self._dog_at = at if busy else len(self._dogs)

    def _take_dog(self):
        """The next item of the template, ready for the playlist."""
        while self._dogs:
            media, _ = self._dogs.popleft()
            self._hurry.set()
            if self._state({"media": media}) == "ok":
                return self._new(self.library.get(media), dog=True)
        return None

    def _follow_template(self, edge):
        """Once the watchdog plays, its template goes on without a break. What somebody adds goes first. It starts in _watch, after the silence."""
        if self.sync.following:
            return
        playing = [i for i in self.items if i.get("started") is not None and not i.get("cut")]
        waiting = [i for i in self.items if i.get("dog") and i.get("started") is None]
        if self.emergency and not waiting and not any(i.get("dog") or i["kind"] == "emergency" for i in self.items):
            self.emergency = None       # the template had nothing more
            self._changed()
        last = playing[-1] if playing else None
        if not last:
            if waiting:
                self._no_dogs()
            return
        end = self.plan.rows.get(last["id"], {}).get("end")
        if end is None or not (last.get("dog") or waiting):
            return
        after = next((i for i in self.items[self.items.index(last) + 1:] if not i.get("dog")), None)
        hard = after and planning.hard_time(after, self.mode)
        empty = not after or hard is not None and hard > end * RATE
        if not (last.get("dog") and last["linked"] and (empty or not (self.emergency or {}).get("empty"))):
            if waiting:
                self._no_dogs()
        elif len(waiting) < 2 and self._dogs:
            item = self._take_dog()
            if item:
                self.items.insert(self.items.index(waiting[-1] if waiting else last) + 1, item)
                self._changed()

    def _no_dogs(self):
        self.items = [i for i in self.items if not i.get("dog") or i.get("started") is not None]
        self._changed()

    def _start_emergency(self, culprit, quiet: float, test=False, empty=False):
        # Silence in the template itself: then the emergency music.
        dog = self._take_dog() if not (culprit or {}).get("dog") and self._by_template() else None
        media, empty = dog["media"] if dog else self._emergency_media(), empty and bool(dog)
        if not media:
            if not self._warned:
                self._warned = True
                self.event("silence", "No sound", "There is no emergency music in the database")
            return
        at = self._act()
        since = self.clock.now() - quiet
        info = {"since": since, "started": at / RATE, "letter": culprit.get("letter") if culprit else None,
                "title": culprit["title"] if culprit else "", "test": test, "empty": empty}
        self._no_dogs()
        for item in [i for i in self.items if i.get("started") is not None]:
            item["cut"] = {"at": at, "fade": 0.3}
            if not test:
                item["why"] = "no sound"
        item = dog or self._new(self.library.get(media), kind="emergency", linked=False)
        item["started"] = at
        self.items.insert(sum(1 for i in self.items if i.get("started") is not None), item)
        self.emergency, self.follows, self.title = info, False, ""
        self.event("silence", "The watchdog was tested" if test else "Nothing was left to play" if empty else f"No sound for {quiet:.0f} seconds",
                   "The template of the watchdog started" if dog else "Emergency music started")
        self._changed()

    # -- what somebody can do
    def _act(self) -> int:
        at = self._edge() + samples(0.02)
        self.count += 1
        self._action = (self.count, at)
        return at

    def _item(self, id: str) -> dict:
        found = next((i for i in self.items if i["id"] == id), None)
        if not found:
            raise Problem("This item is no longer in the playlist")
        return found

    def _new(self, row: dict, **more) -> dict:
        return {"id": uuid.uuid4().hex[:10], "media": row["id"], **{k: row[k] for k in FROM_MEDIA}, "linked": True, **more}

    def _waiting(self, item):
        if item.get("started") is not None:
            raise Problem("This is already on air")
        return item

    def _block(self, item) -> list:
        """The item, or the whole block of commercials that it is in, without what was already on air."""
        return [i for i in self.items if i.get("ad") == item["ad"] and i.get("started") is None] if item.get("ad") and item.get("started") is None else [item]

    def _before(self, id: str) -> int:
        """Where something goes that is put before this item: never inside a block of commercials."""
        if not id:
            return len(self.items)
        item = self._waiting(self._item(id))
        at = self.items.index(item)
        if item.get("ad") and at and self.items[at - 1].get("ad") == item["ad"]:
            at = self.items.index(self._block(item)[0])
            if self.items[at - 1].get("ad") == item["ad"]:      # the block is on air: after it
                at += len(self._block(item))
        return at

    def add(self, media: list, before: str = None, **more):
        with self.lock:
            rows = [self.library.get(m) for m in media[:500]]
            for row in rows:
                if row["state"] == "error":
                    raise Problem(f"{row['title']}: {row['error']}")
            i = self._before(before)
            self.items[i:i] = [self._new(r, **more) for r in rows]
            self._changed()

    def add_live(self, title: str = "", before: str = None, source: dict = None):
        """A place where the sound comes from the studio itself: Clara Studio is quiet and waits.
        source: of Clara Frames Studio, with its picture and its sound."""
        source = clean(source) if source else None
        title = str(title) or (source["name"] if source else "Live from the studio")
        with self.lock:
            i = self._before(before)
            self.items.insert(i, {"id": uuid.uuid4().hex[:10], "media": None, "title": str(title)[:200], "artist": "", "kind": "live", "cue_in": 0.0,
                                  "cue_out": 60.0, "next": 60.0, "intro": 0, "gain": 0, "linked": False, **({"source": source} if source else {})})
            self._changed()

    def move(self, id: str, before: str = None):
        with self.lock:
            block = self._block(self._waiting(self._item(id)))
            if any(i.get("ad") and i.get("started") is not None and i["ad"] == block[0].get("ad") for i in self.items):
                raise Problem("These commercials are already on air")
            if before in [i["id"] for i in block]:
                return
            at = self._before(before)
            at -= sum(1 for i in block if self.items.index(i) < at)
            self.items = [i for i in self.items if i not in block]
            self.items[at:at] = block
            block[0].pop("near", None)      # it stays where somebody put it
            self._changed()

    def remove(self, id: str = None, ids: list = None):
        """Out of the playlist, not out of the database. What is on air stays. `undo` brings it back."""
        with self.lock:
            chosen = {i["id"] for x in ids or [id] for i in self._block(self._item(x))}
            gone = [i for i in self.items if i["id"] in chosen and i.get("started") is None]
            if not gone:
                self._waiting(self._item(next(iter(chosen))))
                return
            after = {i["id"]: n["id"] if n else None for i, n in zip(self.items, self.items[1:] + [None])}
            self.removed.append([(i, after[i["id"]]) for i in gone])
            self.items = [i for i in self.items if i not in gone]
            self._changed()

    def undo(self):
        """Brings back what was removed last, at the same place."""
        with self.lock:
            if not self.removed:
                raise Problem("There is nothing to bring back")
            back = self.removed.pop()
            for item, after in reversed(back):
                at = next((n for n, i in enumerate(self.items) if i["id"] == after and i.get("started") is None), len(self.items))
                self.items.insert(at, item)
            self._changed()
            return len(back)

    def clear(self):
        with self.lock:
            self.items = [i for i in self.items if i.get("started") is not None]
            self._changed()

    def link(self, id: str, on: bool):
        with self.lock:
            item = self._item(id)
            after = self.items[self.items.index(item) + 1:][:1]
            if not on and item.get("ad") and after and after[0].get("ad") == item["ad"]:
                raise Problem("A block of commercials always stays together")
            if self.conf["mode"] == "manual":
                raise Problem("In Manual nothing starts by itself. Choose Auto or Live to link items")
            item["linked" if self.conf["mode"] == "auto" else "live_link"] = bool(on)      # each keeps its own
            self._changed()

    def set_start(self, id: str, hard: float = None, ends: float = None, over: str = "fade", gap: str = "music"):
        """hard: the exact second at which it starts. ends: the exact second at which it ends, for a countdown."""
        with self.lock:
            item = self._waiting(self._item(id))
            for t in (hard, ends):
                if t is not None and not (math.isfinite(t) and self.clock.now() - 1 < t < self.clock.now() + 400 * 86400):
                    raise Problem("This time is already over")
            if ends is not None and ends - planning.length(item) < self.clock.now():
                raise Problem("It is too late for this to end at that time")
            item.update(hard=hard, ends=ends, over="cut" if over == "cut" else "fade", gap="jingle" if gap == "jingle" else "music")
            self._changed()

    def set_mix(self, id: str, overlap: float = None, **_older):
        """How many seconds this item starts before the end of the one before it. None: chosen by Clara Studio."""
        with self.lock:
            item = self._waiting(self._item(id))
            item["mix"] = None if overlap is None else {"overlap": min(60.0, max(0.0, float(overlap)))}
            self._changed()

    def set_bend(self, id: str, points: list = None):
        """The volume of an item, as (seconds after its start, 0 to 1) with straight lines between them. Without points it stays as loud as it is."""
        with self.lock:
            item = self._item(id)
            if not item.get("media"):
                raise Problem("This has no volume to change")
            try:
                new = planning.bends((points or [])[:100], planning.length(item))
            except (TypeError, ValueError):
                raise Problem("This is not a volume") from None
            if item.get("started") is not None:     # what was heard already stays, so the sound never jumps
                now = (self._edge() + samples(0.1) - item["started"]) / RATE + (item.get("offset") or 0)
                level = lambda p: planning._value(p, now) if p else 1.0  # noqa: E731
                if item.get("cut") or abs(level(new) - level(item.get("bend"))) > 0.01:
                    raise Problem("This part is already on air")
            item["bend"] = new or None
            self._changed()
            self._replan()

    def play(self, id: str = None):
        """Starts an item now, or the next one. What plays fades out."""
        if self.held:
            raise Problem(f"The players only guard now. They play when {self._listens().spec['name']} is silent")
        with self.lock:     # one that is still loading starts as soon as it can
            first = next((i for i in self.items if (i["id"] == id if id else i.get("started") is None)), None)
            media = first and self._block(first)[0].get("media")
        if media and self._state({"media": media}) != "gone":
            self.library.wait_for(media)
        with self.lock:
            item = self._item(id) if id else next((i for i in self.items if i.get("started") is None), None)
            if not item:
                raise Problem("The playlist is empty")
            self._waiting(item)
            block = self._block(item)
            item = block[0]
            state = self._state(item)
            if state in ("error", "gone"):
                raise Problem(f"{item['title']} cannot play: the file is missing or damaged")
            if item.get("media") and not self.library.ready(item["media"]):
                self.library.prepare(item["media"], 0)
                raise Problem(f"{item['title']} is still loading. Try again in a few seconds")
            at = self._act()
            playing = [i for i in self.items if i.get("started") is not None]
            for old in playing:
                if not old.get("cut"):
                    old["cut"] = {"at": at, "fade": planning.FADE}
            self.items = [*playing, *block, *[i for i in self.items if i not in playing and i not in block]]
            self._begin(item, at)
            self._replan()

    def pause(self, id: str):
        with self.lock:
            item = self._item(id)
            if item.get("started") is None or item.get("cut") or item["kind"] == "emergency" or item.get("dog"):
                raise Problem("This is not playing")
            at = self._act()
            item["offset"] = max(0.0, (item.get("offset") or 0) + (at - item["started"]) / RATE)
            item["started"], item["paused"], item["hard"], item["ends"] = None, True, None, None
            self.title = ""
            self._changed()
            self._replan()

    def stop_item(self, id: str):
        with self.lock:
            item = self._item(id)
            at = self._act()
            if item.get("started") is None:
                if not item.get("paused"):
                    raise Problem("This is not playing")
                item.pop("paused")
                item["offset"] = 0
            else:
                item["cut"], item["linked"], item["live_link"] = {"at": at, "fade": 0.1}, False, False
                if item["kind"] == "emergency" or item.get("dog"):
                    self.emergency = None
                    self._no_dogs()
                self.title = ""
            self._changed()
            self._replan()

    def back_to_playlist(self):
        with self.lock:
            if not self.emergency:
                return
            self._no_dogs()
            if self.held or all(i.get("started") is not None for i in self.items):
                return self.stop_item(next(i["id"] for i in reversed(self.items) if i["kind"] == "emergency" or i.get("dog")))
        self.play()

    def _stop_dogs(self):
        """The watchdog is switched off while it plays: the playlist goes on, or it is quiet."""
        with self.lock:
            if not self.emergency:
                return
            waiting = next((i for i in self.items if i.get("started") is None and not i.get("dog")), None)
            goes_on = waiting and self.mode == "auto" and not self.held and planning.hard_time(waiting, self.mode) is None
        if goes_on:
            try:
                return self.back_to_playlist()
            except Problem as e:
                log.info("The watchdog stops without the playlist: %s", e)
        with self.lock:
            at = self._act()
            for item in self.items:
                if item.get("started") is not None and not item.get("cut") and (item["kind"] == "emergency" or item.get("dog")):
                    item["cut"], item["linked"] = {"at": at, "fade": 0.5}, False
            self._no_dogs()
            self.over = self.emergency = None
            self.follows, self.title = False, ""
            self._changed()
            self._replan()

    def set_mode(self, mode: str):
        if mode not in planning.MODES:
            raise Problem("Unknown mode")
        with self.lock:
            self.conf["mode"] = mode
            config.save(self.conf)
            self._changed()

    # -- carts
    def cart(self, bank: int, slot: int):
        """Starts a cart, or stops it when it plays. On every output at the same moment."""
        found = self.conf["carts"][int(bank)]["slots"][int(slot)]
        if found and self._state(found) != "gone":
            self.library.wait_for(found["media"])
        with self.lock:
            found = self.conf["carts"][int(bank)]["slots"][int(slot)]
            if not found:
                raise Problem("This cart is empty")
            key = f"{int(bank)}-{int(slot)}"
            now = max([o.wall for o in list(self.outputs.values()) if o.wall] or [self.clock.samples()]) + samples(0.05)
            left = [v for v in self.carts_now if v.end > now - samples(1)]
            old = next((v for v in left if v.key == key and v.end > now), None)
            if old:
                end = now + samples(0.1)
                left[left.index(old)] = Voice(old.key, old.media, old.start, end, old.offset, ((old.start, old.env[0][1]), (now, old.env[0][1]), (end, 0.0)), old.loop, "cart")
            else:
                if not self.library.ready(found["media"]):
                    self.library.prepare(found["media"], 0)
                    raise Problem("This cart is still loading. Try again in a few seconds")
                row = self.library.get(found["media"])
                seconds, level = row["cue_out"] - row["cue_in"], planning.db(row["gain"])
                end = now + (planning.FOREVER if found.get("loop") else samples(seconds))
                left.append(Voice(key, row["id"], now, end, samples(row["cue_in"]), ((now, level),), samples(seconds) if found.get("loop") else 0, "cart"))
                self._heard({**row, "media": row["id"]}, now / RATE, seconds, "cart")
            self.carts_now = tuple(left)
        self.on_change()

    def save_cart(self, bank: int, slot: int, media: str = None, loop: bool = False):
        with self.lock:
            if media:
                self.library.get(media)
            self.conf["carts"][int(bank)]["slots"][int(slot)] = {"media": media, "loop": bool(loop)} if media else None
            config.save(self.conf)
        self.on_change()

    def save_bank(self, bank: int = None, name: str = ""):
        """A new page of carts, another name, or (without a name) no longer there."""
        with self.lock:
            banks = self.conf["carts"]
            if bank is None:
                banks.append({"name": str(name)[:40] or "Carts", "slots": [None] * 16})
            elif name:
                banks[int(bank)]["name"] = str(name)[:40]
            elif len(banks) > 1:
                banks.pop(int(bank))
            config.save(self.conf)
        self.on_change()

    # -- listening before it goes on air
    def _listen(self, voices):
        if not self.headphones:
            raise Problem("Choose the sound card of your headphones on the page Outputs first")
        self.headphones.voices = tuple(voices)
        self.on_change()

    def preview(self, media: str = None, at: float = 0):
        if not media:
            return self._listen(())
        self.library.wait_for(media)
        row = self.library.get(media)
        start = self.clock.samples() + samples(0.6)
        offset = max(row["cue_in"], float(at))
        self._listen([Voice(media, media, start, start + samples(max(0.1, row["cue_out"] - offset)), samples(offset), ((start, planning.db(row["gain"])),))])

    def preview_mix(self, id: str, seconds: float = 8):
        """The end of the item before it and the start of this one, as they will sound."""
        with self.lock:
            i = self.items.index(self._item(id))
            both = [x["media"] for x in self.items[max(0, i - 1):i + 1] if x.get("media")]
        for media in both:
            self.library.wait_for(media)
        with self.lock:
            i = self.items.index(self._item(id))
            if not i:
                raise Problem("There is nothing before this item")
            pair = [{k: v for k, v in x.items() if k not in ("hard", "ends", "cut", "started", "paused", "offset")} for x in self.items[i - 1:i + 1]]
        start = samples(self.clock.now() + 3600)
        pair[0].update(started=start, linked=True)
        made = planning.make(pair, start)
        join = samples(made.rows[id]["at"])
        shift = self.clock.samples() + samples(0.6) - (join - samples(seconds))
        voices = []
        for v in made.voices:
            skip = max(0, join - samples(seconds) - v.start)
            voices.append(Voice(v.key, v.media, v.start + skip + shift, min(v.end, join + samples(seconds + 12)) + shift, v.offset + skip,
                                tuple((t + shift, g) for t, g in v.env)))
        self._listen([v for v in voices if v.end > v.start])

    def set_headphones(self, device: str = ""):
        self.conf["headphones"] = str(device)
        config.save(self.conf)
        self._headphones()
        self.on_change()

    # -- settings
    def save_output(self, id: str = None, **spec):
        with self.lock:
            if self.sync.watch and spec.get("kind", "soundcard") != "soundcard":
                raise Problem("This computer only monitors and records. Streams and pictures leave from the computer that is on air")
            old = next((o for o in self.conf["outputs"] if o["id"] == id), None)
            new = {"id": uuid.uuid4().hex[:8], "name": "Radio", "kind": "soundcard", "device": "", "url": "", "user": "source", "password": "",
                   "format": "mp3", "bitrate": 192, "lead": 0.0, "processing": {}, "on": True, "measured": None, **(old or {})}
            if new["kind"] == "video" or spec.get("kind") == "video":
                new = {"goes": "screen", "screen": "", "size": "1080", "fps": 50, "video_bitrate": 6000, "still": 0, "idle": None, "shows": None, **new}
            before = dict(new)
            for name in ("name", "kind", "device", "url", "user", "format", "goes", "screen", "size", "server"):
                if spec.get(name) is not None:
                    new[name] = str(spec[name]).strip()[:300]
            if spec.get("listen") is not None:
                new["listen"] = address(spec["listen"]) if str(spec["listen"]).strip() else ""
            if spec.get("check") is not None:
                new["check"] = bool(spec["check"])
            if spec.get("password"):    # empty: it stays as it was
                new["password"] = str(spec["password"])
            if spec.get("bitrate") is not None:
                new["bitrate"] = int(spec["bitrate"])
            for name in ("fps", "video_bitrate", "sid"):
                if spec.get(name) is not None:
                    new[name] = int(spec[name])
            if spec.get("lead") is not None:
                new["lead"] = self._lead(spec["lead"])
            if spec.get("feed") and not old:       # for a fader of the console: only that sound, from the first moment
                new["feed"], new["sources"] = spec["feed"], [{"id": spec["feed"], "level": 0}]
            if new["kind"] not in config.OUTPUT_KINDS or (new["kind"] == "browser" and not config.WEB) or new["format"] not in ("mp3", "aac") or new["bitrate"] not in (64, 96, 128, 160, 192, 256, 320):
                raise Problem("These settings do not exist")
            if not new["name"]:
                raise Problem("Give it a name")
            if new["kind"] == "icecast":
                if new.setdefault("server", "icecast") not in ("icecast", *SHOUTCAST):
                    raise Problem("These settings do not exist")
                icecast_target(new["url"], new["server"])
                if new["server"] in SHOUTCAST:
                    new["url"] = "http://" + new["url"].split("://", 1)[-1]
                    if not 1 <= new.setdefault("sid", 1) <= STREAMS:
                        raise Problem("The stream number (SID) is 1 or higher")
                heard = {i.get("url") for i in self.conf["inputs"] if i.get("url")}
                if heard & {new["url"], new.get("listen")}:
                    raise Problem("Clara Studio listens to this stream as a source, so it would hear itself")
            if new["kind"] == "video":
                if not self.conf["video"]:
                    raise Problem("Turn on video in the settings first")
                if "idle" in spec:
                    new["idle"] = clean(spec["idle"]) if spec["idle"] else None
                self._check_video(new)
            if new["kind"] == "icecast" or new.get("goes") == "stream":
                if old and new["url"] != before["url"] and not spec.get("password"):
                    raise Problem("Fill in the password again for another address")
            if new["kind"] == "video" and spec.get("still") is not None:
                self._keep_still(new, spec["still"])
            if old:
                old.update(new)
            else:
                self.conf["outputs"].append(new)
            config.save(self.conf)
        running = self.outputs.get(new["id"])
        same = running and all(before[k] == new[k] for k in new if k not in ("lead", "processing", "on", "measured", "sources", "shows", "listen", "check"))
        if not same:    # another delay is taken over without a break
            if running:
                running.stop()
            self._open(old or new)
        if new["kind"] == "video" and spec.get("still") is not None:
            self._sweep_stills()
        self.on_change()
        return new["id"]

    def _sweep_stills(self):
        """Pictures that no output shows any more."""
        used = {f"{o['id']}-{o['still']}.jpg" for o in self.conf["outputs"] if o.get("still")}
        for path in (config.home() / "stills").glob("*.jpg"):
            if path.name not in used:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass        # the next time

    @staticmethod
    def _check_video(new):
        from .video import SIZES, location
        if new["goes"] in ("stream", "frames"):
            if new["goes"] == "stream":
                location(new["url"], new["password"])
            if new["size"] not in SIZES or new["fps"] not in (25, 30, 50, 60) or not 500 <= new["video_bitrate"] <= 50000:
                raise Problem("These settings do not exist")
        elif new["goes"] != "screen":
            raise Problem("These settings do not exist")
        elif not new["screen"]:
            raise Problem("Choose a screen")

    @staticmethod
    def _keep_still(new, picture: str):
        """What is seen when there is only sound: a jpeg from the page as text, or nothing for black."""
        from .video import still_of
        if not picture:
            new["still"] = 0
            return
        try:
            data = base64.b64decode(picture, validate=True)
        except ValueError:
            data = b""
        if data[:3] != b"\xff\xd8\xff" or len(data) > 2**21:
            raise Problem("This picture cannot be used")
        new["still"] = time.time_ns()       # another file, because Windows keeps the old one for whoever still shows it
        path = still_of(new)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def screens(self) -> list:
        from .screens import screens
        return [{k: s[k] for k in ("id", "name", "width", "height", "main")} for s in screens()]

    def still(self, id: str) -> str:
        from .video import still_of
        path = still_of(self._output(id).spec)
        return base64.b64encode(path.read_bytes()).decode() if path and path.exists() else ""

    def picture(self, media: str = None, id: str = None) -> str:
        """The small picture of this moment: of one output, or of a file that is on air."""
        films = [o for o in list(self.outputs.values()) if o.spec["kind"] == "video" and o.state == "running" and (o.spec["id"] == id if id else o.shows == media)]
        found = min(films, key=lambda o: o.head.lead if o.head else 0).picture() if films else b""
        return base64.b64encode(found).decode()

    @staticmethod
    def _lead(value) -> float:
        value = float(value)
        if not 0 <= value <= 120:
            raise Problem("The delay has to be between 0 and 120 seconds")
        return round(value, 3)

    def _output(self, id):
        if id not in self.outputs:
            raise Problem("This output no longer exists")
        return self.outputs[id]

    def remove_output(self, id: str):
        output = self._output(id)
        output.stop()
        output._note.unlink(missing_ok=True)
        with self.lock:
            del self.outputs[id]
            self.conf["outputs"] = [o for o in self.conf["outputs"] if o["id"] != id]
            self.routing.build()
            config.save(self.conf)
        self._sweep_stills()
        self.on_change()

    def switch_output(self, id: str, on: bool):
        output = self._output(id)
        output.spec["on"] = bool(on)
        config.save(self.conf)
        output.stop()
        output.on_backup = False
        if on:
            output.start()
        self.on_change()

    def catch_up(self, id: str):
        """The delay counts at once. Listeners miss a few seconds of what plays now."""
        head = self._output(id).head
        if not head:
            raise Problem("This output does not run now")
        head.hurry = True

    def set_processing(self, id: str, **settings):
        output = self._output(id)
        try:
            output.spec["processing"] = processing.clean(settings, output.spec.get("processing"))
        except ValueError as e:
            raise Problem(f"The sound processing does not know this: {e}") from None
        output.processor.set(output.spec["processing"])
        config.save(self.conf)
        self.on_change()

    def save_preset(self, name: str, settings: dict = None):
        """Own sound processing, for every output. Without settings it is removed."""
        name = str(name).strip()[:30]
        if not name:
            raise Problem("Give the preset a name")
        if settings:
            self.conf["presets"][name] = {**processing.clean(settings), "preset": name}
        else:
            self.conf["presets"].pop(name, None)
        config.save(self.conf)
        self.on_change()

    def measure(self, id: str, device: str = "", seconds: float = 15):
        """Listens with a microphone to this output, as a listener hears it, and sets its delay."""
        from .measure import measure
        output = self._output(id)
        if output.spec.get("goes") == "screen":
            raise Problem("A screen has no sound to listen to")
        if output.state != "running" or not output.head:
            raise Problem("Start this output first")
        late = measure(self, output, device, min(40.0, max(8.0, float(seconds))))
        output.spec["lead"] = self._lead(max(0.0, output.head.lead / RATE + late))
        output.spec["measured"] = time.time()
        config.save(self.conf)
        self.on_change()
        return {"lead": output.spec["lead"], "late": round(late, 3)}

    def set_watchdog(self, silence: float = None, on: dict = None, backup: str = None, plays: str = None, template: list = None, source: str = None, only: bool = None, through: bool = None,
                     back: bool = None, first: str = None):
        """source, only, through, back, first: see config.py. plays: music or template. template: what the watchdog plays, again and again, when nothing is left to play."""
        from .scheduler import clean_slots
        dog = self.conf["watchdog"]
        before = {n: dog["on"][n] for n in ("silence", "empty")}
        if silence is not None:
            dog["silence"] = min(60, max(2, round(float(silence))))
        for name, value in (on or {}).items():
            if name in dog["on"]:
                dog["on"][name] = bool(value)
        if backup is not None:
            dog["backup"] = str(backup)
        if plays in ("music", "template"):
            dog["plays"] = plays
        if template is not None:
            dog["template"] = clean_slots(template)
        if source is not None:
            if source and source not in self.routing.inputs:
                raise Problem("This source no longer exists")
            with self.lock:
                dog["source"], self._idle = source, time.monotonic()
                if source:
                    self.routing.inputs[source].heard = max(self.routing.inputs[source].heard, time.monotonic())
        for name, value in (("only", only), ("through", through), ("back", back)):
            if value is not None:
                dog[name] = bool(value)
        if first in ("playlist", "watchdog"):
            dog["first"] = first
        self._hurry.set()
        config.save(self.conf)
        after = {n: dog["on"][n] for n in before}
        if after != before:
            self.quiet_since, self._vain = None, False      # it waits the whole time again
            if not any(after.values()):
                self.event("silence", "The watchdog was switched off", "Nothing starts by itself when it goes silent")
                self._stop_dogs()
            elif not any(before.values()):
                self.event("silence", "The watchdog was switched on")
        self.on_change()

    def test_watchdog(self):
        """Emergency music for real, as if the sound was gone."""
        with self.lock:
            if not (self.conf["watchdog"]["on"]["silence"] or self.conf["watchdog"]["on"]["empty"]):
                raise Problem("The watchdog is off")
            if self.emergency or self.over:
                raise Problem("The watchdog already plays")
            if self._listens() and not self._taking and not any(i.get("started") is not None for i in self.items):
                return self._take_over(self._listens(), "The watchdog was tested")
            if not self._emergency_media():
                raise Problem("There is no emergency music in the database")
            self._start_emergency(None, 0, test=True)
            self._replan()

    def set_rules(self, artist_minutes: int = None, song_hours: float = None):
        rules = self.conf["rules"]
        if artist_minutes is not None:
            rules["artist_minutes"] = min(1440, max(0, int(artist_minutes)))
        if song_hours is not None:
            rules["song_hours"] = min(168.0, max(0.0, float(song_hours)))
        config.save(self.conf)
        self.on_change()

    def devices(self) -> list:
        from .devices import listed
        return [] if config.WEB else listed("Sink")

    def microphones(self) -> list:
        from .devices import listed
        return [] if config.WEB else listed("Source")

    def test_card(self, device: str = ""):
        """A soft tone, but never on a card that is on air."""
        from .devices import beep
        if any(self.device_for(o) == device and o.state != "stopped" for o in list(self.outputs.values()) if o.spec["kind"] == "soundcard"):
            raise Problem("This sound card is on air now")
        try:
            beep(device)
        except RuntimeError as e:
            raise Problem(str(e)) from e

    def finish_setup(self, name: str, device: str = "", headphones: str = ""):
        """What has to be right before Clara Studio opens for the first time: the name and the sound card."""
        self.editions.save_edition(name, id=config.EDITION)
        kind = "browser" if config.WEB else "soundcard"
        if not any(o["kind"] == kind for o in self.conf["outputs"]):
            self.save_output(name="This browser" if config.WEB else "Radio", kind=kind, device="" if config.WEB else device)
        self.set_headphones("browser" if config.WEB else headphones)
        self.conf["ready"] = True
        config.save(self.conf)
        self._changed()

    # -- the database
    def folders(self, path: str = "") -> dict:
        return folders.look(path)

    def add_folder(self, path: str, kind: str = "song", category: str = "") -> dict:
        found = folders.playable(path)
        return {"found": len(found), "new": self.library.add_all(found, kind, category)}

    def search(self, **args):
        return self.library.search(**args)

    def save_category(self, kind: str, name: str, old: str = "") -> str:
        return self.library.save_category(kind, name, old)

    def remove_category(self, kind: str, name: str):
        self.library.remove_category(kind, name)

    def set_category(self, media: list, category: str = "") -> int:
        return self.library.set_category(media, category)

    def _templates(self) -> dict:
        """With the categories as they are called now."""
        key = (self.library.version, json.dumps([self.conf["templates"], self.conf["watchdog"]]))
        if getattr(self, "_templates_of", None) != key:
            now = lambda slots: [{**s, "category": self.library.category_now(s["kind"], s["category"])} for s in slots]  # noqa: E731
            self._templates_now = {t: now(slots) for t, slots in self.conf["templates"].items()}
            self._watchdog_now = {**self.conf["watchdog"], "plays": "template" if self._by_template() else "music", "template": now(self.conf["watchdog"]["template"])}
            self._templates_of = key
        return self._templates_now

    def update_media(self, media: str, under: bool = False, **changes):
        """under: the elements of a scene stay on top of its asset."""
        if "asset" in changes:
            asset, row = changes["asset"], self.library.get(media)
            old = read(row)
            changes["asset"] = json.dumps({**{k: str(asset[k])[:2000] for k in ("id", "kind", "name", "url")}, **({"under": True} if under else {})}) if asset else ""
            if not asset or any(old.get(k) != asset[k] for k in ("id", "url")):
                changes["clip"] = ""        # the video of another one is made again, see assets.py
        return self.library.update(media, **changes)

    def install_update(self):
        self.updates.install()

    def set_trim(self, media: str, trim: float) -> float:
        """Heard at once, also when it plays now."""
        row = self.library.set_trim(media, trim)
        with self.lock:
            for item in self.items:
                if item.get("media") == media:
                    item.update(gain=row["gain"], trim=row["trim"])
            self._changed()
        return row["trim"]

    def remove_media(self, media: str):
        with self.lock:
            if any(i.get("media") == media and i.get("started") is not None for i in self.items):
                raise Problem("This is on air now")
            for bank in self.conf["carts"]:
                bank["slots"] = [None if s and s["media"] == media else s for s in bank["slots"]]
            config.save(self.conf)
            self.items = [i for i in self.items if i.get("media") != media]
            self.planner.forget(media)
            self.news.forget(media)
            config.save(self.conf)
            self.library.remove(media)
            self._changed()

    def wave(self, media: str) -> list:
        return list(self.library.wave(media))

    def history(self, limit: int = 50, text: str = ""):
        return self.library.history(limit, text)

    # -- the scheduler
    def __getattr__(self, name):
        if name in ("week", "hour", "refresh", "save_template", "save_show", "remove_show", "fill", "save_hour", "clear_hour", "push_hour", "load_hour", "record_in_hour") and self.__dict__.get("scheduler"):
            return getattr(self.scheduler, name)
        if name in ("playlists", "save_playlist", "rename_playlist", "remove_playlist", "played_playlist", "use_playlist") and self.__dict__.get("kept"):
            return getattr(self.kept, name)
        if name in ("ads", "ad_spots", "save_ad_sounds", "save_ad_time", "remove_ad_time", "save_ad_spot", "remove_ad_spot", "save_ad_block", "save_ad_video") and self.__dict__.get("planner"):
            return getattr(self.planner, name)
        if name in ("save_news", "save_news_source", "trust_news_server", "save_news_time", "remove_news_time", "refresh_news") and self.__dict__.get("news"):
            return getattr(self.news, name)
        if name in ("set_link", "save_bus", "remove_bus", "save_input", "remove_input") and self.__dict__.get("routing"):
            return getattr(self.routing, name)
        if name in ("join_sync", "leave_sync", "take_lead", "sync_key") and self.__dict__.get("sync"):
            return getattr(self.sync, name)
        if name in ("save_console", "set_feed", "set_fader") and self.__dict__.get("console"):
            return getattr(self.console, name)
        if name in ("save_edition", "open_edition", "remove_edition") and self.__dict__.get("editions"):
            return getattr(self.editions, name)
        raise AttributeError(name)

    # -- what the page shows
    def state(self) -> dict:
        with self.lock:
            now = self.clock.now()
            rows, over = self.plan.rows, self.assets.block()
            began = {v.key: v.block[1] / RATE for v in self.plan.voices if v.block} if over else {}
            items = []
            for i in self.items[:200]:
                row = rows.get(i["id"], {})
                state = "paused" if i.get("paused") else "stopping" if i.get("cut") else "playing" if i.get("started") is not None and i["started"] / RATE <= now + 0.3 else "waiting"
                items.append({"id": i["id"], "media": i.get("media"), "title": i["title"], "artist": i["artist"], "kind": i["kind"], "source": i.get("source"), "trouble": self.sources.trouble(i["source"]) if i.get("source") else "", "film": self._cart_text(i["media"]).get("film", False) if i.get("media") else False, "asset": over if i.get("ad") and over else self._cart_text(i["media"]).get("asset") if i.get("media") else None, "asset_at": began.get(i["id"]), "ad": i.get("ad"), "news": bool(i.get("news")), "dog": bool(i.get("dog")), "slot": i.get("slot"), "part": i.get("part"), "letter": i.get("letter"),
                              "seconds": round(planning.length(i), 2), "offset": i.get("offset") or 0, "intro": i.get("intro") or 0, "linked": planning.linked(i, self.mode if self.over else self.conf["mode"]), "state": state,
                              "hard": i.get("hard"), "ends": i.get("ends"), "over": i.get("over", "fade"), "gap": i.get("gap", "music"), "mix": i.get("mix") and {"overlap": i["mix"]["overlap"]}, "bend": i.get("bend") or [], "cue_in": i["cue_in"], "cue_out": i["cue_out"], "gain": i.get("gain") or 0, "trim": i.get("trim") or 0,
                              "at": round(row.get("at", 0), 3), "end": round(row.get("end", 0), 3), "sure": row.get("sure", False), "note": row.get("note", ""),
                              "short": row.get("short", 0), "file": "ok" if not i.get("media") or self.library.ready(i["media"]) else self._cached_state(i)})
            carts = [{"name": b["name"], "slots": [s and {**s, **self._cart_text(s["media"])} for s in b["slots"]]} for b in self.conf["carts"]]
            playing = {v.key: {"start": v.start / RATE, "end": None if v.loop else v.end / RATE} for v in self.carts_now if v.end / RATE > now}
            return {"edition": config.EDITION, "web": config.WEB, "ready": self.conf["ready"], "editions": self.editions.state(), "update": self.updates.state(), "mode": self.conf["mode"], "items": items, "more": max(0, len(self.items) - 200), "undo": len(self.removed), "shows": self.scheduler.about if self.scheduler else None, "last": self.last, "played": self.played, "emergency": self.emergency,
                    "clock": self.clock.state(), "on_air": (any(i["state"] in ("playing", "stopping") for i in items) or self._passes()) and any(o.state == "running" for o in self.outputs.values()),
                    "outputs": [self.outputs[s["id"]].status() for s in self.conf["outputs"] if s["id"] in self.outputs],
                    "headphones": self.conf["headphones"], "listening": bool(self.headphones and any(v.end / RATE > now for v in self.headphones.voices)),
                    "carts": carts, "carts_now": playing, "watchdog": self._templates() and self._watchdog_now, "events": list(self.events)[:20], "films": any(o.spec["kind"] == "video" and o.state == "running" for o in self.outputs.values()), "since": self.started_at, "video": self.conf["video"], "sources": self.sources.state() if self.conf["video"] else None,
                    "ads": self.conf["ads"], "routing": self.routing.state(), "news": self.news.state() if self.news else None, "rules": self.conf["rules"], "templates": self._templates(), "players": self.conf["players"], "warn": self.conf["warn"], "many": self.conf["many"], "sync": self.sync.state(), "remote": self.remote.state(), "console": self.console.state(), "presets": self.conf["presets"], "library": {"version": self.library.version, "busy": self.library.busy()},
                    "guard": self._guard_state(), "assets": self.assets.state(), "emergency_ready": bool(self._emergency_media())}

    def _guard_state(self):
        source = self._listens()
        return source and {"name": source.spec["name"], "only": self.conf["watchdog"]["only"], "quiet": round(source.quiet()), "heard": source.quiet() < 2, "over": self.over}

    def _cached_state(self, item):
        cache = self.__dict__.setdefault("_states", {})
        key = (item["media"], self.library.version)
        if key not in cache:
            if len(cache) > 2000:
                cache.clear()
            cache[key] = self._state(item)
        return cache[key]

    def _cart_text(self, media):
        cache = self.__dict__.setdefault("_texts", {})
        key = (media, self.library.version)
        if key not in cache:
            if len(cache) > 500:
                cache.clear()
            try:
                row = self.library.get(media)
                cache[key] = {"title": row["title"], "seconds": round(row["cue_out"] - row["cue_in"], 1), "film": Path(row["path"]).suffix.lower() in VIDEO or bool(row["clip"]), "asset": self.assets.of(media) or None}
            except Problem:
                cache[key] = {"title": "File is gone", "seconds": 0}
        return cache[key]

    def meters(self) -> dict:
        """Ten times a second: the sound processing of the outputs."""
        return {id: {k: o.processor.stats.get(k) for k in ("in", "out", "level", "bands", "band_limits", "limit", "lufs")} | {"wide": o.wide} for id, o in list(self.outputs.items()) if o.state == "running"} | {
            id: {"in": i.level} for id, i in list(self.routing.inputs.items())}
