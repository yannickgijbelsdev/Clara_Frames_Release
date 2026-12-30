"""Clara Studio for somebody with only a browser: this server runs the engine of the program, one for each account.

The engine listens on this machine only and wants a key. The browser reaches it through the endpoints in server.py, which first
look who somebody is. It runs as a user who can't read the secrets of the server, in a folder that is empty again after an
update of the website: what has to stay goes to the storage, see playout/clara_playout/browser.py."""
import hashlib
import hmac
import logging
import os
import secrets
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import requests

import cloud

log = logging.getLogger("clara-browser")

HERE = Path(__file__).parent
ROOT = Path(os.environ.get("CLARA_BROWSER_HOME", "/var/lib/clara-studio"))
MOST = int(os.environ.get("CLARA_BROWSER_MOST", "4"))      # at the same time, on this server
FIRST_PORT = 47910
IDLE = 30 * 60          # seconds without a page and without a stream before it stops
SLOW = 90               # seconds to start: it first gets everything from the storage
HANGS = 10
PACKAGES = ("python3-gi", "python3-numpy", "python3-aiohttp", "python3-paramiko", "python3-cryptography", "gir1.2-gst-plugins-base-1.0", "tzdata", "gstreamer1.0-plugins-base",
            "gstreamer1.0-plugins-good", "gstreamer1.0-plugins-bad", "gstreamer1.0-plugins-ugly", "gstreamer1.0-libav")
STUDIOS = {}            # id -> Studio


