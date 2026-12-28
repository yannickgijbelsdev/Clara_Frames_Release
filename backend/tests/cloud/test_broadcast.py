"""A real browser and FFmpeg send a page to a stream server and to a stand-in for Clara."""
import array
import http.server
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
os.environ["CLOUD_ALLOWED_HOSTS"] = "127.0.0.1"

import cloud  # noqa: E402

pytestmark = pytest.mark.skipif(not cloud.TOOLS.ready(), reason="needs a browser, Xvfb, PulseAudio and FFmpeg")

# A white flash and a beep, once every two seconds. Red in the corner, to check the size and colours.
PAGE = b"""<!DOCTYPE html><body style="margin:0;background:#000;overflow:hidden"><div id=f style="position:absolute;inset:0"></div>
<div style="position:absolute;right:0;bottom:0;width:200px;height:200px;background:#f00"></div><script>
var c=new AudioContext(), g=c.createGain(), o=c.createOscillator(); g.gain.value=0; o.frequency.value=1000; o.connect(g); g.connect(c.destination); o.start();
setInterval(function(){ f.style.background='#fff'; g.gain.value=0.8; setTimeout(function(){ f.style.background='#000'; g.gain.value=0; },200); },2000);
setInterval(function(){ fetch('/now'); },500);</script>"""


class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.asked(self)
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(PAGE)

    def do_PUT(self):
        self.server.pieces.append((self.path, self.headers["Authorization"], self.rfile.read(int(self.headers["Content-Length"]))))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"{}")

    def do_POST(self):
        self.server.pieces.append((self.path, None, b""))
        self.do_GET()

    def log_message(self, *a):
        pass


@pytest.fixture
def site(monkeypatch):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
    s.pieces, s.broadcast = [], None

    def asked(request):
        if request.path == "/now" and s.broadcast:
            s.broadcast.seen = time.monotonic()
    s.asked = asked
    threading.Thread(target=s.serve_forever, daemon=True).start()
    s.url = f"http://127.0.0.1:{s.server_address[1]}"
    monkeypatch.setenv("CLARA_URL", s.url)
    yield s
    if s.broadcast:
        s.broadcast.stop()
    s.shutdown()


def broadcast(site, **dest):
    spec = {"id": "one", "name": "Test", "format": "720p25", "timezone": "Europe/Brussels", "dest": {"kind": "rtmp", **dest}, "endpoint": "e1"}
    site.broadcast = cloud.Broadcast(spec, site.url + "/page", "se-cret")
    site.broadcast.start()
    return site.broadcast


def receive(file, port, seconds):
    return subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-listen", "1", "-i", f"rtmp://127.0.0.1:{port}/live/se-cret",
                             "-t", str(seconds), "-c", "copy", str(file)])


def wait_for(check, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.2)
    return False


