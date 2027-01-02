"""Two locations with the same programme. Two real programs, with a stand-in for Clara Frames and for the stream server."""
import asyncio
import hashlib
import json
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import aiohttp
import pytest
from aiohttp import web

from clara_playout import accounts, sync
from clara_playout.supervisor import ask
from test_editions import run
from test_engine import beep
from tools import wait, write_wav

BACKEND = Path(__file__).parents[2]
sys.path.insert(0, str(BACKEND))
import clara_remote  # noqa: E402
import clara_sync  # noqa: E402

KEY = sync.PREFIX + "k" * 43
ANN = {"id": "ann", "name": "Ann", "email": "ann@example.com", "account": "grk", "staff": True, "admin": True, "rights": list(accounts.EVERY)}


class Clara:
    """What backend/server.py does with it, without accounts, and with the storage in memory."""
    def __init__(self):
        self.room, self.files, self.down = clara_sync.Room(), {}, False
        self.programs, self.hash, self.passed = {}, "", []      # to monitor on another computer
        self.loop = asyncio.new_event_loop()
        self.port = None
        up = threading.Event()
        threading.Thread(target=self._run, args=(up,), daemon=True).start()
        assert up.wait(10)

    def _run(self, up):
        asyncio.set_event_loop(self.loop)
        app = web.Application(client_max_size=64 * 2**20, middlewares=[self._door])
        app.router.add_post("/api/clara-sync/turn", self.turn)
        app.router.add_post("/api/clara-sync/leave", self.leave)
        app.router.add_post("/api/clara-sync/files/{what}", self.ask)
        app.router.add_post("/api/clara-studio/programs", self.program)
        app.router.add_post("/api/clara-studio/remote", self.remote)
        app.router.add_get("/api/clara-studio/computers", self.computers)
        app.router.add_post("/api/clara-studio/computers/key", self.key)
        app.router.add_delete("/api/clara-studio/computers/key/{id}", self.no_key)
        app.router.add_post("/api/clara-studio/computers/{id}/watch", self.watch)
        app.router.add_put("/blob/{name}", self.put)
        app.router.add_get("/blob/{name}", self.get)
        runner = web.AppRunner(app)
        self.loop.run_until_complete(runner.setup())
        site = web.TCPSite(runner, "127.0.0.1", 0)
        self.loop.run_until_complete(site.start())
        self.port = site._server.sockets[0].getsockname()[1]
        up.set()
        self.loop.run_forever()

    @web.middleware
    async def _door(self, request, handler):
        if self.down:
            return web.Response(status=503)
        if request.path == "/api/clara-studio/me":
            return web.json_response(ANN)
        if request.path.startswith("/api/clara-sync") and request.headers.get("Authorization") != "Bearer " + sync.Cloud(KEY).auth and hashlib.sha256(request.headers.get("Authorization", "")[7:].encode()).hexdigest() != self.hash:
            return web.json_response({"detail": "This key is no longer valid"}, status=401)
        return await handler(request)

    async def turn(self, request):
        b = await request.json()
        self.room.tell(b["place"], b["name"], b["version"], b.get("first", False), b.get("ready", False), b.get("leads", False), b.get("take", False),
                       b.get("sending", ()), b.get("docs"), b.get("mail", ()), b.get("watch", False))
        return web.json_response(await self.room.wait(b["place"], b.get("have", 0), b.get("boot", ""), b.get("leader", ""), b.get("wait", 0)))

    async def leave(self, request):
        self.room.leave((await request.json())["place"])
        return web.json_response({})

    async def ask(self, request):
        b, what = await request.json(), request.match_info["what"]
        if what == "have":
            return web.json_response({"have": [n for n in b["names"] if n in self.files]})
        return web.json_response({"url": f"http://127.0.0.1:{self.port}/blob/{b['name']}"})

    async def program(self, request):
        id = f"p{len(self.programs)}"
        self.programs[id] = (await request.json())["name"], clara_remote.Desk()
        return web.json_response({"id": id, "key": id})

    async def remote(self, request):
        b, desk = await request.json(), self.programs[request.headers["Authorization"][7:]][1]
        desk.tell(b["version"], b["now"], b.get("parts") or {}, b.get("answers") or [])
        return web.json_response(await desk.orders(b["knows"], b["wait"]))

    async def computers(self, _request):
        return web.json_response([{"id": i, "name": n, "here": d.here} for i, (n, d) in self.programs.items()])

    async def key(self, request):
        self.hash = (await request.json())["hash"]
        return web.json_response({"id": "k1"})

    async def no_key(self, _request):
        self.hash = ""
        return web.json_response({})

    async def watch(self, request):
        answer = await self.programs[request.match_info["id"]][1].order(ANN, "let_watch", {"lock": (await request.json())["lock"]})
        self.passed.append(json.dumps(answer))
        return web.json_response(answer)

    async def put(self, request):
        data = await request.read()
        assert len(data) == int(request.headers["Content-Length"])
        self.files[request.match_info["name"]] = data
        return web.Response()

    async def get(self, request):
        return web.Response(body=self.files[request.match_info["name"]])


