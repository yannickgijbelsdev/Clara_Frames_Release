import asyncio
import io
import wave

import aiohttp
import pytest
from aiohttp import web

from clara_playout.server import Server
from test_engine import home, studio  # noqa: F401

PORT = 47899


def run(e, talk):
    async def main():
        runner = web.AppRunner(Server(e, PORT).app())
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", PORT).start()
        try:
            async with aiohttp.ClientSession(f"http://127.0.0.1:{PORT}") as s:
                await talk(s)
        finally:
            await runner.cleanup()
    asyncio.run(main())


@pytest.mark.timeout(40)
def test_commands_import_and_strangers(studio):  # noqa: F811
    e = studio()
    sound = io.BytesIO()
    with wave.open(sound, "wb") as f:
        f.setparams((2, 2, 48000, 0, "NONE", ""))
        f.writeframes(b"\x00\x10" * 2 * 48000 * 2)

    async def talk(s):
        async with s.ws_connect("/ws", origin="https://frames.koodh.com") as ws:
            async def ask(cmd, **args):
                await ws.send_json({"id": 1, "cmd": cmd, "args": args})
                while True:
                    m = await ws.receive_json(timeout=10)
                    if m["type"] == "reply":
                        return m
            assert (await ws.receive_json())["type"] == "hello"
            r = await s.post("/import?name=Ann - One.wav&kind=song", data=sound.getvalue(), headers={"Origin": "https://frames.koodh.com"})
            assert r.status == 200 and r.headers["Access-Control-Allow-Origin"] == "https://frames.koodh.com"
            media = (await r.json())["media"]
            for _ in range(100):
                rows = (await ask("search", kind="song"))["result"]["rows"]
                if rows and rows[0]["state"] == "ok":
                    break
                await asyncio.sleep(0.1)
            assert (rows[0]["artist"], rows[0]["title"]) == ("Ann", "One")
            assert (await ask("add", media=[media]))["ok"]
            assert len(e.state()["items"]) == 1
            for cmd, args in (("stop", {}), ("_save", {}), ("add", {"wrong": 1}), ("remove", {"id": "x"}), ("ads", {"day": "x"})):
                answer = await ask(cmd, **args)
                assert not answer["ok"] and answer["error"]
        for headers in ({"Origin": "https://evil.example"}, {"Host": "evil.example"}):
            with pytest.raises(aiohttp.WSServerHandshakeError):
                await s.ws_connect("/ws", headers=headers)
            assert (await s.post("/import?name=a.wav", data=b"x", headers=headers)).status == 403
            assert (await s.post("/quit", headers=headers)).status == 403
        assert (await s.get("/../config.json")).status == 404
    run(e, talk)
