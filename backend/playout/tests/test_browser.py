"""Clara Studio without a program on the computer: the engine as Clara Frames runs it, with a stand-in for its storage."""
import http.server
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import threading
import urllib.error
import urllib.request

import numpy as np
import pytest

from clara_playout import browser
from test_accounts import person
from test_icecast import Fake
from tools import wait, write_wav

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="This only runs on the server")
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = "key-of-this-test"


class Storage(http.server.BaseHTTPRequestHandler):
    """What backend/server.py and the storage do."""
    protocol_version = "HTTP/1.1"
    files, broken = {}, False

    def _out(self, code, data=b"{}"):
        self.send_response(code)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _body(self):
        return self.rfile.read(int(self.headers["Content-Length"]))

    def do_POST(self):
        body, what = json.loads(self._body()), self.path.rsplit("/", 1)[1]
        assert self.headers["Authorization"] == f"Bearer {KEY}"
        if self.broken:
            return self._out(503)
        if what == "have":
            return self._out(200, json.dumps({"have": [n for n in body["names"] if n in self.files]}).encode())
        if what == "drop":
            for n in body["names"]:
                self.files.pop(n, None)
        self._out(200, json.dumps({"url": f"http://127.0.0.1:{self.server.server_address[1]}/{body.get('name')}"}).encode())

    def do_PUT(self):
        self.files[self.path[1:]] = self._body()
        self._out(200)

    def do_GET(self):
        if self.path.endswith("/me"):
            return self._out(200, json.dumps(person("ann", True)).encode())
        self._out(200, self.files[self.path[1:]])

    def log_message(self, *_):
        pass


@pytest.fixture
def storage():
    Storage.files, Storage.broken = {}, False
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Storage)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield s
    s.shutdown()


class Program:
    def __init__(self, home, storage, allowed=""):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.origin = f"http://127.0.0.1:{self.port}"
        self.process = subprocess.Popen([sys.executable, "-m", "clara_playout", "serve"], env={
            **os.environ, "PYTHONPATH": os.pathsep.join((HERE, os.path.join(os.path.dirname(HERE), "studio"))), "CLARA_PLAYOUT_HOME": str(home), "CLARA_PLAYOUT_WEB": "1", "CLARA_PLAYOUT_PORT": str(self.port),
            "CLARA_SYNC_URL": f"http://127.0.0.1:{storage.server_address[1]}", "CLARA_BROWSER_KEY": KEY, "CLARA_BROWSER_SECRET": "secret", "CLARA_BROWSER_OPEN": allowed, "no_proxy": "*"})

    def ask(self, path, data=None, **headers):
        request = urllib.request.Request(f"{self.origin}/{path}", data, {"X-Clara-Key": KEY, "Origin": self.origin, "X-Clara": "1", **headers})
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=20) as r:
            return json.loads(r.read() or b"{}")

    def alive(self):
        try:
            return self.ask("alive")["ok"]
        except OSError:
            return False

    def stop(self):
        if self.process.poll() is None:
            self.ask("quit", b"")
            self.process.wait(30)


@pytest.fixture
def program(storage, tmp_path):
    made = []

    def make(allowed=""):
        made.append(Program(tmp_path / "home", storage, allowed))
        wait(made[-1].alive, 30)
        return made[-1]
    yield make
    for p in made:
        if p.process.poll() is None:
            p.process.kill()


def talk(p, work):
    """work(ask, hear): with commands, and the sound of so many seconds."""
    import asyncio

    import aiohttp

    async def main():
        async with aiohttp.ClientSession(p.origin, headers={"X-Clara-Key": KEY}) as s, s.ws_connect("/ws?page=one", origin=p.origin) as ws:
            number = 0

            async def ask(cmd, **args):
                nonlocal number
                number += 1
                await ws.send_json({"id": number, "cmd": cmd, "args": args})
                while True:
                    m = await ws.receive_json(timeout=20)
                    if m["type"] == "reply" and m["id"] == number:
                        return m

            async def state():
                while True:
                    m = await ws.receive_json(timeout=20)
                    if m["type"] == "state":
                        return m["state"]

            async def hear(seconds, page="one"):
                air, phones, end = [], [], None
                async with s.ws_connect(f"/sound?page={page}", origin=p.origin) as line:
                    while sum(map(len, air)) < seconds * 48000:
                        piece = await line.receive_bytes(timeout=10)
                        at, which = struct.unpack("<dd", piece[:16])
                        x = np.frombuffer(piece[16:], "<i2").reshape(-1, 2) / 32768
                        if which:
                            phones.append(x)
                            continue
                        assert end is None or abs(at - end) < 0.0001        # nothing is missing in between
                        end = at + len(x) / 48000
                        air.append(x)
                return np.concatenate(air), np.concatenate(phones) if phones else np.zeros((0, 2))
            return await work(ask, hear, state)
    return asyncio.run(main())


