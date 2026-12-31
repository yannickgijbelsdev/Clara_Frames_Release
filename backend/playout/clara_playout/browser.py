"""Clara Studio without a program on the computer: Clara Frames runs this engine and the browser plays its sound.

Nothing of a computer is there: no sound cards, screens, consoles or folders. The disk of the server is empty again after
every update of Clara Frames, so everything that has to stay is also in the storage, encrypted. A file comes back from there
when it is needed. People choose addresses here (streams, news), so this process only reaches the internet and never the
network of the server."""
import contextlib
import ipaddress
import logging
import os
import socket
import sqlite3
import threading
import time
from pathlib import Path

from . import config
from .config import Problem

log = logging.getLogger("playout")

KEY = os.environ.get("CLARA_BROWSER_KEY", "")          # who may talk to this engine, and how it talks to Clara Frames
SECRET = os.environ.get("CLARA_BROWSER_SECRET", "")     # what the storage is encrypted with
NEEDS_PROGRAM = "This needs the program on a computer. In the browser there are no sound cards, consoles, screens or folders"
NOT_HERE = {"measure", "test_card", "set_headphones", "folders", "add_folder", "screens", "still", "picture", "set_video", "show",
            "save_console", "set_feed", "set_fader", "open_edition", "remove_edition", "install_update", "set_remote", "join_sync", "leave_sync", "take_lead", "sync_key"}
SMALL = ("config.json", "state.json", "editions.json")
CALM = 3            # seconds without a change before the database goes to the storage
SELDOM = 300        # seconds between two times for what is only about what was played


def check(engine, name: str, args: dict):
    """What a page may not ask here. The page itself does not offer it."""
    own = next((o for o in engine.conf["outputs"] if o["kind"] == "browser" and o["id"] == args.get("id")), None)
    if name in NOT_HERE or (name == "save_news_source" and args.get("kind") == "folder") or (name == "save_edition" and args.get("id") != config.EDITION):
        raise Problem(NEEDS_PROGRAM)
    if name == "save_input" and (args.get("device") or not (args.get("url") or args.get("id"))):     # a stream is possible here, a sound card is not
        raise Problem(NEEDS_PROGRAM)
    if name == "save_output" and (args.get("kind") or "icecast") != ("browser" if own else "icecast"):
        raise Problem(NEEDS_PROGRAM)
    if own and name in ("remove_output", "switch_output"):
        raise Problem("The sound in the browser stays")


# -- the network
_trusted = threading.local()


@contextlib.contextmanager
def own_site():
    """For an address that nobody can change: the websites on this server have an address in its own network."""
    _trusted.yes = True
    try:
        yield
    finally:
        _trusted.yes = False


class Private(PermissionError):
    pass


def public(address: tuple, family=socket.AF_UNSPEC, open_=()) -> tuple:
    """The same address, with its number, if it is on the internet."""
    if tuple(address[:2]) in open_ or getattr(_trusted, "yes", False):
        return address
    found = socket.getaddrinfo(address[0], address[1], family)[0][4]
    ip = ipaddress.ip_address(found[0].split("%")[0])
    ip = getattr(ip, "ipv4_mapped", None) or ip
    if not ip.is_global or ip.is_multicast:
        raise Private("This address is on a private network")
    return found


def only_internet(*open_):
    """From now on, for every connection that Python makes. `open_`: (address, port) of Clara Frames itself."""
    class Guarded(socket.socket):
        def connect(self, address):
            super().connect(public(address, self.family, open_) if self.family in (socket.AF_INET, socket.AF_INET6) else address)

        def connect_ex(self, address):
            try:
                self.connect(address)
            except OSError as e:
                return e.errno or 1
            return 0
    socket.socket = Guarded


def only_files():
    """A sound file can hold the address of another one. GStreamer can no longer open those."""
    from clara_studio.gst import Gst
    registry = Gst.Registry.get()
    for f in registry.get_feature_list(Gst.ElementFactory):
        opens = f.get_uri_type() != Gst.URIType.UNKNOWN and set(f.get_uri_protocols() or ()) - {"file", "appsrc", "appsink"}      # the last two are for our own sound
        if opens or any(w in f.get_name() for w in ("hlsdemux", "dashdemux", "mssdemux", "sdpdemux", "sdpsrc")):
            registry.remove_feature(f)


