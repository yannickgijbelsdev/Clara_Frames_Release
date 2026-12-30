"""The folders of this computer, to choose one with music."""
import os
import string
import sys
from pathlib import Path

from . import sound
from .config import Problem

KNOWN = sound.AUDIO | sound.VIDEO


def _starts() -> list:
    """Where somebody starts to look: the usual folders, and the disks."""
    home = Path.home()
    rows = [(name, home / name) for name in ("Music", "Desktop", "Downloads", "Documents")]
    if sys.platform == "win32":
        rows += [(f"Disk {letter}:", Path(f"{letter}:\\")) for letter in string.ascii_uppercase]
    else:
        rows.append(("This computer", Path("/")))
    found = []
    for name, path in rows:
        try:
            if path.is_dir():
                found.append({"name": name, "path": str(path)})
        except OSError:     # an empty card reader
            pass
    return found


def look(path: str = "") -> dict:
    """What is in a folder: the folders in it, and how many files that can be played. Without a path: where to start."""
    if not str(path).strip():
        return {"path": "", "up": None, "folders": _starts(), "files": 0}
    here = Path(str(path).strip().strip('"'))
    if not here.is_absolute():
        raise Problem("Write the whole path, such as D:\\Music")
    folders, files = [], 0
    try:
        with os.scandir(here) as rows:
            for row in rows:
                if row.name.startswith((".", "$")):
                    continue
                try:
                    if row.is_dir():
                        folders.append({"name": row.name, "path": row.path})
                    elif Path(row.name).suffix.lower() in KNOWN:
                        files += 1
                except OSError:
                    pass
    except FileNotFoundError as e:
        raise Problem("This folder does not exist") from e
    except OSError as e:
        raise Problem("This folder cannot be opened") from e
    up = "" if here.parent == here else str(here.parent)
    return {"path": str(here), "up": up, "folders": sorted(folders, key=lambda f: f["name"].lower())[:2000], "files": files}


def playable(path: str) -> list:
    """Every file with sound in a folder and the folders in it."""
    here = Path(look(path)["path"] or "?")
    if here.parent == here:
        raise Problem("Choose a folder, not a whole disk")
    found = []
    for folder, inside, names in os.walk(here):
        inside[:] = sorted(n for n in inside if not n.startswith((".", "$")))
        found += [Path(folder) / n for n in sorted(names) if not n.startswith(".") and Path(n).suffix.lower() in KNOWN]
    return found
