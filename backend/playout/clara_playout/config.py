"""Settings of Clara Studio on this computer. Passwords of streams stay in this folder and never leave it."""
import json
import os
import sys
import tempfile
import time
from pathlib import Path

FIRST_PORT = 47810
MAIN = "main"
EDITION = os.environ.get("CLARA_PLAYOUT_EDITION") or MAIN      # several can run on one computer, see editions.py
WEB = os.environ.get("CLARA_PLAYOUT_WEB") == "1"      # Clara Frames runs this for somebody with only a browser, see browser.py
OUTPUT_KINDS = ("soundcard", "browser", "icecast", "video")
DEFAULTS = {
    "ready": False,     # the first settings are made, see finish_setup
    "mode": "auto",
    "video": False,     # pictures: on screens, in streams, and together with Clara Frames Studio
    "outputs": [],
    "inputs": [],      # see routing.py
    "buses": [],       # virtual outputs
    "headphones": "",
    "carts": [{"name": "Carts", "slots": [None] * 16}],
    "watchdog": {"silence": 5, "on": {"silence": True, "empty": True, "player": True, "stream": True, "file": True, "device": False}, "backup": "",
                 "plays": "", "template": [], "source": "", "only": False, "through": True, "back": True, "first": "playlist"},     # plays: music, template, or empty: a template when there is no emergency music
    # source: an input that is guarded. When it is silent Clara Studio takes over, and gives way when it is `back`. only: the players do nothing else.
    # through: it goes to the outputs. first: playlist, or watchdog: what plays then.
    "templates": {"": [{"kind": "jingle", "category": ""}] + [{"kind": "song", "category": ""}] * 4},    # title of a show -> what it is filled with
    "schedule": "https://clr.koodh.com/api/public/schedule/grk/grk",
    "ads": {"sounds": {"in": "", "between": "", "out": ""}, "times": [], "spots": [], "video": None},      # commercials, see ads.py
    "news": {"source": {"kind": "", "host": "", "port": 22, "user": "", "password": "", "folder": "", "files": "*", "key": ""},     # see news.py
             "title": "News", "hours": 3, "one": True, "silence": 1.0, "last": "weather", "bed": -16, "sounds": {"open": "", "between": "", "close": ""}, "times": [],
             "parts": [{"id": "news", "name": "News", "words": "", "beds": []}, {"id": "weather", "name": "Weather", "words": "weer, weather", "beds": []}]},
    "players": {"count": 4, "use": [["music", "jingles", "commercials", "news"]] * 4},      # what each player on the page plays, A to D
    "sync": {"key": "", "name": "", "first": False, "place": "", "led": False, "watch": False, "made": ""},     # another location with the same programme, see sync.py
    # watch: this one only monitors and records. made: the key was made for that, so there are no other locations. See watch.py
    "many": False,      # other computers may open this edition to monitor and to record
    "account": "",      # of Clara Frames, that this edition belongs to, see accounts.py
    "remote": {"on": True, "key": "", "id": ""},     # for the page on another computer, see remote.py
    "console": {"kind": "", "host": "", "port": 0, "password": "", "feeds": {}, "starts": False, "stops": False},       # the mixing console, see console.py
    "warn": 3,          # minutes before commercials and news light up in the playlist, 0: never
    "presets": {},      # own sound processing: name -> settings
    "rules": {"artist_minutes": 90, "song_hours": 4},
}


class Problem(ValueError):
    """Something the user can read and solve."""


def root() -> Path:
    if os.environ.get("CLARA_PLAYOUT_HOME"):
        return Path(os.environ["CLARA_PLAYOUT_HOME"])
    if sys.platform == "win32":     # not "Clara Studio": that folder belongs to Clara Frames Studio
        return Path(os.environ["LOCALAPPDATA"]) / "Clara Playout"
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Clara Playout"
    return Path.home() / ".local/share/clara-playout"


def home(edition: str = EDITION) -> Path:
    """The folder of one edition. The first one has the folder that was there before the others."""
    return root() if edition == MAIN else root() / "editions" / edition


def music() -> Path:
    """Where the database is: of this edition alone, or the one of the first edition."""
    return home() if any(e["id"] == EDITION and e["own"] for e in editions()) else root()


def editions() -> list:
    """The first one is always there."""
    rows = read(root() / "editions.json", [])
    if not any(e["id"] == MAIN for e in rows):
        rows.insert(0, {"id": MAIN, "name": "Clara Studio", "port": FIRST_PORT, "own": False, "start": False})
    return rows


def save_editions(rows: list):
    write(root() / "editions.json", rows)


def name() -> str:
    return next((e["name"] for e in editions() if e["id"] == EDITION), "Clara Studio")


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
        for again in range(40, -1, -1):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:     # Windows: something, like a virus scanner, reads the old file at this moment
                if not again:
                    raise
                time.sleep(0.05)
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
    told = saved.get("watchdog", {}).get("on", {})
    if "silence" in told and "empty" not in told:       # before 1.13.1 "empty" was always on: who switched it off meant both
        conf["watchdog"]["on"]["empty"] = told["silence"]
    conf["ready"] = bool(conf["ready"] or conf["outputs"])
    if WEB:
        conf["video"], conf["remote"] = False, {"on": False, "key": "", "id": ""}
    if EDITION != MAIN and "schedule" not in saved:
        conf["schedule"] = ""      # the programme on the website is that of the first one
    return conf


def save(conf: dict):
    write(home() / "config.json", conf)


PORT = int(os.environ["CLARA_PLAYOUT_PORT"]) if WEB else next((e["port"] for e in editions() if e["id"] == EDITION), 0)      # 0: this edition was removed
