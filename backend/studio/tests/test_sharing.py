"""Two Studios on two computers, with the relay of Clara Frames (feeds.py) between them in a small stand-in for the website."""
import asyncio
import sys
import threading
import time
from pathlib import Path

import pytest
from aiohttp import web

sys.path.insert(0, str(Path(__file__).parents[2]))

import feeds  # noqa: E402
from clara_studio import feed, sharing  # noqa: E402
from clara_studio.config import Store  # noqa: E402
from clara_studio.engine import Engine, Problem  # noqa: E402
from clara_studio.gst import Gst  # noqa: E402
from test_broadcast import free_port, pixel, serve, sound_after_picture, state_of, sync_video, wait_for  # noqa: E402


class Site:
    def __init__(self):
        self.port, self.feeds, self.live, self.down, self.bytes = free_port(), feeds.Feeds(), {}, False, 0
        self.loop = asyncio.new_event_loop()
        ready = threading.Event()
        threading.Thread(target=self._run, args=(ready,), daemon=True).start()
        assert ready.wait(10)

    def _run(self, ready):
        async def start():
            app = web.Application(client_max_size=feeds.MAX_PIECE, middlewares=[self._door])
            app.add_routes([web.post("/api/studio/live", self.told), web.get("/api/studio/cues", self.cues),
                            web.post("/api/studio/feed", self.send), web.get("/api/studio/feed", self.get)])
            runner = web.AppRunner(app)
            await runner.setup()
            await web.TCPSite(runner, "127.0.0.1", self.port).start()
            ready.set()
        self.loop.run_until_complete(start())
        self.loop.run_forever()

    @web.middleware
    async def _door(self, request, handler):
        if self.down:
            raise web.HTTPBadGateway()
        return await handler(request)

    async def told(self, request):
        news = await request.json()
        name = news["computer"]
        if self.live.get(name, news)["studio"] != news["studio"]:
            return web.json_response({"watched": False, "name_taken": True})
        self.live[name] = news
        others = [{"computer": c, "sources": n["sources"]} for c, n in self.live.items() if c != name]
        return web.json_response({"watched": False, "studios": others, "wanted": self.feeds.wanted("a", "", name)})

    async def cues(self, _request):
        await asyncio.sleep(1)
        return web.json_response([])

    def key(self, request):
        return "a", "", request.query["computer"], request.query["source"]

    async def send(self, request):
        data = await request.read()
        self.bytes += len(data)
        return web.json_response({"wanted": self.feeds.add(self.key(request), data, request.query.get("start") == "1", request.query.get("error", ""))})

    async def get(self, request):
        if request.query["source"] not in [s["id"] for s in self.live[request.query["computer"]]["sources"]]:
            return web.json_response({"detail": "This is no longer connected"}, status=404)
        pieces, error = await self.feeds.ask(self.key(request), int(request.query["after"]))
        if error:
            return web.json_response({"detail": error}, status=409)
        if not pieces:
            return web.Response(status=204)
        return web.Response(body=b"".join(p.data for p in pieces), headers={"X-Piece": str(pieces[-1].number)})


@pytest.fixture
def two(tmp_path, monkeypatch):
    """The Studio in the studio (720p25) and the one on another computer (720p25)."""
    site = Site()
    url = f"http://127.0.0.1:{site.port}"
    monkeypatch.setenv("CLARA_STUDIO_ORIGINS", url)
    engines = []
    for name in ("here", "there"):
        e = Engine(Store(tmp_path / name / "config.json"))
        e.conf.update(record_dir=str(tmp_path / name / "rec"), format="720p25")
        e.pictures = {}
        e.on_thumb = lambda name, jpeg, e=e: e.pictures.__setitem__(name, jpeg)
        e.start()
        e.connect_frames(url, "cfst_key", "account")
        engines.append(e)
    here, there = engines
    # Both run on this machine, so they have the same name. One of them takes another.
    assert wait_for(lambda: here.reporter.computer != there.reporter.computer and here.sharing.others and there.sharing.others, 10)
    yield site, here, there
    for e in engines:
        e.stop()


def offered(engine, name):
    return next((s["id"] for o in engine.sharing.others for s in o["sources"] if s["name"] == name), None)


def test_a_camera_of_another_computer(two, tmp_path):
    """A flash and a beep every two seconds go through the relay, and are measured in the recording here."""
    site, here, there = two
    sync_video(tmp_path / "sync.ts")
    server = serve(tmp_path)
    cam = there.add_input("url", "Hall", device=f"http://127.0.0.1:{server.server_port}/sync.ts")
    assert wait_for(lambda: state_of(there, "inputs", cam)["state"] == "running" and offered(here, "Hall"), 10)
    assert "127.0.0.1" not in str(here.sharing.others)      # the address of a stream stays on its computer
    assert site.bytes == 0 and not there.sharing.shares     # nobody uses it yet
    with pytest.raises(Problem):
        here.add_input("url", "Hall", device_id="input:none", computer=there.reporter.computer)
    args = dict(device_id=offered(here, "Hall"), computer=there.reporter.computer)
    got = here.add_input("url", "Hall", **args)
    with pytest.raises(Problem):
        here.add_input("url", "Hall again", **args)
    assert wait_for(lambda: state_of(here, "inputs", got)["state"] == "running" and here.sources[got].picture, 15)
    assert there.state()["sending"] == ["Hall"]
    # What came from another computer does not go on to a third one.
    assert not any(s["name"] == "Hall" for s in here.sharing.offered())
    here.take(got)
    rec = here.save_output("record", "Recording")
    here.start_output(rec)
    time.sleep(9)
    file = state_of(here, "outputs", rec)["file"]
    here.stop_output(rec)
    server.shutdown()
    assert max(map(abs, sound_after_picture(file))) <= 0.08
    here.take(here.add_input("test", "Bars"))
    here.remove_input(got)
    assert wait_for(lambda: not there.sharing.shares, feeds.WANTED + 8)


