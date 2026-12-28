import logging
import logging.handlers
import sys

from .config import PORT, Store, config_dir


def main():
    folder = config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    handlers = [logging.handlers.RotatingFileHandler(folder / "studio.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")]
    if sys.stderr:  # not in the window of Windows
        handlers.append(logging.StreamHandler())
    logging.basicConfig(level=logging.INFO, handlers=handlers, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)

    from aiohttp import web

    from .engine import Engine
    from .server import Server

    engine = Engine(Store())
    server = Server(engine)
    app = server.app()

    async def start(_app):
        import asyncio
        await asyncio.to_thread(engine.start)

    async def stop(_app):
        import asyncio
        await asyncio.to_thread(engine.stop)

    app.on_startup.append(start)
    app.on_cleanup.append(stop)
    if sys.platform == "win32":
        from . import window
        return window.run(app, server)
    print("Clara Frames Studio is running. Keep this window open and go to the Studio page in Clara Frames.", flush=True)
    web.run_app(app, host="127.0.0.1", port=PORT, print=None)


if __name__ == "__main__":
    main()
