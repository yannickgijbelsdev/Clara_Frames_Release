"""Several Clara Studios on one computer, each with its own name. Every edition is a program of its own, with its own window,
engine, playlist, outputs and settings, so when one stops the others play on. Only the database can be shared."""
import logging
import os
import shutil
import subprocess
import sys
import threading
import uuid

from . import config
from .config import EDITION, MAIN, Problem
from .supervisor import ask
from .sync import leave

log = logging.getLogger("playout")

MOST = 12
PORTS = (config.FIRST_PORT + 1, config.FIRST_PORT + 100)
CLEAN = dict(os.environ)    # before GStreamer puts its folders in it


def opens(id: str):
    """Starts the window of an edition. When it is open already, that one comes to the front."""
    if os.environ.get("CLARA_PLAYOUT_OPENS") == "0":        # for the tests, that do it themselves
        return
    env = {**CLEAN, "CLARA_PLAYOUT_EDITION": id}
    flags = {} if sys.platform == "win32" else {"start_new_session": True}
    subprocess.Popen([sys.executable, "-m", "clara_playout"], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **flags)


def open_others():
    """The first edition brings along the ones that open together with it."""
    for row in config.editions() if EDITION == MAIN else []:
        if row["start"] and row["id"] != MAIN:
            try:
                opens(row["id"])
            except OSError:
                log.exception("%s does not open", row["name"])


class Editions:
    def __init__(self, engine):
        self.engine = engine
        self.seen = {}      # id -> what the engine of that edition says, or None
        self._stop = threading.Event()

    def start(self):
        threading.Thread(target=self._loop, name="editions", daemon=True).start()

    def stop(self):
        self._stop.set()

    def _loop(self):
        while not self._stop.wait(2):
            self._look()

    def _look(self):
        seen = {e["id"]: ask("/alive", port=e["port"], timeout=1) for e in config.editions() if e["id"] != EDITION}
        if seen != self.seen:
            self.seen = seen
            self.engine.on_change()

    def state(self) -> list:
        return [{**{k: e[k] for k in ("id", "name", "port", "own", "start")}, "watches": bool(e.get("watches")), "here": e["id"] == EDITION,
                 "open": e["id"] == EDITION or bool(self.seen.get(e["id"])), "on_air": bool((self.seen.get(e["id"]) or {}).get("on_air"))} for e in config.editions()]

    @staticmethod
    def _find(id: str, rows: list) -> dict:
        found = next((e for e in rows if e["id"] == id), None)
        if not found:
            raise Problem("This edition is no longer there")
        return found

    @staticmethod
    def _name(name: str, rows: list, id="") -> str:
        name = " ".join(str(name).split())[:40]
        if not name:
            raise Problem("Give it a name")
        if any(e["name"].lower() == name.lower() and e["id"] != id for e in rows):
            raise Problem("There is already an edition with this name")
        return name

    def save_edition(self, name: str, id: str = "", own: bool = False, start: bool = None, watches: str = "") -> str:
        """A new one, or another name for one that is there. What database it has is chosen once: the playlist and the carts point to it."""
        rows = config.editions()
        name = self._name(name, rows, id)
        if id:
            row = self._find(id, rows)
        else:
            if len(rows) >= MOST:
                raise Problem(f"{MOST} editions is the most")
            taken = {e["port"] for e in rows}
            row = {"id": uuid.uuid4().hex[:8], "port": next(p for p in range(PORTS[0], PORTS[1]) if p not in taken), "own": bool(own), "start": False}
            if watches:     # the same as on another computer, see watch.py
                row["watches"] = watches
            rows.append(row)
        row["name"] = name
        if start is not None:
            row["start"] = bool(start)
        config.save_editions(rows)
        self.engine.on_change()
        return row["id"]

    def open_edition(self, id: str):
        opens(self._find(id, config.editions())["id"])

    def remove_edition(self, id: str):
        rows = config.editions()
        row = self._find(id, rows)
        if id == MAIN:
            raise Problem("The first edition stays")
        if id == EDITION or ask("/alive", port=row["port"]):
            raise Problem(f"{row['name']} is still open. Close its window first")
        if row.get("watches"):
            threading.Thread(target=leave, args=(config.read(config.home(id) / "config.json", {}).get("sync", {}),), daemon=True).start()
        config.save_editions([e for e in rows if e["id"] != id])
        shutil.rmtree(config.home(id), ignore_errors=True)
        if not row["own"]:
            for media in self.engine.library.of_kind("news", id):
                self.engine.library.remove(media["id"])
        self.engine.on_change()

