"""Makes a video of a page (an animation in HTML) or a still picture, in a program of its own: python -m clara_playout draw.

A browser on air could be late or stand still. So the page is drawn once, before: it gets a clock that goes on 1/50 second at a time and
each time one picture is kept. The video is then exactly as smooth as the page was meant, on every computer, and it starts
together with its sound like every other video."""
import asyncio
import base64
import html
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

FPS = 50
SIZE = 1920, 1080
STILL = 10          # seconds without any change: the animation is over
WAIT = 20           # seconds for one answer of the browser
LOADS = 30          # seconds for the page and what it needs
# The page gets this clock instead of its own, for all that it does: scripts, timers, style sheets, old SVG and videos.
# It stands still until everything is loaded.
STEP = """(() => { try { void top.document.body; } catch (e) { return; }
const known = new WeakMap(), begin = Date.now(), Real = Date, frame = window.requestAnimationFrame.bind(window);
let now = 0, frames = new Map(), timers = new Map(), number = 0;
window.requestAnimationFrame = (f) => { frames.set(++number, f); return number; };
window.cancelAnimationFrame = (n) => { frames.delete(n); };
const later = (again) => (f, ms, ...args) => { const wait = Math.max(again ? 4 : 0, Number(ms) || 0); timers.set(++number, {f, args, at: now + wait, every: again && wait}); return number; };
window.setTimeout = later(false); window.setInterval = later(true);
window.clearTimeout = window.clearInterval = (n) => { timers.delete(n); };
performance.now = () => now;
window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(begin + now); } static now() { return begin + now; } };
const run = (f, ...a) => { try { typeof f === 'function' ? f(...a) : (0, eval)(String(f)); } catch (e) { console.error(e); } };
const hold = () => {
  for (const a of document.getAnimations()) { if (!known.has(a) && a.playState === 'running') { known.set(a, now); a.pause(); a.currentTime = 0; } }
  for (const s of document.querySelectorAll('svg')) { if (!known.has(s) && !s.ownerSVGElement) { known.set(s, 0); s.pauseAnimations(); s.setCurrentTime(0); } }
  for (const v of document.querySelectorAll('video')) { if (!known.has(v) && (v.autoplay || !v.paused)) { known.set(v, now); v.autoplay = false; v.pause(); } }
};
const look = () => { hold(); frame(look); }; look();
Object.defineProperty(window, '__claraStep', {value: async (to) => {
  hold();
  for (let i = 0; i < 5000; i++) {
    let next = null;
    for (const [n, t] of timers) if (t.at <= to && (!next || t.at < next[1].at)) next = [n, t];
    if (!next) break;
    const [n, t] = next; now = Math.max(now, t.at);
    if (t.every) t.at += t.every; else timers.delete(n);
    run(t.f, ...t.args); await null;
  }
  hold(); now = to;
  const due = frames; frames = new Map(); for (const f of due.values()) run(f, now);
  hold();
  for (const a of document.getAnimations()) {
    if (!known.has(a) || a.playState !== 'paused') continue;
    const t = (now - known.get(a)) * (a.playbackRate || 1), end = a.effect ? a.effect.getComputedTiming().endTime : Infinity;
    if (t >= end) a.finish(); else a.currentTime = t;
  }
  for (const s of document.querySelectorAll('svg')) if (known.has(s)) s.setCurrentTime(now / 1000);
  for (const v of document.querySelectorAll('video')) {
    if (!known.has(v) || !v.duration) continue;
    const t = (now - known.get(v)) / 1000, at = v.loop ? t % v.duration : Math.min(t, v.duration);
    if (Math.abs(v.currentTime - at) > 0.001) await new Promise((done) => { v.onseeked = done; frame(() => frame(() => frame(done))); v.currentTime = at; });
  }
  for (const f of document.querySelectorAll('iframe')) { try { await f.contentWindow.__claraStep(to); } catch (e) { } }
} }); })()"""
# Everything is there, also what a script asked for itself.
READY = "document.readyState === 'complete' && (!document.fonts || document.fonts.status === 'loaded') ? performance.getEntriesByType('resource').length : -1"


