"""The same edition on a second computer, only to monitor and to record voice tracks.

An administrator turns it on where the edition is on air: "Allow to run Clara Studio on multiple PC's, only for monitoring or
records". On another computer somebody who may open the settings then opens it from the list of editions. That computer gets an
edition of its own that plays along, see sync.py, but never leads: no stream or picture leaves from there, and only
its voice tracks and the mix around them go to the playlist of the computer that is on air.

The key of the sync goes from computer to computer, locked for the one that asked, so Clara Frames passes on what it cannot read."""
import base64
import hashlib
import json
import logging
import os
import platform
import secrets
import threading
import urllib.parse

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import accounts, config, sync
from .config import EDITION, Problem

log = logging.getLogger("playout")


def _aes(mine: X25519PrivateKey, theirs: bytes, *both: bytes) -> AESGCM:
    return AESGCM(hashlib.sha256(b"clara watch" + b"".join(both) + mine.exchange(X25519PublicKey.from_public_bytes(theirs))).digest())


def lock(value, theirs: str) -> str:
    """Only who made `theirs` can read it."""
    mine, them = X25519PrivateKey.generate(), base64.b64decode(theirs, validate=True)
    public = mine.public_key().public_bytes_raw()
    nonce = os.urandom(12)
    return base64.b64encode(public + nonce + _aes(mine, them, them, public).encrypt(nonce, json.dumps(value).encode(), None)).decode()


def unlock(text: str, mine: X25519PrivateKey):
    data = base64.b64decode(text, validate=True)
    public, nonce, rest = data[:32], data[32:44], data[44:]
    return json.loads(_aes(mine, public, mine.public_key().public_bytes_raw(), public).decrypt(nonce, rest, None))


class Watch:
    def __init__(self, engine):
        self.engine = engine
        self._one = threading.Lock()

    # -- on the computer that is on air
    def set_many(self, on: bool, key: str = ""):
        """key: of an administrator who is signed in."""
        engine, conf = self.engine, self.engine.conf
        if engine.sync.watch:
            raise Problem("This computer only monitors and records. Change this at the computer that is on air")
        if config.WEB:
            raise Problem("This is only possible with the program for Windows")
        with self._one:
            if on and not conf["many"]:
                if not (conf["remote"]["on"] and conf["remote"]["key"]):       # the other computer finds this one that way
                    engine.remote.set_remote(True, key)
                if not engine.sync.on:
                    made = sync.PREFIX + secrets.token_urlsafe(32)
                    found = accounts.online(lambda: accounts.ask("clara-studio/computers/key", {"name": config.name(), "hash": hashlib.sha256(sync.Cloud(made).auth.encode()).hexdigest()}, key))[0]
                    engine.sync.join_sync(made, config.name(), first=True, made=found["id"])
                conf["many"] = True
            elif not on:
                conf["many"] = False
                if made := conf["sync"].get("made"):
                    engine.sync.leave_sync()
                    threading.Thread(target=self._forget, args=(made, key), daemon=True).start()
            config.save(conf)
        engine.on_change()

    @staticmethod
    def _forget(id: str, key: str):
        try:
            accounts.ask(f"clara-studio/computers/key/{urllib.parse.quote(id, safe='')}", key=key, method="DELETE")
        except (OSError, Problem) as e:
            log.warning("The key for the other computers stays in Clara Frames: %s", e)

    def let(self, theirs: str, who: dict) -> dict:
        """Another computer wants to open this edition."""
        engine = self.engine
        if not who or not engine.accounts._belongs(who) or "settings" not in who["rights"]:
            raise Problem("Your account may not do this. An administrator can change that")
        if engine.sync.watch:
            raise Problem("That computer only monitors and records itself")
        if not engine.conf["many"] or not engine.sync.on:
            raise Problem(f"Turn on “Allow to run Clara Studio on multiple PC's” first, on the computer of {config.name()}: Settings, Locations")
        log.info("%s opens this edition on another computer, to monitor and record", who["name"])
        return {"name": config.name(), "locked": lock({"key": engine.conf["sync"]["key"], "account": engine.conf["account"]}, theirs)}

    # -- on the other computer
    def computers(self, key: str = "") -> list:
        """Editions on other computers of the account, for somebody who is signed in."""
        if not key or config.WEB:
            return []
        here = {self.engine.conf["remote"]["id"], *(config.read(config.home(e["id"]) / "config.json", {}).get("remote", {}).get("id") for e in config.editions())}
        return [p for p in accounts.online(lambda: accounts.ask("clara-studio/computers", key=key))[0] if p["id"] not in here]

    def open_here(self, id: str, key: str = "") -> dict:
        with self._one:
            mine = X25519PrivateKey.generate()
            answer = accounts.online(lambda: accounts.ask(f"clara-studio/computers/{urllib.parse.quote(str(id), safe='')}/watch",
                                                          {"lock": base64.b64encode(mine.public_key().public_bytes_raw()).decode()}, key, timeout=20))[0]
            if not answer["ok"]:
                raise Problem(answer["error"])
            try:
                given = unlock(answer["result"]["locked"], mine)
            except (InvalidTag, ValueError):
                raise Problem("The other computer gave an answer that cannot be read. Try it again") from None
            edition = self._edition(str(id), answer["result"]["name"], given)
        self.engine.editions.open_edition(edition["id"])
        self.engine.on_change()
        return {"id": edition["id"], "port": edition["port"]}

    def _edition(self, id: str, name: str, given: dict) -> dict:
        """An edition with a database of its own: that becomes a copy of the other one."""
        old = next((e for e in config.editions() if e.get("watches") == id), None)
        if old:
            path = config.home(old["id"]) / "config.json"
            conf = config.read(path, {})
            if conf.get("sync", {}).get("key") == given["key"]:
                return old
            if EDITION == old["id"] or is_open(old):
                raise Problem(f"{old['name']} is still open here with an old key. Close its window first")
            conf["sync"] = {**conf["sync"], "key": given["key"]}
            config.write(path, conf)
            return old
        taken, n = {e["name"].lower() for e in config.editions()}, 1
        free = name
        while free.lower() in taken:
            n += 1
            free = f"{name[:36]} {n}"
        made = self.engine.editions.save_edition(free, own=True, watches=id)
        mine = self.engine.conf
        card = {"id": secrets.token_hex(4), "name": "Monitor", "kind": "soundcard", "device": "", "url": "", "user": "source", "password": "", "format": "mp3", "bitrate": 192,
                "lead": 0.0, "processing": {}, "on": True, "measured": None}
        config.write(config.home(made) / "config.json", {
            "ready": True, "schedule": "", "outputs": [card], "headphones": mine["headphones"], "account": given["account"], "remote": {"on": False, "key": "", "id": ""},
            "sync": {"key": given["key"], "name": (platform.node() or "Another computer")[:40], "first": False, "place": secrets.token_hex(8), "led": False, "watch": True, "made": ""}})
        return next(e for e in config.editions() if e["id"] == made)


def is_open(edition: dict) -> bool:
    from .supervisor import ask
    return bool(ask("/alive", port=edition["port"], timeout=1))
