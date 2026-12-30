"""The other Clara programs on this computer: they use the sources of this one, and are a source themselves."""
import threading
import time

import numpy as np
import pytest

from clara_studio import link
from clara_studio.engine import Problem
from clara_studio.gst import Gst
from clara_studio.local import flat
from test_broadcast import engine, pixel, state_of, wait_for  # noqa: F401


class Taker:
    """What Clara Studio does with a source."""
    def __init__(self, source, **want):
        self.pictures, self.sounds, self.error = [], [], None
        self.line = link.call({"want": "feed", "source": source, **want})
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        try:
            while found := self.line.read():
                kind, at, size, data = found
                if kind == link.PICTURE:
                    self.pictures.append((at, size, data, time.monotonic()))
                elif kind == link.SOUND:
                    self.sounds.append((at, data))
                else:
                    self.error = link.json.loads(data)["error"]
        except (OSError, ValueError):
            pass


def names():
    try:
        return {s["name"]: s for s in link.sources()}
    except OSError:
        return {}


def test_every_source_for_another_program(engine, monkeypatch):  # noqa: F811
    opened = []

    def source(device_id, *_):
        opened.append(device_id)
        e = Gst.ElementFactory.make("videotestsrc")
        e.set_property("is-live", True)
        e.set_property("pattern", 3)    # white
        return e, None
    monkeypatch.setattr(engine.devices, "refresh", lambda: [{"id": "camera:1", "kind": "camera", "name": "Webcam", "device": "1"}])
    monkeypatch.setattr(engine.devices, "source", source)
    engine.scan()
    bars = engine.add_input("test", "Bars")
    assert wait_for(lambda: state_of(engine, "inputs", bars)["state"] == "running")
    assert wait_for(names)
    found = names()
    assert found["Webcam"]["kind"] == "camera" and not found["Webcam"]["sound"] and found["Bars"]["sound"] and "The programme" in found and not opened
    # A camera that nobody used yet opens once, also for two programs, and closes when both are gone.
    one, two = Taker("camera:1"), Taker("camera:1")
    assert wait_for(lambda: len(one.pictures) > 10 and len(two.pictures) > 10) and opened == ["camera:1"]
    at, size, data, came = one.pictures[-1]
    assert size == (1280, 720) and len(data) == 1280 * 720 * 3 // 2 and data[1000] > 225 and abs(came - at) < 0.3
    assert abs(np.median(np.diff([p[0] for p in one.pictures[3:]])) - 0.04) < 0.005 and not one.sounds
    # The camera becomes an input here: that one is used from then on, and the others hardly notice.
    own = engine.add_input("camera", "Front", device_id="camera:1")
    count = len(one.pictures)
    assert wait_for(lambda: len(one.pictures) > count + 20 and engine.sources[own].taps) and len(opened) == 2
    one.line.close(), two.line.close()
    assert wait_for(lambda: not engine.sources[own].taps and not engine.sharing.feeds, 5)
    # Sound of an input, and the programme with what is live.
    sound = Taker(names()["Bars"]["id"], video=False)
    assert wait_for(lambda: len(sound.sounds) > 20) and not sound.pictures and np.abs(np.frombuffer(sound.sounds[-1][1], "<f4")).max() > 0.05
    engine.take(own)
    whole = Taker("program")
    assert wait_for(lambda: whole.pictures and whole.pictures[-1][2][360 * 1280 + 640] > 225 and whole.sounds), (whole.error, len(whole.pictures), len(whole.sounds), whole.pictures and whole.pictures[-1][2][360 * 1280 + 640], engine.state()["inputs"])
    assert abs(whole.pictures[-1][0] - whole.sounds[-1][0]) < 0.3
    nothing = Taker("ndi:nobody")
    assert wait_for(lambda: nothing.error == "This source is not there")
    for t in (sound, whole, nothing):
        t.line.close()


