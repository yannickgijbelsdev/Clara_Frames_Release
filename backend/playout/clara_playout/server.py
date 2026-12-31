"""The page of Clara Studio on this computer, and the way it talks to the engine. Only this computer can connect,
and in a browser only the page itself and the Clara Frames website."""
import asyncio
import faulthandler
import html
import json
import logging
import os
import re
import secrets
import shutil
import struct
import time
import uuid
from pathlib import Path

from aiohttp import WSCloseCode, WSMsgType, web

from . import __version__, accounts, browser
from .config import EDITION, PORT, WEB as ON_SERVER, Problem, allowed_origins
from .engine import Engine

log = logging.getLogger("playout")

WEB = Path(__file__).parent / "web"
ASSETS = os.environ.get("CLARA_ASSETS", "https://*.your-objectstorage.com")      # where Clara Frames keeps them
SAFE = {"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": f"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: {ASSETS}; media-src 'self' blob: {ASSETS}; frame-src {ASSETS}; "
                                   f"connect-src 'self' ws://127.0.0.1:{PORT} ws://localhost:{PORT}; frame-ancestors 'none'"}
LARGEST = (1 if ON_SERVER else 20) * 2**30
STUCK = 3.5         # seconds without an answer: then it is noted where every part is, before the supervisor starts it again
WAITING = 150       # pieces of sound for one page. A connection that is slower than this misses some
BACK = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clara Studio</title><meta name="viewport" content="width=device-width"><link rel="icon" href="mark.png"><link rel="stylesheet" href="app.css">
<style>body{margin:0;background:#141516}</style></head><body><div class="cs"><div class="hello"><img src="mark.png" alt=""><h1>%TITLE%</h1><p class="dim">%TEXT%</p></div></div></body></html>"""


class Server:
    def __init__(self, engine: Engine, port: int = PORT):
        self.engine, self.port = engine, port
        self.clients = {}       # connection -> the session of who is signed in on that page
        self.pages = {}         # connection -> the page it belongs to, that also has a connection for the sound
        self.listening = set()  # connections for sound
        self.listener = ""      # the page that listens to something before it goes on air
        self.changed = asyncio.Event()
        self.quit = asyncio.Event()
        self.noted = -60.0      # when it was written down that something stands still

    @staticmethod
    def _where():
        """What every thread does now, in engine.txt."""
        try:
            faulthandler.dump_traceback(all_threads=True)
        except (OSError, ValueError, AttributeError, RuntimeError):     # nowhere to write it
            pass

    async def _note_stuck(self):
        """When this loop itself stands still nobody can ask it anything, so that is prepared beforehand."""
        try:
            while True:
                faulthandler.dump_traceback_later(STUCK)
                await asyncio.sleep(1)
        except (OSError, ValueError, AttributeError, RuntimeError):
            pass
        finally:
            faulthandler.cancel_dump_traceback_later()

    def app(self) -> web.Application:
        app = web.Application(client_max_size=1024)
        app.router.add_get("/alive", self.alive)
        app.router.add_get("/ws", self.ws)
        app.router.add_get("/sound", self.sound)
        app.router.add_route("OPTIONS", "/import", self.preflight)
        app.router.add_post("/import", self.take)
        app.router.add_post("/signed-in", self.signed_in)
        app.router.add_post("/quit", self.stop)
        app.router.add_post("/leave", self.leave)
        app.router.add_get("/{name:[\\w.-]*}", self.page)
        app.on_startup.append(self._startup)
        app.on_shutdown.append(self._shutdown)
        return app

    async def _startup(self, _app):
        loop = asyncio.get_running_loop()
        self.engine.on_change = lambda: loop.call_soon_threadsafe(self.changed.set)
        self.tasks = [asyncio.create_task(self._send_state()), asyncio.create_task(self._send_meters()), *([] if ON_SERVER else [asyncio.create_task(self._note_stuck())])]

    async def _shutdown(self, _app):
        self.engine.on_change = lambda: None
        for task in self.tasks:
            task.cancel()
        for ws in [*self.clients, *self.listening]:
            await ws.close(code=WSCloseCode.GOING_AWAY)

    # -- who may come in
    def _own(self) -> set:
        return {f"http://127.0.0.1:{self.port}", f"http://localhost:{self.port}"}

    def _check(self, request):
        # Another website can point its own name at this computer, but then the name gives it away.
        if f"http://{request.host}" not in self._own():
            raise web.HTTPForbidden()
        if ON_SERVER and not secrets.compare_digest(request.headers.get("X-Clara-Key", "").encode(), browser.KEY.encode()):
            raise web.HTTPForbidden()       # other programs on the server

    def _check_origin(self, request) -> str:
        self._check(request)
        origin = request.headers.get("Origin")
        if origin not in self._own() | allowed_origins():
            raise web.HTTPForbidden(text="Only Clara Studio can do this")
        return origin

    # -- pages
    async def page(self, request):
        self._check(request)
        name = request.match_info["name"] or "index.html"
        file = WEB / name
        if file.parent != WEB or not file.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(file, headers=SAFE)

    async def alive(self, request):
        self._check(request)
        ok = self.engine.alive()
        if not ok and time.monotonic() - self.noted > 60:
            self.noted = time.monotonic()
            log.warning("This part stands still: %s", self.engine.stands_still())
            self._where()
        state = {"version": __version__, "edition": EDITION, "pages": len(self.clients), "agreed": self.engine.accounts.agreed, "leaving": self.engine.updates.leaving, "ok": ok, "on_air": any(o.state == "running" for o in self.engine.outputs.values()) and
                 any(i.get("started") is not None for i in self.engine.items), "streams": any(o["kind"] == "icecast" and o.get("on", True) for o in self.engine.conf["outputs"])}
        return web.json_response(state, status=200 if ok else 503, headers=SAFE)

    async def signed_in(self, request):
        """The browser comes back from Clara Frames. Whoever sends this must know the code of the window that waits."""
        self._check(request)
        # From https to this computer most browsers do not tell where it comes from.
        if request.headers.get("Origin", "null") not in {"null"} | self._own() | allowed_origins():
            raise web.HTTPForbidden()
        form = await request.post()
        try:
            name = await asyncio.to_thread(self.engine.accounts.agree, str(form.get("code", "")), str(form.get("key", "")))
            title, text = "You are signed in", f"Hello {name}. Go on in Clara Studio. You can close this page."
        except Problem as e:
            title, text = "Not signed in", str(e)
        self.changed.set()
        return web.Response(text=BACK.replace("%TITLE%", title).replace("%TEXT%", html.escape(text)), content_type="text/html", headers={**SAFE, "Cache-Control": "no-store"})

    async def stop(self, request):
        self._check(request)
        if "X-Clara" not in request.headers:    # a browser does not let another website send this
            raise web.HTTPForbidden()
        self.quit.set()
        return web.Response()

    async def leave(self, request):
        """Another edition installs an update: the window of this one closes."""
        self._check(request)
        if "X-Clara" not in request.headers:
            raise web.HTTPForbidden()
        self.engine.updates.leaving = True
        return web.Response()

    async def preflight(self, request):
        origin = self._check_origin(request)
        return web.Response(headers={"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "content-type",
                                     "Access-Control-Allow-Private-Network": "true", "Vary": "Origin"})

    async def take(self, request):
        """A file from the page: it is copied to the database of this computer."""
        origin = self._check_origin(request)
        headers = {"Access-Control-Allow-Origin": origin, "Vary": "Origin"}
        name = Path(request.query.get("name", "").replace("\\", "/")).name[:200]
        suffix = re.sub(r"[^.\w]", "", Path(name).suffix.lower())[:6]
        files = self.engine.library.files
        # A file can come in pieces, for a server that takes no large ones: they have the same `part`, and `at` is where a piece starts.
        if self.engine.sync.watch and request.query.get("kind", "song") != "voice":
            return web.json_response({"error": "This computer only monitors and records. Add files at the computer that is on air"}, status=400, headers=headers)
        part, at = request.query.get("part", ""), request.query.get("at", "0")
        if part and not re.fullmatch(r"[0-9a-f]{32}", part) or not re.fullmatch(r"\d{1,12}", at):
            raise web.HTTPBadRequest()
        target = files / f"{part or uuid.uuid4().hex}{suffix}"
        size = int(at)
        try:
            if size != (target.stat().st_size if target.exists() else 0):
                raise Problem(f"{name}: a piece is missing. Try it again")
            with open(target, "ab") as f:
                async for part in request.content.iter_chunked(1 << 20):
                    size += len(part)
                    if size > LARGEST or shutil.disk_usage(files).free < 2**30:
                        raise Problem(f"{name}: there is not enough room on this computer")
                    await asyncio.to_thread(f.write, part)
            if "more" in request.query:
                return web.json_response({"at": size}, headers=headers)
            if self.engine.library.keep:
                await asyncio.to_thread(self.engine.library.keep.take, target)
            media = await asyncio.to_thread(self.engine.library.add, target, name, request.query.get("kind", "song"), request.query.get("category", ""),
                                            request.query.get("title", ""), request.query.get("artist", ""))
        except Problem as e:
            target.unlink(missing_ok=True)
            return web.json_response({"error": str(e)}, status=400, headers=headers)
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        return web.json_response({"media": media}, headers=headers)

    # -- the page and the engine
    async def ws(self, request):
        self._check_origin(request)
        ws = web.WebSocketResponse(heartbeat=15, max_msg_size=1 << 20)
        await ws.prepare(request)
        try:
            await ws.send_json({"type": "hello", "version": __version__})
            self.clients[ws], self.pages[ws] = "", request.query.get("page", "")[:40]
            await self._send(ws, (await self._states())(""))
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    asyncio.create_task(self._command(ws, msg.data))
        finally:
            self.clients.pop(ws, None)
            self.pages.pop(ws, None)
        return ws

    async def sound(self, request):
        """What is on air, for a page that plays it itself. Each piece: the time it belongs to and if it is for the headphones, two numbers
        of 8 bytes, and then the samples. The headphones are only for the page that asked for them."""
        self._check_origin(request)
        ws, page, loop = web.WebSocketResponse(heartbeat=15, max_msg_size=1024), request.query.get("page", "")[:40], asyncio.get_running_loop()
        await ws.prepare(request)
        todo = asyncio.Queue(WAITING)

        def put(piece):
            if todo.full():
                todo.get_nowait()
            todo.put_nowait(piece)

        def ear(phones, at, data):
            if not phones or page == self.listener:
                loop.call_soon_threadsafe(put, struct.pack("<dd", at, phones) + data)

        async def send():
            while True:
                await ws.send_bytes(await todo.get())
        sending = asyncio.create_task(send())
        self.engine.ears.append(ear)
        self.listening.add(ws)
        try:
            async for _ in ws:
                pass
        finally:
            self.engine.ears.remove(ear)
            self.listening.discard(ws)
            sending.cancel()
            await asyncio.gather(sending, return_exceptions=True)
        return ws

    async def _states(self):
        """What is new, as text for one page: without what that person may not open."""
        state, now, made = await asyncio.to_thread(self.engine.state), self.engine.clock.now(), {}

        def text(session: str) -> str:
            who = self.engine.accounts.who(session)
            rights = self.engine.accounts.rights(who)
            key = (rights, session)
            if key not in made:
                mine = {k: v for k, v in state.items() if k not in accounts.SHOWS or accounts.SHOWS[k] in rights}
                me = {"rights": rights, **({k: who[k] for k in ("id", "name", "email", "admin")} if who else {})}
                made[key] = json.dumps({"type": "state", "state": {**mine, "me": me}, "now": now})
            return made[key]
        return text

    async def _command(self, ws, raw):
        reply = {"type": "reply", "id": None}
        try:
            data = json.loads(raw)
            reply["id"] = data.get("id")
            name, args, session = data.get("cmd"), data.get("args") or {}, self.clients.get(ws, "")
        except (ValueError, AttributeError):
            return
        if name in ("preview", "preview_mix"):
            self.listener = self.pages.get(ws, "")
        reply.update(await asyncio.to_thread(lambda: accounts.perform(self.engine, name, args, self.engine.accounts.who(session), session=session)))
        if reply["ok"] and name in accounts.OWN and ws in self.clients:
            if name == "sign_out":
                self.clients[ws] = ""
            elif isinstance(reply["result"], dict) and "session" in reply["result"]:
                self.clients[ws] = reply["result"]["session"]
            await self._send(ws, (await self._states())(self.clients[ws]))      # the page is right before the answer comes
        self.changed.set()
        await self._send(ws, json.dumps(reply))

    @staticmethod
    async def _send(ws, text):
        try:
            await asyncio.wait_for(ws.send_str(text), 5)
        except (ConnectionError, RuntimeError, asyncio.TimeoutError):
            pass

    async def _broadcast(self, message):
        text = json.dumps(message)
        await asyncio.gather(*(self._send(ws, text) for ws in list(self.clients)))

    async def _send_state(self):
        while True:
            try:
                await asyncio.wait_for(self.changed.wait(), 1)
            except asyncio.TimeoutError:
                pass
            self.changed.clear()
            if self.clients:
                try:
                    text = await self._states()
                    await asyncio.gather(*(self._send(ws, text(session)) for ws, session in list(self.clients.items())))
                except Exception:  # noqa: BLE001
                    log.exception("The page is not up to date")
            await asyncio.sleep(0.05)

    async def _send_meters(self):
        while True:
            await asyncio.sleep(0.1)
            if self.clients:
                await self._broadcast({"type": "meters", "meters": self.engine.meters()})
