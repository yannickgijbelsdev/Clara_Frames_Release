"""The mixing console, with stand-ins that talk like an Axia and like a DHD."""
import asyncio
import json
import re
import threading
import time

import pytest
from aiohttp import web

from clara_playout.config import Problem
from test_engine import files, home, studio, warm  # noqa: F401
from test_routing import heard, tone
from tools import wait


class Desk:
    def __init__(self, count=12):
        self.sources = {0: "", 11: "PC 1", 12: "PC 2", 13: "PC 3", 21: "MIC, HOST"}
        self.faders = {n: {"source": 0, "on": False} for n in range(1, count + 1)}
        self.faders[1]["source"], self.faders[2]["source"], self.faders[2]["on"] = 21, 11, True
        self.written, self.clients, self.port = [], set(), None
        self.loop = asyncio.new_event_loop()
        up = threading.Event()

        def run():
            asyncio.set_event_loop(self.loop)
            self.loop.run_until_complete(self.serve())
            up.set()
            self.loop.run_forever()
        threading.Thread(target=run, daemon=True).start()
        assert up.wait(5)

    def touch(self, n, **change):
        """Somebody does something at the console."""
        self.faders[n].update(change)
        self.loop.call_soon_threadsafe(self.tell, n, change)

    def drop(self):
        self.loop.call_soon_threadsafe(lambda: [self.close(c) for c in list(self.clients)])


class AxiaDesk(Desk):
    silent = False      # an old one: gives answers, but tells nothing by itself

    async def serve(self):
        self.server = await asyncio.start_server(self.client, "127.0.0.1", 0)
        self.port = self.server.sockets[0].getsockname()[1]

    def close(self, w):
        w.close()

    def about(self, n, names):
        f = self.faders[n]
        listed = "".join(f'<src>\r\n<id>{i}</id><name>{s}</name></src>' for i, s in self.sources.items() if i)
        values = {"src_id": f["source"], "src_name": f'"{self.sources[f["source"]]}"', "on_state": "ON" if f["on"] else "OFF", "src_list": f"%BeginEncap%<list>{listed}</list>%EndEncap%"}
        return ", ".join(f"{name}={values[name.lower()]}" for name in names)

    def tell(self, n, change):
        for w in () if self.silent else self.clients:
            w.write(f"EVENT FaCH#{n} {self.about(n, ['ON_State'] if 'on' in change else ['src_id', 'src_name'])}\r\n".encode())

    async def client(self, reader, w):
        self.clients.add(w)
        try:
            while line := (await reader.readline()).decode().strip():
                what, name, rest = (line.split(" ", 2) + ["", ""])[:3]
                n = int(name.partition("#")[2] or 0)
                if n not in self.faders:
                    w.write(b"ERROR 1000 bad object\r\n")
                elif what == "GET":
                    w.write(f"INDI FaCH#{n} {self.about(n, rest.split(', '))}\r\n".encode())
                elif what == "SET":
                    self.written.append((n, rest))
                    id = int(re.fullmatch(r"src_id=(\d+)", rest)[1])
                    if id != 13:        # not allowed on a fader
                        self.faders[n]["source"] = id
                        self.tell(n, {"source": id})
        except ConnectionError:
            pass
        self.clients.discard(w)


class DhdDesk(Desk):
    async def serve(self):
        app = web.Application()
        app.router.add_get("/api/ws", self.client)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        self.port = site._server.sockets[0].getsockname()[1]

    def close(self, ws):
        asyncio.ensure_future(ws.close())

    def tell(self, n, change):
        leaf = {"on": change["on"]} if "on" in change else {"sourceid": change["source"]}
        for ws in self.clients:
            asyncio.ensure_future(ws.send_json({"method": "update", "payload": {"audio": {"mixers": {"0": {"faders": {str(n - 1): leaf}}}}}}))

    async def client(self, request):
        ws, inside = web.WebSocketResponse(), False
        await ws.prepare(request)
        self.clients.add(ws)
        async for m in ws:
            q = json.loads(m.data)
            a = {k: v for k, v in q.items() if k != "payload"} | {"success": True}
            if q["method"] == "auth":
                inside = a["success"] = q["token"] == "secret"
            elif not inside:
                a["success"] = False
            elif q["method"] == "get" and "sourcelist" in q["path"]:
                a["payload"] = [{"_sourceid": i, "_label": s, "_defaultlabel": "x"} for i, s in self.sources.items()]
            elif q["method"] == "get":
                a["payload"] = {str(n - 1): {"on": f["on"], "sourceid": f["source"], "fader": -10.0} for n, f in self.faders.items()}
            elif q["method"] == "set":
                n = int(q["path"].split("/")[5]) + 1
                self.written.append((n, q["payload"]))
                if q["payload"] == 13:
                    a["success"] = False
                else:
                    self.faders[n]["source"] = q["payload"]
                    self.tell(n, {"source": q["payload"]})
            await ws.send_json(a)
        self.clients.discard(ws)
        return ws