def test_what_is_see_through_becomes_black():
    y, half = np.full((4, 4), 235, np.uint8), np.full((2, 2), 200, np.uint8)
    alpha = np.full((4, 4), 255, np.uint8)
    solid = y.tobytes() + half.tobytes() * 2
    assert flat(solid + alpha.tobytes(), 4, 4) == solid
    alpha[:, :2] = 0
    out = np.frombuffer(flat(solid + alpha.tobytes(), 4, 4), np.uint8)
    assert list(out[:4]) == [16, 16, 235, 235] and list(out[16:18]) == [128, 200]


def give(stop, wanted):
    try:
        _give(stop, wanted)
    except OSError:
        pass        # the studio stopped


def _give(stop, wanted, id="grk:tv", late=0.1):
    """Clara Studio with a flash and a beep at the start of every second of the clock."""
    line = link.call({"give": "programme", "id": id, "name": "Clara Studio"})

    def told():
        try:
            while what := line.told():
                wanted.append(what["wanted"])
        except (OSError, ValueError):
            pass
    threading.Thread(target=told, daemon=True).start()
    n = int((time.monotonic() + late) * 50)
    beep = 0.5 * np.sin(2 * np.pi * 1000 * np.arange(960) / 48000)
    while not stop.is_set():
        at = n / 50
        time.sleep(max(0.0, at - late - time.monotonic()))
        light = n % 50 < 10
        if wanted and wanted[-1]:
            line.send(link.PICTURE, bytes([235 if light else 16]) * (640 * 360) + b"\x80" * (640 * 180), at, (640, 360))
            line.send(link.SOUND, np.repeat((beep * light)[:, None], 2, 1).astype("<f4").tobytes(), at)
        if n % 25 == 0:
            line.tell({})
        n += 1
    line.close()


def test_the_picture_of_clara_studio_is_a_source(engine):  # noqa: F811
    stop, wanted = threading.Event(), []
    assert wait_for(names)
    threading.Thread(target=give, args=(stop, wanted), daemon=True).start()
    assert wait_for(lambda: engine.local.devices())
    device = engine.local.devices()[0]
    assert device == {"id": "clara:grk:tv", "kind": "clara", "name": "Clara Studio", "device": "grk:tv"} and device in engine.state()["devices"]
    assert not any(s["kind"] == "clara" for s in link.sources()) or names()["Clara Studio"]["sound"]
    time.sleep(0.5)
    assert not any(wanted)        # nobody looks: nothing is sent
    got = engine.add_input("clara", "Radio", device=device["device"])
    with pytest.raises(Problem):
        engine.add_input("clara", "Again", device=device["device"])
    assert wait_for(lambda: state_of(engine, "inputs", got)["state"] == "running" and engine.sources[got].picture) and wanted[-1]
    seen = Taker("clara:grk:tv")
    assert wait_for(lambda: len(seen.pictures) > 80, 10)
    light = [a[0] for b, a in zip(seen.pictures, seen.pictures[1:]) if b[2][200000] < 100 < a[2][200000]]
    level = [(at, np.abs(np.frombuffer(d, "<f4")).max()) for at, d in seen.sounds]
    loud = [t for (_, b), (t, a) in zip(level, level[1:]) if b < 0.1 < a]
    assert len(light) > 1 and all(min(abs(x - round(x)) for x in [t]) < 0.05 for t in light + loud), (light, loud)
    engine.take(got)
    assert wait_for(lambda: sum(pixel(engine, 0.5, 0.5)) > 600)
    # The programme with Clara Studio in it does not go back to Clara Studio.
    back = Taker("program", who="grk")
    assert wait_for(lambda: "go round" in (back.error or "")) and not back.pictures
    # Clara Studio closes: the broadcast goes on, and the input comes back together with it.
    stop.set()
    assert wait_for(lambda: state_of(engine, "inputs", got)["state"] != "running", 5) and not engine.local.devices()
    again = threading.Event()
    threading.Thread(target=give, args=(again, wanted), daemon=True).start()
    assert wait_for(lambda: state_of(engine, "inputs", got)["state"] == "running" and engine.sources[got].picture, 12)
    again.set()
    seen.line.close(), back.line.close()