def find_browser() -> str:
    """Edge is part of Windows."""
    found = [os.environ.get("CLARA_STUDIO_BROWSER")]
    if sys.platform == "win32":
        folders = [os.environ[k] for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA") if os.environ.get(k)]
        found += [str(Path(f, *p)) for p in (("Microsoft", "Edge", "Application", "msedge.exe"), ("Google", "Chrome", "Application", "chrome.exe")) for f in folders]
    else:
        found += ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"]
    for name in found:
        path = shutil.which(name) if name else None
        if path:
            return path
    raise RuntimeError("This needs Microsoft Edge or Google Chrome on this computer")


class Movie:
    """Pictures as jpeg go in, an mp4 comes out."""
    def __init__(self, path: Path):
        from clara_studio.gst import Gst, has, quote
        from .picture import ENCODERS
        self.Gst, self.count = Gst, 0
        encoder = next((e for e in ("x264enc", *(e[0] for e in ENCODERS)) if has(e)), None)
        if not encoder:
            raise RuntimeError("This computer has no working H.264 encoder")
        how = {"x264enc": "pass=qual quantizer=18 speed-preset=veryfast key-int-max=50 bframes=0", "openh264enc": "bitrate=16000000 gop-size=50", "mfh264enc": "bitrate=16000 gop-size=50"}.get(encoder, "bitrate=16000")
        self.pipeline = Gst.parse_launch(
            f"appsrc name=in caps=image/jpeg,width={SIZE[0]},height={SIZE[1]},framerate={FPS}/1 format=time max-buffers=10 block=true ! jpegdec ! videoconvert n-threads=2 ! "
            f"video/x-raw,format=I420,colorimetry=bt709 ! {encoder} {how} ! h264parse ! mp4mux ! filesink location={quote(path)}")
        self.source = self.pipeline.get_by_name("in")
        self.pipeline.set_state(Gst.State.PLAYING)

    def add(self, picture: bytes):
        Gst = self.Gst
        buffer = Gst.Buffer.new_wrapped(picture)
        buffer.pts, buffer.duration = self.count * Gst.SECOND // FPS, Gst.SECOND // FPS
        self.count += 1
        if self.source.emit("push-buffer", buffer) != Gst.FlowReturn.OK:
            self.wrong(self.pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR))
        self.wrong(self.pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR))

    @staticmethod
    def wrong(msg):
        if msg:
            raise RuntimeError(msg.parse_error()[0].message)

    def close(self, done=True):
        Gst = self.Gst
        if done:
            self.source.emit("end-of-stream")
            msg = self.pipeline.get_bus().timed_pop_filtered(60 * Gst.SECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS)
            if not msg or msg.type == Gst.MessageType.ERROR:
                self.pipeline.set_state(Gst.State.NULL)
                self.wrong(msg)
                raise RuntimeError("The video was not finished")
        self.pipeline.set_state(Gst.State.NULL)


class Tab:
    """The one page of a hidden browser."""
    def __init__(self, line):
        self.line, self.count, self.events = line, 0, []

    async def _next(self) -> dict:
        msg = await asyncio.wait_for(self.line.receive(), WAIT)
        if not isinstance(msg.data, str):
            raise RuntimeError("The browser closed")
        return json.loads(msg.data)

    async def _heard(self, told: dict):
        self.events.append(told.get("method"))
        if told.get("method") == "Page.javascriptDialogOpening":      # else the page waits for somebody
            self.count += 1
            await self.line.send_json({"id": self.count, "method": "Page.handleJavaScriptDialog", "params": {"accept": True}})

    async def ask(self, method: str, **params) -> dict:
        self.count += 1
        mine = self.count
        await self.line.send_json({"id": mine, "method": method, "params": params})
        while (told := await self._next()).get("id") != mine:
            await self._heard(told)
        if "error" in told:
            raise RuntimeError(told["error"].get("message", "The browser refuses this"))
        return told["result"]

    async def run(self, script: str):
        found = await self.ask("Runtime.evaluate", expression=script, awaitPromise=True, returnByValue=True)
        return found["result"].get("value")

    async def picture(self) -> bytes:
        return base64.b64decode((await self.ask("Page.captureScreenshot", format="jpeg", quality=95, optimizeForSpeed=True))["data"])