def measure(file):
    raw = lambda *a: subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(file), *a, "-"])  # noqa: E731
    light = raw("-vf", "crop=200:200:0:0,scale=1:1", "-r", "25", "-f", "rawvideo", "-pix_fmt", "gray")
    sound = array.array("h", raw("-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "8000", "-f", "s16le"))
    flashes = [i / 25 for i in range(1, len(light)) if light[i] > 100 >= light[i - 1]]
    loud = [max(map(abs, sound[i:i + 40])) > 3000 for i in range(0, len(sound) - 40, 40)]
    beeps = [i * 0.005 for i in range(1, len(loud)) if loud[i] and not any(loud[max(0, i - 20):i])]
    corner = tuple(raw("-vf", "crop=100:100:1150:590,scale=1:1", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24"))
    edge = raw("-ss", str(flashes[0] + 0.08), "-vf", "format=gray,crop=1:400:1279:0,scale=1:1", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray")
    assert edge[0] > 200  # the flash reaches the last pixel
    top = raw("-ss", str(flashes[0] + 1), "-vf", "crop=1280:4:0:0,scale=1:1", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray")
    return flashes, beeps, corner, top[0]


def left_over():
    return subprocess.run(["pgrep", "-fa", "broadcast-"], capture_output=True, text=True).stdout


def test_to_a_stream_server(site, tmp_path):
    receiver = receive(tmp_path / "out.flv", 19350, 14)
    b = broadcast(site, url="rtmp://127.0.0.1:19350/live")
    assert wait_for(lambda: b.state == "running", 40), (b.state, b.error)
    heard = {}
    while receiver.poll() is None:
        heard.update({n: (left, right) for n, left, right in b.sound()})
        time.sleep(0.5)
    loud = [n for n, (left, right) in heard.items() if left > -10 and right > -10]
    assert len(heard) > 60 and 0.05 < len(loud) / len(heard) < 0.4, heard  # 0.2 of every 2 seconds
    assert min(left for left, _ in heard.values()) <= -60
    flashes, beeps, corner, top = measure(tmp_path / "out.flv")
    print("flashes", flashes, "beeps", beeps, "corner", corner, "cores", b.cpu, "MB", b.memory / 1e6)
    assert len(flashes) >= 4
    gaps = [min((x - f for x in beeps), key=abs) for f in flashes[1:-1]]
    assert max(map(abs, gaps)) < 0.06, gaps
    assert corner[0] > 235 and corner[1] < 20 and corner[2] < 20
    assert top < 20  # no bar of the browser above the page
    # The server is gone: it says so without the key, and comes back by itself.
    assert wait_for(lambda: b.state == "retrying", 25)
    assert b.error and "se-cret" not in b.error
    receiver = receive(tmp_path / "again.flv", 19350, 4)
    assert wait_for(lambda: b.state == "running", 45), b.error
    receiver.wait(30)
    folder = b.folder
    assert b.picture()[:2] == b"\xff\xd8"
    b.stop()
    assert b.state == "stopped" and not b.sound() and not folder.exists() and not left_over()


def test_to_clara(site):
    b = broadcast(site, kind="clara", url="")
    assert wait_for(lambda: len(site.pieces) >= 3, 50), (b.state, b.error)
    assert b.state == "running" and b.sent > 100_000
    path, key, data = site.pieces[0]
    assert re.fullmatch(r"/api/video-link/endpoints/e1/pieces/[0-9a-f]+/0\?source=one&seconds=4\.\d+", path), path
    assert key == "Bearer se-cret" and data[0] == 0x47
    b.stop()
    assert site.pieces[-1][0].endswith("/stop?source=one")


def test_the_volume_changes_while_it_is_on_air(site):
    b = broadcast(site, kind="clara", url="")
    assert wait_for(lambda: b.state == "running" and len(b.sound()) == 20, 50), (b.state, b.error)
    video = b._running["video"].pid

    def loudest(volume):
        b.set_sound(volume=volume)
        time.sleep(5)
        return max(left for _, left, _ in b.sound())
    normal = loudest(1.0)
    assert -4 < normal < 0
    assert abs(normal - loudest(0.25) - 12) < 1
    assert loudest(0.0) <= -80
    assert -1.2 < loudest(1.5) < -0.9  # limited, not distorted
    assert b._running["video"].pid == video and b.state == "running"
    os.killpg(b._running["browser"].pid, 9)  # a fresh start keeps the volume
    b.set_sound(volume=0.25)
    assert wait_for(lambda: b.state == "retrying", 5) and wait_for(lambda: b.state == "running", 50), b.error
    time.sleep(5)
    assert abs(normal - max(left for _, left, _ in b.sound()) - 12) < 1


@pytest.mark.parametrize("fps, light", [(12.0, True), (60.0, False)])
def test_a_heavy_page_is_drawn_smaller(site, tmp_path, fps, light):
    receiver = receive(tmp_path / "out.flv", 19350, 6)
    spec = {"id": "one", "name": "Test", "format": "1080p25", "dest": {"kind": "rtmp", "url": "rtmp://127.0.0.1:19350/live"}}
    b = site.broadcast = cloud.Broadcast(spec, site.url + "/page", "se-cret")
    seen = site.asked

    def asked(request):
        seen(request)
        b.fps = fps
    site.asked = asked
    b.start()
    assert wait_for(lambda: b.state == "running", 60), (b.state, b.error)
    assert b.light is light and b._size() == ((1280, 720) if light else (1920, 1080))
    receiver.wait(30)
    size = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0",
                                    str(tmp_path / "out.flv")], text=True)
    assert size.strip() == "1920,1080"  # the viewers get the size that was chosen


def test_sound_processing_while_it_is_on_air(site):
    b = broadcast(site, kind="clara", url="")
    assert wait_for(lambda: b.state == "running" and b.processed, 50), (b.state, b.error)
    video = b._running["video"].pid
    b.set_sound({"on": True, "loudness": -23, "bands": [{"amount": 80, "gain": 0}] * 5}, 1.0)
    assert wait_for(lambda: max(p["bands"][2] for _, p in list(b.processed)) > 3, 10), b.processed[-1]    # the beep of 1000 Hz
    b.set_sound({"on": False})
    time.sleep(3)
    assert max(max(p["bands"]) for _, p in list(b.processed)) == 0
    assert b._running["video"].pid == video and b.state == "running"
    os.killpg(b._running["processor"].pid, 9)
    assert wait_for(lambda: b.state == "retrying", 5)
    assert wait_for(lambda: b.state == "running", 50), b.error


def test_without_sound_processing_the_broadcast_still_works(site, tmp_path, monkeypatch):
    broken = tmp_path / "processing.py"
    broken.write_text("raise SystemExit(1)")
    monkeypatch.setattr(cloud, "PROCESSING", broken)
    b = broadcast(site, kind="clara", url="")
    assert wait_for(lambda: b.state == "running" and b.sound(), 50), (b.state, b.error)
    time.sleep(3)
    assert b.plain and b.state == "running" and max(left for _, left, _ in b.sound()) > -10


def test_a_browser_that_stops_comes_back(site):
    b = broadcast(site, kind="clara", url="")
    assert wait_for(lambda: b.state == "running", 50), (b.state, b.error)
    os.killpg(b._running["browser"].pid, 9)
    assert wait_for(lambda: b.state == "retrying", 5) and "browser" in b.error
    assert wait_for(lambda: b.state == "running", 50), b.error
    b.stop(over=False)  # an update of the server: the viewers don't hear that it is over
    assert b.state == "stopped" and not any("/stop" in p[0] for p in site.pieces)


def test_the_browser_cannot_read_our_secrets(site, monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "x")
    b = broadcast(site, kind="clara", url="")
    assert wait_for(lambda: b._running.get("browser"), 20)
    pid = b._running["browser"].pid
    if os.geteuid() == 0:
        assert wait_for(lambda: Path(f"/proc/{pid}").exists() and os.stat(f"/proc/{pid}").st_uid != 0, 5)
    assert b"JWT_SECRET" not in Path(f"/proc/{pid}/environ").read_bytes()


def test_only_stream_servers_on_the_internet(monkeypatch):
    monkeypatch.setenv("CLOUD_ALLOWED_HOSTS", "")
    for bad in ("http://a.b/c", "rtmp://", "file:///etc/passwd", "rtmp://a b/c", "rtmp://[x/live"):
        with pytest.raises(cloud.Problem):
            cloud.check_server(bad)
    for inside in ("rtmp://127.0.0.1/live", "rtmp://10.0.0.1/live", "rtmp://169.254.169.254/x", "rtmp://localhost/live"):
        with pytest.raises(cloud.Problem):
            cloud.check_public(cloud.check_server(inside))
