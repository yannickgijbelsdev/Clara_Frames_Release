"""The window of the program on Windows. The engine is another process, so nothing that happens here can stop the sound."""
import ctypes
import json
import logging
import time
from pathlib import Path

from . import starting
from .config import EDITION, PORT, name
from .editions import open_others
from .supervisor import START, Supervisor

log = logging.getLogger("playout")

PROGRAM = "Clara Studio"
APP_ID = "Koodh.ClaraStudio"
FAILED = "Clara Studio does not start. Restart the computer. Does it not help? Then install Clara Studio again."


def title() -> str:
    """Every edition has its own name on its window."""
    own = name()
    return own if own == PROGRAM else f"{own} - {PROGRAM}"


def _show_running():
    """A second start brings the window of the first one to the front."""
    user32 = ctypes.windll.user32
    user32.FindWindowW.restype = ctypes.c_void_p
    window = user32.FindWindowW(None, title())
    if window:
        window = ctypes.c_void_p(window)
        if user32.IsIconic(window):
            user32.ShowWindow(window, 9)    # SW_RESTORE
        user32.SetForegroundWindow(window)


def run():
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW(None, False, "Local\\" + APP_ID)      # the installer sees that an edition is open. Windows takes it back when this process ends
    kernel32.CreateMutexW(None, False, f"Local\\{APP_ID}.{EDITION}")
    if ctypes.get_last_error() == 183:      # ERROR_ALREADY_EXISTS
        return _show_running()
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)     # its own icon in the taskbar
    starting.clear()        # what is there is of the last time
    supervisor = Supervisor()
    supervisor.start()
    open_others()
    try:
        _window(supervisor)
    except Exception:  # noqa: BLE001 - the radio must also work on a computer that cannot draw the window
        log.exception("The window does not open")
        ctypes.windll.user32.MessageBoxW(None, f"Clara Studio is running, but its window cannot open. Go to http://127.0.0.1:{PORT} in a browser.\n\n"
                                               "Press OK to stop Clara Studio.", title(), 0x40)
    finally:
        supervisor.stop()


def _window(supervisor):
    import webview

    window = webview.create_window(title(), html=starting.page(name()), width=1600, height=960, min_size=(1024, 680), maximized=True, background_color="#141516")

    def follow():
        window.events.loaded.wait(10)
        began, since = time.monotonic(), None
        while not window.events.closed.is_set():
            rows, up = starting.steps(), supervisor.ready.is_set()
            since = since or (time.monotonic() if up else None)
            late = not up and time.monotonic() - began > START + 15
            try:
                window.evaluate_js(f"show({json.dumps(rows)}, {json.dumps(FAILED if late else '')})")
            except Exception:  # noqa: BLE001 - only the picture of the start, the page comes anyway
                log.exception("The start is not shown")
            # It is on air already without this window, or everything is there. The last steps never hold it up for long.
            if up and (supervisor.on_air or starting.ready(rows) or time.monotonic() - since > starting.LONGEST):
                break
            window.events.closed.wait(0.1)
        if window.events.closed.is_set():
            return
        window.load_url(f"http://127.0.0.1:{PORT}/")
        while not window.events.closed.wait(0.5):
            window.confirm_close = supervisor.on_air    # only then a question before it closes
            if window.title != title():     # it got another name
                window.set_title(title())

    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.start(follow, gui="edgechromium", private_mode=False, storage_path=str(_storage()), icon=str(Path(__file__).parent / "clara.ico"),
                  localization={"global.quitConfirmation": "Clara Studio is on air. Closing it stops the radio and every stream. Close it?"})


def _storage() -> Path:
    from .config import home
    return home() / "window"
