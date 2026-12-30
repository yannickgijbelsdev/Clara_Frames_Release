"""New versions. The program finds and downloads them by itself, slowly, so that a stream never suffers. Installing only happens
when somebody asks for it: the sound stops for that moment. The installer then closes and opens every edition that was open."""
import hashlib
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

from . import __version__, config
from .config import EDITION, MAIN, Problem

log = logging.getLogger("playout")

# What the workflow "Clara Studio on Windows" puts online, after its tests. The other address is for those tests.
URL = os.environ.get("CLARA_UPDATE_URL") or "https://github.com/yannickgijbelsdev/Clara_Frames_Release/releases/download/clara-studio/"
SETUP = "Clara-Studio-Setup.exe"
FIRST, EVERY, AGAIN = 20, 3600, 600     # seconds until the first look, between two looks, and after one that failed
PACE = 2_000_000        # bytes a second at most
LARGEST = 600_000_000
FRESH = 900             # seconds that the list of editions to open again counts
# The names come from the environment, so a folder with special letters works as well.
SCRIPT = '@echo off\r\n"%CLARA_SETUP%" /SILENT /SUPPRESSMSGBOXES /NORESTART /UPDATE=1 "/LOG=%CLARA_LOG%"\r\nstart "" "%CLARA_APP%"\r\n'


def number(version: str) -> tuple:
    return tuple(int(n) for n in version.split("."))


def program() -> Path:
    """The installed program, or None when this runs in another way."""
    found = Path(sys.executable).parent.parent / "Clara Studio.exe"
    return found if sys.platform == "win32" and found.exists() else None


def reopen():
    """After an update: the editions that were open. None: this is an ordinary start."""
    path = config.root() / "reopen.json"
    try:
        fresh = time.time() - path.stat().st_mtime < FRESH
        ids = json.loads(path.read_text("utf-8"))
        path.unlink()
        return [str(i) for i in ids] if fresh and ids else None
    except (OSError, ValueError, TypeError):
        return None


class Updates:
    def __init__(self, engine):
        self.engine = engine
        self.folder = config.root() / "update"
        self.found, self.busy = None, False     # {version, sha256, size, file}
        self.leaving = False        # the window of this edition closes now
        self._stop = threading.Event()

    def start(self):
        if program() or os.environ.get("CLARA_UPDATE_URL"):
            threading.Thread(target=self._loop, name="updates", daemon=True).start()

    def stop(self):
        self._stop.set()

    def state(self):
        return self.found and {"version": self.found["version"], "busy": self.busy}

    def _loop(self):
        wait = FIRST if EDITION == MAIN else FIRST + 300     # the others mostly find the file that the first one got
        while not self._stop.wait(wait):
            try:
                self.look()
                wait = EVERY
            except (OSError, ValueError, KeyError, TypeError) as e:
                log.info("No news about updates: %s", e)
                wait = AGAIN

    def look(self):
        with urllib.request.urlopen(URL + "version.json", timeout=20) as answer:
            new = json.loads(answer.read(10_000))
        version, mark, size = str(new["version"]), str(new["sha256"]), int(new["size"])
        if not re.fullmatch(r"\d+(\.\d+){1,3}", version) or not re.fullmatch(r"[0-9a-f]{64}", mark) or not 0 < size < LARGEST:
            raise ValueError("This is not a version")
        if number(version) <= number(__version__) or self.found and self.found["sha256"] == mark:
            return
        file = self.folder / f"Clara-Studio-{version}-{mark[:8]}.exe"
        if not self._good(file, mark):
            self._fetch(file, mark, size)
        for old in self.folder.glob("*.exe"):
            if old != file:
                try:
                    old.unlink()
                except OSError:     # Windows, while it is used
                    pass
        self.found = {"version": version, "sha256": mark, "file": file}
        log.info("Clara Studio %s is ready to install", version)
        self.engine.on_change()

    @staticmethod
    def _good(file: Path, mark: str) -> bool:
        if not file.exists():
            return False
        with open(file, "rb") as f:
            return hashlib.file_digest(f, "sha256").hexdigest() == mark

    def _fetch(self, file: Path, mark: str, size: int):
        self.folder.mkdir(parents=True, exist_ok=True)
        part = self.folder / f"{file.stem}.{os.getpid()}.part"
        try:
            with urllib.request.urlopen(URL + SETUP, timeout=30) as answer, open(part, "wb") as f:
                begun, got = time.monotonic(), 0
                while data := answer.read(1 << 16):
                    f.write(data)
                    got += len(data)
                    if got > size:
                        raise ValueError("The download is longer than it should be")
                    if self._stop.wait(max(0.0, got / PACE - (time.monotonic() - begun))):
                        raise OSError("Stopped")
            if not self._good(part, mark):
                raise ValueError("The download is damaged")
            part.replace(file)
        finally:
            part.unlink(missing_ok=True)

    def install(self):
        """Closes every edition, installs, and opens them again."""
        from .editions import CLEAN
        from .supervisor import ask
        app = program()
        if not self.found or not app:
            raise Problem("There is no update")
        if self.busy:
            raise Problem("The update is already busy")
        if not self._good(self.found["file"], self.found["sha256"]):
            self.found = None
            self.engine.on_change()
            raise Problem("The update is damaged. Clara Studio downloads it again")
        self.busy = True
        try:
            open_ = {e["id"]: e["port"] for e in config.editions() if e["id"] != EDITION and ask("/alive", port=e["port"])}
            config.write(config.root() / "reopen.json", [EDITION, *open_])
            script = self.folder / "update.cmd"
            script.write_bytes(SCRIPT.encode("ascii"))
            # It waits until every edition is closed. When it cannot start, nothing closes.
            subprocess.Popen(["cmd.exe", "/d", "/c", "update.cmd"], cwd=self.folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                             env={**{k: v for k, v in CLEAN.items() if k not in ("CLARA_PLAYOUT_EDITION", "PYTHONFAULTHANDLER")},
                                  "CLARA_SETUP": str(self.found["file"]), "CLARA_LOG": str(self.folder / "update.log"), "CLARA_APP": str(app)})
        except OSError as e:
            self.busy = False
            log.exception("The update does not start")
            raise Problem("The update does not start. Download Clara Studio on its page in Clara Frames") from e
        self.engine.on_change()

        def leave():        # the page first hears that it goes on
            for port in open_.values():
                ask("/leave", post=True, port=port)
            self.leaving = True
        threading.Timer(1.0, leave).start()
