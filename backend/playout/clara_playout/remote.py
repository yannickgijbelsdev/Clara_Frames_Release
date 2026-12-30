"""Clara Studio in the browser of another computer. This program asks Clara Frames what people there want, and tells what it
does while somebody looks. The sound does not depend on it."""
import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from . import __version__, accounts, config
from .config import Problem

log = logging.getLogger("playout")

WAIT = 8                # seconds that Clara Frames may keep a question open
OFTEN = 0.4             # seconds between two times that it tells something


class Remote:
    def __init__(self, engine):
        self.engine = engine
        self.ok = False         # Clara Frames answers
        self._watched = False
        self._sent = {}
        self._stop = threading.Event()
        self._work = ThreadPoolExecutor(4, "remote")

    @property
    def conf(self) -> dict:
        return self.engine.conf["remote"]

    def start(self):
        for run in (self._listen, self._tell):
            threading.Thread(target=run, name=f"remote {run.__name__}", daemon=True).start()

    def stop(self):
        self._stop.set()
        self._work.shutdown(wait=False, cancel_futures=True)

    def state(self) -> dict:
        return {"on": self.conf["on"], "connected": bool(self.conf["key"]), "ok": self.ok, "id": self.conf["id"]}

    # -- the settings
    def connect(self, key: str):
        """key: of an administrator who is signed in."""
        made = accounts.ask("clara-studio/programs", {"name": config.name()}, key)[0]
        self.engine.conf["remote"] = {"on": True, "key": made["key"], "id": made["id"]}
        config.save(self.engine.conf)

    def set_remote(self, on: bool, key: str = ""):
        old = self.conf["key"]
        if on and not old:
            accounts.online(lambda: self.connect(key))
        elif not on:
            self.engine.conf["remote"] = {"on": False, "key": "", "id": ""}
            config.save(self.engine.conf)
            if old:
                threading.Thread(target=self._leave, args=(old,), daemon=True).start()
        self.ok = False
        self.engine.on_change()

    @staticmethod
    def _leave(key):
        try:
            accounts.ask("clara-studio/remote", key=key, method="DELETE")
        except (OSError, Problem):
            pass

    # -- the work
    def _ask(self, key: str, body: dict, wait: float = 0) -> dict:
        try:
            answer = accounts.ask("clara-studio/remote", {"name": config.name(), "version": __version__, "now": self.engine.clock.now(), "wait": wait, **body}, key, timeout=wait + 15)[0]
        except Problem as e:
            if getattr(e, "status", 0) == 401 and self.conf["key"] == key:      # it was removed in Clara Frames
                self.engine.conf["remote"] = {**self.conf, "key": "", "id": ""}
                config.save(self.engine.conf)
            raise
        for order in answer["commands"]:
            self._work.submit(self._do, key, order)
        return answer

    def _listen(self):
        pause = 1
        while not self._stop.is_set():
            key = self.conf["key"]
            if not key:
                self._watched = False
                self._stop.wait(1)
                continue
            try:
                self._watched = self._ask(key, {"knows": self._watched}, WAIT)["watched"]
                pause, ok = 1, True
            except (OSError, Problem, ValueError):
                self._watched, ok = False, False
            if ok != self.ok:
                self.ok = ok
                self.engine.on_change()
            if not ok:
                self._stop.wait(pause)
                pause = min(30, pause * 2)

    def _parts(self) -> dict:
        state = self.engine.state()
        parts = {"settings": {k: state.pop(k) for k, right in accounts.SHOWS.items() if right == "settings"}, "ads": state.pop("ads"), "news": state.pop("news")}
        return {k: json.dumps(v) for k, v in {**parts, "state": state}.items()}

    def _tell(self):
        last = 0
        while not self._stop.wait(OFTEN):
            if not self._watched:
                self._sent = {}
                continue
            try:
                parts = self._parts()
                new = {k: v for k, v in parts.items() if self._sent.get(k) != v}
                if new or time.monotonic() - last > 5:
                    self._ask(self.conf["key"], {"parts": new or {"state": parts["state"]}, "knows": True})
                    self._sent, last = parts, time.monotonic()
            except (OSError, Problem, ValueError):
                self._sent = {}
                self._stop.wait(2)
            except Exception:  # noqa: BLE001
                log.exception("Another computer cannot see what happens")
                self._stop.wait(5)

    def _do(self, key: str, order: dict):
        answer = accounts.perform(self.engine, order["cmd"], order["args"], order["who"], away=True)
        for _ in range(3):
            try:
                self._ask(key, {"answers": [{"id": order["id"], **answer}], "knows": self._watched})
                return
            except OSError:
                time.sleep(1)
            except Problem:
                return