class Radio:
    """A stream server: one source at a time, as Icecast does it."""
    def __init__(self):
        self.source, self.log, self.most = None, [], 0
        self.server = socket.create_server(("127.0.0.1", 0))
        self.port = self.server.getsockname()[1]
        self.now = set()
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            s, _ = self.server.accept()
            threading.Thread(target=self._take, args=(s,), daemon=True).start()

    def _take(self, s):
        try:
            head = s.recv(4096).decode("latin-1")
            if not head.startswith(("PUT", "SOURCE")):
                return s.close()
            name = next(x for x in head.split("\r\n") if x.startswith("Ice-Name"))[10:]
            if self.now:
                self.log.append(("refused", name))
                s.sendall(b"HTTP/1.1 403 Forbidden\r\n\r\n")
                return s.close()
            self.now.add(name)
            self.log.append(("on", name))
            s.sendall(b"HTTP/1.1 100 Continue\r\n\r\n")
            s.settimeout(5)
            while s.recv(65536):
                pass
        except OSError:
            pass
        self.now.discard(locals().get("name"))
        s.close()


class Place:
    def __init__(self, home, port, clara, radio, name):
        self.home, self.port, self.name = home, port, name
        home.mkdir()
        soundcard = {"id": "main", "name": "Radio", "kind": "soundcard", "device": "test", "url": "", "user": "", "password": "", "format": "mp3", "bitrate": 192,
                     "lead": 0, "processing": {}, "on": True, "measured": None}
        stream = {**soundcard, "id": "web", "name": name, "kind": "icecast", "device": "", "url": f"http://127.0.0.1:{radio.port}/live", "user": "source", "password": "x"}
        (home / "config.json").write_text(json.dumps({"schedule": "", "outputs": [soundcard, stream]}))
        (home / "editions.json").write_text(json.dumps([{"id": "main", "name": name, "port": port, "own": False, "start": False}]))
        self.env = {**os.environ, "CLARA_PLAYOUT_HOME": str(home), "CLARA_PLAYOUT_OPENS": "0", "CLARA_SYNC_URL": f"http://127.0.0.1:{clara.port}",
                    "PYTHONPATH": os.pathsep.join([str(BACKEND / "playout"), str(BACKEND / "studio")])}
        self.process, self.session = None, ""

    def start(self):
        self.process = subprocess.Popen([sys.executable, "-m", "clara_playout", "serve"], env=self.env, cwd=self.home, stdout=open(self.home / "out.txt", "ab"), stderr=subprocess.STDOUT)
        wait(lambda: ask("/alive", port=self.port), 40)

    def kill(self):
        if self.process and self.process.poll() is None:
            self.process.kill()
            self.process.wait()

    def do(self, cmd, **args):
        first = [("resume", {"session": self.session}) if self.session else ("sign_in_key", {"key": "x"})] if cmd in accounts.NEEDS or cmd == "computers" else []
        answers, _ = run(self.port, *first, (cmd, args))
        if first:
            self.session = answers[0]["result"]["session"]
        assert answers[-1]["ok"], answers[-1].get("error")
        return answers[-1].get("result")

    def refuse(self, cmd, **args):
        return run(self.port, (cmd, args))[0][0].get("error", "")

    @property
    def state(self):
        return run(self.port, *([("resume", {"session": self.session})] if self.session else []))[1]

    def titles(self):
        return [i["title"] for i in self.state["items"]]

    def add(self, name, seconds, hz, kind="song"):
        write_wav(self.home / f"{name}.wav", beep(seconds, hz))

        async def go():
            origin = f"http://127.0.0.1:{self.port}"
            async with aiohttp.ClientSession(origin, headers={"Origin": origin}) as s:
                return (await (await s.post(f"/import?name={name}.wav&kind={kind}", data=(self.home / f"{name}.wav").read_bytes())).json())["media"]
        return asyncio.run(go())

    def rows(self, kind="song"):
        return {r["title"]: r for r in self.do("search", kind=kind)["rows"]}


