"""Settings on the studio computer. Stream keys and connection keys stay in this file and never leave it."""
import copy
import json
import os
import sys
import tempfile
import uuid
from pathlib import Path

PORT = 47800

FORMATS = {
    "1080p25": (1920, 1080, 25, 1), "1080p30": (1920, 1080, 30, 1),
    "1080p50": (1920, 1080, 50, 1), "1080p60": (1920, 1080, 60, 1),
    "720p25": (1280, 720, 25, 1), "720p30": (1280, 720, 30, 1),
    "720p50": (1280, 720, 50, 1), "720p60": (1280, 720, 60, 1),
}

DEFAULTS = {"format": "1080p25", "bitrate": 6000, "inputs": [], "overlays": [], "outputs": [],
            "auto_cut": {"links": {}, "wide": "", "min_shot": 4, "threshold": -40, "fade": False},
            # Overlays do not start by themselves while somebody speaks, nor in the seconds after a cut by hand
            # (after_cut). mics None: chosen by the Studio.
            "volume": 1.0, "muted": False,      # of the whole broadcast
            "processing": {},   # the sound processing of the whole broadcast, see processing.py
            "talk": {"on": True, "mics": None, "threshold": -40, "quiet": 3, "after_cut": 300},
            "vmix": {"host": "127.0.0.1", "links": {}, "wide": "", "min_shot": 4, "threshold": -40, "fade": False},
            # Records conversations by itself, from this number of people that speak. cameras and sounds None: chosen by the Studio. keep_days 0: for ever.
            "clips": {"on": False, "cameras": None, "sounds": None, "people": 1, "window": 30, "quiet": 20, "keep_days": 14},
            "clara": [],  # connected sites of Clara: id, name, key
            "frames": None,  # the account in Clara Frames that hears what is live: url, key, account
            "share": True,      # other computers of the same account may use the cameras and microphones of this one
            "studio": "", "computer": "",   # tells this Studio apart, and its name when another computer has the same one
            "project": "",  # the name of the project that the Studio page has open
            "transition_ms": 500, "record_dir": ""}


def config_dir() -> Path:
    if os.environ.get("CLARA_STUDIO_HOME"):
        return Path(os.environ["CLARA_STUDIO_HOME"])
    if sys.platform == "win32":
        return Path(os.environ["APPDATA"]) / "Clara Studio"
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Clara Studio"
    return Path.home() / ".config/clara-studio"


def allowed_origins() -> set:
    """The websites that may control this computer. Only change this for development."""
    extra = os.environ.get("CLARA_STUDIO_ORIGINS", "")
    return {"https://frames.koodh.com", *[o.strip().rstrip("/") for o in extra.split(",") if o.strip()]}


def default_record_dir() -> str:
    videos = Path.home() / ("Movies" if sys.platform == "darwin" else "Videos")
    return str(videos / "Clara Studio")


class Store:
    def __init__(self, path: Path = None):
        self.path = path or config_dir() / "config.json"

    def load(self) -> dict:
        try:
            saved = json.loads(self.path.read_text("utf-8"))
        except FileNotFoundError:
            saved = {}
        except ValueError:
            # Keep the damaged file, so nothing that was in it is lost.
            self.path.replace(self.path.with_suffix(".damaged.json"))
            saved = {}
        conf = {**copy.deepcopy(DEFAULTS), **{k: v for k, v in saved.items() if k in DEFAULTS}}
        conf["record_dir"] = conf["record_dir"] or default_record_dir()
        if conf["format"] not in FORMATS:
            conf["format"] = DEFAULTS["format"]
        conf["studio"] = conf["studio"] or uuid.uuid4().hex
        return conf

    def save(self, conf: dict):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.path.parent)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(conf, f, indent=2)
        os.replace(tmp, self.path)