# -- the storage
class Keep:
    def __init__(self):
        from .sync import Cloud
        self.cloud = Cloud(SECRET)
        self.cloud.auth, self.cloud.place = KEY, "clara-browser"
        self.library = None
        self._sent, self._seen = {}, None       # name -> when that file last changed, state of the database in the storage
        self._at, self._gap = 0.0, 0.0
        self._stop, self._busy = threading.Event(), threading.Lock()

    # -- one file
    def there(self, *names) -> set:
        """Which of these are in the storage. An error is never "no"."""
        coded = {self.cloud.name(n): n for n in names}
        return {coded[c] for c in self.cloud.ask("files/have", {"names": list(coded)})["have"]}

    def send(self, path: Path, name: str):
        self.cloud.send(path, self.cloud.name(name), self._stop.is_set)

    def fetch(self, path: Path) -> bool:
        """A file of the database, when it is not on this disk. False: it is nowhere."""
        name = f"media {path.name}"
        if not self.there(name):
            return False
        self.cloud.fetch(self.cloud.name(name), path, self._stop.is_set)
        return True

    def take(self, path: Path):
        """A new file: only when it is in the storage it counts."""
        try:
            self.send(path, f"media {path.name}")
        except OSError as e:
            log.warning("The storage: %r", e)
            raise Problem("The file could not be saved. Try it again") from None

    def drop(self, path: Path):
        threading.Thread(target=self._drop, args=(f"media {path.name}",), daemon=True).start()

    def _drop(self, name):
        try:
            self.cloud.ask("files/drop", {"names": [self.cloud.name(name)]})
        except (OSError, Problem) as e:
            log.warning("A file stays in the storage: %s", e)

    # -- all that has to stay
    def restore(self):
        """Before anything else starts. Without an answer from the storage this fails: an empty database may never take the place of the real one."""
        home = config.home()
        home.mkdir(parents=True, exist_ok=True)
        if (home / "library.db").exists():      # only the engine stopped, the disk is still there
            return
        found = self.there("library.db", *SMALL)
        for name in (*SMALL, "library.db"):     # the database last: with it everything is there
            if name in found:
                self.cloud.fetch(self.cloud.name(name), home / name)

    def start(self, library):
        self.library = library
        threading.Thread(target=self._loop, name="keep", daemon=True).start()

    def _now(self) -> tuple:
        return self.library.version, self.library.changes()

    def _loop(self):
        version, calm = self.library.version, time.monotonic()
        while not self._stop.wait(2):
            if self.library.version != version:
                version, calm = self.library.version, time.monotonic()
            now = time.monotonic()
            changed = self._seen is None or self._seen[0] != version
            try:
                self.save(database=self._now() != self._seen and ((changed and now - calm > CALM and now - self._at > self._gap) or now - self._at > SELDOM))
            except (OSError, Problem, sqlite3.Error) as e:
                log.warning("Not saved in the storage, it is tried again: %s", e)
                self._stop.wait(5)

    def save(self, database=True):
        with self._busy:
            for name in SMALL:
                path = config.home() / name
                changed = path.stat().st_mtime_ns if path.exists() else None
                if changed and self._sent.get(name) != changed:
                    self.send(path, name)
                    self._sent[name] = changed
            if database:
                state, copy = self._now(), config.home() / "library.copy"
                self.library.copy(copy)
                self.send(copy, "library.db")
                self._gap = min(SELDOM, 5 + copy.stat().st_size / 2**20)     # a large one not too often
                copy.unlink()
                self._seen, self._at = state, time.monotonic()

    def stop(self):
        """The last time, after the engine stopped."""
        try:
            self.save(self._now() != self._seen)
        except (OSError, Problem, sqlite3.Error) as e:
            log.error("The last changes are not in the storage: %s", e)
        self._stop.set()


def prepare() -> Keep:
    from urllib.parse import urlsplit

    from .sync import CLOUD
    own = urlsplit(CLOUD)
    more = [tuple(a.rsplit(":", 1)) for a in os.environ.get("CLARA_BROWSER_OPEN", "").split(",") if a]      # only for tests
    only_internet((own.hostname, own.port or (443 if own.scheme == "https" else 80)), *((host, int(port)) for host, port in more))
    only_files()
    keep = Keep()
    keep.restore()
    return keep


def try_out() -> str:
    """Does everything work with what is installed here? A file is read, made louder and sent as a stream to nowhere."""
    import tempfile
    import wave

    import numpy as np
    import paramiko  # noqa: F401
    from clara_studio import processing
    from clara_studio.gst import Gst

    from . import engine, news, outputs, server, sound  # noqa: F401
    only_files()
    if Gst.ElementFactory.find("hlsdemux"):
        raise RuntimeError("A file can still open addresses")
    with tempfile.TemporaryDirectory() as folder:
        file, plain = Path(folder) / "try.wav", Path(folder) / "try.pcm"
        with wave.open(str(file), "wb") as f:
            f.setparams((2, 2, 48000, 0, "NONE", ""))
            f.writeframes((8000 * np.sin(np.arange(2 * 48000 * 3) / 40)).astype("<i2").tobytes())
        sound.decode(file, plain)
        data = sound.load(plain)
        if not 2.9 < sound.analyse(data, "song")["seconds"] < 3.1:
            raise RuntimeError("A file is not read well")
        block = processing.Processor({"on": True}).process(data[:processing.BLOCK].T / 32768)
        for name, kinds in (("MP3", outputs.MP3), ("AAC", outputs.AAC)):
            if not any(Gst.ElementFactory.find(k) for k in kinds):
                raise RuntimeError(f"No {name}")
        if not all(Gst.ElementFactory.find(k) for k in ("appsrc", "appsink", "aacparse", "mpegaudioparse")):
            raise RuntimeError("No streams")
        if block.shape != (2, processing.BLOCK):
            raise RuntimeError("The sound processing does not work")
    return "It works"
