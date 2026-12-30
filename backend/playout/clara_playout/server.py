"""The page of Clara Studio on this computer, and the way it talks to the engine. Only this computer can connect,
and in a browser only the page itself and the Clara Frames website."""
import asyncio
import json
import logging
import re
import shutil
import uuid
from pathlib import Path

from aiohttp import WSCloseCode, WSMsgType, web

from . import __version__
from .config import EDITION, PORT, Problem, allowed_origins
from .engine import Engine

log = logging.getLogger("playout")

WEB = Path(__file__).parent / "web"
COMMANDS = {
    "add", "add_live", "move", "remove", "undo", "clear", "link", "set_start", "set_mix", "play", "pause", "stop_item", "back_to_playlist", "set_mode",
    "cart", "save_cart", "save_bank", "preview", "preview_mix", "set_headphones", "save_output", "remove_output", "switch_output",
    "set_processing", "save_preset", "measure", "set_watchdog", "test_watchdog", "set_rules", "devices", "microphones", "search", "update_media", "remove_media",
    "wave", "history", "week", "hour", "save_show", "remove_show", "save_template", "fill", "save_hour", "clear_hour",
    "ads", "ad_spots", "save_ad_sounds", "save_ad_time", "remove_ad_time", "save_ad_spot", "remove_ad_spot", "save_ad_block",
    "save_news", "save_news_source", "trust_news_server", "save_news_time", "remove_news_time", "refresh_news",
    "set_link", "save_bus", "remove_bus", "save_input", "remove_input", "test_card", "save_edition", "open_edition", "remove_edition", "set_trim", "set_players", "set_warning", "join_sync", "leave_sync", "take_lead", "sync_key", "finish_setup", "folders", "add_folder"}
SAFE = {"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; "
                                   f"connect-src 'self' ws://127.0.0.1:{PORT} ws://localhost:{PORT}; frame-ancestors 'none'"}
LARGEST = 20 * 2**30


class Server:
    def __init__(self, engine: Engine, port: int = PORT):
        self.engine, self.port = engine, port
        self.clients = set()
        self.changed = asyncio.Event()
        self.quit = asyncio.Event()

    def app(self) -> web.Application:
        app = web.Application(client_max_size=1024)
        app.router.add_get("/alive", self.alive)
        app.router.add_get("/ws", self.ws)
        app.router.add_route("OPTIONS", "/import", self.preflight)
        app.router.add_post("/import", self.take)
        app.router.add_post("/quit", self.stop)
        app.router.add_get("/{name:[\\w.-]*}", self.page)
        app.on_startup.append(self._startup)
        app.on_shutdown.append(self._shutdown)
        return app

    async def _startup(self, _app):
        loop = asyncio.get_running_loop()
        self.engine.on_change = lambda: loop.call_soon_threadsafe(self.changed.set)
        self.tasks = [asyncio.create_task(self._send_state()), asyncio.create_task(self._send_meters())]

    async def _shutdown(self, _app):
        self.engine.on_change = lambda: None
        for task in self.tasks:
            task.cancel()
        for ws in list(self.clients):
            await ws.close(code=WSCloseCode.GOING_AWAY)

    # -- who may come in
    def _own(self) -> set:
        return {f"http://127.0.0.1:{self.port}", f"http://localhost:{self.port}"}

    def _check(self, request):
        # Another website can point its own name at this computer, but then the name gives it away.
        if f"http://{request.host}" not in self._own():
            raise web.HTTPForbidden()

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
        state = {"version": __version__, "edition": EDITION, "pages": len(self.clients), "ok": ok, "on_air": any(o.state == "running" for o in self.engine.outputs.values()) and
                 any(i.get("started") is not None for i in self.engine.items)}
        return web.json_response(state, status=200 if ok else 503, headers=SAFE)

    async def stop(self, request):
        self._check(request)
        if "X-Clara" not in request.headers:    # a browser does not let another website send this
            raise web.HTTPForbidden()
        self.quit.set()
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
        target = files / f"{uuid.uuid4().hex}{suffix}"
        size = 0
        try:
            with open(target, "wb") as f:
                async for part in request.content.iter_chunked(1 << 20):
                    size += len(part)
                    if size > LARGEST or shutil.disk_usage(files).free < 2**30:
                        raise Problem(f"{name}: there is not enough room on this computer")
                    await asyncio.to_thread(f.write, part)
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
            await ws.send_json(await self._state())
            self.clients.add(ws)
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    asyncio.create_task(self._command(ws, msg.data))
        finally:
            self.clients.discard(ws)
        return ws

    async def _state(self) -> dict:
        state = await asyncio.to_thread(self.engine.state)
        return {"type": "state", "state": state, "now": self.engine.clock.now()}

    async def _command(self, ws, raw):
        reply = {"type": "reply", "id": None, "ok": True}
        try:
            data = json.loads(raw)
            reply["id"] = data.get("id")
            name, args = data.get("cmd"), data.get("args") or {}
            if name not in COMMANDS:
                raise Problem("Unknown command. Is Clara Studio up to date?")
            reply["result"] = await asyncio.to_thread(lambda: self.engine.sync.do(name, args))
        except Problem as e:
            reply.update(ok=False, error=str(e))
        except (TypeError, ValueError, AttributeError, KeyError, IndexError):
            log.exception("Command failed")
            reply.update(ok=False, error="Clara Studio did not understand this")
        except Exception as e:  # noqa: BLE001 - tell the user instead of closing the connection
            log.exception("Command failed")
            reply.update(ok=False, error=str(e))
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
                    await self._broadcast(await self._state())
                except Exception:  # noqa: BLE001
                    log.exception("The page is not up to date")
            await asyncio.sleep(0.05)

    async def _send_meters(self):
        while True:
            await asyncio.sleep(0.1)
            if self.clients:
                await self._broadcast({"type": "meters", "meters": self.engine.meters()})
