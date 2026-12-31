"""The program as it is installed: the engine as another process, the one that guards it, and the window on Windows."""
import ctypes
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from clara_playout import supervisor as guard
from clara_playout.config import PORT
from test_engine import beep
from tools import wait, write_wav

BACKEND = Path(__file__).parents[2]
APP = os.environ.get("CLARA_PLAYOUT_APP")       # the folder where the installer put it


@pytest.fixture
def folder(tmp_path, monkeypatch):
    if guard.ask("/alive"):
        pytest.skip("Clara Studio is running on this computer")
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path))
    monkeypatch.setenv("PYTHONPATH", os.pathsep.join([str(BACKEND / "playout"), str(BACKEND / "studio")]))
    output = {"id": "main", "name": "Radio", "kind": "soundcard", "device": "test", "url": "", "user": "", "password": "", "format": "mp3", "bitrate": 192,
              "lead": 0, "processing": {}, "on": True, "measured": None}
    (tmp_path / "config.json").write_text(json.dumps({"schedule": "", "outputs": [output]}))
    return tmp_path


def items(folder):
    try:
        return json.loads((folder / "state.json").read_text())["items"]
    except (OSError, ValueError):
        return []


@pytest.mark.timeout(120)
def test_after_a_crash_the_song_goes_on(folder):
    import asyncio

    import aiohttp

    async def play():
        async with aiohttp.ClientSession(f"http://127.0.0.1:{PORT}", headers={"Origin": f"http://127.0.0.1:{PORT}"}) as s:
            write_wav(folder / "song.wav", beep(60, 300))
            media = (await (await s.post("/import?name=song.wav", data=(folder / "song.wav").read_bytes())).json())["media"]
            async with s.ws_connect("/ws") as ws:
                async def ask(cmd, **args):
                    await ws.send_json({"id": 1, "cmd": cmd, "args": args})
                    while (m := await ws.receive_json())["type"] != "reply":
                        pass
                    return m
                while (await ask("search"))["result"]["rows"][0]["state"] != "ok":
                    await asyncio.sleep(0.1)
                assert (await ask("add", media=[media]))["ok"]
                while not (await ask("play"))["ok"]:
                    await asyncio.sleep(0.2)
    s = guard.Supervisor()
    s.start()
    try:
        assert s.ready.wait(45)
        asyncio.run(play())
        wait(lambda: s.on_air)
        before = wait(lambda: [i for i in items(folder) if i.get("started")])[0]
        s.process.kill()
        gone = time.monotonic()
        wait(lambda: s.restarts == 1)
        wait(lambda: (guard.ask("/alive") or {}).get("on_air"), 30)
        print(f"On air again after {time.monotonic() - gone:.1f} s")
        assert time.monotonic() - gone < 15
        after = [i for i in items(folder) if i.get("started")][0]
        assert (after["id"], after["started"]) == (before["id"], before["started"])      # the same song, where it should be by now
    finally:
        s.stop()
    assert guard.ask("/alive") is None


@pytest.mark.skipif(sys.platform == "win32", reason="Windows cannot stop a program for a moment")
@pytest.mark.timeout(120)
def test_a_computer_that_stands_still_is_no_reason_to_start_again(folder):
    import signal
    program = subprocess.Popen([sys.executable, "-m", "clara_playout"], stdout=subprocess.DEVNULL)
    try:
        wait(lambda: guard.ask("/alive"), 45)
        time.sleep(1)
        engine = int(subprocess.run(["pgrep", "-P", str(program.pid)], capture_output=True, text=True).stdout.split()[0])
        both = (program.pid, engine)
        for pid in both:
            os.kill(pid, signal.SIGSTOP)
        time.sleep(8)
        os.kill(program.pid, signal.SIGCONT)
        time.sleep(2.2)     # one answer stays away
        os.kill(engine, signal.SIGCONT)
        time.sleep(4)
        os.kill(engine, 0)      # still the same one
        assert guard.ask("/alive")["ok"] and "stood still" in (folder / "window.log").read_text() and "does not answer" not in (folder / "window.log").read_text()

        os.kill(engine, signal.SIGSTOP)     # but one that really hangs goes
        began = time.monotonic()
        wait(lambda: any("gave no answer" in x["then"] for x in json.loads((folder / "state.json").read_text())["events"]) if (folder / "state.json").exists() else False, 40)
        print(f"Again after {time.monotonic() - began:.1f} s")
    finally:
        program.send_signal(signal.SIGINT)
        try:
            program.wait(20)
        except subprocess.TimeoutExpired:
            program.kill()
    assert guard.ask("/alive") is None


