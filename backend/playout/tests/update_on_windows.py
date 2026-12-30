"""Clara Studio updates itself while it is on air, with two editions open. Not for pytest: that runs with the Python of the installed
program, which is replaced here. The workflow starts it with another Python."""
import array
import asyncio
import ctypes
import functools
import hashlib
import http.server
import json
import math
import os
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request
import wave
from pathlib import Path

import aiohttp

APP = Path(os.environ["LOCALAPPDATA"]) / "Programs/Clara Studio/Clara Studio.exe"
SETUP = Path(__file__).parents[1] / "installer/out/Clara-Studio-Setup.exe"
FIRST = 47810


def alive(port=FIRST):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/alive", timeout=2) as answer:
            return json.load(answer)
    except (OSError, ValueError):
        return None


def wait(what, seconds, why):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if found := what():
            return found
        time.sleep(0.1)
    raise SystemExit(f"FAILED: {why}")


async def ask(cmd, **args):
    own = f"http://127.0.0.1:{FIRST}"
    async with aiohttp.ClientSession(headers={"Origin": own}) as s, s.ws_connect(own + "/ws") as ws:
        await ws.send_json({"id": 1, "cmd": cmd, "args": args})
        while (m := await ws.receive_json())["type"] != "reply":
            if cmd == "state" and m["type"] == "state":
                return m["state"]
        if not m["ok"]:
            raise SystemExit(f"FAILED: {cmd}: {m['error']}")
        return m["result"]


async def bring(path):
    own = f"http://127.0.0.1:{FIRST}"
    async with aiohttp.ClientSession(headers={"Origin": own}) as s:
        return (await (await s.post(f"{own}/import?name=song.wav", data=path.read_bytes())).json())["media"]


def do(cmd, **args):
    return asyncio.run(ask(cmd, **args))


def main():
    home, online = Path(tempfile.mkdtemp()), Path(tempfile.mkdtemp())
    shutil.copy(SETUP, online / SETUP.name)
    data = SETUP.read_bytes()
    (online / "version.json").write_text(json.dumps({"version": "99.0", "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(online)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    os.environ.update(CLARA_PLAYOUT_HOME=str(home), CLARA_UPDATE_URL=f"http://127.0.0.1:{server.server_port}/")
    (home / "config.json").write_text(json.dumps({"schedule": ""}))
    with wave.open(str(home / "song.wav"), "wb") as f:
        f.setparams((1, 2, 16000, 0, "NONE", ""))
        f.writeframes(array.array("h", (round(6000 * math.sin(n / 6)) for n in range(16000 * 900))).tobytes())
    if alive():
        raise SystemExit("FAILED: Clara Studio is open already")
    subprocess.Popen([str(APP)])
    try:
        wait(lambda: (alive() or {}).get("pages"), 90, "the window does not open")
        # Without outputs these are still the first settings, and then nobody has to sign in.
        do("save_output", name="Radio", kind="soundcard", device="test")
        do("save_edition", name="Second")
        second = do("state")["editions"][1]
        do("open_edition", id=second["id"])
        wait(lambda: (alive(second["port"]) or {}).get("pages"), 90, "the second edition does not open")
        song = asyncio.run(bring(home / "song.wav"))
        do("add", media=[song])
        # A new file of a quarter of an hour takes some seconds to read, more than Play waits for.
        wait(lambda: do("state")["items"][0]["file"] == "ok", 90, "the song is not read")
        do("play")
        wait(lambda: alive()["on_air"], 20, "it is not on air")
        playing = lambda: next(i for i in do("state")["items"] if i["state"] == "playing")
        before = playing()
        update = wait(lambda: do("state")["update"], 150, "the update is not found")
        assert update == {"version": "99.0", "busy": False}, update
        old = json.loads((home / "editions.json").read_text())
        installed = (APP.parent / "python/python.exe").stat().st_ctime
        begun = time.monotonic()
        do("install_update")
        wait(lambda: alive() is None and alive(second["port"]) is None, 60, "it does not close")
        gone = time.monotonic()
        wait(lambda: (alive() or {}).get("on_air"), 240, "it is not on air again")
        print(f"PASSED: on air again after {time.monotonic() - gone:.0f} s, {time.monotonic() - begun:.0f} s after the button")
        assert (APP.parent / "python/python.exe").stat().st_ctime != installed or (home / "update/update.log").stat().st_size, "nothing was installed"
        after = playing()
        assert after["id"] == before["id"] and abs(after["at"] - before["at"]) < 0.01, (before, after)      # where the programme should be
        wait(lambda: (alive() or {}).get("pages"), 60, "the window does not come back")
        wait(lambda: (alive(second["port"]) or {}).get("pages"), 90, "the second edition does not come back")
        assert json.loads((home / "editions.json").read_text()) == old and not (home / "reopen.json").exists()
        print("PASSED: both windows are back, and the song goes on where it should be")
        do("stop_item", id=after["id"])
        wait(lambda: not alive()["on_air"], 20, "it does not stop")
        time.sleep(2)       # then it closes without a question
        user32 = ctypes.windll.user32
        user32.FindWindowW.restype = ctypes.c_void_p
        for title in ("Second - Clara Studio", "Clara Studio"):
            user32.PostMessageW(ctypes.c_void_p(user32.FindWindowW(None, title)), 0x10, 0, 0)
        wait(lambda: alive() is None and alive(second["port"]) is None, 60, "the windows do not close")
        time.sleep(3)
    except BaseException:
        for log in ("window.log", "engine.log", "engine.txt", "update/update.log"):
            if (home / log).exists():
                print("---", log)
                print((home / log).read_text("utf-8", "replace")[-2500:])
        raise


if __name__ == "__main__":
    main()
