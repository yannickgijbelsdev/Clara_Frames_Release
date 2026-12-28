"""The window of the program, and the page in it."""
import asyncio
import ctypes
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest
from PIL import ImageGrab

from clara_studio.config import PORT
from test_server import run

SECRET_KEY = "cfstudio_secret"


def test_the_page_of_the_window(tmp_path):
    async def scenario(session, url):
        base = url.removesuffix("/ws")
        async with session.get(base + "/") as r:
            assert "Clara Frames Studio" in await r.text() and "frame-ancestors 'none'" in r.headers["Content-Security-Policy"]
        async with session.get(base + "/mark.png") as r:
            assert r.status == 200
        async with session.get(base + "/status") as r:
            status = await r.json()
            assert status["link"] == "none" and not status["page_open"] and status["outputs"] == []
            assert "Access-Control-Allow-Origin" not in r.headers
        for path in ("/", "/mark.png", "/status", "/picture.jpg"):
            async with session.get(base + path, headers={"Host": "evil.example"}) as r:
                assert r.status == 403
        async with session.post(base + "/show") as r:
            assert r.status == 403
        async with session.post(base + "/show", headers={"X-Studio": "1"}) as r:
            assert r.status == 200
    run(tmp_path, scenario)


def test_the_status_tells_the_truth_and_no_secrets(tmp_path):
    async def scenario(session, url):
        base = url.removesuffix("/ws")
        ws = await session.ws_connect(url, headers={"Origin": "http://127.0.0.1:47999"})

        async def ask(cmd, **args):
            await ws.send_json({"id": cmd, "cmd": cmd, "args": args})
            while (msg := await ws.receive_json())["type"] != "reply":
                pass
            assert msg["ok"], msg

        async def status():
            async with session.get(base + "/status") as r:
                text = await r.text()
            assert SECRET_KEY not in text
            return json.loads(text)
        await ask("connect_frames", url="http://127.0.0.1:47999", key=SECRET_KEY, account="a")
        await ask("set_project", name="Radio GRK")
        now = await status()
        assert (now["link"], now["project"], now["page_open"]) == ("waiting", "Radio GRK", True)
        for reached, link in ((True, "connected"), (False, "lost")):
            run.server.engine.reporter.reached = reached
            assert (await status())["link"] == link
        await ws.close()
        await asyncio.sleep(0.2)
        assert not (await status())["page_open"]
    run(tmp_path, scenario)


@pytest.mark.skipif(sys.platform != "win32", reason="the window is for Windows")
def test_the_window_on_windows(tmp_path):
    """Starts the program like the shortcut does, takes a picture of it and closes it."""
    user32 = ctypes.windll.user32
    user32.FindWindowW.restype = ctypes.c_void_p
    folder = Path(os.environ["CLARA_STUDIO_APP"])
    env = {**os.environ, "CLARA_STUDIO_HOME": str(tmp_path)}
    start = lambda: subprocess.Popen([str(folder / "Clara Frames Studio.exe")], env=env)
    log = lambda: (tmp_path / "studio.log").read_text("utf-8")[-3000:]

    def status():
        try:
            return json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/status", timeout=2))
        except OSError:
            return None

    def wait(what, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if found := what():
                return found
            time.sleep(0.5)
        raise AssertionError(log())
    assert start().wait(20) == 0    # it leaves the work to the Python next to it
    window = None
    try:
        window = ctypes.c_void_p(wait(lambda: user32.FindWindowW(None, "Clara Frames Studio"), 60))
        wait(status, 60)
        looks = []

        def drawn():
            """A slow computer needs a while before the page is there."""
            user32.SetForegroundWindow(window)
            user32.SetCursorPos(0, 0)   # the button has another colour under the mouse
            box = (ctypes.c_long * 4)()
            user32.GetWindowRect(window, ctypes.byref(box))
            picture = ImageGrab.grab(tuple(box), all_screens=True).convert("RGB")
            picture.save("window.png")
            colours = {c: n for n, c in picture.getcolors(1 << 24)}
            looks.append((round(time.monotonic() - begun), tuple(box), sorted(colours.items(), key=lambda c: -c[1])[:4]))
            return (0x5f, 0x6d, 0xa6) in colours or (0x8b, 0x97, 0xc9) in colours    # the button
        begun = time.monotonic()
        try:
            wait(drawn, 60)
        except AssertionError:
            raise AssertionError(f"the page is not in the window: {looks[::10]}") from None
        assert "The window does not open" not in log()
        assert start().wait(20) == 0    # only shows the first one
        time.sleep(5)
        assert status() and user32.FindWindowW(None, "Clara Frames Studio") == window.value
        user32.PostMessageW(window, 0x10, 0, 0)
        wait(lambda: not status() and not user32.FindWindowW(None, "Clara Frames Studio"), 30)
        print(f"The page was there after {looks[-1][0]} seconds")
    finally:
        if window:
            user32.PostMessageW(window, 0x10, 0, 0)
