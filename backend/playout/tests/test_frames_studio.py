"""Together with Clara Frames Studio, the real one, as another program: its sources here, our programme there, and the radio that goes on when
it dies."""
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np
import pytest

from clara_playout.clock import RATE
from clara_playout.config import Problem
from clara_studio import link
from clara_studio.gst import Gst
from test_engine import files, home, item, studio, warm  # noqa: F401
from test_video import film, rises
from tools import wait

OTHER = """
import json, sys
sys.path.insert(0, sys.argv[1])
from pathlib import Path
from clara_studio.config import Store
from clara_studio.engine import Engine
e = Engine(Store(Path(sys.argv[2]) / "config.json"))
e.conf["format"] = "720p25"
e.start()
print(json.dumps("there"), flush=True)
for line in sys.stdin:
    cmd, args = json.loads(line)
    result = getattr(e, cmd)(**args)
    print(json.dumps(result if cmd != "state" else {k: result[k] for k in ("inputs", "devices")}), flush=True)
e.stop()
"""


class Other:
    """Clara Frames Studio with a white picture that beeps, and a grey one."""
    def __init__(self, folder):
        folder.mkdir(exist_ok=True)
        inputs = [{"id": i, "kind": "test", "name": n, "pattern": p, "volume": 1.0, "muted": False, "follow": True, "delay_ms": 0} for i, n, p in (("w", "White", "white"), ("r", "Red", "red"))]
        if not (folder / "config.json").exists():
            (folder / "config.json").write_text(json.dumps({"inputs": inputs, "format": "720p25"}))
        env = {k: v for k, v in os.environ.items() if not k.startswith("GST_PYTHONPATH")}
        self.process = subprocess.Popen([sys.executable, "-c", OTHER, str(Path(link.__file__).parent.parent), str(folder)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
        assert json.loads(self.process.stdout.readline()) == "there"

    def ask(self, cmd, **args):
        self.process.stdin.write(json.dumps([cmd, args]) + "\n")
        self.process.stdin.flush()
        return json.loads(self.process.stdout.readline())

    def kill(self):
        self.process.kill()
        self.process.wait(10)


@pytest.fixture
def other(tmp_path):
    made = []

    def make():
        made.append(Other(tmp_path / "frames-studio"))
        return made[-1]
    yield make
    for o in made:
        o.kill()


def watch(e):
    seen, heard = [], []

    def on_sound(_sink, buffer, _pad, _output):
        x = np.frombuffer(buffer.extract_dup(0, buffer.get_size()), "<f4")
        heard.append((buffer.pts / Gst.SECOND, float(np.abs(x).max())))
    e.on_test_sound = on_sound
    e.on_test_picture = lambda _output, at, light: seen.append((at, light))
    e.outputs["main"].stop()
    e.outputs["main"].start()
    return seen, heard


def source(e, name):
    return next((s for s in (e.state()["sources"] or {"rows": []})["rows"] if s["name"] == name), None)


def test_video_is_off_until_somebody_turns_it_on(studio):  # noqa: F811
    e = studio()
    assert not e.state()["video"] and e.state()["sources"] is None
    with pytest.raises(Problem, match="settings"):
        e.save_output(name="Screen", kind="video", screen="test")
    e.set_video(True)
    id = e.save_output(name="Screen", kind="video", screen="test")
    wait(lambda: e.outputs[id].state == "running", 30)
    child = e.outputs[id]._child.process
    e.set_video(False)
    assert [o["id"] for o in e.state()["outputs"]] == ["main"] and not e.state()["films"]
    wait(lambda: child.poll() is not None)
    e.set_video(True)       # as it was
    assert [o["name"] for o in e.state()["outputs"]] == ["Radio", "Screen"]


@pytest.mark.timeout(150)
def test_the_sources_of_clara_frames_studio(studio, home, other):  # noqa: F811
    e = studio()
    ids = files(e, home, [("one", "song", 40), ("two", "song", 40), ("help", "emergency", 5)])
    e.set_watchdog(silence=3)
    e.set_video(True)
    seen, heard = watch(e)
    id = e.save_output(name="Screen", kind="video", screen="test")
    wait(lambda: e.outputs[id].state == "running", 30)
    assert e.state()["sources"] == {"there": False, "rows": []}
    frames = other()
    white = wait(lambda: source(e, "White"))
    red = source(e, "Red")
    assert white["sound"] and white["picture"] and source(e, "The programme")
    e.add([ids["one"]])
    e.add_live(source=white)
    e.add([ids["two"]])
    warm(e)
    e.play()
    wait(lambda: item(e, "one")["state"] == "playing")
    time.sleep(1)
    assert seen[-1][1] < 20 and not item(e, "White")["trouble"]
    # The source: its picture, and its sound on the radio.
    e.play(item(e, "White")["id"])
    wait(lambda: seen[-1][1] > 225, 5)
    wait(lambda: item(e, "one") is None)
    time.sleep(1.5)
    assert 0.05 < heard[-1][1] < 0.15 and not e.emergency
    # It dies, in the middle of the source. No sound for some seconds: then the emergency music, like always.
    drops, screen = e.outputs["main"].drops, e.outputs[id]._child
    frames.kill()
    wait(lambda: seen[-1][1] < 20, 5)
    wait(lambda: e.emergency, 8)
    assert e.outputs["main"].drops == drops and e.outputs["main"].state == "running" and e.outputs[id]._child is screen
    wait(lambda: heard[-1][1] > 0.05)
    back = time.monotonic()
    e.back_to_playlist()
    wait(lambda: (item(e, "two") or {}).get("state") == "playing")
    # While it is gone the radio does not notice anything. And it is there again by itself.
    e.show(id, red)
    assert e.state()["outputs"][1]["shows"]["name"] == "Red" and not e.state()["sources"]["there"]
    frames = other()
    wait(lambda: 40 < seen[-1][1] < 100, 15)      # red
    e.show(id, None)
    wait(lambda: seen[-1][1] < 20, 5)
    e.save_output(id=id, idle=white)       # when there is only sound
    wait(lambda: seen[-1][1] > 225, 20)
    frames.kill()
    wait(lambda: seen[-1][1] < 20, 5)
    quiet = [round(t - back, 2) for t, v in heard if v < 0.01 and t > back]
    assert not quiet, (quiet, e.items[0]["started"] / RATE - e.clock.offset - back)
    assert e.outputs["main"].drops == drops and not e.emergency


@pytest.mark.timeout(150)
def test_clara_studio_is_a_source_there(studio, home, other):  # noqa: F811
    """Through both programs and back: a flash and a beep are still together, and at the time of the playlist."""
    film(home / "clip.mov", 15)
    e = studio()
    e.set_video(True)
    clip = e.library.add(home / "clip.mov", "clip.mov", "video")
    wait(lambda: e.library.busy() == 0)
    id = e.save_output(name="To the studio", kind="video", goes="frames", size="720", fps=50)
    wait(lambda: e.outputs[id].state == "running", 30)
    assert e.state()["outputs"][1]["taken"] is None
    frames = other()
    wait(lambda: e.outputs[id].taken is False)
    device = next(d for d in frames.ask("state")["devices"] if d["kind"] == "clara")
    assert device["name"] == "Clara Studio"
    assert not any(s["kind"] == "clara" for s in e.sources.rows)       # not its own picture
    frames.ask("add_input", kind="clara", name="Radio", device=device["device"])
    wait(lambda: e.outputs[id].taken)
    wait(lambda: frames.ask("state")["inputs"][-1]["state"] == "running")
    line, pictures, sounds = link.call({"want": "feed", "source": device["id"]}), [], []

    def read():
        try:
            while found := line.read():
                kind, at, size, data = found
                if kind == link.PICTURE:
                    pictures.append((at, data[size[0] * size[1] // 2 + size[0] // 2]))
                elif kind == link.SOUND:
                    sounds.append((at, float(np.abs(np.frombuffer(data, "<f4")).max())))
        except (OSError, ValueError):
            pass
    threading.Thread(target=read, daemon=True).start()
    e.add([clip])
    warm(e)
    e.play()
    zero = wait(lambda: e.items[0].get("started")) / RATE - e.clock.offset
    time.sleep(6)
    light = [t - zero for t in rises(pictures, 200) if t > zero + 0.5]
    loud = [t - zero for t in rises(sounds, 0.05) if t > zero + 0.5]
    line.close()
    assert len(light) > 3 and len(loud) > 3, (light, loud, len(pictures), len(sounds))
    assert all(abs(t - round(t)) < 0.06 for t in light), light       # it makes 25 pictures a second
    assert all(abs(t - round(t)) < 0.03 for t in loud), loud
    frames.kill()
    wait(lambda: e.outputs[id].taken is None, 8)
    assert e.outputs[id].state == "running" and e.outputs["main"].state == "running" and e.items[0]["id"]
