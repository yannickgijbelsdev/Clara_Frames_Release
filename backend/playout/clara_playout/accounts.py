"""Who may open the settings, the commercials and the news. Everybody signs in with their account of Clara Frames.

What is on air never waits for this. Without somebody who is signed in, the playlist, the players and the carts work as always.
Somebody who signed in stays signed in without internet, until the page closes or the working day is over."""
import json
import logging
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from . import browser, config
from .config import Problem
from .sync import CLOUD

log = logging.getLogger("playout")

COMMANDS = {
    "add", "add_live", "move", "remove", "undo", "clear", "link", "set_start", "set_mix", "set_bend", "play", "pause", "stop_item", "back_to_playlist", "set_mode",
    "cart", "save_cart", "save_bank", "preview", "preview_mix", "set_headphones", "save_output", "remove_output", "switch_output", "catch_up",
    "set_processing", "save_preset", "measure", "set_watchdog", "test_watchdog", "set_rules", "devices", "microphones", "search", "update_media", "remove_media", "save_category", "remove_category", "set_category",
    "wave", "history", "week", "hour", "save_show", "remove_show", "save_template", "fill", "save_hour", "give_back", "clear_hour", "push_hour", "load_hour", "record_in_hour",
    "playlists", "save_playlist", "rename_playlist", "remove_playlist", "played_playlist", "use_playlist",
    "ads", "ad_spots", "save_ad_sounds", "save_ad_time", "remove_ad_time", "save_ad_spot", "remove_ad_spot", "save_ad_block", "save_ad_video",
    "save_news", "save_news_source", "trust_news_server", "save_news_time", "remove_news_time", "refresh_news",
    "set_link", "save_bus", "remove_bus", "save_input", "remove_input", "test_card", "save_edition", "open_edition", "remove_edition", "set_trim", "set_players", "set_warning", "join_sync", "leave_sync", "take_lead", "sync_key",
    "set_remote", "save_console", "set_feed", "set_fader", "finish_setup", "folders", "add_folder", "screens", "still", "picture", "set_video", "show", "install_update", "assets", "set_many", "computers", "open_here"}

LASTS = 14 * 3600       # seconds that somebody stays signed in
LOOK = 60               # seconds between two questions if the rights changed
MOST = 50
SETTINGS = {"save_output", "remove_output", "switch_output", "catch_up", "set_processing", "save_preset", "measure", "set_watchdog", "test_watchdog", "set_headphones", "test_card", "screens", "still",
            "set_link", "save_bus", "remove_bus", "save_input", "remove_input", "set_players", "set_warning", "set_video", "install_update", "join_sync", "leave_sync", "take_lead", "sync_key",
            "save_edition", "remove_edition", "finish_setup", "set_remote", "save_console", "set_feed", "set_fader", "set_many", "open_here"}
COMMERCIALS = {"ads", "ad_spots", "save_ad_sounds", "save_ad_time", "remove_ad_time", "save_ad_spot", "remove_ad_spot", "save_ad_block", "save_ad_video"}
NEWS = {"save_news", "save_news_source", "trust_news_server", "save_news_time", "remove_news_time", "refresh_news"}
NEEDS = {**{c: "settings" for c in SETTINGS}, **{c: "commercials" for c in COMMERCIALS}, **{c: "news" for c in NEWS}}
AT_HOME = {"open_edition", "remove_edition", "finish_setup", "sync_key", "join_sync", "set_many", "computers", "open_here"}      # not from another computer
AWAY = {"folders": "settings", "add_folder": "settings"}      # what only some may do from another computer
EVERY = ("settings", "commercials", "news")
SHOWS = {"ads": "commercials", "news": "news",      # what else only they see
         **dict.fromkeys(("outputs", "headphones", "watchdog", "events", "routing", "console", "presets", "remote"), "settings")}
CLOSED = "Sign in first with an account that may do this"
WAITS = 900             # seconds to sign in in the browser
OWN = {"sign_in_key", "sign_in_browser", "sign_in_done", "sign_out", "resume", "accounts", "set_account"}