@pytest.fixture
def two(tmp_path):
    clara, radio = Clara(), Radio()
    a, b = (Place(tmp_path / n, p, clara, radio, n) for n, p in (("Hasselt", 47931), ("Genk", 47932)))
    if ask("/alive", port=a.port) or ask("/alive", port=b.port):
        pytest.skip("These ports are in use")
    a.start()
    b.start()
    yield a, b, clara, radio
    for place in a, b:
        place.kill()


def started(place, title):
    return next((i["at"] for i in place.state["items"] if i["title"] == title and i["state"] == "playing"), None)


@pytest.mark.timeout(300)
def test_the_same_at_two_places(two):
    a, b, clara, radio = two
    one, two_, three = a.add("one", 60, 300), a.add("two", 60, 400), a.add("three", 60, 500)
    wait(lambda: all(r["state"] == "ok" for r in a.rows().values()), 30)
    a.do("update_media", media=two_, title="Second song")
    own = b.add("only in Genk", 20, 600)
    a.do("join_sync", key=KEY, name="Hasselt", first=True)
    wait(lambda: a.state["sync"]["leading"])
    a.do("add", media=[one, two_, three])
    wait(lambda: a.state["items"][0]["file"] == "ok")
    wait(lambda: not a.refuse("play"))      # it may still be loading
    wait(lambda: radio.now == {"Hasselt"}, 30)

    b.do("join_sync", key=KEY, name="Genk")
    wait(lambda: b.state["sync"]["following"] and b.titles() == a.titles() == ["one", "Second song", "three"], 30)
    # The music arrives, also what only the other one had, and nobody can read it on the way.
    wait(lambda: {t: r["state"] for t, r in b.rows().items()} == {"one": "ok", "Second song": "ok", "three": "ok", "only in Genk": "ok"}, 60)
    wait(lambda: a.rows().get("only in Genk", {}).get("state") == "ok", 60)
    assert a.rows()["only in Genk"]["id"] == own and len(clara.files) == 4
    assert not any(b"RIFF" in data[:100] for data in clara.files.values())
    assert b.rows()["one"]["gain"] == a.rows()["one"]["gain"]
    assert not json.dumps(b.state).count(KEY)
    # The same at the same moment, to the sample.
    assert started(b, "one") == started(a, "one")
    # A command at the second location happens at the first.
    b.do("link", id=b.state["items"][1]["id"], on=False)
    wait(lambda: not a.state["items"][1]["linked"] and not b.state["items"][1]["linked"])
    wait(lambda: started(b, "Second song") or not b.refuse("play"))
    wait(lambda: started(b, "Second song"), 10)
    assert started(b, "Second song") == started(a, "Second song")
    assert "no longer in the playlist" in b.refuse("play", id="unknown")
    # The watchdog is off at both, whoever switches it, and only what is about one computer stays there.
    b.do("set_watchdog", on={"silence": False, "empty": False, "stream": False})
    on = lambda place: json.loads((place.home / "config.json").read_text())["watchdog"]["on"]  # noqa: E731
    wait(lambda: not any(on(p)[k] for p in (a, b) for k in ("silence", "empty")))
    assert on(a)["stream"] and not on(b)["stream"]
    time.sleep(3)
    assert not on(b)["empty"] and not b.state["watchdog"]["on"]["empty"]
    a.do("set_watchdog", on={"silence": True, "empty": True})
    wait(lambda: on(b)["empty"] and on(b)["silence"])
    a.do("save_ad_time", first=9, last=10, minute=30, days=[0])
    wait(lambda: json.loads((b.home / "config.json").read_text())["ads"]["times"])
    # One stream, from the first.
    assert radio.now == {"Hasselt"} and ("on", "Genk") not in radio.log
    wait(lambda: next(o for o in b.state["outputs"] if o["id"] == "web")["state"] == "standby", 15)     # it was trying, alone, before it joined
    assert ("on", "Genk") not in radio.log

    # The first one disappears: the second goes on at the same place and takes over the stream.
    at = started(b, "Second song")
    a.kill()
    wait(lambda: b.state["sync"]["leading"], 40)
    assert started(b, "Second song") == at
    wait(lambda: radio.now == {"Genk"}, 40)
    b.do("add", media=[own])
    # It comes back, and plays along again.
    a.start()
    wait(lambda: a.state["sync"]["following"] and a.titles() == b.titles() and "only in Genk" in a.titles(), 40)
    assert started(a, "Second song") == at
    time.sleep(3)
    assert radio.now == {"Genk"} and b.state["sync"]["leading"]
    a.do("take_lead")
    wait(lambda: a.state["sync"]["leading"] and b.state["sync"]["following"], 20)
    b.do("remove_media", media=three)
    wait(lambda: "three" not in b.rows() and "three" not in a.rows(), 30)


