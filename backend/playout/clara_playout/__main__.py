import asyncio
import logging
import logging.handlers
import os
import sys

from . import editions, starting
from .config import PORT, WEB, home


def _log(name):
    folder = home()
    folder.mkdir(parents=True, exist_ok=True)
    handlers = [logging.handlers.RotatingFileHandler(folder / name, maxBytes=2_000_000, backupCount=3, encoding="utf-8")]
    if sys.stderr:  # not in the window of Windows
        handlers.append(logging.StreamHandler())
    logging.basicConfig(level=logging.INFO, handlers=handlers, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)


async def _serve():
    from aiohttp import web

    starting.step("engine")
    keep = None
    if WEB:
        from .browser import prepare
        keep = await asyncio.to_thread(prepare)
    from .engine import Engine
    from .library import Library
    from .server import Server
    starting.step("engine", "Ready", "ok")

    starting.step("database")
    library = Library()
    library.keep = keep
    starting.step("database", starting.count(library.search(limit=1)["total"], "file", "files"), "ok")
    starting.step("playlist")
    engine = Engine(library)
    starting.step("playlist", starting.count(len(engine.items), "item", "items"), "ok")
    starting.step("music")
    server = Server(engine)
    runner = web.AppRunner(server.app())
    await runner.setup()
    # The door first: a second engine must never play as well.
    await web.TCPSite(runner, "127.0.0.1", PORT).start()
    await asyncio.to_thread(engine.start)
    starting.follow(engine)
    if keep:
        keep.start(library)
    try:
        await server.quit.wait()
    finally:
        await runner.cleanup()
        await asyncio.to_thread(engine.stop)
        if keep:
            await asyncio.to_thread(keep.stop)


def main():
    if not PORT:
        return      # this edition was removed
    # One that is there already (another edition, or GStreamer on this computer) makes GStreamer add its folder in a way that Python does not find.
    os.environ.pop("GST_PYTHONPATH_1_0", None)
    if sys.argv[1:] == ["serve"]:
        _log("engine.log")
        if sys.platform == "win32":
            import ctypes
            ctypes.windll.winmm.timeBeginPeriod(1)      # Windows wakes up threads every 16 ms, unless somebody asks
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)  # no sleep while Clara Studio is open
        return asyncio.run(_serve())
    if sys.argv[1:] == ["check"]:       # on the server, right after installing
        from .browser import try_out
        return print(try_out())
    if sys.argv[1:] == ["picture"]:     # the pictures of one output, see picture.py
        logging.basicConfig(level=logging.INFO, format="%(asctime)s picture %(levelname)s %(message)s")
        from .picture import main as picture
        return picture()
    if sys.argv[1:2] == ["draw"]:       # makes a video of an asset, see draw.py
        import json
        from .draw import main as draw
        return draw(json.loads(sys.argv[2]))
    _log("window.log")
    if sys.platform == "win32":
        from . import window
        return window.run()
    from .supervisor import Supervisor
    supervisor = Supervisor()
    supervisor.start()
    editions.open_others()
    print(f"Clara Studio is running: http://127.0.0.1:{PORT}", flush=True)
    try:
        while True:
            supervisor.thread.join(3600)
    except KeyboardInterrupt:
        supervisor.stop()


if __name__ == "__main__":
    main()