def tone(x):
    return round(np.argmax(np.abs(np.fft.rfft(x[:, 0] * np.hanning(len(x))))) * 48000 / len(x))


@pytest.mark.timeout(120)
def test_plays_in_the_browser_and_survives_an_empty_disk(program, storage, tmp_path):
    p = program()
    t = np.arange(48000 * 60) / 48000
    ids = {}
    for name, hz in (("One", 440), ("Two", 880)):
        write_wav(tmp_path / "x.wav", np.repeat(0.2 * np.sin(2 * np.pi * hz * t)[:, None], 2, axis=1))
        data = (tmp_path / "x.wav").read_bytes()
        part, half = f"{hz:032x}", 5_000_000
        assert p.ask(f"import?part={part}&at=0&more=1&name=Ann - {name}.wav".replace(" ", "%20"), data[:half]) == {"at": half}
        ids[name] = p.ask(f"import?part={part}&at={half}&name=Ann - {name}.wav".replace(" ", "%20"), data[half:])["media"]
    with pytest.raises(urllib.error.HTTPError):     # a hole
        p.ask(f"import?part={'a' * 32}&at=99&name=x.wav", b"x")

    async def first(ask, hear, state):
        assert (await state())["web"] and not (await state())["ready"]
        assert (await ask("finish_setup", name="GRK"))["ok"]
        assert (await ask("add", media=[ids["One"]]))["ok"] and (await ask("play"))["ok"]
        await hear(1.5)
        air, phones = await hear(2)
        assert tone(air) == 440 and not len(phones)
        assert (await ask("preview", media=ids["Two"]))["ok"]
        await hear(1)
        air, phones = await hear(1.5)
        assert tone(air) == 440 and abs(tone(phones[-24000:]) - 880) < 5        # what is on air does not change
        assert not len((await hear(0.5, "two"))[1])         # and nobody else hears it
        # What is not there says so, before anything looks at who asks.
        for cmd, args in (("devices", {}), ("microphones", {})):
            assert (await ask(cmd, **args))["result"] == []
        for cmd, args in (("test_card", {}), ("folders", {"path": "/etc"}), ("add_folder", {"path": "/"}), ("save_input", {"name": "x", "device": ""}), ("save_console", {"kind": "axia"}),
                          ("save_output", {"kind": "soundcard", "name": "x"}), ("save_output", {"kind": "video", "name": "x"}), ("save_news_source", {"kind": "folder", "folder": "/etc"}),
                          ("set_video", {"on": True}), ("open_edition", {"id": "main"}), ("save_edition", {"name": "Second"}), ("install_update", {})):
            answer = await ask(cmd, **args)
            assert answer == {"type": "reply", "id": answer["id"], "ok": False, "error": browser.NEEDS_PROGRAM}, cmd
        return (await state())["items"][0]["at"]
    at = talk(p, first)
    assert not any(b"Ann - " in data or data[:4] == b"RIFF" or b"SQLite format" in data for data in Storage.files.values())        # only this account can read it
    p.stop()
    shutil.rmtree(tmp_path / "home")

    async def second(ask, hear, state):
        s = await state()
        assert s["ready"] and s["editions"][0]["name"] == "GRK"
        while s["items"][0]["state"] != "playing" or not s["items"][0]["at"]:       # it makes the plan first
            s = await state()
        assert abs(s["items"][0]["at"] - at) < 0.01     # at the place where it should be
        await hear(1)
        assert tone((await hear(1))[0]) == 440
        return (await ask("search", kind="song"))["result"]["total"]
    p = program()
    assert talk(p, second) == 2
    p.stop()