@pytest.mark.timeout(300)
def test_without_the_cloud_both_play_on_and_one_sends(two):
    a, b, clara, radio = two
    media = a.add("one", 200, 300)
    wait(lambda: a.rows()["one"]["state"] == "ok", 30)
    a.do("join_sync", key=KEY, name="Hasselt", first=True)
    a.do("add", media=[media])
    wait(lambda: a.state["sync"]["leading"] and a.state["items"][0]["file"] == "ok")
    wait(lambda: not a.refuse("play"))      # it may still be loading
    wait(lambda: radio.now == {"Hasselt"}, 30)
    b.do("join_sync", key=KEY, name="Genk")
    wait(lambda: b.titles() == ["one"] and b.rows().get("one", {}).get("state") == "ok", 60)
    clara.down = True
    at = started(a, "one")
    time.sleep(sync.LOST + sync.IDLE + 5)
    assert a.state["sync"]["contact"] is b.state["sync"]["contact"] is False
    assert started(a, "one") == started(b, "one") == at
    assert radio.now == {"Hasselt"} and ("on", "Genk") not in radio.log
    b.do("add_live")        # it can go on by itself
    assert len(b.titles()) == 2
    # The server starts again and knows nothing: the same one leads.
    clara.room, clara.down = clara_sync.Room(), False
    wait(lambda: b.state["sync"]["following"] and b.titles() == ["one"], 40)
    assert a.state["sync"]["leading"] and radio.now == {"Hasselt"}
    b.do("leave_sync")
    b.do("add_live")
    assert a.titles() == ["one"]


