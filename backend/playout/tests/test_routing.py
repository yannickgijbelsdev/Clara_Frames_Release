import time

import numpy as np
import pytest

from clara_playout import devices, routing
from clara_playout.clock import RATE
from clara_playout.config import Problem
from test_engine import beep, files, home, item, studio, warm  # noqa: F401
from tools import wait

BUS = "a bus"


def heard(output, seconds=0.5):
    """What an output sends out now, before its sound processing."""
    parts, process = [], output.processor.process
    output.processor.process = lambda block: (parts.append(block.copy()), process(block))[1]
    time.sleep(seconds + 0.2)
    output.processor.process = process
    return np.concatenate(parts, axis=1)[0]


def tone(sound, hz):
    t = np.arange(len(sound)) / RATE
    return 2 * abs(np.exp(-2j * np.pi * hz * t) @ sound) / len(sound)


@pytest.fixture
def e(studio, home):  # noqa: F811
    e = studio()
    e.ids = files(e, home, [("song", "song", 60)])
    e.add([e.ids["song"]])
    warm(e)
    e.play()
    return e


def test_a_virtual_output_in_between_and_nothing_goes_round(e):
    second = e.save_output(name="Second", kind="soundcard", device="test")
    wait(lambda: e.outputs[second].state == "running")
    a, b = e.save_bus("Studio"), e.save_bus("Both")
    e.set_link("playlist", a, level=-6)
    e.set_link(a, b, level=-6)
    e.set_link(b, second)
    e.set_link("playlist", second, on=False)
    assert e.routing.routes[second] == pytest.approx({"carts": 1, "playlist": 10 ** (-12 / 20)})
    time.sleep(0.4)
    loud, soft = np.abs(heard(e.outputs["main"])).max(), np.abs(heard(e.outputs[second])).max()
    assert soft / loud == pytest.approx(0.25, abs=0.01)
    for source, target in ((b, a), (a, a)):
        with pytest.raises(Problem, match="round|itself"):
            e.set_link(source, target)
    e.remove_bus(b)
    assert e.routing.routes[second] == {"carts": 1} and b not in e.state()["routing"]["links"]
    assert e.main.spec["id"] == "main"      # the watchdog and the buttons follow an output with the playlist


def test_an_input_only_opens_for_a_live_item(e):
    mic = e.save_input(name="Studio microphone", device="test", when="live")
    e.set_link(mic, "main", level=0)
    wait(lambda: e.routing.inputs[mic].state == "running")
    assert e.outputs["main"].target == 0
    time.sleep(0.5)
    assert tone(heard(e.outputs["main"]), 700) < 0.001
    e.add_live()
    e.play(item(e, "Live from the studio")["id"])
    wait(lambda: e.state()["routing"]["inputs"][0]["open"])
    time.sleep(3)       # the song fades out
    wait(lambda: tone(heard(e.outputs["main"], 1), 700) == pytest.approx(0.2, abs=0.01))     # a busy computer can miss a piece of the input
    sound = heard(e.outputs["main"], 1)
    assert np.abs(np.diff(sound)).max() < 0.022     # no clicks: a tone of 700 Hz never moves faster
    assert e.meters()[mic]["in"] == pytest.approx(-14, abs=0.5)
    e.save_input(id=mic, on=False)
    time.sleep(0.4)
    assert np.abs(heard(e.outputs["main"])).max() < 0.001
    e.remove_input(mic)
    assert "in" not in e.routing.routes["main"] and mic not in e.routing.routes["main"]


def test_a_sound_card_with_another_crystal_stays_in_time():
    i = routing.Input({"name": "x", "device": "test"})
    count, real, n = 480, RATE * 1.0003, 0      # 0.03% too fast
    for k in range(30000):                      # five minutes
        t = (n + np.arange(count)) / real
        i._take(round(n / real * 1e9), np.repeat(np.sin(2 * np.pi * 200 * t)[:, None], 2, axis=1).astype(np.float32))
        n += count
    end = i._end
    assert abs(end - n / real * RATE) < RATE / 500
    sound = i.read(end - RATE, RATE)[0]
    assert np.abs(np.diff(sound)).max() < 0.03 and np.abs(sound).max() > 0.9


def test_a_missing_piece_is_silent():
    i, one = routing.Input({"name": "x", "device": "test"}), np.ones((RATE, 2), np.float32)
    for second in [*range(12), 13]:
        i._take(second * 10**9, one)
    assert (i.read(12 * RATE, RATE) == 0).all() and (i.read(11 * RATE, RATE) == 1).all() and (i.read(13 * RATE, RATE) == 1).all()


def test_which_network_a_card_belongs_to():
    names = {"Axia Wave01 (Axia IP-Audio Driver)": "axia", "R3LAY WDM Driver 1": "lawo", "DHD XC IP Driver": "dhd", "Dante Virtual Soundcard": "dante", "Speakers (Realtek)": ""}
    assert {n: devices.make_of(n) for n in names} == names
    with pytest.raises(RuntimeError, match="not on this computer"):
        devices.element("asio:Axia IP Driver#2")


def test_the_tone_never_goes_on_air(e):
    with pytest.raises(Problem, match="on air"):
        e.test_card("test")


@pytest.mark.skipif(__import__("sys").platform != "win32", reason="ASIO only exists on Windows")
def test_asio_is_there():
    from clara_studio.gst import Gst
    for name, channels in (("asiosink", "output-channels"), ("asiosrc", "input-channels")):
        made = Gst.ElementFactory.make(name, None)
        assert made and all(made.find_property(p) for p in ("device-clsid", channels, "occupy-all-channels"))
