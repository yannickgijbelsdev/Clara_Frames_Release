"""The connection with the Studio page in Clara Frames. Only this computer can connect, and in a
browser only the Clara Frames website."""
import asyncio
import json
import logging
import threading
from pathlib import Path

from aiohttp import WSCloseCode, WSMsgType, web

from . import __version__
from .config import PORT, allowed_origins
from .engine import Engine, Problem
from .window import shortcuts

log = logging.getLogger("studio")

COMMANDS = {"add_input", "update_input", "remove_input", "restart_input", "set_preview", "take", "fade_to_black",
            "set_transition", "add_overlay", "show_overlay", "remove_overlay", "save_output", "remove_output",
            "start_output", "stop_output", "set_format", "scan", "connect_clara", "disconnect_clara",
            "clara_endpoints", "add_clara_endpoint", "set_auto_cut", "set_talk", "set_volume", "set_processing", "set_vmix", "end_pause",
            "connect_frames", "set_share", "set_project", "set_clips", "conversation_text", "open_conversation", "delete_conversation"}

WINDOW = Path(__file__).parent / "window"
# The page of the window is for this computer alone: no other website may show it or load a part of it.
PRIVATE = {"Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
           "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'"}


class Server:
    def __init__(self, engine: Engine, port: int = PORT):
        self.engine, self.port = engine, port
        self.clients = {}   # websocket -> the newest picture per input that still has to be sent
        self.changed = asyncio.Event()
        self.loop = None
        self.on_show = None     # brings the window to the front
        self.on_folder = None   # lets the user choose a folder

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_get("/", self.home)
        app.router.add_get("/mark.png", self.mark)
        app.router.add_get("/status", self.status)
        app.router.add_get("/picture.jpg", self.picture)
        app.router.add_post("/show", self.show)
        app.router.add_post("/shortcut/{place}", self.shortcut)
        app.router.add_get("/ws", self.ws)
        app.on_startup.append(self._startup)
        app.on_shutdown.append(self._shutdown)
        return app

    async def _startup(self, _app):
        self.loop = asyncio.get_running_loop()
        self.engine.on_thumb = lambda name, jpeg: self.loop.call_soon_threadsafe(self._thumb, name, jpeg)
        self.engine.on_change = lambda: self.loop.call_soon_threadsafe(self.changed.set)
        self.tasks = [asyncio.create_task(self._send_state()), asyncio.create_task(self._send_levels()),
                      asyncio.create_task(self._watch_devices())]

    async def _shutdown(self, _app):
        for task in self.tasks:
            task.cancel()
        for ws in list(self.clients):
            await ws.close(code=WSCloseCode.GOING_AWAY)

    def _allowed_host(self, request) -> bool:
        # Another website can point its own name at this computer, but then the name gives it away.
        return request.host in (f"127.0.0.1:{self.port}", f"localhost:{self.port}")

    def _check(self, request):
        if not self._allowed_host(request):
            raise web.HTTPForbidden()

    async def home(self, request):
        self._check(request)
        return web.FileResponse(WINDOW / "index.html", headers=PRIVATE)

    async def mark(self, request):
        self._check(request)
        return web.FileResponse(WINDOW / "mark.png", headers=PRIVATE)

    async def picture(self, request):
        self._check(request)
        if not self.engine.picture:
            raise web.HTTPNotFound()
        return web.Response(body=self.engine.picture, content_type="image/jpeg", headers=PRIVATE)

    def _check_change(self, request):
        self._check(request)
        if "X-Studio" not in request.headers:   # a browser does not let another website send this
            raise web.HTTPForbidden()

    async def show(self, request):
        self._check_change(request)
        if self.on_show:
            threading.Thread(target=self.on_show, daemon=True).start()     # the answer does not wait for the window
        return web.Response()

    async def shortcut(self, request):
        """Makes a shortcut to the program. Elsewhere: in a folder that the user chooses in a window of Windows."""
        self._check_change(request)
        place = request.match_info["place"]
        try:
            if place in shortcuts.FOLDERS:
                await asyncio.to_thread(shortcuts.make_in, place)
            elif place == "elsewhere" and self.on_folder:
                where = await asyncio.to_thread(self.on_folder)
                if not where:
                    return web.json_response({"made": False}, headers=PRIVATE)
                await asyncio.to_thread(shortcuts.make_elsewhere, where)
            else:
                raise web.HTTPNotFound()
        except Problem as e:
            return web.json_response({"made": False, "error": str(e)}, headers=PRIVATE)
        return web.json_response({"made": True}, headers=PRIVATE)

    def busy(self) -> bool:
        return self.engine.on_air or bool(self.engine.clips.now) or bool(self.engine.sharing.sending)

    async def status(self, request):
        """What the window shows. No keys, addresses or errors."""
        self._check(request)
        engine = self.engine
        link, reached = engine.conf["frames"], engine.reporter.reached
        outputs = [{"name": spec["name"], "record": o.kind == "record", "state": o.state, "since": o.live_since}
                   for spec in list(engine.conf["outputs"]) if (o := engine.outputs.get(spec["id"]))]
        conversation = engine.clips.now
        if conversation:
            outputs.append({"name": "Conversation", "record": True, "state": "running", "since": conversation.details["started"]})
        outputs += [{"name": name, "record": False, "shared": True, "state": "running", "since": None} for name in engine.sharing.sending]
        return web.json_response({
            "version": __version__, "project": engine.conf["project"] if link else "", "page_open": bool(self.clients),
            "url": link["url"] if link else "https://frames.koodh.com",
            "link": "none" if not link else "waiting" if reached is None else "connected" if reached else "lost",
            "shortcuts": await asyncio.to_thread(shortcuts.state), "outputs": outputs}, headers=PRIVATE)

    async def ws(self, request):
        if not self._allowed_host(request) or request.headers.get("Origin") not in allowed_origins():
            raise web.HTTPForbidden(text="Only Clara Frames can control the studio")
        ws = web.WebSocketResponse(heartbeat=15, max_msg_size=64 * 1024)
        await ws.prepare(request)
        self.clients[ws] = {}
        new_picture = self.clients[ws]["event"] = asyncio.Event()
        sender = asyncio.create_task(self._send_pictures(ws, new_picture))
        try:
            await ws.send_json({"type": "hello", "version": __version__})
            await ws.send_json({"type": "state", "state": self.engine.state()})
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    asyncio.create_task(self._command(ws, msg.data))
        finally:
            sender.cancel()
            self.clients.pop(ws, None)
        return ws

    async def _command(self, ws, raw):
        reply = {"type": "reply", "id": None, "ok": True}
        try:
            data = json.loads(raw)
            reply["id"] = data.get("id")
            name, args = data.get("cmd"), data.get("args") or {}
            if name not in COMMANDS:
                raise Problem("Unknown command. Is Clara Frames Studio up to date?")
            reply["result"] = await asyncio.to_thread(getattr(self.engine, name), **args)
        except Problem as e:
            reply.update(ok=False, error=str(e))
        except (TypeError, ValueError, AttributeError, KeyError):
            log.exception("Command failed")
            reply.update(ok=False, error="Clara Frames Studio did not understand this")
        except Exception as e:  # noqa: BLE001 - tell the user instead of closing the connection
            log.exception("Command failed")
            reply.update(ok=False, error=str(e))
        self.changed.set()
        await self._send(ws, json.dumps(reply))

    @staticmethod
    async def _send(ws, data):
        try:
            await (ws.send_bytes(data) if isinstance(data, bytes) else ws.send_str(data))
        except (ConnectionError, RuntimeError):
            pass

    async def _broadcast(self, message):
        text = json.dumps(message)
        for ws in list(self.clients):
            await self._send(ws, text)

    async def _send_state(self):
        last = None
        while True:
            try:
                await asyncio.wait_for(self.changed.wait(), 0.5)
            except asyncio.TimeoutError:
                pass
            self.changed.clear()
            state = self.engine.state()
            if state != last and self.clients:
                last = state
                await self._broadcast({"type": "state", "state": state})

    async def _send_levels(self):
        while True:
            await asyncio.sleep(0.1)
            if self.clients:
                await self._broadcast({"type": "levels", "levels": self.engine.levels()})

    async def _watch_devices(self):
        while True:
            await asyncio.sleep(5)
            if self.clients:
                await asyncio.to_thread(self.engine.scan)

    def _thumb(self, name, jpeg):
        for waiting in self.clients.values():
            waiting[name] = jpeg
            waiting["event"].set()

    async def _send_pictures(self, ws, event):
        """A picture is its name, a zero byte and the JPEG. A slow browser skips pictures."""
        while True:
            await event.wait()
            event.clear()
            waiting = self.clients.get(ws, {})
            for name in [n for n in waiting if n != "event"]:
                jpeg = waiting.pop(name, None)
                if jpeg:
                    await self._send(ws, name.encode() + b"\0" + jpeg)
