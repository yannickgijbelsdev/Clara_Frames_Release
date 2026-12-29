"""Real broadcasts with test pictures, to a file and to a local stream server."""
import array
import http.server
import io
import json
import signal
import socket
import subprocess
import sys
import threading
import time
from functools import partial
from pathlib import Path

import pytest
from PIL import Image

from clara_studio.config import Store
from clara_studio.engine import Engine, Problem
from clara_studio.gst import Gst
from clara_studio.outputs import Output

ORIGIN = "http://127.0.0.1:47999"
RECEIVER = """
import sys, time
from clara_studio.gst import Gst
p = Gst.parse_launch(f"srtsrc uri=srt://:{sys.argv[1]}?mode=listener ! filesink buffer-mode=unbuffered name=out")
p.get_by_name("out").set_property("location", sys.argv[2])
p.set_state(Gst.State.PLAYING)
time.sleep(60)
"""


def wait_for(check, seconds=15):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def kill(process):
    if sys.platform == "win32":  # ffmpeg can run behind a small starter program there
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], check=True, capture_output=True)
    else:
        process.terminate()
    process.wait(10)


def free_port(kind=socket.SOCK_STREAM):
    with socket.socket(socket.AF_INET, kind) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve(folder, port=0):
    handler = partial(http.server.SimpleHTTPRequestHandler, directory=str(folder))
    handler.log_message = lambda *a: None
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def probe(path):
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                   "stream=codec_name,width,height,start_time,duration", "-of", "json", str(path)])
    return {s["codec_name"]: s for s in json.loads(out)["streams"]}


def state_of(engine, group, item_id):
    return next(s for s in engine.state()[group] if s["id"] == item_id)


@pytest.fixture
def engine(tmp_path):
    e = Engine(Store(tmp_path / "config.json"))
    e.conf["record_dir"] = str(tmp_path / "rec")
    e.conf["format"] = "720p25"
    e.pictures = {}
    e.on_thumb = lambda name, jpeg: e.pictures.__setitem__(name, jpeg)
    e.start()
    yield e
    e.stop()


def pixel(engine, x, y):
    """A pixel of the preview of the broadcast, as (r, g, b). x and y go from 0 to 1."""
    image = Image.open(io.BytesIO(engine.pictures["program"])).convert("RGB")
    return image.getpixel((int(x * image.width), int(y * image.height)))


def test_switching_and_recording(engine):
    a, b = engine.add_input("test", "Bars"), engine.add_input("test", "Bars 2")
    mic = engine.add_input("audio", "Mic", device_id="audio:none")
    assert wait_for(lambda: state_of(engine, "inputs", a)["state"] == "running" and state_of(engine, "inputs", b)["state"] == "running")
    with pytest.raises(Problem):
        engine.take(mic)
    engine.take(a)
    assert wait_for(lambda: "program" in engine.pictures and sum(pixel(engine, 0.05, 0.3)) > 400)
    assert wait_for(lambda: engine.levels().get("program", [-90])[0] > -40)
    rec = engine.save_output("record", "Recording")
    engine.start_output(rec)
    assert wait_for(lambda: state_of(engine, "outputs", rec)["state"] == "running")
    engine.take(b, fade=True)
    with pytest.raises(Problem):
        engine.remove_input(b)
    with pytest.raises(Problem):
        engine.set_format("1080p25")
    time.sleep(2)
    file = state_of(engine, "outputs", rec)["file"]
    engine.stop_output(rec)
    streams = probe(file)
    assert streams["h264"]["width"] == 1280 and "aac" in streams
    assert abs(float(streams["h264"]["duration"]) - float(streams["aac"]["duration"])) < 0.8
    assert engine.encoder is None
    engine.fade_to_black()
    assert wait_for(lambda: sum(pixel(engine, 0.05, 0.3)) < 30)


def test_the_volume_of_the_whole_broadcast(engine):
    engine.take(engine.add_input("test", "Test"))

    def level():
        time.sleep(1)
        return engine.levels()["program"][0]
    assert wait_for(lambda: max(engine.levels()["program"] or [-90]) > -40)
    normal = level()
    engine.set_volume(volume=0.5)
    assert abs(normal - level() - 6) < 1
    engine.set_volume(muted=True)
    assert level() < -80
    engine.set_volume(muted=False)
    assert abs(normal - level() - 6) < 1
    assert engine.state()["volume"] == 0.5 and not engine.state()["muted"]
    engine.set_volume(volume=9)
    assert engine.conf["volume"] == 1.5


