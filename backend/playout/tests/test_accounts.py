"""Signing in with an account of Clara Frames, what that opens, and the page on another computer. With a stand-in for Clara Frames."""
import http.server
import json
import threading
import time

import pytest

from clara_playout import accounts, config
from clara_playout.config import Problem
from test_engine import home, studio  # noqa: F401
from tools import wait

CODE = "123456"


def person(id, admin=False, rights=(), account="grk", staff=False):
    return {"id": id, "name": id.title(), "email": f"{id}@example.com", "account": account, "staff": staff, "admin": admin,
            "rights": list(accounts.EVERY) if admin else list(rights)}


class Frames:
    def __init__(self):
        self.people = {"ann": person("ann", True), "bob": person("bob", rights=["news"]), "eve": person("eve", True, account="other")}
        self.down, self.closed, self.orders, self.answers, self.told, self.watched = False, set(), [], [], {}, False
        frames = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def _go(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"null")
                status, answer, cookie = frames.answer(self.command, self.path.removeprefix("/api/"), body, self.headers.get("Authorization", "").removeprefix("Bearer "))
                data = json.dumps(answer).encode()
                self.send_response(status)
                if cookie:
                    self.send_header("Set-Cookie", "device_token=x; Path=/")
                    self.send_header("Set-Cookie", f"access_token={cookie}; HttpOnly; Path=/; Secure")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            do_GET = do_POST = do_PUT = do_DELETE = _go

            def log_message(self, *_a):
                pass
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def answer(self, method, path, body, key):
        no = (401, {"detail": "Sign in again"}, None)
        if self.down:
            return 503, {}, None
        if path == "auth/login":
            name = body["email"].split("@")[0]
            return (200, {"mfa_required": True, "mfa_ticket": name}, None) if name in self.people and body["password"] == "right" else (401, {"detail": "Invalid email or password"}, None)
        if path == "auth/mfa/verify":
            return (200, {}, f"jwt-{body['mfa_ticket']}") if body["code"] == CODE else (401, {"detail": "Invalid authentication code"}, None)
        name = key.split("-", 1)[-1]
        if path == "clara-studio/session":
            return 200, {"key": f"cfcs_-{name}", "who": self.people[name]}, None
        if path == "clara-studio/remote":
            if key != "cfcp_1":
                return no
            if method == "DELETE":
                return 200, {}, None
            self.told.update(body.get("parts") or {})
            self.answers += body.get("answers") or []
            if body.get("wait"):
                time.sleep(0.1)
            orders, self.orders = self.orders, []
            return 200, {"watched": self.watched, "commands": orders}, None
        who = self.people.get(name)
        if not who or name in self.closed:
            return no
        if path == "clara-studio/programs":
            return 200, {"id": "p1", "key": "cfcp_1"}, None
        if path == "clara-studio/accounts":
            return 200, list(self.people.values()), None
        if path.startswith("clara-studio/accounts/"):
            self.people[path.split("/")[-1]]["rights"] = body["rights"]
        return 200, who if path == "clara-studio/me" else {}, None


@pytest.fixture
def frames(monkeypatch):
    f = Frames()
    monkeypatch.setattr(accounts, "CLOUD", f.url)
    monkeypatch.setattr(accounts, "LOOK", 0.2)
    yield f
    f.server.shutdown()


def sign_in(e, name):
    ticket = e.accounts.sign_in(f"{name}@example.com", "right")["ticket"]
    return e.accounts.sign_in_code(ticket, CODE)


def do(e, cmd, session="", **args):
    return accounts.perform(e, cmd, args, e.accounts.who(session), session=session)


