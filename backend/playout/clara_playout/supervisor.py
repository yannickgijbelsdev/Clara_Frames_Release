"""Keeps the engine alive. It runs as another process, that does nothing else: when the engine stops or hangs,
a new one is there within a second and goes on at the place where the programme should be."""
import json
import logging
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

from . import starting
from .config import PORT, home

log = logging.getLogger("playout")

START = 45      # seconds that the engine may need to start
HANGS = 4       # seconds without an answer
MISSES = 4      # and so many questions, because a computer that stood still itself (a virtual one during a backup) proves nothing
STILL = 3       # seconds that one round never takes, unless the computer stood still


def ask(path: str, post=False, timeout=1.5, port=PORT):
    """What the engine says, or None."""
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", b"" if post else None, headers={"X-Clara": "1"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=timeout) as answer:
            return json.loads(answer.read() or b"{}")
    except (OSError, ValueError):
        return None


class Supervisor:
    def __init__(self, port=PORT, command=None):
        self.port = port
        self.command = command or [sys.executable, "-m", "clara_playout", "serve"]
        self.process = None
        self.restarts = 0
        self.why = ""           # why the last one had to go
        self.on_air = False
        self.leaving = False    # an update is installed: the window closes
        self.agreed = 0         # how often somebody came back from signing in in the browser
        self.ready = threading.Event()
        self._stop = threading.Event()
        self.thread = threading.Thread(target=self._loop, name="supervisor")

    def start(self):
        self.thread.start()

    def _spawn(self):
        flags = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.HIGH_PRIORITY_CLASS} if sys.platform == "win32" else {}
        starting.clear()
        out = open(home() / "engine.txt", "ab")     # what is not in the log, such as a crash of a driver
        with out:
            self.process = subprocess.Popen(self.command, stdin=subprocess.DEVNULL, stdout=out, stderr=out,
                                            env={**os.environ, "PYTHONFAULTHANDLER": "1", "CLARA_PLAYOUT_AGAIN": self.why}, **flags)

    def _loop(self):
        wait = 0
        while not self._stop.is_set():
            if not ask("/alive", port=self.port):   # else one from before is still on air
                self._spawn()
            began = last = time.monotonic()
            up, silent, missed = False, 0.0, 0
            while not self._stop.wait(0.5):
                if self.process and self.process.poll() is not None:
                    self.why = f"It had stopped by itself ({self.process.returncode & 0xFFFFFFFF:#x})"
                    log.warning("The engine stopped with %s", self.process.returncode)
                    break
                state = ask("/alive", port=self.port)
                now = time.monotonic()
                took, last = now - last, now
                if took > STILL:
                    log.warning("This computer stood still for about %.0f s", took)
                if state:
                    silent, missed, up, self.on_air = 0.0, 0, True, state["on_air"]
                    self.agreed = state.get("agreed", 0)
                    self.leaving = state.get("leaving", False)
                    self.ready.set()
                else:
                    silent, missed = silent + min(took, STILL), missed + 1
                    if silent > (HANGS if up else START) and missed >= MISSES:
                        self.why = f"It gave no answer for {silent:.0f} seconds"
                        log.warning("The engine does not answer. %s", self.why)
                        break
            if self._stop.is_set():
                break
            self._kill()
            self.restarts += 1
            wait = 0 if time.monotonic() - began > 20 else min(5, wait + 0.5)
            self._stop.wait(wait)

    def _kill(self):
        if self.process and self.process.poll() is None:
            self.process.kill()
            self.process.wait(5)
        self.process = None

    def stop(self):
        self._stop.set()
        if self.thread.is_alive():
            self.thread.join(5)
        ask("/quit", post=True, port=self.port)
        if self.process:
            try:
                self.process.wait(15)
            except subprocess.TimeoutExpired:
                self._kill()