def test_sound_processing_of_the_whole_broadcast(engine):
    engine.take(engine.add_input("test", "Test"))
    assert wait_for(lambda: max(engine.levels()["program"] or [-90]) > -40)
    assert engine.levels()["processing"] == {} and not engine.state()["processing"]["on"]
    engine.set_processing(on=True, loudness=-23)
    assert wait_for(lambda: abs(engine.levels()["processing"].get("lufs", 0) + 23) < 1, 25), engine.levels()
    assert len(engine.levels()["processing"]["bands"]) == 5
    engine.set_processing(loudness=-14)
    assert wait_for(lambda: abs(engine.levels()["processing"]["lufs"] + 14) < 1, 25), engine.levels()
    with pytest.raises(Problem):
        engine.set_processing(loudness=3)
    engine.set_processing(on=False)
    assert engine.levels()["processing"] == {} and engine.state()["processing"]["loudness"] == -14


def test_stream_comes_back_after_the_connection_breaks(engine, tmp_path):
    engine.take(engine.add_input("test", "Bars"))
    port = free_port()
    out = engine.save_output("rtmp", "Stream", url=f"rtmp://127.0.0.1:{port}/live", key="geheim")
    engine.start_output(out)
    assert wait_for(lambda: state_of(engine, "outputs", out)["error"])
    assert "geheim" not in state_of(engine, "outputs", out)["error"]

    def receive(name):
        return subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-listen", "1", "-i", f"rtmp://127.0.0.1:{port}/live/geheim",
                                 "-c", "copy", str(tmp_path / name)], stdin=subprocess.PIPE)
    for name in ("first.mkv", "second.mkv"):
        server = receive(name)
        assert wait_for(lambda: state_of(engine, "outputs", out)["state"] == "running", 25), state_of(engine, "outputs", out)
        time.sleep(3)
        kill(server)
        assert {"h264", "aac"} <= set(probe(tmp_path / name))
        assert wait_for(lambda: state_of(engine, "outputs", out)["state"] != "running")
    engine.stop_output(out)


@pytest.mark.skipif(sys.platform == "win32", reason="Windows cannot pause a program")
def test_stream_comes_back_when_the_server_goes_silent(engine, tmp_path, monkeypatch):
    monkeypatch.setattr("clara_studio.outputs.STALLED_AFTER", 2)
    engine.conf["bitrate"] = 20000   # fills the buffers of the network sooner
    cam = engine.add_input("test", "Snow")
    engine._spec("inputs", cam)["pattern"] = "snow"
    engine.restart_input(cam)
    engine.take(cam)
    port = free_port()
    server = subprocess.Popen(["ffmpeg", "-v", "error", "-listen", "1", "-i", f"rtmp://127.0.0.1:{port}/live/k", "-c", "copy",
                               "-f", "null", "-"], stdin=subprocess.PIPE)
    try:
        time.sleep(0.5)
        out = engine.save_output("rtmp", "Stream", url=f"rtmp://127.0.0.1:{port}/live", key="k")
        engine.start_output(out)
        assert wait_for(lambda: state_of(engine, "outputs", out)["state"] == "running")
        server.send_signal(signal.SIGSTOP)
        assert wait_for(lambda: "stalled" in state_of(engine, "outputs", out)["error"], 20)
        started = time.monotonic()
        engine.stop_output(out)
        assert time.monotonic() - started < 5
    finally:
        server.kill()
        server.wait()


def test_srt_stream(engine, tmp_path):
    engine.take(engine.add_input("test", "Bars"))
    port = free_port(socket.SOCK_DGRAM)
    target = tmp_path / "srt.ts"
    receiver = subprocess.Popen([sys.executable, "-c", RECEIVER, str(port), str(target)], cwd=Path(__file__).parent.parent)
    try:
        out = engine.save_output("srt", "SRT", url=f"srt://127.0.0.1:{port}")
        engine.start_output(out)
        assert wait_for(lambda: state_of(engine, "outputs", out)["state"] == "running")
        assert wait_for(lambda: target.exists() and target.stat().st_size > 1_000_000)
        engine.stop_output(out)
    finally:
        receiver.terminate()
        receiver.wait()
    assert {"h264", "aac"} <= set(probe(target))


