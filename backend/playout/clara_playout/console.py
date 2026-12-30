"""The mixing console in the studio: what is on which fader, and a fader that starts its player.

Axia (Quasar, iQs and others) talks LWCP, lines of text over TCP. DHD talks JSON over a WebSocket, its Control API.
Clara Studio reads what is on the faders. It only changes something when somebody picks a source on the page."""
import asyncio
import json
import logging
import re
import threading
import time
import xml.etree.ElementTree as ElementTree

from . import config
from .config import Problem

log = logging.getLogger("playout")

KINDS = {"axia": ("Axia", 4010), "dhd": ("DHD", 80)}
FEEDS = ("player-a", "player-b", "player-c", "player-d", "carts")      # what Clara Studio can send to a fader of its own
MOST = 64               # faders
RETRY = 5
LOOK = 1                # seconds between two looks at the faders of Clara Studio, if the console tells nothing by itself
SLOW = 30               # seconds between two looks at the rest
LARGEST = 4 * 2**20


def words(text: str) -> dict:
    """name=value, name="a value", name=%BeginEncap%anything%EndEncap%"""
    found = {}
    for m in re.finditer(r'([\w.]+)\s*=\s*(?:%BeginEncap%(.*?)%EndEncap%|"([^"]*)"|([^,\s]*))', text, re.S):
        found[m[1].lower()] = next((v for v in m.groups()[1:] if v is not None), "").strip()
    return found


def source_list(text: str) -> list:
    """The sources that may be on a fader, from the list in XML that the console gives."""
    if "<!" in text:        # no entities or other surprises
        return []
    rows = []
    try:
        for e in ElementTree.fromstring(text):
            about = {**{k.lower(): v for k, v in e.attrib.items()}, **{c.tag.lower(): (c.text or "").strip() for c in e}}
            id = next((about[k] for k in ("id", "src_id", "srcid") if about.get(k)), "")
            name = next((about[k] for k in ("name", "src_name", "srcname") if about.get(k)), "") or (e.text or "").strip()
            if re.fullmatch(r"-?\d+", id):
                rows.append({"id": int(id), "name": name or f"Source {id}"})
    except ElementTree.ParseError:
        log.info("The list of sources of the console cannot be read")
    return rows


class Axia:
    def __init__(self, conf: dict, tell):
        self.conf, self.tell = conf, tell       # tell(fader, source=, name=, on=)
        self.sources = {}       # of all faders together: id -> name
        self._writer = None

    async def run(self):
        reader, self._writer = await asyncio.wait_for(asyncio.open_connection(self.conf["host"], self.conf["port"], limit=LARGEST), 5)
        try:
            if self.conf["password"]:
                await self._say(f"LOGIN {self.conf['password']}")
            tasks = []
            self._known = set()
            tasks.append(asyncio.create_task(self._ask()))
            try:
                while True:
                    line = await asyncio.wait_for(self._line(reader), 90)
                    self._take(line)
            finally:
                for t in tasks:
                    t.cancel()
        finally:
            self._writer.close()
            self._writer = None

    async def _line(self, reader) -> str:
        """One message. A list can have line ends inside."""
        text = (await reader.readuntil(b"\n"))
        while text.count(b"%BeginEncap%") > text.count(b"%EndEncap%"):
            text += await reader.readuntil(b"\n")
            if len(text) > LARGEST:
                raise OSError("The console sends too much")
        return text.decode("utf-8", "replace").strip()

    async def _say(self, text: str):
        if not self._writer:
            raise OSError("No connection")
        self._writer.write(text.encode() + b"\r\n")
        await self._writer.drain()

    async def _ask(self):
        try:
            for n in range(1, MOST + 1):
                await self._say(f"SUB FaCH#{n}")
                await self._say(f"GET FaCH#{n} src_id, src_name, ON_State")
                await asyncio.sleep(0.05)
                if n % 8 == 0:
                    await asyncio.sleep(1)
                    if n not in self._known:        # the console has less
                        break
            slow = 0
            while True:
                if time.monotonic() - slow > SLOW:
                    slow = time.monotonic()
                    for n in sorted(self._known):
                        await self._say(f"GET FaCH#{n} src_list")
                        await self._say(f"GET FaCH#{n} src_id, src_name, ON_State")
                        await asyncio.sleep(0.05)
                await asyncio.sleep(LOOK)
                for n in self.conf["mine"]():
                    await self._say(f"GET FaCH#{n} ON_State")
        except (OSError, ConnectionError):
            pass

    def _take(self, line: str):
        found = re.match(r"(?:INDI|EVENT)\s+FaCH#(\d+)\s+(.*)", line, re.S | re.I)
        if not found:
            return
        n, about = int(found[1]), words(found[2])
        self._known.add(n)
        for row in source_list(about.get("src_list", "")):
            self.sources[row["id"]] = row["name"]
        news = {}
        if re.fullmatch(r"-?\d+", about.get("src_id", "")):
            news["source"] = int(about["src_id"])
        if "src_name" in about:
            news["name"] = about["src_name"]
        if "on_state" in about:
            news["on"] = about["on_state"].upper() == "ON"
        self.tell(n, **news)

    async def put(self, fader: int, source: int):
        await self._say(f"SET FaCH#{fader} src_id={source}")
        await self._say(f"GET FaCH#{fader} src_id, src_name, ON_State")


