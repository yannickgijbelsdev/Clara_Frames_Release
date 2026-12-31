"""Broadcasts from the server, so a small production needs no computer that stays on.

A hidden browser shows the page of the broadcast, and FFmpeg sends its picture and sound to a stream
server or to a Video Endpoint of Clara. The server also runs other websites, so all broadcasts
together stay on a few processor cores (`CORES`) and there is a maximum (`CAPACITY`)."""
import base64
import hashlib
import ipaddress
import json
import logging
import os
import pwd
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken

from studio.clara_studio.clara_link import PIECE_SECONDS, Sender

log = logging.getLogger("cloud")

# width, height, pictures per second, kbit/s, and how much of CAPACITY it takes
FORMATS = {"720p25": (1280, 720, 25, 2500, 1), "1080p25": (1920, 1080, 25, 4500, 2)}
# Without a graphics card one core puts the picture together, and at 1080p a page with a lot of movement is
# too much for it. Such a page is drawn at this size and enlarged. A page that is light enough makes 60 a second.
LIGHT_SIZE = (1280, 720)
LIGHT_ENOUGH = 40       # pictures per second
CAPACITY = int(os.environ.get("CLOUD_CAPACITY", "2"))
_cpus = sorted(os.sched_getaffinity(0))
# A page is drawn without a graphics card, so that needs cores. Everything here has a low priority (nice),
# so the other websites on the server go first on these cores too.
CORES = _cpus[-min(max(2, len(_cpus) // 2), 12):]
TOO_BUSY = 0.8          # of all processor cores, before a new broadcast is refused
MAX_MEMORY = 3 * 2**30  # one broadcast. A page that keeps growing gets a fresh browser
NO_PAGE_AFTER = 40      # seconds without a sign of life from the page
NO_VIDEO_AFTER = 20
PLAIN_DELAY = 0.09      # the same, for sound that is not processed
SOUND_DELAY = -0.11     # seconds that drawing a picture takes longer than processing the sound (measured).
                        # Below zero: the processor keeps a stock of sound (QUEUE in processing.py), so the sound is later
PROCESSING = Path(__file__).parent / "studio" / "clara_studio" / "processing.py"
PACKAGES = ("chromium", "xvfb", "pulseaudio", "fonts-liberation", "fonts-noto-color-emoji")
BROWSERS = ("chromium", "google-chrome")
ACCOUNT = "clarastream"  # the browser runs as this user, who can't read the secrets of the server


class Problem(Exception):
    """Something the user can solve, in a text for the user."""


# -- secrets
def _box(secret: str) -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"cloud broadcast keys:" + secret.encode()).digest()))

def seal(text: str, secret: str) -> str:
    return _box(secret).encrypt(text.encode()).decode()

def unseal(sealed: str, secret: str) -> str:
    try:
        return _box(secret).decrypt(sealed.encode()).decode()
    except InvalidToken:
        raise Problem("The saved key can't be read any more. Fill it in again") from None


# -- where it goes
def check_server(url: str) -> str:
    """The address of a stream server on the internet. Nothing inside our own network."""
    url = url.strip().rstrip("/")
    try:
        parts = urlsplit(url)
        host, _ = parts.hostname, parts.port
    except ValueError:
        host = None
    if not host or parts.scheme not in ("rtmp", "rtmps") or re.search(r"\s", url) or not url.isprintable():
        raise Problem("The server address must start with rtmp:// or rtmps://")
    return url

def check_public(url: str):
    host = urlsplit(url).hostname
    if host in os.environ.get("CLOUD_ALLOWED_HOSTS", "").split(","):  # only for tests
        return
    try:
        found = {i[4][0] for i in socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)}
    except OSError:
        raise Problem("The stream server can't be found. Check the server address") from None
    if not all(ipaddress.ip_address(a.split("%")[0]).is_global for a in found):
        raise Problem("This server address is on a private network")


def this_machine() -> str:
    """Stays the same after an update, but is different on the backup server. That one gets a copy of
    the database every hour, and may not start the same broadcast a second time."""
    try:
        return Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    except OSError:
        return socket.gethostname()


class Restart(Exception):
    """The browser itself has to start again, not only the video."""


_apt = threading.Lock()

