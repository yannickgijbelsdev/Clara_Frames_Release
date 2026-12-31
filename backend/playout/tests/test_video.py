"""Pictures at the same moment as the sound: on a screen that only counts, and in a stream that a real receiver takes in."""
import base64
import shutil
import subprocess
import sys
import time

import numpy as np
import pytest

from clara_playout.clock import RATE
from clara_playout.config import Problem
from clara_playout.sound import film_length, load
from clara_playout.video import location
from clara_studio.gst import Gst, has
from test_engine import beep, home, item, studio, warm  # noqa: F401
from tools import wait, write_wav

FLASH = 0.2     # seconds of light and sound at the start of every second


def film(path, seconds=8, fps=50, sound=True, start=0):
    """Every second begins with a white picture and a beep, exactly together."""
    encoder = next(e for e in ("x264enc bframes=0 speed-preset=ultrafast", "openh264enc", "mfh264enc") if has(e.split()[0]))
    tail = f"appsrc name=a caps=audio/x-raw,format=S16LE,rate={RATE},channels=2,layout=interleaved format=time ! audio/x-raw,layout=interleaved ! mux." if sound else ""
    p = Gst.parse_launch(f"appsrc name=v caps=video/x-raw,format=I420,width=320,height=180,framerate={fps}/1 format=time ! {encoder} ! h264parse ! queue ! qtmux name=mux ! filesink name=f {tail}")
    p.get_by_name("f").set_property("location", str(path))
    p.set_state(Gst.State.PLAYING)
    v, a = p.get_by_name("v"), p.get_by_name("a")
    for n in range(seconds * fps):
        light = n / fps % 1 < FLASH - 1e-6
        b = Gst.Buffer.new_wrapped(bytes([235 if light else 16]) * (320 * 180) + b"\x80" * (160 * 90 * 2))
        b.pts, b.duration = n * Gst.SECOND // fps, Gst.SECOND // fps
        v.emit("push-buffer", b)
    v.emit("end-of-stream")
    if a:
        t = np.arange(seconds * RATE)
        x = np.where(t % RATE < FLASH * RATE, 0.4 * np.sin(2 * np.pi * 1000 * t / RATE), 0)
        for n in range(start, seconds * 10):
            part = x[n * RATE // 10:(n + 1) * RATE // 10]
            b = Gst.Buffer.new_wrapped((np.repeat(part[:, None], 2, 1) * 32767).astype("<i2").tobytes())
            b.pts, b.duration = n * Gst.SECOND // 10, Gst.SECOND // 10
            a.emit("push-buffer", b)
        a.emit("end-of-stream")
    m = p.get_bus().timed_pop_filtered(60 * Gst.SECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS)
    p.set_state(Gst.State.NULL)
    assert m and m.type == Gst.MessageType.EOS, m and m.parse_error()


def add(e, *paths, kind="song"):
    ids = [e.library.add(p, p.name, kind) for p in paths]
    wait(lambda: e.library.busy() == 0)
    return ids


def rises(rows, level):
    """The moments at which something goes from dark to light, or from quiet to loud."""
    return [t for (_, before), (t, now) in zip(rows, rows[1:]) if before < level <= now]


def jpeg(tone=200):
    from clara_playout.picture import _caps
    p = Gst.parse_launch(f"appsrc name=in caps={_caps((320, 180))},framerate=0/1 format=time num-buffers=1 ! videoconvert ! jpegenc ! appsink name=out sync=false")
    p.set_state(Gst.State.PLAYING)
    p.get_by_name("in").emit("push-buffer", Gst.Buffer.new_wrapped(bytes([tone]) * (320 * 180) + b"\x80" * (160 * 90 * 2)))
    b = p.get_by_name("out").emit("pull-sample").get_buffer()
    data = b.extract_dup(0, b.get_size())
    p.set_state(Gst.State.NULL)
    return base64.b64encode(data).decode()


@pytest.mark.timeout(120)
def test_screen_with_the_sound(studio, home):  # noqa: F811
    film(home / "clip.mov")
    write_wav(home / "song.wav", beep(4, 440))
    e = studio()
    e.set_video(True)
    seen, heard = [], []

    def on_sound(_sink, buffer, _pad, _output):
        x = np.frombuffer(buffer.extract_dup(0, buffer.get_size()), "<f4")
        heard.append((buffer.pts / Gst.SECOND, float(np.abs(x).max())))
    e.on_test_sound = on_sound
    e.on_test_picture = lambda _output, at, light: seen.append((at, light))
    e.outputs["main"].stop()
    e.outputs["main"].start()
    clip, song = add(e, home / "clip.mov", home / "song.wav")
    assert e.library.get(clip)["kind"] == "video"
    with pytest.raises(Problem, match="Choose a screen"):
        e.save_output(name="Screen", kind="video")
    id = e.save_output(name="Screen", kind="video", screen="test", lead=0.5, still=jpeg())
    screen = e.outputs[id]
    wait(lambda: screen.state == "running")
    assert e.main is e.outputs["main"]      # the buttons follow the sound
    e.add([song, clip, song])
    warm(e)
    begin = e.clock.now() + 3
    e.set_start(e.items[1]["id"], hard=begin)
    e.play()
    wait(lambda: e.clock.now() > begin + 5.5, 30)
    light = [t for t in rises(seen, 225) if t + e.clock.offset > begin - 0.8]
    sound = [t for t in rises([(t, v) for t, v in heard if t + e.clock.offset > begin - 0.05], 0.05)]
    assert abs(light[0] + e.clock.offset - (begin - 0.5)) < 0.03        # half a second earlier than on the clock
    for n in range(4):
        assert abs(light[n] + 0.5 - (begin - e.clock.offset + n)) < 0.03
    assert abs(sound[0] + e.clock.offset - begin) < 0.02
    # The page gets a small picture of what is on air, and only of that.
    assert e.state()["films"]
    wait(lambda: base64.b64decode(e.picture(media=clip))[:2] == b"\xff\xd8")
    assert e.picture(media=song) == ""
    # Music without a picture: the picture that was chosen.
    wait(lambda: item(e, "clip") is None, 20)
    wait(lambda: 180 < seen[-1][1] < 210)
    e.save_output(id=id, still="")
    wait(lambda: e.outputs[id].state == "running" and seen[-1][1] < 20, 20)
    gaps = np.diff([t for t, _ in seen if begin < t + e.clock.offset < begin + 5])
    assert abs(np.median(gaps) - 0.02) < 0.002 and gaps.max() < 0.1, gaps.max()       # 50 pictures a second, all of them
    assert e.still(id) == ""


@pytest.mark.timeout(120)
def test_go_on_after_a_pause_and_a_crash(studio, home):  # noqa: F811
    film(home / "clip.mov", 20)
    e = studio()
    e.set_video(True)
    seen = []
    e.on_test_picture = lambda _output, at, light: seen.append((at, light))
    clip, = add(e, home / "clip.mov")
    id = e.save_output(name="Screen", kind="video", screen="test")
    screen = e.outputs[id]
    wait(lambda: screen.state == "running")
    e.add([clip])
    warm(e)
    e.play()
    began = wait(lambda: e.items[0].get("started")) / RATE
    wait(lambda: e.clock.now() > began + 2.4)
    e.pause(e.items[0]["id"])
    offset = e.items[0]["offset"]
    time.sleep(1)
    assert seen[-1][1] < 20
    e.play(e.items[0]["id"])
    again = wait(lambda: e.items[0].get("started")) / RATE
    zero = again - offset
    wait(lambda: e.clock.now() > again + 3.5)
    flashes = [t + e.clock.offset - zero for t in rises(seen, 200) if t + e.clock.offset > again + 0.3]
    assert len(flashes) >= 2 and all(abs(f - round(f)) < 0.03 for f in flashes), flashes
    # The program of the pictures dies: a new one is at the right place of the film, and the sound did not notice.
    drops = e.outputs["main"].drops
    screen._child.process.kill()
    wait(lambda: screen.state != "running")
    wait(lambda: screen.state == "running", 20)
    back = e.clock.now()
    wait(lambda: e.clock.now() > back + 2.5)
    flashes = [t + e.clock.offset - zero for t in rises(seen, 200) if t + e.clock.offset > back + 0.5]
    assert flashes and all(abs(f - round(f)) < 0.03 for f in flashes), flashes
    assert e.outputs["main"].drops == drops and e.outputs["main"].state == "running"


def test_files(studio, home):  # noqa: F811
    """A film without sound can play, and sound that begins later than the picture stays at its place."""
    film(home / "mute.mov", 6, sound=False)
    film(home / "late.mov", 6, start=15)
    e = studio()
    mute, late = add(e, home / "mute.mov", home / "late.mov")
    assert e.library.get(mute)["state"] == "ok" and abs(e.library.get(mute)["seconds"] - 6) < 0.1
    assert abs(film_length(home / "mute.mov") - 6) < 0.1 and film_length(home / "nothing.mov") == 0
    sound = load(e.library.decoded(late))
    first = np.flatnonzero(np.abs(sound[:, 0].astype(int)) > 2000)[0] / RATE
    assert abs(first - 2) < 0.03
    e.conf["watchdog"]["silence"] = 2
    write_wav(home / "help.wav", beep(5, 500))
    add(e, home / "help.wav", kind="emergency")
    e.add([mute])
    warm(e)
    e.play()
    time.sleep(3.5)
    assert not e.emergency      # quiet on purpose


def test_addresses():
    assert location("rtmp://a.example.com/live2/", " key ") == "rtmp://a.example.com/live2/key"
    assert location("srt://a.example.com:9000", "a b".replace(" ", "")) == "srt://a.example.com:9000?streamid=ab"
    for wrong in (("https://example.com", "k"), ("rtmp://example.com/live", ""), ("srt://example.com", "k"), ("rtmp://example.com/live", "a b")):
        with pytest.raises(Problem):
            location(*wrong)


@pytest.mark.timeout(150)
@pytest.mark.parametrize("server", ["srt", "rtmp"])
def test_stream(studio, home, server):  # noqa: F811
    """What a receiver gets: picture and sound together, and so much earlier than on the clock."""
    if server == "srt" and not (has("srtsink") and has("tsdemux")):
        pytest.skip("no SRT here")
    if server == "rtmp" and not shutil.which("ffmpeg"):
        pytest.skip("no RTMP server here")
    film(home / "clip.mov", 12)
    e = studio()
    e.set_video(True)
    clip, = add(e, home / "clip.mov")
    port, got = 48000 + int(time.time()) % 900, home / ("got.ts" if server == "srt" else "got.flv")
    if server == "srt":
        code = ("import sys;sys.path.insert(0,sys.argv[1]);from clara_studio.gst import Gst;p=Gst.parse_launch(f'srtsrc uri=\"srt://127.0.0.1:{sys.argv[2]}?mode=listener\" ! filesink location=\"{sys.argv[3]}\"');"
                "p.set_state(Gst.State.PLAYING);p.get_bus().timed_pop_filtered(90*Gst.SECOND,Gst.MessageType.ERROR|Gst.MessageType.EOS)")
        import clara_studio
        from pathlib import Path
        receiver = subprocess.Popen([sys.executable, "-c", code, str(Path(clara_studio.__file__).parent.parent), str(port), got.as_posix()])
        url = f"srt://127.0.0.1:{port}"
    else:
        receiver = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-y", "-listen", "1", "-i", f"rtmp://127.0.0.1:{port}/live/key", "-c", "copy", str(got)], stdin=subprocess.DEVNULL)
        url = f"rtmp://127.0.0.1:{port}/live"
    try:
        time.sleep(1.5)
        id = e.save_output(name="Online TV", kind="video", goes="stream", url=url, password="" if server == "srt" else "key", size="720", fps=50, video_bitrate=2000, lead=2)
        out = e.outputs[id]
        wait(lambda: out.state == "running", 40)
        assert "password" not in e.state()["outputs"][1] and e.state()["outputs"][1]["has_password"] == (server == "rtmp")
        e.add([clip])
        warm(e)
        e.play()
        wait(lambda: e.items and e.items[0].get("started") and e.clock.now() > e.items[0]["started"] / RATE + 6, 30)
        assert out.state == "running" and out.drops == 0, out.error
    finally:
        e.stop()
        time.sleep(1)
        receiver.terminate()
        receiver.wait(10)
    light, loud = [], []
    p = Gst.parse_launch(f'filesrc location="{got.as_posix()}" ! decodebin name=d ! queue ! videoconvert ! video/x-raw,format=I420 ! appsink name=v sync=false '
                         f"d. ! queue ! audioconvert ! audioresample ! audio/x-raw,format=F32LE,rate={RATE},channels=1,layout=interleaved ! appsink name=a sync=false")
    p.set_state(Gst.State.PLAYING)
    for name, rows in (("v", light), ("a", loud)):
        sink = p.get_by_name(name)
        while sample := sink.emit("try-pull-sample", 5 * Gst.SECOND):
            b = sample.get_buffer()
            at = sample.get_segment().to_running_time(Gst.Format.TIME, b.pts) / Gst.SECOND
            if name == "v":
                rows.append((at, b.extract_dup(1280 * 360 + 640, 1)[0]))
            else:
                x = np.abs(np.frombuffer(b.extract_dup(0, b.get_size()), "<f4"))
                rows += [(at + n / RATE, float(x[n:n + 48].max())) for n in range(0, len(x), 48)]
    p.set_state(Gst.State.NULL)
    ups = rises(loud, 0.03)
    flashes, beeps = rises(light, 128), [t for t, before in zip(ups, [-1, *ups]) if t - before > 0.5]
    assert len(flashes) >= 4 and len(beeps) >= 4
    apart = [min((f - s for s in beeps), key=abs) for f in flashes[1:4]]
    assert all(abs(x) < 0.025 for x in apart), apart     # one picture is 0.02 seconds


@pytest.mark.skipif(sys.platform != "win32", reason="a window of Windows")
@pytest.mark.timeout(120)
def test_a_real_screen(studio, home):  # noqa: F811
    """The whole screen shows the film, at the moment of the sound. Closing the window switches the output off."""
    import ctypes
    from PIL import ImageGrab
    from clara_playout.screens import screens
    film(home / "clip.mov", 15)
    e = studio()
    e.set_video(True)
    clip, = add(e, home / "clip.mov")
    screen = next(s for s in screens() if s["main"])
    assert screen["width"] > 100 and e.screens()[0]["name"].startswith("Display ")
    id = e.save_output(name="Screen", kind="video", screen=screen["id"])
    out = e.outputs[id]
    wait(lambda: out.state == "running", 30)
    e.add([clip])
    warm(e)
    e.play()
    began = wait(lambda: e.items[0].get("started")) / RATE
    seen, spots = [], [(0.5, 0.5), (0.02, 0.5), (0.98, 0.5)]
    while e.clock.now() < began + 9:
        at = e.clock.now()
        picture = ImageGrab.grab().convert("L")
        seen.append(((at + e.clock.now()) / 2 - began, min(picture.getpixel((int(picture.width * x), int(picture.height * y))) for x, y in spots)))
    assert out.state == "running", out.error
    flashes = [t for t in rises(seen, 200) if t > 0.5]
    slow = float(np.max(np.diff([t for t, _ in seen])))
    print("a picture of the screen takes", round(slow, 3), "flashes", [round(f, 3) for f in flashes])
    assert len(flashes) >= 4 and all(abs(f - round(f)) < 0.12 + slow for f in flashes), (flashes, slow)
    window = ctypes.windll.user32.FindWindowW("ClaraStudioPicture", None)
    assert window
    ctypes.windll.user32.PostMessageW(window, 0x10, 0, 0)
    wait(lambda: out.state == "stopped" and not out.spec["on"], 15)
    wait(lambda: not ctypes.windll.user32.FindWindowW("ClaraStudioPicture", None), 10)


@pytest.mark.timeout(90)
def test_a_video_that_belongs_to_a_sound(studio, home):  # noqa: F811
    film(home / "toth.mov", seconds=3)
    write_wav(home / "jingle.wav", beep(3, 440))
    write_wav(home / "song.wav", beep(10, 440))
    e = studio()
    e.set_video(True)
    seen = []
    e.on_test_picture = lambda _output, at, light: seen.append((at, light))
    clip, song = add(e, home / "toth.mov", home / "song.wav")
    jingle, = add(e, home / "jingle.wav", kind="jingle")
    with pytest.raises(Problem, match="Choose a video"):
        e.update_media(jingle, clip=song)
    e.update_media(jingle, clip=clip)
    assert clip in e.never()        # a template never plays it on its own
    id = e.save_output(name="Screen", kind="video", screen="test", still=jpeg(120))
    wait(lambda: e.outputs[id].state == "running")
    e.add([song, jingle, song])
    warm(e)
    begin = e.clock.now() + 3
    e.set_start(e.items[1]["id"], hard=begin)
    e.play()
    wait(lambda: e.clock.now() > begin + 5, 30)
    light = [t + e.clock.offset - begin for t in rises(seen, 225)]
    assert len(light) == 3 and max(abs(t - n) for n, t in enumerate(light)) < 0.04, light       # with the jingle, to the picture
    assert e.state()["items"][0]["title"] == "song" and 100 < seen[-1][1] < 140         # a song without a video: the picture for music
    # On a song it can go round and round, or only once.
    e.update_media(song, clip=clip, clip_loop=True)
    e.clear()
    e.add([song])
    warm(e)
    e.play()
    start = wait(lambda: e.items[-1].get("started")) / RATE
    wait(lambda: e.clock.now() > start + 8, 20)
    light = [t + e.clock.offset - start for t in rises(seen, 225) if t + e.clock.offset > start - 0.1]
    assert len(light) >= 8 and max(abs(t - n) for n, t in enumerate(light[:8])) < 0.15, light
    e.update_media(song, clip_loop=False)
    wait(lambda: 100 < seen[-1][1] < 140, 5)
    e.remove_media(clip)
    assert e.library.get(song)["clip"] == ""
