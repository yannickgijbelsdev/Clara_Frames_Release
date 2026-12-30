"""Clara Studio with only a browser: who gets to the engine that this server runs, with a stand-in for that engine."""
import asyncio
import threading
import time

import pytest
import websockets
from starlette.websockets import WebSocketDisconnect

import clara_browser
import server

ORIGIN = {"origin": "https://testserver"}


class Engine:
    """Says who asked and with what."""
    ending = idle = False

    def __init__(self, id, secret="", address=""):
        self.id, self.key, self.state, self.error = id, f"cfcb_{id}", "running", ""
        self.pieces, self.stopped = [], False
        self.headers = {"X-Clara-Key": self.key, "Origin": "http://127.0.0.1"}
        self.thread = threading.Thread(target=lambda: None)
        self.port, ready = None, threading.Event()

        async def talk(ws):
            await ws.send(f"{self.id} {ws.request.headers['X-Clara-Key']}")
            async for m in ws:
                await ws.send(m)

        async def run():
            self.over = asyncio.Event()
            self.loop = asyncio.get_running_loop()
            async with websockets.serve(talk, "127.0.0.1", 0) as s:
                self.port = s.sockets[0].getsockname()[1]
                ready.set()
                await self.over.wait()
        threading.Thread(target=lambda: asyncio.run(run()), daemon=True).start()
        ready.wait(5)

    def address(self, path, kind="http"):
        return f"{kind}://127.0.0.1:{self.port}/{path}"

    def start(self):
        pass

    def stop(self, wait=20):
        self.loop.call_soon_threadsafe(self.over.set)

    def take(self, query, body):
        self.pieces.append((query, len(body)))
        return 200, {"at": len(body)}


@pytest.fixture(autouse=True)
def engines(monkeypatch):
    monkeypatch.setattr(clara_browser, "Studio", Engine)
    monkeypatch.setattr(clara_browser.TOOLS, "state", "ready")
    yield clara_browser.STUDIOS
    for s in clara_browser.STUDIOS.values():
        s.stop()
    clara_browser.STUDIOS.clear()


def open_it(c):
    r = c.post("/api/clara-studio/browser")
    assert r.status_code == 200, r.text
    for _ in range(100):
        if (state := c.get("/api/clara-studio/browser").json())["state"] == "running":
            return
        time.sleep(0.05)
    raise AssertionError(state)


def line(c, what="ws", headers=ORIGIN):
    # The test client does not give its cookies along here, because they are only for https.
    cookies = "; ".join(f"{k.name}={k.value}" for k in c.cookies.jar)
    return c.websocket_connect(f"/api/clara-studio/browser/{what}?page=p", headers={**headers, **({"cookie": cookies} if cookies else {})})


def refused(c, **more):
    with pytest.raises(WebSocketDisconnect) as e, line(c, **more) as ws:
        ws.receive_text()
    assert e.value.code == 1008


def test_everybody_gets_their_own(api, victim, attacker, engines):
    open_it(victim)
    refused(attacker)       # has none
    open_it(attacker)
    seen = set()
    for c in (victim, attacker):
        with line(c) as ws:
            seen.add(ws.receive_text())
            ws.send_text("hello")
            assert ws.receive_text() == "hello"
    assert seen == {f"{e.id} {e.key}" for e in engines.values()} and len(seen) == 2


def test_only_from_our_own_site_and_with_a_login(api, victim):
    open_it(victim)
    refused(api.session())
    for origin in ({"origin": "https://evil.example"}, {"origin": "null"}, {}):
        refused(victim, headers=origin)
    refused(victim, what="import")
    for method, path in (("get", ""), ("post", ""), ("post", "/import")):
        assert getattr(api.session(), method)(f"/api/clara-studio/browser{path}").status_code == 401


def test_a_page_that_is_open_closes_after_signing_out(api, victim, monkeypatch):
    monkeypatch.setattr(server, "CLARA_LOOK", 0.2)
    open_it(victim)
    with line(victim) as ws:
        ws.receive_text()
        time.sleep(0.5)
        ws.send_text("still there")
        assert ws.receive_text() == "still there"
        assert victim.post("/api/auth/logout").status_code == 200
        with pytest.raises(WebSocketDisconnect):
            ws.receive_text()


def test_pieces_have_a_limit(api, victim, engines):
    open_it(victim)
    r = victim.post("/api/clara-studio/browser/import?part=a&at=0&path=/etc/passwd", content=b"x" * 10)
    assert r.json() == {"at": 10}
    assert next(iter(engines.values())).pieces == [({"part": "a", "at": "0"}, 10)]
    assert victim.post("/api/clara-studio/browser/import?part=a", content=b"x" * (server.CLARA_PIECE + 1)).status_code == 413


def test_files_only_for_an_engine_of_this_server(api, victim, attacker, engines, monkeypatch):
    class Storage:
        def generate_presigned_url(self, what, Params, ExpiresIn):
            return f"https://s3.test/{Params['Key']}"

        def head_object(self, Bucket, Key):
            return {"ContentLength": 5}
    monkeypatch.setattr(server, "_s3_client", Storage())
    open_it(victim)
    open_it(attacker)
    first, second = engines.values()

    def ask(key, what, **body):
        c = api.session()
        c.headers["Authorization"] = f"Bearer {key}"
        return c.post(f"/api/clara-browser/files/{what}", json=body)
    name = "a" * 32
    for key in ("", "cfcb_", "cfcb_wrong", "é"):
        for what, body in (("have", {"names": [name]}), ("put", {"name": name, "size": 5}), ("done", {"name": name}), ("get", {"name": name}), ("drop", {"names": [name]})):
            try:
                assert ask(key, what, **body).status_code == 401
            except UnicodeEncodeError:
                pass
    assert victim.post("/api/clara-browser/files/get", json={"name": name}).status_code == 401      # a login is not a key
    assert ask(first.key, "put", name=name, size=5).json()["url"] == f"https://s3.test/clara-browser/{first.id}/{name}"
    assert ask(first.key, "get", name=name).status_code == 404      # not until it arrived
    assert ask(first.key, "done", name=name).status_code == 200
    assert ask(first.key, "have", names=[name]).json() == {"have": [name]}
    assert ask(second.key, "have", names=[name]).json() == {"have": []}
    assert ask(second.key, "get", name=name).status_code == 404
    for bad in ("../" + name, "a/b", ""):
        assert ask(first.key, "put", name=bad, size=5).status_code == 422
    monkeypatch.setattr(server, "CLARA_ROOM", 8)
    assert ask(first.key, "put", name="b" * 32, size=5).status_code == 413


def test_not_more_than_fit(api, victim, attacker, monkeypatch):
    monkeypatch.setattr(clara_browser, "MOST", 1)
    open_it(victim)
    assert attacker.post("/api/clara-studio/browser").status_code == 409


def test_not_on_the_backup_server_by_itself(api, victim, engines, monkeypatch):
    open_it(victim)
    engines.clear()
    monkeypatch.setattr(server.cloud, "this_machine", lambda: "another")
    api.db(server.clara_browser_tick)
    assert not engines and victim.get("/api/clara-studio/browser").json()["state"] == "off"
