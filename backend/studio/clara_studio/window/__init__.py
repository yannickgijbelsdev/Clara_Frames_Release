"""The window of the program on Windows. It shows the page that the program itself serves on this computer."""
import asyncio
import ctypes
import logging
import threading
import urllib.request
from pathlib import Path

from aiohttp import web

from ..config import PORT

log = logging.getLogger("studio")

FOLDER = Path(__file__).parent
TITLE = "Clara Frames Studio"
PATIENCE = 5
ADDRESS = f"http://127.0.0.1:{PORT}"
WAIT = """<body style="margin:0;height:100vh;display:grid;place-items:center;background:#f3f4f7;color:#63636e;
font:15px 'Segoe UI',sans-serif;text-align:center;padding:24px;box-sizing:border-box"><div>%s</div></body>"""


def message(text: str):
    ctypes.windll.user32.MessageBoxW(None, text, TITLE, 0x40)


def show_running() -> bool:
    """A second start brings the window of the first one to the front."""
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
                urllib.request.Request(ADDRESS + "/show", b"", headers={"X-Studio": "1"}), timeout=PATIENCE) as answer:
            return answer.status == 200
    except TimeoutError:    # it took the call but is too busy to answer: a second one next to it helps nobody
        return True
    except OSError:
        return False


class Service:
    """The program itself, in its own thread: Windows wants the window in the main one."""
    def __init__(self, app: web.Application):
        self.app, self.error = app, None
        self.ready, self.ended = threading.Event(), threading.Event()
        self.loop = asyncio.new_event_loop()
        self.done = asyncio.Event()
        self.thread = threading.Thread(target=self._run, name="studio")

    def _run(self):
        try:
            self.loop.run_until_complete(self._serve())
        except Exception as e:  # noqa: BLE001 - the window shows it
            log.exception("The Studio does not start")
            self.error = e
        finally:
            self.ready.set()
            self.ended.set()

    async def _serve(self):
        runner = web.AppRunner(self.app)
        try:
            await runner.setup()
            await web.TCPSite(runner, "127.0.0.1", PORT).start()
            self.ready.set()
            await self.done.wait()
        finally:
            await runner.cleanup()

    def stop(self):
        self.loop.call_soon_threadsafe(self.done.set)


def run(app: web.Application, server):
    if show_running():
        return
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Koodh.ClaraFramesStudio")  # its own icon in the taskbar
    service = Service(app)
    service.thread.start()
    try:
        _window(service, server)
    except Exception:  # noqa: BLE001 - a broadcast must also work on a computer that cannot draw the window
        log.exception("The window does not open")
        service.ready.wait()
        message(f"The Studio does not start: {service.error}" if service.error else
                "Clara Frames Studio is running, but its window cannot open. Go to the Studio page in Clara Frames.\n\n"
                "Press OK to stop the Studio.")
    if not service.ended.is_set():
        service.stop()
        service.thread.join()


def _window(service: Service, server):
    import webview

    window = webview.create_window(TITLE, html=WAIT % "Starting Clara Frames Studio", width=460, height=720,
                                   min_size=(400, 560), background_color="#f3f4f7")

    def to_front():
        window.restore()
        window.show()
    server.on_show = to_front

    def choose_folder():
        chosen = window.create_file_dialog(webview.FileDialog.FOLDER)
        return Path(chosen[0]) if chosen else None
    server.on_folder = choose_folder

    def follow():
        service.ready.wait()
        if service.error:
            window.load_html(WAIT % "The Studio does not start. Close this window and start it again.<br><br>"
                                    "If this keeps happening, restart the computer.")
            return
        window.load_url(ADDRESS + "/")
        while not window.events.closed.wait(0.5):
            window.confirm_close = server.busy()    # only then a question before it closes

    webview.start(follow, gui="edgechromium", icon=str(FOLDER / "studio.ico"),
                  localization={"global.quitConfirmation": "The Studio is broadcasting or recording. Closing this window stops that. Close it?"})