def test_tries_itself_out():
    """This runs on the server right after installing."""
    env = {**os.environ, "PYTHONPATH": os.pathsep.join((HERE, os.path.join(os.path.dirname(HERE), "studio"))), "CLARA_PLAYOUT_WEB": "1", "CLARA_PLAYOUT_PORT": "1"}
    assert subprocess.run([sys.executable, "-m", "clara_playout", "check"], env=env, capture_output=True, text=True, timeout=60).stdout.strip() == "It works"


@pytest.mark.timeout(60)
def test_never_starts_empty_when_the_storage_does_not_answer(storage, tmp_path):
    Storage.broken = True
    p = Program(tmp_path / "home", storage)
    assert p.process.wait(30) != 0


@pytest.mark.timeout(60)
def test_only_the_server_can_talk_to_it(program):
    p = program()
    for headers in ({"X-Clara-Key": ""}, {"X-Clara-Key": "wrong"}, {"Origin": "https://evil.example"}):
        for path in ("import?name=x.wav", "alive" if "Origin" not in headers else "import?name=x.wav"):
            with pytest.raises(urllib.error.HTTPError) as e:
                p.ask(path, None if path == "alive" else b"x", **headers)
            assert e.value.code == 403


def test_the_network_of_the_server_is_closed(monkeypatch):
    before = socket.socket
    server = socket.create_server(("127.0.0.1", 0))
    port = server.getsockname()[1]
    try:
        browser.only_internet(("127.0.0.1", 1))
        for host in ("127.0.0.1", "localhost", "10.0.0.1", "172.17.0.1", "169.254.169.254", "0.0.0.0", "100.64.0.1"):
            with pytest.raises(OSError) as e:
                socket.create_connection((host, port), timeout=2)
            assert "private network" in str(e.value)
        socket.socket = before
        browser.only_internet(("127.0.0.1", port))
        socket.create_connection(("127.0.0.1", port), timeout=2).close()
    finally:
        socket.socket = before
        server.close()
    assert browser.public(("1.1.1.1", 443)) == ("1.1.1.1", 443)
    with pytest.raises(OSError):
        browser.public(("::ffff:127.0.0.1", 443))


@pytest.mark.timeout(60)
def test_streams_to_the_internet_and_not_to_the_server(program):
    radio, inside = Fake(), Fake()
    p = program(f"127.0.0.1:{radio.port}")

    async def work(ask, hear, state):
        await ask("finish_setup", name="GRK")
        assert (await ask("sign_in_key", key="cfcs_-ann"))["ok"]
        for name, server in (("Good", radio), ("Bad", inside)):
            r = await ask("save_output", kind="icecast", name=name, url=f"http://127.0.0.1:{server.port}/live", password="x", bitrate=128, lead=1.5)
            assert r["ok"], r
        found = {}
        while found.get("Good", ("",))[0] != "running" or "private" not in found["Bad"][1]:
            found = {o["name"]: (o["state"], o["error"]) for o in (await state())["outputs"]}
        await hear(3)
        assert p.ask("alive")["streams"] == 1       # it goes on without a page
    talk(p, work)
    assert radio.got > 20000 and not inside.heads


def test_a_stream_as_a_source_is_never_in_the_network_of_the_server(tmp_path):
    code = """
import sys, time
from clara_playout import browser
browser.only_internet(); browser.only_files()
from clara_playout.listen import Stream
for url in sys.argv[1:]:
    i = Stream({"id": "x", "name": "x", "url": url}); i.start()
    end = time.monotonic() + 15
    while not i.error and time.monotonic() < end: time.sleep(0.05)
    print(i.error, flush=True)
    i._stop.set()
"""
    done = subprocess.run([sys.executable, "-c", code, "http://192.168.1.10/radio.mp3", "http://127.0.0.1:80/", "http://169.254.169.254/latest"], capture_output=True, text=True, timeout=90,
                          env={**os.environ, "CLARA_PLAYOUT_HOME": str(tmp_path), "PYTHONPATH": os.pathsep.join(sys.path)})
    assert done.stdout.splitlines() == ["This address is on a private network"] * 3, done.stderr[-1000:]
