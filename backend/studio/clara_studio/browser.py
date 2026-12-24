"""Draws an overlay with a hidden Chrome or Edge, where GStreamer has no browser of its own.
Slower than the built-in one on Windows: made for macOS, Linux and tests."""
import base64
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import urllib.request
from pathlib import Path

from PIL import Image

from .gst import Gst

CANDIDATES = ("google-chrome", "chromium", "chromium-browser", "microsoft-edge",
              "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")


def find_browser() -> str:
    for name in (os.environ.get("CLARA_STUDIO_BROWSER"), *CANDIDATES):
        path = shutil.which(name) if name else None
        if path:
            return path
    raise RuntimeError("Overlays need Google Chrome or Microsoft Edge on this computer")


def plain_colours(picture: Image.Image) -> bytes:
    """Browsers multiply colours by their transparency ("RGBa"), the mixer wants them plain ("RGBA").
    GStreamer can do this on the graphics card, but in 1.28 that gives the colours back unchanged."""
    out = Image.new("RGBA", picture.size)
    box = picture.getbbox()  # an overlay is mostly empty: only work on the part that is not
    if box:
        out.paste(picture.crop(box).convert("RGBA"), box[:2])
    return out.tobytes()


class ScreencastBrowser:
    def __init__(self, url: str, width: int, height: int):
        self.url, self.width, self.height = url, width, height
        self._path = find_browser()
        self._process = self._profile = self._ws = None
        self._error = ""

    def start(self, appsrc):
        self._profile = tempfile.mkdtemp(prefix="clara-studio-")
        args = [self._path, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={self._profile}",
                f"--window-size={self.width},{self.height}", "--hide-scrollbars", "--no-first-run",
                "--autoplay-policy=no-user-gesture-required", "about:blank"]
        if hasattr(os, "geteuid") and os.geteuid() == 0:
            args.insert(1, "--no-sandbox")
        self._process = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        threading.Thread(target=self._read, args=(appsrc,), daemon=True).start()

    def _read(self, appsrc):
        from websockets.sync.client import connect
        process = self._process
        try:
            port_file = Path(self._profile, "DevToolsActivePort")
            for _ in range(100):
                if port_file.exists() and port_file.read_text().strip():
                    break
                if process.poll() is not None:
                    raise RuntimeError("the browser closed")
                threading.Event().wait(0.1)
            port = port_file.read_text().split()[0]
            direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            pages = json.load(direct.open(f"http://127.0.0.1:{port}/json", timeout=5))
            target = next(p for p in pages if p["type"] == "page")["webSocketDebuggerUrl"]
            with connect(target, max_size=None, proxy=None) as ws:
                self._ws = ws
                count = 0

                def send(method, **params):
                    nonlocal count
                    count += 1
                    ws.send(json.dumps({"id": count, "method": method, "params": params}))

                send("Page.enable")
                send("Emulation.setDefaultBackgroundColorOverride", color={"r": 0, "g": 0, "b": 0, "a": 0})
                send("Emulation.setDeviceMetricsOverride", width=self.width, height=self.height,
                     deviceScaleFactor=1, mobile=False)
                send("Page.navigate", url=self.url)
                send("Page.startScreencast", format="png", maxWidth=self.width, maxHeight=self.height)
                for raw in ws:
                    msg = json.loads(raw)
                    if msg.get("method") == "Page.screencastFrame":
                        params = msg["params"]
                        send("Page.screencastFrameAck", sessionId=params["sessionId"])
                        appsrc.emit("push-buffer", Gst.Buffer.new_wrapped(self._straight(base64.b64decode(params["data"]))))
                    elif msg.get("id") and "error" in msg:
                        raise RuntimeError(msg["error"].get("message", "browser error"))
        except Exception as e:  # noqa: BLE001 - reported by check(), in the thread of the input
            self._error = f"The overlay stopped: {e}"

    def _straight(self, png: bytes) -> bytes:
        image = Image.open(io.BytesIO(png)).convert("RGBA")
        if image.size != (self.width, self.height):
            image = image.resize((self.width, self.height))
        return plain_colours(Image.frombytes("RGBa", image.size, image.tobytes()))

    def check(self):
        if self._error:
            raise RuntimeError(self._error)

    def stop(self):
        if self._process:
            self._process.kill()
            self._process.wait(5)
        if self._profile:
            shutil.rmtree(self._profile, ignore_errors=True)
