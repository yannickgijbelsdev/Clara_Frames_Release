"""Settings of Clara Studio on this computer. Passwords of streams stay in this folder and never leave it."""
import json
import os
import sys
import tempfile
from pathlib import Path

PORT = 47810
OUTPUT_KINDS = ("soundcard", "icecast")
DEFAULTS = {
    "mode": "auto",
    "outputs": [],
    "inputs": [],      # see routing.py
    "buses": [],       # virtual outputs
    "headphones": "",
    "carts": [{"name": "Carts", "slots": [None] * 16}],
    "watchdog": {"silence": 5, "on": {"silence": True, "player": True, "stream": True, "file": True, "device": False}, "backup": ""},
    "templates": {"": [{"kind": "jingle", "category": ""}] + [{"kind": "song", "category": ""}] * 4},    # title of a show -> what it is filled with
    "schedule": "https://clr.koodh.com/api/public/schedule/grk/grk",
    "ads": {"sounds": {"in": "", "between": "", "out": ""}, "times": [], "spots": []},      # commercials, see ads.py
    "news": {"source": {"kind": "", "host": "", "port": 22, "user": "", "password": "", "folder": "", "files": "*", "key": ""},     # see news.py
             "title": "News", "hours": 3, "one": True, "silence": 1.0, "last": "weather", "bed": -16, "sounds": {"open": "", "between": "", "close": ""}, "times": [],
             "parts": [{"id": "news", "name": "News", "words": "", "beds": []}, {"id": "weather", "name": "Weather", "words": "weer, weather", "beds": []}]},
    "presets": {},      # own sound processing: name -> settings
    "rules": {"artist_minutes": 90, "song_hours": 4},
}


class Problem(ValueError):
    """Something the user can read and solve."""


def home() -> Path:
    if os.environ.get("CLARA_PLAYOUT_HOME"):
        return Path(os.environ["CLARA_PLAYOUT_HOME"])
    if sys.platform == "win32":     # not "Clara Studio": that folder belongs to Clara Frames Studio
        return Path(os.environ["LOCALAPPDATA"]) / "Clara Playout"
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Clara Playout"
    return Path.home() / ".local/share/clara-playout"


def allowed_origins() -> set:
    """The websites that may control this computer. Only change this for development."""
    extra = os.environ.get("CLARA_PLAYOUT_ORIGINS", "")
    return {"https://frames.koodh.com", *[o.strip().rstrip("/") for o in extra.split(",") if o.strip()]}


def write(path: Path, value, safe=True):
    """The old file stays until the new one is complete, also when the power goes off."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(value, f, indent=1)
            if safe:
                f.flush()
                os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def read(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        return default
    except ValueError:
        path.replace(path.with_suffix(".damaged.json"))     # nothing that was in it is lost
        return default


def load() -> dict:
    saved = read(home() / "config.json", {})
    conf = {**json.loads(json.dumps(DEFAULTS)), **{k: v for k, v in saved.items() if k in DEFAULTS}}
    conf["watchdog"] = {**DEFAULTS["watchdog"], **conf["watchdog"], "on": {**DEFAULTS["watchdog"]["on"], **conf["watchdog"].get("on", {})}}
    return conf


def save(conf: dict):
    write(home() / "config.json", conf)
