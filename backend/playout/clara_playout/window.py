"""The window of the program on Windows. The engine is another process, so nothing that happens here can stop the sound."""
import ctypes
import json
import logging
import threading
import time
from pathlib import Path

from . import starting, updates
from .config import EDITION, MAIN, PORT, name
from .editions import open_others, opens
from .supervisor import START, Supervisor

log = logging.getLogger("playout")

PROGRAM = "Clara Studio"
APP_ID = "Koodh.ClaraStudio"
FAILED = "Clara Studio does not start. Restart the computer. Does it not help? Then install Clara Studio again."


def title() -> str:
    """Every edition has its own name on its window."""
    own = name()
    return own if own == PROGRAM else f"{own} - {PROGRAM}"


def _to_front():
    """After a second start, and after signing in in the browser."""
    user32 = ctypes.windll.user32
    user32.FindWindowW.restype = ctypes.c_void_p
    window = user32.FindWindowW(None, title())
    if window:
        window = ctypes.c_void_p(window)
        if user32.IsIconic(window):
            user32.ShowWindow(window, 9)    # SW_RESTORE
        # Windows does not let every program take the keyboard. On top of the browser it comes anyway.
        for place in (-1, -2):      # HWND_TOPMOST, and normal again
            user32.SetWindowPos(window, ctypes.c_void_p(place), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040)      # same size, same place, visible
        user32.SetForegroundWindow(window)


def run():
    before = updates.reopen() if EDITION == MAIN else None
    for id in before or []:     # after an update everything opens that was open, and nothing else
        if id != MAIN:
            opens(id)
    if before and MAIN not in before:
        return
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW(None, False, "Local\\" + APP_ID)      # the installer sees that an edition is open. Windows takes it back when this process ends
    kernel32.CreateMutexW(None, False, f"Local\\{APP_ID}.{EDITION}")
    if ctypes.get_last_error() == 183:      # ERROR_ALREADY_EXISTS
        return _to_front()
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)     # its own icon in the taskbar
    starting.clear()        # what is there is of the last time
    supervisor = Supervisor()
    supervisor.start()
    if not before:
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

    failed = threading.Event()

    def draw():
        """Only the picture of the start. The window does not wait for this: a call to the page can stay without an answer while another one is loaded."""
        try:
            window.events.loaded.wait(10)
            while not (window.events.closed.is_set() or loading.is_set()):
                window.run_js(f"show({json.dumps(starting.steps())}, {json.dumps(FAILED if failed.is_set() else '')})")
                window.events.closed.wait(0.1)
        except Exception:  # noqa: BLE001
            log.exception("The start is not shown")
    loading = threading.Event()     # the real page

    def follow():
        threading.Thread(target=draw, name="start", daemon=True).start()
        began, since = time.monotonic(), None
        while not window.events.closed.is_set():
            if supervisor.ready.is_set():
                since = since or time.monotonic()
                # It is on air already without this window, or everything is there. The last steps never hold it up for long.
                if supervisor.on_air or starting.ready(starting.steps()) or time.monotonic() - since > starting.LONGEST:
                    break
            elif time.monotonic() - began > START + 15:
                failed.set()
            window.events.closed.wait(0.1)
        if window.events.closed.is_set():
            return
        loading.set()
        window.load_url(f"http://127.0.0.1:{PORT}/")
        agreed = supervisor.agreed
        while not window.events.closed.wait(0.5):
            if supervisor.leaving:
                window.confirm_close = False
                window.destroy()
                return
            if supervisor.agreed != agreed:
                if supervisor.agreed:       # 0: the engine started again
                    _to_front()
                agreed = supervisor.agreed
            window.confirm_close = supervisor.on_air    # only then a question before it closes
            if window.title != title():     # it got another name
                window.set_title(title())

    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.start(follow, gui="edgechromium", private_mode=False, storage_path=str(_storage()), icon=str(Path(__file__).parent / "clara.ico"),
                  localization={"global.quitConfirmation": "Clara Studio is on air. Closing it stops the radio and every stream. Close it?"})


def _storage() -> Path:
    from .config import home
    return home() / "window"
