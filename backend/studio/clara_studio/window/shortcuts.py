"""Shortcuts to the program on Windows. The installer leaves one next to the program, the others are copies of it."""
import ctypes
import shutil
import sys
import uuid
from pathlib import Path

from ..problem import Problem

NAME = "Clara Frames Studio.lnk"
APP = Path(__file__).parents[2]
MADE = "shortcuts.txt"      # the ones in a folder of the user's choice, so that uninstalling removes them too
FOLDERS = {"desktop": "B4BFCC3A-DB2C-424C-B029-7FE99A87C641", "start": "A77F5D77-2E2B-44C3-A6A2-ABA601054A51"}


def folder(place: str) -> Path:
    """Asks Windows, because the desktop is often somewhere else, such as in OneDrive."""
    path = ctypes.c_wchar_p()
    wanted = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID(FOLDERS[place]).bytes_le)
    free = ctypes.windll.ole32.CoTaskMemFree
    free.argtypes = [ctypes.c_void_p]
    try:
        if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(wanted), 0, None, ctypes.byref(path)):
            raise Problem("Windows does not say where this folder is")
        return Path(path.value)
    finally:
        free(path)


def state() -> dict | None:
    """Where there is a shortcut now. None: this program was not installed, so there is nothing to copy."""
    if sys.platform != "win32" or not (APP / NAME).exists():
        return None
    try:
        return {place: (folder(place) / NAME).exists() for place in FOLDERS}
    except (OSError, Problem):
        return None


def make(where: Path):
    try:
        shutil.copyfile(APP / NAME, where / NAME)
    except OSError:
        raise Problem("Windows does not allow a shortcut in this folder. Choose another one") from None


def make_in(place: str):
    make(folder(place))


def make_elsewhere(where: Path):
    make(where)
    try:
        file = APP / MADE
        known = file.read_text("utf-8-sig").splitlines() if file.exists() else []
        if str(where / NAME) not in known:
            file.write_text("\n".join([*known, str(where / NAME)]) + "\n", "utf-8-sig")
    except OSError:
        pass    # the shortcut works, it only stays behind after uninstalling