class Tools:
    """What the engine needs is not part of the image that the VDC builds. It is installed when somebody uses this."""
    def __init__(self):
        self.python = os.environ.get("CLARA_BROWSER_PYTHON", "/usr/bin/python3")
        self.state = "missing"      # missing, installing, ready, failed
        self.why = ""               # it does not work
        self._lock = threading.Lock()

    def _complete(self) -> bool:
        """It really reads a file and makes sound."""
        if not Path(self.python).exists():
            return False
        with tempfile.TemporaryDirectory() as folder:
            r = subprocess.run([self.python, "-m", "clara_playout", "check"], timeout=180, capture_output=True, text=True, cwd=folder,
                               env={"PATH": "/usr/bin:/bin", "HOME": folder, "XDG_RUNTIME_DIR": folder, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONPATH": f"{HERE / 'playout'}:{HERE / 'studio'}", "CLARA_PLAYOUT_HOME": folder, "CLARA_PLAYOUT_WEB": "1", "CLARA_PLAYOUT_PORT": "1"})
        self.why = "" if r.stdout.strip() == "It works" else (r.stderr.strip().splitlines() or ["No answer"])[-1][:300]
        return not self.why

    def install(self) -> bool:
        with self._lock:
            if self.state == "ready":
                return True
            self.state = "installing"
            try:
                if not self._complete():
                    cloud.apt(PACKAGES)
                self.state = "ready" if self._complete() else "failed"
                if self.why:
                    log.error("Clara Studio cannot run here: %s", self.why)
            except (subprocess.SubprocessError, OSError) as e:
                self.state = "failed"
                log.error("Clara Studio cannot run here: %s %s", e, (getattr(e, "stderr", b"") or b"")[-500:])
            return self.state == "ready"


TOOLS = Tools()


class Studio:
    def __init__(self, id: str, secret: str, server: str):
        """server: the address of this website on this machine."""
        self.id, self.server, self.key = id, server, "cfcb_" + secrets.token_urlsafe(32)
        self.secret = hmac.new(secret.encode(), f"clara browser {id}".encode(), hashlib.sha256).hexdigest()
        self.port = next(p for p in range(FIRST_PORT, FIRST_PORT + 90) if p not in {s.port for s in STUDIOS.values()})
        self.state, self.error = "starting", ""         # starting, running, stopped
        self.used = time.monotonic()
        self.ending = False
        self.process = None
        self._stop = threading.Event()
        self.http = requests.Session()
        self.http.trust_env = False
        self.thread = threading.Thread(target=self._loop, name=f"clara {id}", daemon=True)

    @property
    def headers(self) -> dict:
        return {"X-Clara-Key": self.key, "X-Clara": "1", "Origin": f"http://127.0.0.1:{self.port}", "Host": f"127.0.0.1:{self.port}"}

    def address(self, path: str, kind="http") -> str:
        return f"{kind}://127.0.0.1:{self.port}/{path}"

    def start(self):
        self.thread.start()

    def stop(self, wait: float = 20):
        self._stop.set()
        self.thread.join(wait)

    def ask(self, path: str, post=False, timeout=3):
        try:
            r = self.http.request("POST" if post else "GET", self.address(path), headers=self.headers, timeout=timeout)
            return r.json() if r.content else {}
        except (requests.RequestException, ValueError):
            return None

    # -- the process
    def _spawn(self):
        home, account = ROOT / self.id, cloud._account()
        program = home / "program"
        shutil.rmtree(program, ignore_errors=True)
        for folder in ("playout/clara_playout", "studio/clara_studio"):     # a copy, because that user may not be able to read the folder of the website
            shutil.copytree(HERE / folder, program / Path(folder).name, ignore=shutil.ignore_patterns("__pycache__", "web"))
        for path in (home, *home.rglob("*")) if account else ():
            if path.lstat().st_uid != account.pw_uid:
                os.chown(path, account.pw_uid, account.pw_gid, follow_symlinks=False)
        os.chmod(home, 0o700)
        for old in program.parent.glob("starting.jsonl"):
            old.unlink()
        with open(home / "engine.txt", "ab") as out:
            self.process = subprocess.Popen(
                [TOOLS.python, "-m", "clara_playout", "serve"], cwd=program, stdin=subprocess.DEVNULL, stdout=out, stderr=out, start_new_session=True,
                # Only what it needs. The secrets of the server are in our own environment.
                env={"PATH": "/usr/bin:/bin", "HOME": str(home), "XDG_RUNTIME_DIR": str(home), "LANG": "C.UTF-8", "TZ": os.environ.get("CLARA_BROWSER_TZ", "Europe/Brussels"),
                     "PYTHONPATH": str(program), "PYTHONDONTWRITEBYTECODE": "1", "PYTHONFAULTHANDLER": "1", "OPENBLAS_NUM_THREADS": "1", "MALLOC_ARENA_MAX": "2",
                     "CLARA_PLAYOUT_HOME": str(home), "CLARA_PLAYOUT_WEB": "1", "CLARA_PLAYOUT_PORT": str(self.port), "CLARA_SYNC_URL": self.server,
                     "CLARA_BROWSER_KEY": self.key, "CLARA_BROWSER_SECRET": self.secret, "CLARA_BROWSER_OPEN": os.environ.get("CLARA_BROWSER_OPEN", "")},
                **({"user": account.pw_uid, "group": account.pw_gid, "extra_groups": []} if account else {}))

    def _end(self, wait: float):
        """It gets time to save what is new."""
        process, self.process = self.process, None
        if not process:
            return
        if process.poll() is None:
            self.ask("quit", post=True)
        for sig, seconds in ((None, wait), (signal.SIGKILL, 5)):
            try:
                if sig:
                    os.killpg(process.pid, sig)
                process.wait(seconds)
                return
            except ProcessLookupError:
                return
            except subprocess.TimeoutExpired:
                pass

    def _loop(self):
        pause = 1
        while not self._stop.is_set():
            self.state = "starting"
            if not TOOLS.install():
                self.error = "Clara Studio cannot be installed on the server"
                self._stop.wait(60)
                continue
            began = heard = time.monotonic()
            up = False
            try:
                self._spawn()
                while not self._stop.wait(1):
                    if self.process.poll() is not None:
                        break
                    seen, now = self.ask("alive"), time.monotonic()
                    if seen and seen.get("ok"):
                        heard, up, self.state, self.error = now, True, "running", ""
                        if seen["pages"] or seen["streams"]:
                            self.used = now
                    elif now - heard > (HANGS if up else SLOW):
                        break
            except Exception:  # noqa: BLE001 - it is tried again
                log.exception("Clara Studio %s", self.id)
            if self._stop.is_set():
                break
            log.warning("Clara Studio %s stopped by itself", self.id)
            self.state, self.error = "starting", "Clara Studio starts again"
            self._end(0)
            pause = 1 if time.monotonic() - began > 60 else min(pause * 2, 30)
            self._stop.wait(pause)
        self._end(12)
        self.state = "stopped"

    @property
    def idle(self) -> bool:
        return time.monotonic() - self.used > IDLE

    def take(self, query: dict, body: bytes) -> tuple:
        """A piece of a file for the database. Gives the status and the answer."""
        r = self.http.post(self.address("import"), params=query, data=body, headers=self.headers, timeout=600)
        return r.status_code, r.json() if r.headers.get("Content-Type", "").startswith("application/json") else {"error": "This piece is not right"}


def by_key(key: str):
    return next((s for s in list(STUDIOS.values()) if secrets.compare_digest(s.key.encode(), key.encode())), None)