@pytest.mark.timeout(300)
def test_a_second_computer_only_monitors_and_records(two):
    """"Allow to run Clara Studio on multiple PC's, only for monitoring or records"."""
    a, b, clara, radio = two
    one, two_, far = a.add("one", 100, 300), a.add("two", 100, 400), a.add("not planned", 20, 500)
    wait(lambda: all(r["state"] == "ok" for r in a.rows().values()), 30)
    a.do("add", media=[one, two_])
    wait(lambda: not a.refuse("play"))
    wait(lambda: radio.now == {"Hasselt"}, 30)
    at = started(a, "one")
    a.do("set_warning", minutes=3)      # an administrator signs in
    b.do("switch_output", id="web", on=False)
    wait(lambda: [c["name"] for c in b.do("computers") if c["here"]] == ["Hasselt"], 20)
    id = b.do("computers")[0]["id"]
    with pytest.raises(AssertionError, match="first, on the computer of Hasselt"):
        b.do("open_here", id=id)

    # It is turned on while it is on air: nobody hears it.
    a.do("set_many", on=True)
    assert radio.now == {"Hasselt"} and len([x for x in radio.log if x[0] == "on"]) == 1
    wait(lambda: a.state["sync"]["leading"])
    made = b.do("open_here", id=id)
    c = Place.__new__(Place)
    c.home, c.port, c.name, c.session, c.process = b.home / "editions" / made["id"], made["port"], "monitor", "", None
    c.env = {**b.env, "CLARA_PLAYOUT_EDITION": made["id"]}
    conf = json.loads((c.home / "config.json").read_text())
    assert [o["kind"] for o in conf["outputs"]] == ["soundcard"]
    conf["outputs"][0]["device"] = "test"
    (c.home / "config.json").write_text(json.dumps(conf))
    try:
        c.start()
        assert json.loads((a.home / "config.json").read_text())["sync"]["key"] not in "".join(clara.passed)
        wait(lambda: c.titles() == ["one", "two"] and c.state["sync"]["watch"], 30)
        # It hears the same at the same moment, and only gets what it needs.
        wait(lambda: {t: r["state"] for t, r in c.rows().items()} == {"one": "ok", "two": "ok", "not planned": "away"}, 60)
        assert started(c, "one") == at and len(clara.files) == 2
        for cmd, args in (("play", {}), ("clear", {}), ("add", {"media": [far]}), ("remove", {"id": c.state["items"][1]["id"]}), ("set_mode", {"mode": "manual"}), ("save_hour", {"key": "x", "items": []})):
            assert "only monitors and records" in c.refuse(cmd, **args), cmd
        with pytest.raises(AssertionError, match="only monitors"):
            c.do("save_output", name="x", kind="icecast", url="http://127.0.0.1:1/live")
        with pytest.raises(AssertionError, match="only monitors"):
            c.do("take_lead")
        # A voice track of there is heard here.
        voice = c.add("voice", 5, 700, kind="voice")
        c.do("add", media=[voice], before=c.state["items"][1]["id"])
        wait(lambda: a.titles() == c.titles() == ["one", "voice", "two"], 20)
        wait(lambda: a.rows(kind="voice")["voice"]["state"] == "ok" and a.state["items"][1]["file"] == "ok", 30)
        c.do("set_mix", id=c.state["items"][1]["id"], overlap=2)
        wait(lambda: (a.state["items"][1]["mix"] or {}).get("overlap") == 2)
        # Also in a show that comes later.
        day = time.strftime("%Y-%m-%d", time.localtime(time.time() + 86400))
        a.do("save_show", title="Later", start="20:00", end="21:00", date=day)
        key = next(s["key"] for d in a.do("week")["days"] for s in d["shows"])
        a.do("save_hour", key=key, items=[{"media": one}, {"media": far}])
        wait(lambda: any(d["shows"] and d["shows"][0]["count"] == 2 for d in c.do("week")["days"]), 20)
        c.do("record_in_hour", key=key, media=voice, before=1, next=far)
        assert [i["title"] for i in a.do("hour", key=key)["items"]] == ["one", "voice", "not planned"]
        assert "changed by somebody else" in c.refuse("record_in_hour", key=key, media=voice, before=1, next=far)
        assert "only monitors" in c.refuse("record_in_hour", key=key, media=one)
        # The one on air is gone for a while. The monitor never takes over, and the first one does not wait when it is back.
        a.kill()
        time.sleep(sync.LOST + sync.IDLE + 3)
        assert not c.state["sync"]["leading"] and not radio.now
        clara.down = True
        a.start()
        wait(lambda: radio.now == {"Hasselt"}, 12)
        clara.down = False
        wait(lambda: a.state["sync"]["leading"] and c.state["sync"]["contact"], 40)
        # Not allowed any more: that computer is quiet.
        a.do("set_many", on=False)
        assert radio.now == {"Hasselt"} and not a.state["sync"]["on"]
        wait(lambda: "no longer valid" in c.state["sync"]["error"], 20)
        wait(lambda: not c.state["items"], 20)
    finally:
        c.kill()