class Dhd:
    def __init__(self, conf: dict, tell):
        self.conf, self.tell = conf, tell
        self.sources = {}
        self._ws, self._number, self._waits = None, 0, {}

    async def run(self):
        import aiohttp
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=None, sock_connect=5)) as s:
            async with s.ws_connect(f"ws://{self.conf['host']}:{self.conf['port']}/api/ws", heartbeat=20, max_msg_size=LARGEST) as self._ws:
                job = asyncio.create_task(self._begin())
                try:
                    async for m in self._ws:
                        if m.type != aiohttp.WSMsgType.TEXT:
                            break
                        self._take(json.loads(m.data))
                    await asyncio.wait([job], timeout=1)
                    if job.done() and job.exception():
                        raise job.exception()
                finally:
                    job.cancel()
                    self._ws = None
        raise OSError("The console closed the connection")

    async def _do(self, method: str, **more):
        if not self._ws:
            raise OSError("No connection")
        self._number += 1
        n, waits = self._number, asyncio.get_running_loop().create_future()
        self._waits[n] = waits
        try:
            await self._ws.send_json({"msgID": n, "method": method, **more})
            answer = await asyncio.wait_for(waits, 5)
        finally:
            self._waits.pop(n, None)
        if not answer.get("success"):
            raise Problem("The console refuses the token" if method == "auth" else "The console refuses this")
        return answer.get("payload")

    async def _begin(self):
        try:
            if self.conf["password"]:
                await self._do("auth", token=self.conf["password"])
            self._list(await self._do("get", path="/audio/mixers/0/sourcelist/"))
            faders = await self._do("get", path="/audio/mixers/0/faders/")
            self._faders(faders)
            for f in list(faders)[:MOST]:
                for name in ("on", "sourceid"):
                    await self._do("subscribe", path=f"/audio/mixers/0/faders/{f}/{name}")
            while True:     # the state may have changed before the subscription, and an older version tells nothing at the start
                self._faders(await self._do("get", path="/audio/mixers/0/faders/"))
                await asyncio.sleep(SLOW)
                self._list(await self._do("get", path="/audio/mixers/0/sourcelist/"))
        except BaseException:
            if self._ws:
                asyncio.ensure_future(self._ws.close())
            raise

    def _list(self, payload):
        rows = payload.values() if isinstance(payload, dict) else payload or []
        self.sources = {r["_sourceid"]: r.get("_label") or r.get("_defaultlabel") or f"Source {r['_sourceid']}" for r in rows if isinstance(r, dict) and r.get("_sourceid")}

    def _faders(self, payload):
        for f, about in (payload or {}).items():
            if isinstance(about, dict) and f.isdigit() and int(f) < MOST:
                news = {}
                if isinstance(about.get("sourceid"), int):
                    news = {"source": about["sourceid"], "name": self.sources.get(about["sourceid"], "")}
                if isinstance(about.get("on"), bool):
                    news["on"] = about["on"]
                self.tell(int(f) + 1, **news)

    def _take(self, m: dict):
        waits = self._waits.get(m.get("msgID"))
        if waits and not waits.done() and m.get("method") != "update":
            waits.set_result(m)
        elif m.get("method") == "update":
            try:
                self._faders(m["payload"]["audio"]["mixers"]["0"]["faders"])
            except (KeyError, TypeError):
                pass

    async def put(self, fader: int, source: int):
        await self._do("set", path=f"/audio/mixers/0/faders/{fader - 1}/sourceid", payload=source)