def test_a_device_that_the_other_studio_does_not_use(two, monkeypatch):
    site, here, there = two
    opened = []

    def source(device_id, *_):
        opened.append(device_id)
        e = Gst.ElementFactory.make("videotestsrc")
        e.set_property("is-live", True)
        e.set_property("pattern", 4)    # red
        return e, None
    camera = {"id": "camera:1", "kind": "camera", "name": "Webcam", "device": "1"}
    monkeypatch.setattr(there.devices, "refresh", lambda: [camera])
    monkeypatch.setattr(there.devices, "source", source)
    there.scan()
    assert wait_for(lambda: offered(here, "Webcam"), 8) and not opened
    got = here.add_input("camera", "Webcam", device_id="camera:1", computer=there.reporter.computer)
    assert wait_for(lambda: here.sources[got].picture and state_of(here, "inputs", got)["state"] == "running", 15) and opened
    here.take(got)
    red = lambda: "program" in here.pictures and pixel(here, 0.5, 0.5)[0] > 200 > 60 > pixel(here, 0.5, 0.5)[1]  # noqa: E731
    assert wait_for(red, 5)
    share = there.sharing.shares["camera:1"]
    assert share.hidden
    # The other Studio starts to use it too. A camera opens only once, so that one goes first.
    own = there.add_input("camera", "Front", device_id="camera:1")
    assert wait_for(lambda: share.source is there.sources[own] and not share.hidden, 5)
    came = here.sources[got]._receiver.came_at
    assert wait_for(lambda: here.sources[got]._receiver and here.sources[got]._receiver.came_at > came + 2, 15)
    # Clara Frames is gone for a while, for example during an update.
    site.down = True
    assert wait_for(lambda: state_of(here, "inputs", got)["state"] != "running", 15)
    site.down = False
    assert wait_for(lambda: state_of(here, "inputs", got)["state"] == "running" and here.sources[got].picture, 25)
    # The other computer no longer shares.
    there.set_share(False)
    assert wait_for(lambda: "no longer" in state_of(here, "inputs", got)["error"], 25)
    assert wait_for(lambda: not there.sharing.shares, 5)


def test_what_is_wrong_there_is_told_here(two, monkeypatch):
    _, here, there = two
    monkeypatch.setattr(there.devices, "refresh", lambda: [{"id": "audio:1", "kind": "audio", "name": "Mic", "device": "1"}])

    def source(*_):
        raise RuntimeError("Another program uses this")
    monkeypatch.setattr(there.devices, "source", source)
    there.scan()
    assert wait_for(lambda: offered(here, "Mic"), 8)
    got = here.add_input("audio", "Mic", device_id="audio:1", computer=there.reporter.computer)
    assert here.conf["inputs"][0]["follow"] is False
    assert wait_for(lambda: "Another program uses this" in state_of(here, "inputs", got)["error"], 20)


def test_a_slow_connection_skips(tmp_path):
    e = Engine(Store(tmp_path / "config.json"))
    share = sharing.Share(e.sharing, "camera:1", {"name": "Cam", "kind": "camera"})
    for i in range(100):
        share._waiting.append((feed.KEY if i % 25 == 0 else feed.DELTA, i * 40 * Gst.MSECOND, b"x"))
    out = share._take()
    assert out[0] == (feed.KEY, 3000 * Gst.MSECOND, b"x") and len(out) == 25 and share.kbps < share.most
    assert feed.unpack(feed.pack(out)) == out
    with pytest.raises(ValueError):
        feed.unpack(feed.pack(out)[:-1])


def test_the_pace_follows_the_connection():
    pace, now = feed.Pace(), 0.0
    for i in range(1500):   # five minutes of pieces of 0.2 s, on a clock that is 1000 s ahead and a bit slow
        now = i * 0.2 * 1.0001 + 0.3
        pace.arrived(now + (1.5 if 500 <= i < 505 else 0), 1000 + i * 0.2 - 0.2, 1000 + i * 0.2)
        early = 1000 + i * 0.2 - 0.2 + pace.shift - now
        if i == 510:
            assert early > 1
    assert 0.05 < early < 1
    pace.arrived(now, 5, 5.2)   # the other Studio started again
    assert 0 < 5 + pace.shift - now < 1
