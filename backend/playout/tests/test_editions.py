"""Several Clara Studios on one computer: apart from each other, with one database if the user wants that."""
import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest

from clara_playout import config, sound
from clara_playout.config import Problem
from clara_playout.library import Library
from clara_playout.supervisor import ask
from test_engine import beep
from tools import wait, write_wav

PLAYOUT = Path(__file__).parents[1]


def run(port, *commands):
    """Sends commands to an engine, gives the answers and the state after them."""
    import aiohttp

    async def talk():
        origin = f"http://127.0.0.1:{port}"
        async with aiohttp.ClientSession(origin, headers={"Origin": origin}) as s, s.ws_connect("/ws") as ws:
            answers = []
            for n, (cmd, args) in enumerate(commands):
                await ws.send_json({"id": n, "cmd": cmd, "args": args})
                while (m := await ws.receive_json())["type"] != "reply":
                    pass
                answers.append(m)
            while (m := await ws.receive_json())["type"] != "state":
                pass
            return answers, m["state"]
    return asyncio.run(talk())


def test_a_shared_database(tmp_path):
    one, two = Library(tmp_path), Library(tmp_path, tmp_path / "editions" / "two")
    for lib in one, two:
        lib.start()
    write_wav(tmp_path / "Artist - Song.wav", beep(3, 300))
    media = one.add(tmp_path / "Artist - Song.wav", "Artist - Song.wav")
    wait(lambda: one.get(media)["state"] == "ok")
    wait(lambda: two.version > 0)       # it hears about it by itself
    assert two.search()["total"] == 1 and two.pick("song") == media
    two.prepare(media)
    wait(lambda: two.ready(media))
    # What was on air and the planning belong to one edition.
    two.was_played(two.get(media), time.time(), 3)
    two.save_show({"id": "x"})
    assert len(two.history()) == 1 and two.shows() and not one.history() and not one.shows()
    seen = two.version
    one.remove(media)
    wait(lambda: two.version > seen)
    assert two.search()["total"] == 0
    # The news that one makes is not tidied up by the other.
    with pytest.raises(Problem):
        two.get(media)
    for lib in one, two:
        lib.stop()


def test_two_editions_read_the_same_file_at_once(tmp_path):
    write_wav(tmp_path / "a.wav", beep(30, 300))
    target = tmp_path / "a.pcm"
    code = f"import sys; from pathlib import Path; from clara_playout import sound; sound.decode(Path({str(tmp_path / 'a.wav')!r}), Path({str(target)!r}))"
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(p for p in sys.path if p)}
    both = [subprocess.Popen([sys.executable, "-c", "from clara_playout import __main__\nimport os\nos.environ.pop('GST_PYTHONPATH_1_0', None)\n" + code], env=env) for _ in range(2)]
    assert [p.wait(60) for p in both] == [0, 0]
    assert len(sound.load(target)) == 30 * 48000 and np.abs(sound.load(target)).max() > 1000
    assert not list(tmp_path.glob("*.part"))


@pytest.mark.timeout(140)
def test_an_edition_plays_on_when_another_stops(tmp_path, monkeypatch):
    if any(ask("/alive", port=config.FIRST_PORT + n) for n in range(3)):
        pytest.skip("Clara Studio is running on this computer")
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path))
    monkeypatch.setenv("PYTHONPATH", os.pathsep.join([str(PLAYOUT), str(PLAYOUT.parent / "studio")]))
    (tmp_path / "config.json").write_text(json.dumps({"schedule": ""}))
    first = subprocess.Popen([sys.executable, "-m", "clara_playout", "serve"])
    second = None
    try:
        wait(lambda: ask("/alive"), 45)
        write_wav(tmp_path / "song.wav", beep(60, 300))
        answers, state = run(config.PORT, ("save_edition", {"name": "Event radio"}), ("save_edition", {"name": "event radio"}),
                             ("save_edition", {"id": "main", "name": "GRK"}), ("remove_edition", {"id": "main"}))
        assert [a["ok"] for a in answers] == [True, False, True, False]
        new = answers[0]["result"]
        assert [(e["name"], e["port"], e["open"]) for e in state["editions"]] == [("GRK", 47810, True), ("Event radio", 47811, False)]
        second = subprocess.Popen([sys.executable, "-m", "clara_playout", "serve"], env={**os.environ, "CLARA_PLAYOUT_EDITION": new})
        assert wait(lambda: ask("/alive", port=47811), 45)["edition"] == new

        async def put():
            import aiohttp
            async with aiohttp.ClientSession("http://127.0.0.1:47810", headers={"Origin": "http://127.0.0.1:47810"}) as s:
                return (await (await s.post("/import?name=song.wav", data=(tmp_path / "song.wav").read_bytes())).json())["media"]
        media = asyncio.run(put())
        wait(lambda: run(47811, ("search", {}))[0][0]["result"]["rows"][0]["state"] == "ok")
        test = {"name": "Radio", "kind": "soundcard", "device": "test"}
        run(47811, ("save_output", test), ("add", {"media": [media]}))
        wait(lambda: run(47811, ("play", {}))[0][0]["ok"])
        wait(lambda: ask("/alive", port=47811)["on_air"])
        assert run(config.PORT)[1]["items"] == []        # its own playlist and outputs
        assert run(config.PORT)[1]["outputs"] == []
        wait(lambda: run(config.PORT)[1]["editions"][1]["on_air"])
        assert "open" in run(config.PORT, ("remove_edition", {"id": new}))[0][0]["error"]
        first.kill()
        first.wait(10)
        time.sleep(3)
        after = ask("/alive", port=47811)
        assert after["on_air"] and after["ok"]
        assert run(47811, ("remove_edition", {"id": new}))[0][0]["ok"] is False
    finally:
        for p in first, second:
            if p:
                p.kill()
                p.wait(10)


def test_the_folder_goes_with_the_edition(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from clara_playout.editions import Editions
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path))
    e = Editions(SimpleNamespace(on_change=lambda: None, library=SimpleNamespace(of_kind=lambda *a: [], remove=None)))
    new = e.save_edition("Two", own=True, start=True)
    (config.home(new)).mkdir(parents=True)
    (config.home(new) / "config.json").write_text("{}")
    assert [x["own"] for x in e.state()] == [False, True]
    e.remove_edition(new)
    assert not config.home(new).exists() and [x["id"] for x in e.state()] == ["main"]