def ask(path: str, body: dict = None, key: str = "", method: str = None, timeout: float = 15):
    """A question for Clara Frames. Gives the answer and its headers."""
    request = urllib.request.Request(f"{CLOUD}/api/{path}", None if body is None else json.dumps(body).encode(), method=method or ("GET" if body is None else "POST"),
                                     headers={"Content-Type": "application/json", "User-Agent": "Clara Studio", **({"Authorization": f"Bearer {key}"} if key else {})})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as r:
            return json.loads(r.read() or b"null"), r.headers
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read())["detail"]
        except (ValueError, KeyError, TypeError):
            detail = ""
        if e.code < 500:
            problem = Problem(detail if isinstance(detail, str) and detail else "Clara Frames refuses this")
            problem.status = e.code
            raise problem from None
        raise OSError(f"Clara Frames answered {e.code}") from None


def perform(engine, name: str, args: dict, who, away=False, session: str = "") -> dict:
    """A command from a page: checked, done, and the answer for the page."""
    try:
        if name in OWN and not away:
            return {"ok": True, "result": engine.accounts.own(name, args, session)}
        if name == "let_watch" and away:       # only another Clara Studio asks this
            return {"ok": True, "result": engine.watch.let(str(args["lock"]), who)}
        if name not in COMMANDS:
            raise Problem("Unknown command. Is Clara Studio up to date?")
        if config.WEB:
            browser.check(engine, name, args)
        engine.accounts.check(name, who, away)
        if name in ("update_media", "save_ad_video") and args.get("asset"):       # the page only says which one
            args = {**args, "asset": engine.assets.find(str(args["asset"]), engine.accounts.key(session))}
        if name == "assets":
            result = engine.assets.list(engine.accounts.key(session))
        elif name == "set_remote":
            result = engine.remote.set_remote(bool(args["on"]), engine.accounts.key(session))
        elif name in ("set_many", "computers", "open_here"):
            result = getattr(engine.watch, name)(key=engine.accounts.key(session), **args)
        else:
            result = engine.sync.do(name, args)
        return {"ok": True, "result": result}
    except Problem as e:
        return {"ok": False, "error": str(e)}
    except (TypeError, ValueError, AttributeError, KeyError, IndexError):
        log.exception("Command failed")
        return {"ok": False, "error": "Clara Studio did not understand this"}
    except Exception as e:  # noqa: BLE001 - tell the user instead of closing the connection
        log.exception("Command failed")
        return {"ok": False, "error": str(e)}


def online(run):
    try:
        return run()
    except OSError:
        raise Problem("Clara Frames cannot be reached. Is there internet?") from None


class Session:
    def __init__(self, key: str, who: dict, until: float = 0):
        self.key, self.who, self.until = key, who, until or time.time() + LASTS