class Console:
    def __init__(self, engine):
        self.engine = engine
        self.faders = {}        # number -> {"source", "name", "on"}
        self.connected, self.error = False, ""
        self._desk = self._loop = self._task = None
        self._thread = None

    @property
    def conf(self) -> dict:
        return self.engine.conf["console"]

    # -- life
    def start(self):
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, name="console", daemon=True)
        self._thread.start()
        self._again()

    def stop(self):
        if self._loop:
            self._loop.call_soon_threadsafe(lambda: (self._task and self._task.cancel(), self._loop.call_later(0.2, self._loop.stop)))
            self._thread.join(2)

    def _again(self):
        def go():
            if self._task:
                self._task.cancel()
            self._task = self._loop.create_task(self._run()) if self.conf["kind"] else None
        self._loop.call_soon_threadsafe(go)

    async def _run(self):
        while True:
            self.faders, self.connected = {}, False
            conf = {k: self.conf[k] for k in ("host", "port", "password")}
            desk = self._desk = {"axia": Axia, "dhd": Dhd}[self.conf["kind"]]({**conf, "mine": self._mine}, self._tell)
            try:
                await desk.run()
            except asyncio.CancelledError:
                if self._desk is desk:
                    self._desk, self.connected, self.faders = None, False, {}
                raise
            except Problem as e:
                self.error = str(e)
            except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ValueError) as e:
                log.info("Console: %r", e)
                self.error = f"No connection with {self.conf['host']}"
            except Exception:  # noqa: BLE001
                log.exception("The console has a problem")
                self.error = "The console says something that Clara Studio does not understand"
            self._desk, self.connected, self.faders = None, False, {}
            self.engine.on_change()
            await asyncio.sleep(RETRY)

    # -- what the console tells
    def _mine(self) -> list:
        own = set(self.conf["feeds"].values())
        return [n for n, f in list(self.faders.items()) if f["source"] in own]

    def feed(self, fader: dict) -> str:
        """What of Clara Studio is on this fader."""
        return next((f for f, s in self.conf["feeds"].items() if s == fader["source"] and s is not None), "")

    def _tell(self, n: int, **news):
        old = self.faders.get(n)
        new = {"source": None, "name": "", "on": None, **(old or {}), **news}
        if new == old:
            return
        self.faders[n] = new
        self.connected, self.error = True, ""
        # Only a fader that was seen closed and now opens starts something. Not one that was open when the connection began,
        # and not another source on the fader.
        if old and old["source"] == new["source"] and old["on"] is not None and new["on"] is not None and old["on"] != new["on"]:
            threading.Thread(target=self._moved, args=(self.feed(new), new["on"]), daemon=True).start()
        self.engine.on_change()

    def _moved(self, feed: str, on: bool):
        if not feed.startswith("player-") or not self.conf["starts" if on else "stops"]:
            return
        letter, e = feed[-1].upper(), self.engine
        with e.lock:
            own = [i for i in e.items if i.get("letter") == letter and i["kind"] != "live"]
            playing = next((i for i in own if i.get("started") is not None and not i.get("cut")), None)
            item = next((i for i in own if i.get("started") is None), None) if on else playing
            if not item or (on and playing):
                return
            id = item["id"]
        try:
            e.sync.do("play" if on else "stop_item", {"id": id})
        except Problem as p:
            e.event("console", f"The fader of player {letter} did not {'start' if on else 'stop'} it", str(p))
        except Exception:  # noqa: BLE001
            log.exception("The fader did nothing")

    # -- the settings
    def state(self) -> dict:
        c = self.conf
        names = dict(self._desk.sources) if self._desk else {}
        names.update({f["source"]: f["name"] for f in self.faders.values() if f["name"] and f["source"]})
        outputs = {o["feed"]: o for o in self.engine.conf["outputs"] if o.get("feed")}
        return {"kind": c["kind"], "host": c["host"], "port": c["port"], "has_password": bool(c["password"]), "starts": c["starts"], "stops": c["stops"], "connected": self.connected, "error": self.error,
                "faders": [{"n": n, **f, "feed": self.feed(f)} for n, f in sorted(self.faders.items())],
                "sources": [{"id": i, "name": n} for i, n in sorted(names.items(), key=lambda x: x[1].lower())],
                "feeds": [{"id": f, "source": c["feeds"].get(f), "output": outputs[f]["id"] if f in outputs else "", "device": outputs[f]["device"] if f in outputs else None} for f in FEEDS]}

    def save_console(self, kind: str = None, host: str = None, port: int = None, password: str = None, starts: bool = None, stops: bool = None):
        c = dict(self.conf)
        if kind is not None:
            if kind and kind not in KINDS:
                raise Problem("Clara Studio does not know this console")
            if kind != c["kind"]:
                c.update(kind=kind, port=KINDS[kind][1] if kind else 0, password="", feeds={})
        if host is not None:
            host = str(host).strip()
            if c["kind"] and not re.fullmatch(r"[A-Za-z0-9.\-]{1,200}", host):
                raise Problem("Fill in the address of the console, for example 192.168.1.50")
            if host != c["host"]:
                c["password"] = ""      # never to another address
            c["host"] = host
        if port:
            if not 0 < int(port) < 65536:
                raise Problem("This port does not exist")
            c["port"] = int(port)
        if password is not None:
            if re.search(r"[\r\n]", str(password)):
                raise Problem("This password cannot be used")
            c["password"] = str(password)
        for name, value in (("starts", starts), ("stops", stops)):
            if value is not None:
                c[name] = bool(value)
        again = any(c[k] != self.conf[k] for k in ("kind", "host", "port", "password"))
        self.engine.conf["console"] = c
        config.save(self.engine.conf)
        if again:
            self.error = ""
            self._again()
        self.engine.on_change()

    def set_feed(self, id: str, source: int = None, device: str = None):
        """source: which source of the console this is. device: the sound card that the console hears it on, "" for the one of Windows."""
        if id not in FEEDS:
            raise Problem("Clara Studio does not have this")
        if source is not None:
            source = int(source)
            if source and any(s == source for f, s in self.conf["feeds"].items() if f != id):
                raise Problem("This source is already used for something else of Clara Studio")
            feeds = {f: s for f, s in self.conf["feeds"].items() if f != id}
            self.engine.conf["console"] = {**self.conf, "feeds": {**feeds, **({id: source} if source else {})}}
            config.save(self.engine.conf)
        if device is not None:
            old = next((o for o in self.engine.conf["outputs"] if o.get("feed") == id), None)
            self.engine.save_output(id=old and old["id"], name=old["name"] if old else "Carts" if id == "carts" else f"Player {id[-1].upper()}", kind="soundcard", device=device, feed=id)
        self.engine.on_change()

    def set_fader(self, n: int, source: int):
        """Puts a source on a fader of the console, because somebody asks for it."""
        n, source, desk = int(n), int(source), self._desk
        if not desk or not self.connected or n not in self.faders:
            raise Problem("There is no connection with the console")
        if source not in desk.sources and not any(f["source"] == source for f in self.faders.values()) and source not in self.conf["feeds"].values():
            raise Problem("The console does not have this source")
        try:
            asyncio.run_coroutine_threadsafe(desk.put(n, source), self._loop).result(6)
        except (OSError, TimeoutError, asyncio.TimeoutError):
            raise Problem("The console does not answer") from None
        end = time.monotonic() + 3
        while time.monotonic() < end:
            if self.faders.get(n, {}).get("source") == source:
                return
            time.sleep(0.05)
        raise Problem("The console did not take this source. Maybe it may not be on this fader, or it is on another one")