async def draw(url: str, target: Path, longest: float, told=lambda part: None):
    import aiohttp
    folder = tempfile.mkdtemp(prefix="clara-draw-")
    args = [find_browser(), "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={folder}", f"--window-size={SIZE[0]},{SIZE[1]}", "--hide-scrollbars", "--mute-audio",
            "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--force-color-profile=srgb", "about:blank"]
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        args.insert(1, "--no-sandbox")
    process, movie = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL), None
    try:
        port, end = Path(folder, "DevToolsActivePort"), time.monotonic() + LOADS
        while not (port.exists() and port.read_text().strip()):
            if time.monotonic() > end or (process.poll() or 0) > 0:
                raise RuntimeError("The browser does not start")
            await asyncio.sleep(0.1)
        async with aiohttp.ClientSession() as http:
            async with http.get(f"http://127.0.0.1:{port.read_text().split()[0]}/json") as r:
                pages = await r.json(content_type=None)
            async with http.ws_connect(next(p for p in pages if p["type"] == "page")["webSocketDebuggerUrl"], max_msg_size=0) as line:
                tab = Tab(line)
                await tab.ask("Page.enable")
                await tab.ask("Page.addScriptToEvaluateOnNewDocument", source=STEP)
                await tab.ask("Emulation.setDeviceMetricsOverride", width=SIZE[0], height=SIZE[1], deviceScaleFactor=1, mobile=False)
                await tab.ask("Emulation.setDefaultBackgroundColorOverride", color={"r": 0, "g": 0, "b": 0, "a": 1})
                if (await tab.ask("Page.navigate", url=url)).get("errorText"):
                    raise RuntimeError("The asset cannot be opened. Is there internet?")
                end, before, calm = time.monotonic() + LOADS, -1, 0
                while calm < 5 and time.monotonic() < end:
                    await asyncio.sleep(0.1)
                    there = await tab.run(READY)
                    before, calm = there, calm + 1 if there == before and there >= 0 else 0
                movie, last, same, most = Movie(target), None, 0, max(1, round(longest * FPS))
                for n in range(most):
                    await tab.run(f"window.__claraStep({n * 1000 // FPS})")
                    found = await tab.picture()
                    if found == last:
                        same += 1
                        if same >= STILL * FPS:
                            break       # what did not change is not in the video: its last picture stays
                    else:
                        for picture in (*[last] * same, found):
                            movie.add(picture)
                        last, same = found, 0
                    if n % 25 == 0:
                        told(n / most)
                movie.close()
                movie = None
    finally:
        if movie:
            movie.close(False)
        process.kill()
        process.wait(10)
        for _ in range(20):     # Windows keeps the files for a moment
            shutil.rmtree(folder, ignore_errors=True)
            if not os.path.exists(folder):
                break
            time.sleep(0.1)


def main(order: dict):
    """order: url of a page, or `picture` with the path of one; target, and the longest that it may take in seconds."""
    target, url, longest, page = Path(order["target"]), order.get("url"), order.get("longest", 1), None
    if order.get("picture"):
        page, longest = target.with_suffix(".html"), 3 / FPS
        page.write_text(f'<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><img src="{html.escape(Path(order["picture"]).as_uri())}" style="display:block;width:100vw;height:100vh;object-fit:contain">', "utf-8")
        url = page.as_uri()

    def tell(**what):
        print(json.dumps(what), flush=True)
    try:
        asyncio.run(draw(url, target, longest, lambda part: tell(part=round(part, 3))))
        tell(done=True)
    except Exception as e:  # noqa: BLE001 - the engine tells it
        logging.getLogger("playout").exception("Not drawn")
        target.unlink(missing_ok=True)
        tell(error=(str(e) if isinstance(e, RuntimeError) else "") or "This asset cannot be drawn")
    finally:
        if page:
            page.unlink(missing_ok=True)