class Accounts:
    def __init__(self, engine):
        self.engine = engine
        self._lock = threading.Lock()
        self._sessions = {id: Session(*row) for id, row in config.read(config.home() / "signed-in.json", {}).items()}     # what the page knows -> Session
        self._links = {}        # code -> [until when, who agreed in the browser]
        self.agreed = 0         # how often somebody came back from the browser: then the window comes to the front
        self._stop = threading.Event()

    def start(self):
        threading.Thread(target=self._look, name="accounts", daemon=True).start()

    def stop(self):
        self._stop.set()

    def _keep(self):
        """After a crash the engine starts again, maybe without internet. Whoever was signed in still is."""
        with self._lock:
            config.write(config.home() / "signed-in.json", {id: [s.key, s.who, s.until] for id, s in self._sessions.items() if s.until > time.time()})

    # -- what somebody may do
    def who(self, id: str):
        found = self._sessions.get(id)
        if found and found.until < time.time():
            self._sessions.pop(id, None)
            return None
        return found and found.who

    def rights(self, who) -> tuple:
        return EVERY if not self.engine.conf["ready"] else tuple(who["rights"]) if who and self._belongs(who) else ()

    def _belongs(self, who: dict) -> bool:
        """An edition belongs to the account of the first administrator who signed in here."""
        return who["staff"] or who["account"] == self.engine.conf["account"]

    def check(self, name: str, who, away=False):
        if away and (name in AT_HOME or not who or not self._belongs(who)):
            raise Problem("This is only possible at the computer of Clara Studio itself")
        need = NEEDS.get(name) or (away and AWAY.get(name))
        if need and need not in self.rights(who) :
            raise Problem(CLOSED if not who else "Your account may not do this. An administrator can change that")

    def key(self, session: str) -> str:
        found = self._sessions.get(session)
        return found.key if found else ""

    def own(self, name: str, args: dict, session: str):
        """Commands about who is here. `session`: of the page that asks."""
        if name == "resume":
            return self.who(str(args["session"])) and {"session": args["session"]}
        if name == "sign_out":
            return self.sign_out(session)
        if name in ("accounts", "set_account"):
            return getattr(self, name)(session, **args)
        return getattr(self, name)(**args)

    # -- signing in
    def sign_in_key(self, key: str) -> dict:
        """On the page in Clara Frames, where somebody is signed in already."""
        return self._enter(str(key), online(lambda: ask("clara-studio/me", key=str(key)))[0])

    def sign_in_browser(self) -> dict:
        """The window opens this address in the browser. Who agrees there comes back with a key, see `agree`. No password comes here."""
        code, now = secrets.token_urlsafe(24), time.monotonic()
        with self._lock:
            self._links = {c: p for c, p in self._links.items() if p[0] > now}
            self._links[code] = [now + WAITS, None]
        return {"code": code, "url": f"{CLOUD}/clara-studio?{urllib.parse.urlencode({'sign-in': code, 'port': config.PORT})}"}

    def sign_in_done(self, code: str):
        """For the window that waits: who agreed, once, or None as long as nobody did."""
        with self._lock:
            place = self._links.get(str(code))
            if not place or place[0] < time.monotonic():
                raise Problem("This took too long. Open the browser again")
            if place[1]:
                del self._links[str(code)]
            return place[1]

    def agree(self, code: str, key: str) -> str:
        """From the browser. The code is only known to the window that asked for it, and works once."""
        with self._lock:
            place = self._links.get(str(code))
            if not place or place[0] < time.monotonic() or place[1]:
                raise Problem("Clara Studio no longer waits for this. Start again there")
        found = self.sign_in_key(key)
        with self._lock:
            again, place[1] = place[1], place[1] or found
        if again:
            raise Problem("Clara Studio no longer waits for this. Start again there")
        self.agreed += 1
        return found["who"]["name"]

    def _enter(self, key: str, who: dict) -> dict:
        conf = self.engine.conf
        if not conf["account"]:
            if not who["admin"]:
                raise Problem("An administrator has to sign in here first")
            conf["account"] = who["account"]
            config.save(conf)
        if not self._belongs(who):
            raise Problem("This Clara Studio belongs to another account")
        if who["admin"] and who["account"] == conf["account"] and conf["remote"]["on"] and not conf["remote"]["key"]:
            try:
                self.engine.remote.connect(key)
            except (Problem, OSError) as e:
                log.warning("This edition cannot be used from another computer yet: %s", e)
        id = secrets.token_urlsafe(24)
        with self._lock:
            while len(self._sessions) >= MOST:
                self._sessions.pop(next(iter(self._sessions)))
            self._sessions[id] = Session(key, who)
        self._keep()
        self.engine.on_change()
        return {"session": id, "who": who}

    def sign_out(self, id: str):
        found = self._sessions.pop(id, None)
        if found:
            self._keep()
            threading.Thread(target=self._forget, args=(found.key,), daemon=True).start()
        self.engine.on_change()

    @staticmethod
    def _forget(key):
        try:
            ask("clara-studio/sign-out", {}, key)
        except (OSError, Problem):
            pass

    def _look(self):
        """Rights that were taken away stop working within a minute. Without internet everything stays as it was."""
        while not self._stop.wait(LOOK):
            for id, session in list(self._sessions.items()):
                try:
                    who = ask("clara-studio/me", key=session.key)[0]
                    if who != session.who:
                        session.who = who
                        self._keep()
                        self.engine.on_change()
                except Problem as e:
                    if getattr(e, "status", 0) == 401:
                        self._sessions.pop(id, None)
                        self._keep()
                        self.engine.on_change()
                except (OSError, ValueError):
                    break

    # -- what the administrator decides
    def _admin(self, id: str) -> str:
        found = self._sessions.get(id)
        if not self.who(id) or not found.who["admin"]:
            raise Problem("Only an administrator may do this")
        return found.key

    def accounts(self, id: str) -> list:
        key = self._admin(id)
        return online(lambda: ask("clara-studio/accounts", key=key))[0]

    def set_account(self, id: str, account: str, rights: list):
        key = self._admin(id)
        online(lambda: ask(f"clara-studio/accounts/{urllib.parse.quote(str(account), safe='')}", {"rights": list(rights)}, key, "PUT"))
        for s in self._sessions.values():
            if s.who["id"] == account:
                s.who = {**s.who, "rights": list(rights)}
        self._keep()
        self.engine.on_change()