def apt(packages):
    """Installs what the image does not have. One at a time."""
    with _apt:
        for args in (["update", "-qq"], ["install", "-y", "-qq", "--no-install-recommends", *packages]):
            subprocess.run(["nice", "-n", "10", "apt-get", *args], env={**os.environ, "DEBIAN_FRONTEND": "noninteractive"}, timeout=900, check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


class Tools:
    """The browser is not part of the image that the VDC builds, so it is installed after every start."""
    def __init__(self):
        self.state = "missing"
        self.check = {}     # the result of the last try(), for GET /api/
        self._lock = threading.Lock()

    @staticmethod
    def browser():
        return next(filter(None, map(shutil.which, BROWSERS)), None)

    def _complete(self) -> bool:
        return all((self.browser(), shutil.which("Xvfb"), shutil.which("pulseaudio"), shutil.which("ffmpeg")))

    def ready(self) -> bool:
        if self.state != "installing" and self._complete():
            self.state = "ready"
        return self.state == "ready"

    def install(self):
        with self._lock:
            if self.ready():
                return
            if os.geteuid() != 0 or not shutil.which("apt-get"):
                self.state = "failed"
                return
            self.state = "installing"
            try:
                apt(PACKAGES)
                self.state = "ready" if self._complete() else "failed"
            except (subprocess.SubprocessError, OSError) as e:
                self.state = "failed"
                log.error("The browser could not be installed: %s %s", e, (getattr(e, "stderr", b"") or b"")[-500:])


    def try_out(self, page: str):
        """A real broadcast of a few seconds that goes nowhere, so a problem shows after an update and
        not when somebody goes live. Also tells how much of the server it takes."""
        global TRIAL
        spec = {"id": "trial", "name": "Trial", "format": "720p25", "dest": {"kind": "trial"}}
        TRIAL = trial = Broadcast(spec, page, "")
        try:
            trial.start()
            end = time.monotonic() + 120
            while trial.state != "running" and time.monotonic() < end:
                time.sleep(1)
            time.sleep(8)
            works = trial.state == "running"
            self.check = {"works": works, "sound_processing": not trial.plain, "pictures_per_second": trial.fps, "server_percent": round(100 * trial.cpu / (os.cpu_count() or 1), 1),
                          **({} if works else {"error": trial.error})}
        finally:
            trial.stop()
            TRIAL = None


TOOLS = Tools()
TRIAL = None


def _account():
    """The user for the browser. None: this process is no administrator, so it can't choose one."""
    if os.geteuid() != 0:
        return None
    try:
        return pwd.getpwnam(ACCOUNT)
    except KeyError:
        subprocess.run(["useradd", "--system", "--user-group", "--no-create-home", "--shell", "/usr/sbin/nologin", ACCOUNT], check=True)
        return pwd.getpwnam(ACCOUNT)


class Broadcast:
    """One broadcast, in a thread of its own. It starts everything again until stop()."""
    def __init__(self, spec: dict, page: str, key: str):
        """spec: id, name, format, timezone, dest {kind, url, endpoint}. page: the address of its page."""
        self.spec, self.page, self.key, self.name = spec, page, key, spec["name"]
        self.state, self.error = "starting", ""   # starting, running, retrying, stopped
        self.live_since = None
        self.cpu = self.memory = 0
        self._sound = {"settings": spec.get("processing") or {}, "volume": 0.0 if spec.get("muted") else spec.get("volume", 1.0)}
        self.processed = deque(maxlen=20)   # (number, meters of the sound processing), ten a second
        self._processed_at = 0
        self.plain = False              # the sound processing does not work, so the sound goes out as it is
        self.fps = None                 # pictures per second that the page can draw
        self.levels = deque(maxlen=20)  # (number, dB left, dB right), ten a second
        self.heard = 0                  # when the last one came
        self.light = False              # drawn at LIGHT_SIZE, because the page is heavy
        self.drawn = 1                  # the part of its size that the page draws now. It lowers this itself, see CLOUD_HTML
        self.dropped = self.sent = 0
        self.seen = time.monotonic()    # the last sign of life from the page
        self.folder = None
        self._stop = threading.Event()
        self._running = {}              # name -> process
        self._cpu_before = None
        self._frames = (0, 0)
        self._level = 0
        self._mixer = threading.Lock()
        self._said = []
        self._sender = None
        self._over = True
        self.thread = threading.Thread(target=self._loop, name=f"broadcast {spec['id']}", daemon=True)

    def start(self):
        self.thread.start()

    def stop(self, wait: float = 15, over: bool = True):
        """Not `over`: another server goes on with it, so Clara doesn't tell the viewers that it has ended."""
        self._over = over
        self._stop.set()
        if self.thread.is_alive():
            self.thread.join(wait)

    def picture(self):
        try:
            return (self.folder / "picture.jpg").read_bytes()
        except (OSError, TypeError):
            return None

    def sound(self) -> list:
        """The sound that goes out, of the last two seconds. Empty when nothing goes out."""
        return list(self.levels) if time.monotonic() - self.heard < 2 else []

    def set_sound(self, processing: dict = None, volume: float = None):
        """Changes what goes out at once, without a gap."""
        with self._mixer:
            changes = {k: v for k, v in (("settings", processing), ("volume", volume)) if v is not None}
            self._sound.update(changes)
            self._tell(changes)

    def _tell(self, sound: dict):
        process = self._running.get("processor")
        if process:
            try:
                process.stdin.write(json.dumps(sound).encode() + b"\n")
                process.stdin.flush()
            except OSError:
                pass  # it stopped, and gets everything when it starts again

    def _start_sound(self) -> dict:
        """The page plays on the device "out". The processor takes it from there to "air", where FFmpeg listens."""
        sound = self.folder / "sound"
        device = "--load=module-null-sink sink_name={} format=float32le rate=48000 channels=2"
        self._spawn("sound", ["pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1", "--use-pid-file=no", "--disable-shm=yes",
                              device.format("out"), device.format("air"),
                              f"--load=module-native-protocol-unix socket={sound} auth-anonymous=1"])
        self._until(sound.exists, 10, "The sound on the server did not start")
        env = {"PULSE_SERVER": f"unix:{sound}", "TZ": self.spec.get("timezone") or "UTC"}
        # A copy, because this user may not be able to read the folder of the website.
        program = shutil.copy(PROCESSING, self.folder / "processing.py")
        os.chmod(program, 0o644)
        self.processed.clear()
        before = self._processed_at
        with self._mixer:
            process = self._spawn("processor", [sys.executable, "-B", str(program), "out.monitor", "air"],
                                  {**env, "OPENBLAS_NUM_THREADS": "1"}, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            self._tell(self._sound)
        threading.Thread(target=self._read_processor, args=(process.stdout,), daemon=True).start()
        end = time.monotonic() + 15
        while self._processed_at <= before and process.poll() is None and time.monotonic() < end and not self._stop.wait(0.2):
            pass
        self.plain = self._processed_at <= before
        if self.plain:  # a broadcast without processing is better than no broadcast
            log.error("Broadcast %s: the sound processing did not start", self.spec["id"])
            self._end("processor")
        return {**env, "PULSE_SINK": "out"}

    def _read_processor(self, stream):
        for line in stream:
            self._level += 1
            self.processed.append((self._level, json.loads(line)))
            self._processed_at = time.monotonic()

    # -- all of it
    def _loop(self):
        wait = 2
        while not self._stop.is_set():
            began = time.monotonic()
            try:
                self._run_once()
            except (Problem, Restart) as e:
                self.error = str(e)
            except Exception:  # noqa: BLE001 - whatever went wrong, it tries again
                log.exception("Broadcast %s", self.spec["id"])
                self.error = "Something went wrong on the server"
            finally:
                self._close()
            if self._stop.is_set():
                break
            self.state, self.live_since = "retrying", None
            log.warning("Broadcast %s: %s", self.spec["id"], self.error)
            wait = 2 if time.monotonic() - began > 60 else min(wait * 2, 30)
            self._stop.wait(wait)
        self.state, self.live_since, self.cpu, self.memory, self.fps = "stopped", None, 0, 0, None
        self.heard = 0

    def _run_once(self):
        if not TOOLS.ready():
            raise Problem("The server is getting ready to broadcast")
        self.folder = Path(tempfile.mkdtemp(prefix="broadcast-"))
        account = _account()
        if account:
            os.chown(self.folder, account.pw_uid, account.pw_gid)
        self._wait_for_page()

        env = self._start_sound()
        env["DISPLAY"] = self._open_page(env)
        if not self.light and self._size() > LIGHT_SIZE and self._heavy():
            self.light = True
            log.info("Broadcast %s: the page is heavy, so it is drawn smaller", self.spec["id"])
            self._end("browser")
            self._end("screen")
            env["DISPLAY"] = self._open_page(env)

        wait = 1
        while not self._stop.is_set():
            began = time.monotonic()
            try:
                self._send(env)
            except Problem as e:
                self._end("video")
                self.state, self.error, self.live_since = "retrying", str(e), None
                self._check()  # is the picture itself still there?
                wait = 1 if time.monotonic() - began > 60 else min(wait * 2, 30)
                self._stop.wait(wait)

    def _size(self) -> tuple:
        """The size of the page on the server."""
        return LIGHT_SIZE if self.light else FORMATS[self.spec["format"]][:2]

    def _heavy(self) -> bool:
        """Before it goes on air. The first seconds of a page are always slow, so one good count is enough."""
        self.fps, end = None, time.monotonic() + 14
        while time.monotonic() < end and not self._stop.wait(0.5):
            if (self.fps or 0) >= LIGHT_ENOUGH:
                return False
        return self.fps is not None

    def _open_page(self, env) -> str:
        """Starts a screen with the browser on it. Returns the name of the screen."""
        width, height = self._size()
        # The screen is a bit larger: in one of its own size Chromium leaves a black line at the right and the bottom.
        read, write = os.pipe()
        try:
            self._spawn("screen", ["Xvfb", "-displayfd", str(write), "-screen", "0", f"{width + 8}x{height + 8}x24",
                                   "-nolisten", "tcp", "-nocursor"], pass_fds=(write,))
        finally:
            os.close(write)
        with os.fdopen(read) as answer:
            display = answer.readline().strip()
        if not display:
            raise Problem("The screen on the server did not start")
        env = {**env, "DISPLAY": f":{display}"}
        self.seen = time.monotonic()
        self._spawn("browser", [
            TOOLS.browser(), f"--app={self.page}", f"--user-data-dir={self.folder / 'profile'}", "--kiosk",
            "--window-position=0,0", f"--window-size={width},{height}", "--force-device-scale-factor=1",
            # Its own sandbox needs rights that a container does not have. It runs as a user without any.
            "--no-sandbox", "--test-type", "--disable-gpu", "--disable-dev-shm-usage", "--no-proxy-server",
            # WebGL without a graphics card. Without this a page with WebGL stays empty.
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
            "--disable-infobars", "--no-first-run", "--no-default-browser-check", "--noerrdialogs", "--hide-scrollbars",
            "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-component-update",
            "--disable-background-networking", "--disable-sync", "--disable-extensions", "--password-store=basic",
            "--disable-features=Translate,MediaRouter,OptimizationHints"], env)
        before = self.seen
        self._until(lambda: self.seen > before, 60, "The page did not open on the server")
        self._stop.wait(2)  # pictures and fonts
        return env["DISPLAY"]

    def _wait_for_page(self):
        """After an update the website itself also has to start first."""
        import requests
        def there():
            try:
                with requests.Session() as s:
                    s.trust_env = False
                    return s.get(self.page, timeout=5).status_code == 200
            except requests.RequestException:
                return False
        self._until(there, 60, "The page of the broadcast can't be opened", every=1)

    # -- the video
    def _send(self, env):
        width, height, fps, rate, _ = FORMATS[self.spec["format"]]
        dest, clara = self.spec["dest"], self.spec["dest"]["kind"] == "clara"
        if clara:
            for old in self.folder.glob("piece-*.ts"):
                old.unlink()
            to = ["-f", "segment", "-segment_time", str(PIECE_SECONDS), "-segment_format", "mpegts", "-segment_list", "pipe:1",
                  "-segment_list_type", "csv", str(self.folder / "piece-%d.ts")]
        elif dest["kind"] == "trial":
            to = ["-f", "null", "-"]
        else:
            check_public(dest["url"])
            to = ["-rw_timeout", "15000000", "-flvflags", "no_duration_filesize", "-f", "flv",
                  dest["url"] + (f"/{self.key}" if self.key else "")]
        self._frames, self._said = (0, time.monotonic()), []
        read, write = os.pipe()
        meter, meter_in = os.pipe()
        try:
            process = self._spawn("video", [
                "ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-stats_period", "1", "-progress", f"pipe:{write}",
                "-thread_queue_size", "256", "-f", "x11grab", "-draw_mouse", "0", "-video_size", "{}x{}".format(*self._size()),
                "-framerate", str(fps), "-i", env["DISPLAY"],
                "-itsoffset", str(PLAIN_DELAY if self.plain else SOUND_DELAY), "-thread_queue_size", "1024", "-f", "pulse", "-i", "out.monitor" if self.plain else "air.monitor",
                "-map", "0:v", "-map", "1:a", "-vf", f"scale={width}:{height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-bf", "0", "-g", str(fps * 2), "-sc_threshold", "0",
                "-b:v", f"{rate}k", "-maxrate", f"{rate}k", "-bufsize", f"{rate * 2}k",
                "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-af", "aresample=async=1000", *to,
                # FFmpeg keeps its outputs together, so with fewer pictures the meter would move in jumps.
                "-map", "0:v", "-vf", "fps=2,scale=480:-2", "-q:v", "6", "-update", "1", "-atomic_writing", "1", "-y",
                str(self.folder / "picture.jpg"),
                "-map", "1:a", "-af", "asetnsamples=4800,astats=metadata=1:reset=1:measure_overall=none:measure_perchannel=Peak_level,"
                rf"ametadata=mode=print:file=pipe\\:{meter_in}:direct=1", "-f", "null", "-"], env, pass_fds=(write, meter_in), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        finally:
            os.close(write)
            os.close(meter_in)
        sender = self._sender = Sender(self) if clara else None
        readers = [threading.Thread(target=f, args=a, daemon=True) for f, a in (
            (self._read_progress, (read,)), (self._read_levels, (meter,)), (self._read_errors, (process.stderr,)), (self._read_pieces, (process.stdout, sender)))]
        for r in readers:
            r.start()
        try:
            while not self._stop.wait(1):
                if process.poll() is not None:
                    readers[2].join(2)
                    raise Problem(self._why())
                count, at = self._frames
                if time.monotonic() - at > NO_VIDEO_AFTER:
                    raise Problem("The stream server does not take the video")
                if count > fps * 3 and not clara and self.state != "running":
                    self.state, self.error, self.live_since = "running", "", time.time()
                self._check()
            self._end("video")
            if sender and self._over:
                readers[3].join(3)
                sender.finish(8)
        finally:
            if sender:
                sender.stop.set()
                sender.more.set()
            self._sender = None

    def _read_progress(self, read):
        with os.fdopen(read) as lines:
            for line in lines:
                name, _, value = line.strip().partition("=")
                if name == "frame" and value.isdigit() and int(value) > self._frames[0]:
                    self._frames = (int(value), time.monotonic())
                elif name == "total_size" and value.isdigit() and not self._sender:
                    self.sent = int(value)

    def _read_levels(self, read):
        left = -90
        with os.fdopen(read) as lines:
            for line in lines:  # lavfi.astats.1.Peak_level=-12.345, or -inf when it is silent
                found = re.match(r"lavfi\.astats\.([12])\.Peak_level=(\S+)", line)
                if not found:
                    continue
                level = float(found[2]) if re.fullmatch(r"-?[\d.]+", found[2]) else -90
                if found[1] == "1":
                    left = level
                else:
                    self._level += 1
                    self.levels.append((self._level, round(left, 1), round(level, 1)))
                    self.heard = time.monotonic()

    def _read_errors(self, stream):
        for line in stream:
            self._said = [*self._said[-20:], line.decode("utf-8", "replace").strip()]

    def _read_pieces(self, stream, sender):
        for line in stream:  # piece-3.ts,12.000000,16.000000
            if sender:
                name, start, end = line.decode().strip().rsplit(",", 2)
                file = self.folder / Path(name).name
                sender.add(file.read_bytes(), float(end) - float(start))
                file.unlink()

    def _why(self) -> str:
        said = "\n".join(self._said)
        if self.key:
            said = said.replace(self.key, "•••")
        said = re.sub(r"rtmps?://\S+", "rtmp://…", said)
        log.warning("Broadcast %s: %s", self.spec["id"], said)
        if self.spec["dest"]["kind"] == "clara":
            return "The video stopped"
        if re.search(r"refused|timed out|No route|resolve|unreachable", said, re.I):
            return "The stream server can't be reached. Check the server address"
        return "The stream server closed the connection. Check the stream key, and that the event is not over"

    # -- for the Sender of Clara, that is made for an output of the Studio
    @property
    def engine(self):
        return self

    @property
    def fmt(self):
        return (0, 0, FORMATS[self.spec["format"]][2], 1)

    # -- processes
    @staticmethod
    def _limits() -> dict:
        account = _account()
        return {"user": account.pw_uid, "group": account.pw_gid, "extra_groups": []} if account else {}

    def _spawn(self, name, args, env=None, **options):
        options = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, **options, **self._limits()}
        cores = ",".join(map(str, CORES))
        process = self._running[name] = subprocess.Popen(
            # Sound needs little, but a hitch is heard at once. So it goes before the picture.
            [*([] if name in ("sound", "processor") else ["nice", "-n", "10"]), "taskset", "-c", cores, *args],
            cwd=self.folder, start_new_session=True,
            # Only what it needs. The secrets of the server are in our own environment.
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(self.folder), "LANG": "C.UTF-8",
                 "XDG_RUNTIME_DIR": str(self.folder), **(env or {})}, **options)
        return process

    def _end(self, name):
        process = self._running.pop(name, None)
        if not process:
            return
        for sig, wait in ((signal.SIGTERM, 5), (signal.SIGKILL, 5)):
            try:
                os.killpg(process.pid, sig)
                process.wait(wait)
            except (ProcessLookupError, subprocess.TimeoutExpired):
                pass
        # In the container we are the first process, so what the browser left behind is ours to clear.
        try:
            while os.waitpid(-process.pid, os.WNOHANG)[0]:
                pass
        except ChildProcessError:
            pass

    def _close(self):
        for name in ("video", "browser", "processor", "sound", "screen"):
            self._end(name)
        if self.folder:
            shutil.rmtree(self.folder, ignore_errors=True)
            self.folder = None

    def _until(self, check, seconds, message, every=0.2):
        end = time.monotonic() + seconds
        while not check():
            if self._stop.is_set() or time.monotonic() > end:
                raise Problem(message)
            self._stop.wait(every)

    def _check(self):
        """The screen, sound and browser have to stay up under the video."""
        for name in ("screen", "sound", *([] if self.plain else ["processor"]), "browser"):
            process = self._running.get(name)
            if not process or process.poll() is not None:
                raise Restart("The browser on the server stopped")
        if not self.plain and time.monotonic() - self._processed_at > NO_VIDEO_AFTER:
            raise Restart("The sound on the server stopped")
        if time.monotonic() - self.seen > NO_PAGE_AFTER:
            raise Restart("The page on the server stopped")
        self._measure()
        if self.memory > MAX_MEMORY:
            raise Restart("The page used too much memory")

    def _measure(self):
        sessions = {str(p.pid) for p in self._running.values()}
        ticks = pages = 0
        for stat in Path("/proc").glob("[0-9]*/stat"):
            try:
                fields = stat.read_text().rpartition(")")[2].split()
            except OSError:
                continue
            if fields[3] in sessions:
                ticks += int(fields[11]) + int(fields[12])
                pages += int(fields[21])
        now = time.monotonic()
        if self._cpu_before and now > self._cpu_before[0]:
            used = max(0, ticks - self._cpu_before[1]) / os.sysconf("SC_CLK_TCK") / (now - self._cpu_before[0])
            self.cpu = round(self.cpu * 0.8 + used * 0.2, 2) if self.cpu else round(used, 2)
        self._cpu_before, self.memory = (now, ticks), pages * os.sysconf("SC_PAGE_SIZE")


def too_busy() -> bool:
    return os.getloadavg()[0] > TOO_BUSY * (os.cpu_count() or 1)