@pytest.mark.timeout(120)
@pytest.mark.parametrize("kind", ["axia", "silent axia", "dhd"])
def test_what_is_on_the_faders(studio, home, kind, monkeypatch):  # noqa: F811
    monkeypatch.setattr("clara_playout.console.RETRY", 0.5)
    desk = DhdDesk() if kind == "dhd" else AxiaDesk()
    desk.silent = kind == "silent axia"
    e = studio()
    ids = files(e, home, [("one", "song", 60), ("two", "song", 60), ("three", "song", 60)])
    e.save_console(kind=kind.split()[-1], host="127.0.0.1", port=desk.port, password="secret")
    look = lambda: e.state()["console"]     # noqa: E731
    wait(lambda: len(look()["faders"]) == 12 and len(look()["sources"]) == 4)
    assert look()["connected"] and look()["faders"][0]["name"] == "MIC, HOST" and look()["faders"][1]["on"] is True
    assert "secret" not in json.dumps(look()) and not desk.written      # looking changes nothing
    e.set_feed("player-a", source=11)
    e.set_feed("player-b", source=12)
    assert look()["faders"][1]["feed"] == "player-a"
    with pytest.raises(Problem, match="already used"):
        e.set_feed("carts", source=11)
    e.set_fader(5, 12)
    assert desk.faders[5]["source"] == 12 and look()["faders"][4]["feed"] == "player-b" and len(desk.written) == 1
    for source, wrong in ((13, "did not take|refuses"), (99, "does not have")):
        with pytest.raises(Problem, match=wrong):
            e.set_fader(6, source)
    assert not look()["starts"] and not look()["stops"]        # only when somebody asks for it
    e.save_console(starts=True, stops=True)
    # A fader that opens starts its player, and only that.
    e.set_mode("assist")
    e.add([ids["one"], ids["two"], ids["three"]])
    warm(e)
    playing = lambda: [i["title"] for i in e.state()["items"] if i["state"] == "playing"]     # noqa: E731
    wait(lambda: [i["letter"] for i in e.state()["items"]] == ["A", "B", "C"])
    time.sleep(1.2)
    assert not playing()        # fader 2 was open when the connection began
    desk.touch(1, on=True)
    time.sleep(0.5)
    assert not playing()        # a microphone
    desk.touch(2, on=False)
    time.sleep(1.5)
    desk.touch(2, on=True)
    wait(lambda: playing() == ["one"])
    desk.touch(5, on=True)
    wait(lambda: playing() == ["two"])
    desk.touch(5, on=False)
    wait(lambda: not playing(), 5)
    # After a lost connection nothing starts by itself.
    desk.drop()
    wait(lambda: not look()["connected"], 5)
    desk.faders[2]["on"] = False
    wait(lambda: look()["connected"] and len(look()["faders"]) == 12, 15)
    time.sleep(1)
    assert not playing()
    before = len(desk.written)
    e.save_console(starts=False)
    desk.touch(2, on=True)
    time.sleep(1.5)
    assert not playing() and len(desk.written) == before
    e.save_console(kind="")
    wait(lambda: not look()["faders"])


@pytest.mark.timeout(60)
def test_a_wrong_token_and_nobody_there(studio):  # noqa: F811
    e, desk = studio(), DhdDesk()
    e.save_console(kind="dhd", host="127.0.0.1", port=desk.port, password="wrong")
    wait(lambda: "token" in e.state()["console"]["error"])
    e.save_console(kind="axia", host="127.0.0.1", port=9)
    wait(lambda: "No connection" in e.state()["console"]["error"])
    with pytest.raises(Problem, match="no connection"):
        e.set_fader(1, 1)
    for bad in ({"host": "a b"}, {"kind": "other"}, {"password": "a\nSET FaCH#1 src_id=1"}):
        with pytest.raises(Problem):
            e.save_console(**bad)


@pytest.mark.timeout(60)
def test_each_player_has_its_own_sound(studio, home):  # noqa: F811
    e = studio()
    ids = files(e, home, [("one", "song", 60), ("two", "song", 60)])
    e.set_feed("player-a", device="test")
    e.set_feed("player-b", device="test")
    a, b = (next(o["output"] for o in e.state()["console"]["feeds"] if o["id"] == f"player-{x}") for x in "ab")
    wait(lambda: all(e.outputs[x].state == "running" for x in (a, b)))
    assert e.main.spec["id"] == "main" and e.routing.routes[a] == {"player-a": 1}
    e.add([ids["one"], ids["two"]])
    warm(e)
    e.play()
    time.sleep(0.6)
    main, first, second = heard(e.outputs["main"]), heard(e.outputs[a]), heard(e.outputs[b])
    assert tone(first, 300) == pytest.approx(tone(main, 300), rel=0.02) and abs(second).max() < 1e-6
    e.play()
    time.sleep(4)
    assert tone(heard(e.outputs[b]), 400) == pytest.approx(tone(main, 300), rel=0.05) and abs(heard(e.outputs[a])).max() < 1e-6
    assert e.outputs[a].silent < 48000      # the watchdog does not see a silence
    e.set_link("playlist", a, True)
    time.sleep(0.4)
    assert tone(heard(e.outputs[a]), 400) == pytest.approx(tone(heard(e.outputs["main"]), 400), rel=0.05)