@pytest.mark.skipif(sys.platform != "win32", reason="the window is for Windows")
@pytest.mark.timeout(150)
def test_the_window_on_windows(folder):
    user32 = ctypes.windll.user32
    user32.FindWindowW.restype = ctypes.c_void_p
    if APP:
        os.environ.pop("PYTHONPATH", None)
        command = [str(Path(APP) / "Clara Studio.exe")]
    else:
        command = [sys.executable, "-m", "clara_playout"]
    subprocess.Popen(command)
    try:
        window = ctypes.c_void_p(wait(lambda: user32.FindWindowW(None, "Clara Studio"), 60))
        wait(lambda: (guard.ask("/alive") or {}).get("pages") == 1, 60)     # the page in the window is connected
        subprocess.Popen(command)       # a second start does not make a second one
        time.sleep(4)
        assert guard.ask("/alive")["pages"] == 1
        time.sleep(1)
        from PIL import ImageGrab
        ImageGrab.grab().save(Path(__file__).parent.parent / "window.png")
        user32.PostMessageW(window, 0x10, 0, 0)     # WM_CLOSE
        wait(lambda: guard.ask("/alive") is None, 40)
    finally:
        for log in ("window.log", "engine.log", "engine.txt"):
            if (folder / log).exists():
                print(log, (folder / log).read_text("utf-8", "replace")[-1500:])


@pytest.mark.timeout(90)
def test_the_start_shows_what_it_loads(folder):
    from clara_playout import starting
    starting.step("clock", "of the last time", "ok")
    s = guard.Supervisor()
    s.start()
    try:
        assert s.ready.wait(45)
        rows = wait(lambda: starting.ready(starting.steps()) and starting.steps(), 20)
        assert [r["id"] for r in rows] == ["engine", "database", "playlist", "music", "outputs", "clock"]
        said = {r["id"]: r["text"] for r in rows}
        assert (said["database"], said["playlist"], said["music"], said["outputs"]) == ("0 files", "0 items", "Nothing planned yet", "Radio")
        assert said["clock"] != "of the last time"
    finally:
        s.stop()
    page = starting.page("<GRK>")
    assert "Edition &lt;GRK&gt;" in page and "Version 1." in page and "%EDITION%" not in page
    assert "Edition " not in starting.page("Clara Studio")


@pytest.mark.skipif(sys.platform != "win32", reason="it counts what Windows keeps open")
@pytest.mark.timeout(240)
@pytest.mark.parametrize("card", ["No such card", ""])
def test_a_card_that_is_not_there_costs_nothing(card):
    """A virtual computer often has no sound card: an output then tries again for hours."""
    from ctypes import wintypes

    from clara_studio.gst import Gst

    from clara_playout import devices
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE

    class Memory(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD), *((n, ctypes.c_size_t) for n in ("peak", "now", "a", "b", "c", "d", "paged", "peak_paged", "own"))]
    kernel32.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
    kernel32.GetProcessHandleCount.argtypes = [wintypes.HANDLE, ctypes.c_void_p]

    def used():
        count, memory = wintypes.DWORD(), Memory(cb=ctypes.sizeof(Memory))
        me = kernel32.GetCurrentProcess()
        assert kernel32.GetProcessHandleCount(me, ctypes.byref(count)) and kernel32.K32GetProcessMemoryInfo(me, ctypes.byref(memory), memory.cb)
        return count.value, memory.own / 2**20

    def attempt():
        pipeline = Gst.Pipeline.new(None)
        try:
            source, sink = Gst.ElementFactory.make("audiotestsrc", None), devices.element(card)
            pipeline.add(source)
            pipeline.add(sink)
            source.link(sink)
            pipeline.set_state(Gst.State.PLAYING)
            pipeline.get_bus().timed_pop_filtered(Gst.SECOND // 2, Gst.MessageType.ERROR)
        except RuntimeError:
            pass
        finally:
            pipeline.set_state(Gst.State.NULL)
    for _ in range(5):
        attempt()
    before = used()
    for _ in range(40):
        attempt()
    after = used()
    print(f"40 times without a card: {before} -> {after}")
    assert after[0] - before[0] < 40 and after[1] - before[1] < 20, (before, after)
