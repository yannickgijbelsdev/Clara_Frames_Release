import asyncio

import aiohttp
import pytest
from aiohttp import web

from clara_studio.config import Store
from clara_studio.engine import Engine
from clara_studio.server import Server
from test_broadcast import free_port

ORIGIN = "http://127.0.0.1:47999"


def run(tmp_path, scenario):
    async def main():
        port = free_port()
        server = run.server = Server(Engine(Store(tmp_path / "config.json")), port)
        runner = web.AppRunner(server.app())
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", port).start()
        try:
            async with aiohttp.ClientSession() as session:
                await asyncio.wait_for(scenario(session, f"http://127.0.0.1:{port}/ws"), 20)
        finally:
            await runner.cleanup()
    asyncio.run(main())


@pytest.mark.parametrize("headers", [{}, {"Origin": "https://example.com"}, {"Origin": "null"},
                                     {"Origin": ORIGIN, "Host": "evil.example:80"}])
def test_other_websites_are_refused(tmp_path, headers):
    async def scenario(session, url):
        with pytest.raises(aiohttp.WSServerHandshakeError) as e:
            await session.ws_connect(url, headers=headers)
        assert e.value.status == 403
    run(tmp_path, scenario)


def test_commands(tmp_path):
    async def scenario(session, url):
        ws = await session.ws_connect(url, headers={"Origin": ORIGIN})
        assert (await ws.receive_json())["type"] == "hello"
        assert (await ws.receive_json())["state"]["format"] == "1080p25"

        async def ask(cmd, **args):
            await ws.send_json({"id": cmd, "cmd": cmd, "args": args})
            while True:
                msg = await ws.receive_json()
                if msg["type"] == "reply":
                    return msg
        assert (await ask("save_output", kind="record", name="Rec"))["ok"]
        assert "stream key" in (await ask("save_output", kind="rtmp", url="rtmp://host/app"))["error"]
        for bad in ("stop", "__init__", "_save", "nope"):
            assert not (await ask(bad))["ok"]
        assert not (await ask("take", id="nope"))["ok"]
        assert not (await ask("update_input", wrong=1))["ok"]
        await ws.send_str("not json")
        assert not (await ws.receive_json())["ok"]
    run(tmp_path, scenario)