@pytest.mark.parametrize("slow", [0, 0.5])
def test_picture_and_sound_stay_together(engine, tmp_path, monkeypatch, slow):
    """A stream with a flash and a beep every two seconds goes in, and is measured in the recording.
    A `slow` encoder gives its pictures that many seconds later than the sound."""
    if slow:
        push = Output.push
        monkeypatch.setattr(Output, "push", lambda self, sample, is_video: threading.Timer(
            slow, push, (self, sample, True)).start() if is_video else push(self, sample, False))
    sync_video(tmp_path / "sync.ts")
    server = serve(tmp_path)
    cam = engine.add_input("url", "Sync", device=f"http://127.0.0.1:{server.server_port}/sync.ts")
    assert wait_for(lambda: state_of(engine, "inputs", cam)["state"] == "running")
    engine.take(cam)
    rec = engine.save_output("record", "Recording")
    engine.start_output(rec)
    time.sleep(9)
    file = state_of(engine, "outputs", rec)["file"]
    engine.stop_output(rec)
    server.shutdown()
    assert max(map(abs, sound_after_picture(file))) <= 0.06


def sync_video(file):
    """A flash and a beep, every two seconds."""
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=1280x720:r=25:d=20",
                    "-f", "lavfi", "-i", "sine=1000:r=48000:d=20",
                    "-vf", "drawbox=c=white:t=fill:enable='lt(mod(t,2),0.2)'", "-af", "volume='if(lt(mod(t,2),0.2),1,0)':eval=frame",
                    "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-c:a", "aac", "-f", "mpegts", str(file)], check=True)


def sound_after_picture(file) -> list:
    """How many seconds each beep comes after its flash."""
    raw = lambda *a: subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(file), *a, "-"])  # noqa: E731
    light = raw("-vf", "scale=1:1", "-r", "25", "-f", "rawvideo", "-pix_fmt", "gray")
    sound = array.array("h", raw("-ac", "1", "-ar", "8000", "-f", "s16le"))
    flashes = [i / 25 for i in range(1, len(light)) if light[i] > 100 >= light[i - 1]]
    loud = [max(map(abs, sound[i:i + 40])) > 500 for i in range(0, len(sound), 40)]
    beeps = [i * 0.005 for i in range(1, len(loud)) if loud[i] and not any(loud[max(0, i - 20):i])]
    assert len(flashes) >= 3
    gaps = [min((b - f for b in beeps), key=abs) for f in flashes[1:-1]]
    print("sound after picture, in seconds:", gaps)
    return gaps


@pytest.mark.parametrize("form", ["I420", "NV12", "YUY2", "BGRx"])
def test_a_camera_is_as_bright_as_it_is(engine, monkeypatch, form):
    def source(*_):
        return Gst.parse_bin_from_description(f"videotestsrc is-live=true pattern=white ! video/x-raw,format={form},width=1280,height=720 ! identity", True), None
    monkeypatch.setattr(engine.devices, "source", source)
    engine.take(engine.add_input("camera", "White", device_id="camera:1"))
    assert wait_for(lambda: "program" in engine.pictures and min(pixel(engine, 0.5, 0.5)) > 245, 8), pixel(engine, 0.5, 0.5)


def test_overlay_is_see_through(engine, tmp_path):
    page = tmp_path / "api/public/scene/token"
    page.mkdir(parents=True)
    (page / "overlay").mkdir()
    (page / "overlay/index.html").write_text(
        "<body style='margin:0;background:transparent'><div style='position:absolute;left:0;top:0;width:50vw;height:50vh;"
        "background:rgb(255,0,0)'></div><div style='position:absolute;right:0;top:0;width:50vw;height:50vh;"
        "background:rgba(255,0,0,.5)'></div>")
    server = serve(tmp_path, 47999)
    try:
        cam = engine.add_input("test", "White")
        engine.conf["inputs"][0]["pattern"] = "white"
        engine.restart_input(cam)
        engine.take(cam)
        over = engine.add_overlay("Overlay", f"{ORIGIN}/api/public/scene/token/overlay")
        assert wait_for(lambda: state_of(engine, "overlays", over)["state"] == "running"), engine.state()
        time.sleep(2)
        assert min(pixel(engine, 0.25, 0.25)) > 230   # not shown yet
        engine.show_overlay(over, True)
        time.sleep(1)
        r, g, b = pixel(engine, 0.25, 0.25)
        assert r > 230 and g < 30 and b < 30
        r, g, b = pixel(engine, 0.75, 0.25)
        assert r > 230 and 100 < g < 155 and 100 < b < 155
        assert min(pixel(engine, 0.5, 0.75)) > 230   # the camera shows through
    finally:
        server.shutdown()
        server.server_close()