def test_a_file_is_told_again_until_the_leader_has_it():
    s = sync.Sync(type("E", (), {"conf": {"sync": {"place": "b"}}}))
    row = {**dict.fromkeys(sync.ROW, ""), "id": "x1", "hash": "h", "path": "x.wav", "synced": 0}
    rows, told, broken = [row], [], [True]
    library = type("L", (), {"rows": lambda _self, where: [r for r in rows if not r["synced"]]})()

    def order(name, args):
        if broken:
            raise sync.Problem("Hasselt does not answer")
        told.append([r["id"] for r in args["rows"]])
    s.cloud, s.leader, s._order, s._stored = object(), "a", order, {"h"}
    s._heard = s._leader_at = time.monotonic()
    s._send_files(s.cloud, library, lambda: False)      # it does not know the programme yet
    s._ready = True
    with pytest.raises(sync.Problem):
        s._send_files(s.cloud, library, lambda: False)
    broken.clear()
    for _ in range(3):
        s._send_files(s.cloud, library, lambda: False)
    assert told == [["x1"]]
    s.leader = "c"          # another one leads and may not know it
    s._send_files(s.cloud, library, lambda: False)
    assert told == [["x1"]] * 2
    row["synced"] = 1
    s._told = None, 0
    s._send_files(s.cloud, library, lambda: False)
    assert len(told) == 2


def test_a_changed_file_is_refused(tmp_path):
    cloud, blob = sync.Cloud(KEY), {}
    path = tmp_path / "x.wav"
    path.write_bytes(os.urandom(sync.PIECE * 2 + 5))
    name = cloud.name("x")
    data = b"".join(cloud._pieces(path, name, lambda: False))
    assert len(data) == cloud.packed_size(path.stat().st_size)
    blob["it"] = data
    cloud.ask = lambda *_a, **_k: {"url": (tmp_path / "blob").as_uri()}

    def fetch(content):
        (tmp_path / "blob").write_bytes(content)
        return cloud.fetch(name, tmp_path / "out.wav")
    assert fetch(data) == hashlib.sha256(path.read_bytes()).hexdigest() == sync.file_hash(path)
    (tmp_path / "out.wav").unlink()
    size = sync.PIECE + 28
    for wrong in (data[:-1], data[:size], data[size:2 * size] + data[:size] + data[2 * size:], data[:100] + bytes([data[100] ^ 1]) + data[101:]):
        with pytest.raises(OSError):
            fetch(wrong)
        assert not (tmp_path / "out.wav").exists() and not list(tmp_path.glob("*.part"))
    with pytest.raises(sync.Problem, match="complete key"):
        sync.Sync(type("E", (), {"conf": {"sync": {}}})).join_sync("clarasync-short", "x")