@pytest.mark.timeout(60)
def test_who_may_do_what(studio, frames):  # noqa: F811
    e = studio()
    e.conf["ready"] = True
    e.accounts.start()
    # Nobody is signed in: the programme goes on, the rest is closed.
    assert do(e, "set_mode", mode="assist")["ok"] and do(e, "search")["ok"]
    for cmd, args in (("set_players", {"count": 2}), ("ads", {"day": "2026-12-30"}), ("save_news", {"title": "x"}), ("sync_key", {}), ("set_remote", {"on": False})):
        assert "Ctrl + M" in do(e, cmd, **args)["error"]
    assert not do(e, "accounts")["ok"] and not do(e, "set_account", account="bob", rights=[])["ok"]
    with pytest.raises(Problem, match="Invalid email"):
        e.accounts.sign_in("ann@example.com", "wrong")
    with pytest.raises(Problem, match="administrator"):     # the first one decides whose Clara Studio this is
        sign_in(e, "bob")
    ann = sign_in(e, "ann")["session"]
    assert config.load()["account"] == "grk" and config.load()["remote"]["key"] == "cfcp_1"
    assert do(e, "set_players", ann, count=2)["ok"] and e.conf["players"]["count"] == 2
    with pytest.raises(Problem, match="another account"):
        sign_in(e, "eve")
    bob = sign_in(e, "bob")["session"]
    assert "administrator" in do(e, "set_players", bob, count=4)["error"] and e.conf["players"]["count"] == 2
    assert do(e, "save_news", bob, title="Nieuws")["ok"] and not do(e, "accounts", bob)["ok"]
    # The administrator changes it, also in Clara Frames itself.
    assert do(e, "set_account", ann, account="bob", rights=["settings"])["ok"]
    assert do(e, "set_players", bob, count=4)["ok"] and not do(e, "save_news", bob, title="x")["ok"]
    frames.people["bob"] = person("bob")
    assert wait(lambda: not do(e, "set_players", bob, count=4)["ok"], 5)
    frames.down = True
    time.sleep(0.6)
    assert do(e, "set_players", ann, count=4)["ok"]         # without internet it goes on
    with pytest.raises(Problem, match="internet"):
        e.accounts.sign_in("ann@example.com", "right")
    frames.down = False
    frames.closed.add("bob")
    assert wait(lambda: e.accounts.who(bob) is None, 5)
    assert accounts.Accounts(e).who(ann)["admin"]           # after a crash
    e.accounts.sign_out(ann)
    assert accounts.Accounts(e).who(ann) is None
    assert not do(e, "set_players", ann, count=4)["ok"]


@pytest.mark.timeout(60)
def test_from_the_browser(studio, frames, monkeypatch):  # noqa: F811
    e = studio()
    e.conf["ready"] = True
    opened = []
    monkeypatch.setattr("webbrowser.open", opened.append)
    got = []
    t = threading.Thread(target=lambda: got.append(e.accounts.sign_in_browser()))
    t.start()
    assert wait(lambda: opened, 5)
    code = opened[0].split("sign-in=")[1].split("&")[0]
    with pytest.raises(Problem):
        e.accounts.sign_in_key("cfcs_-ann", link="somebody else")
    said = e.accounts.sign_in_key("cfcs_-ann", link=code)
    t.join(5)
    assert "session" not in said and got[0]["who"]["id"] == "ann" and e.accounts.who(got[0]["session"])["admin"]
    with pytest.raises(Problem):
        e.accounts.sign_in_key("cfcs_-nobody")


@pytest.mark.timeout(60)
def test_on_another_computer(studio, frames):  # noqa: F811
    e = studio()
    e.conf["ready"] = True
    e.remote.start()
    try:
        sign_in(e, "ann")
        assert wait(lambda: e.remote.ok, 5) and not frames.told
        frames.watched = True
        assert wait(lambda: {"state", "ads", "news"} <= set(frames.told), 5)
        assert "ads" not in json.loads(frames.told["state"]) and json.loads(frames.told["state"])["mode"] == "auto"

        def order(who, cmd, **args):
            frames.orders.append({"id": str(time.time()), "who": who, "cmd": cmd, "args": args})
            before = len(frames.answers)
            assert wait(lambda: len(frames.answers) > before, 5)
            return frames.answers[-1]
        bob = frames.people["bob"]
        assert order(bob, "set_mode", mode="manual")["ok"]
        assert wait(lambda: json.loads(frames.told["state"])["mode"] == "manual", 5)
        assert not order(bob, "set_players", count=2)["ok"] and not order(bob, "folders", path="")["ok"]
        assert order(frames.people["ann"], "set_players", count=2)["ok"]
        for who, cmd in ((frames.people["eve"], "clear"), (frames.people["ann"], "sync_key"), (frames.people["ann"], "accounts")):
            assert not order(who, cmd)["ok"]
        e.remote.set_remote(False)
        assert config.load()["remote"] == {"on": False, "key": "", "id": ""}
    finally:
        e.remote.stop()
