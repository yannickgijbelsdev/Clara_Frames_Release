"""Overlays wait while somebody speaks."""
from test_broadcast import engine, state_of, wait_for  # noqa: F401
from test_frames import frames  # noqa: F401


def test_the_studio_hears_a_voice(engine, frames):  # noqa: F811
    assert engine.state()["talk"]["mics"] == [] and engine.talking is None
    a, b = engine.add_input("test", "A"), engine.add_input("test", "B")  # test inputs beep all the time
    assert engine.state()["talk"]["mics"] == []  # a camera is no microphone until somebody says so
    engine.set_auto_cut(links={a: a})
    assert engine.state()["talk"]["mics"] == [a]  # the microphones of the automatic cuts are known
    engine.connect_frames(f"http://127.0.0.1:{frames.server_port}", "cfst_key", "account")
    engine.set_talk(mics=[b, "gone"], quiet=1)
    assert engine.state()["talk"]["mics"] == [b]
    assert wait_for(lambda: engine.talking, 10)
    assert wait_for(lambda: frames.news and frames.news[-1][1]["talking"] is True, 2)
    engine.set_talk(threshold=-10)  # the beep is softer than this
    assert wait_for(lambda: engine.talking is False, 4)
    assert wait_for(lambda: frames.news[-1][1]["talking"] is False, 2)
    engine.set_talk(threshold=-40)
    assert wait_for(lambda: engine.talking, 2)
    engine.update_input(b, muted=True)
    assert wait_for(lambda: engine.talking is None, 2)
    engine.update_input(b, muted=False)
    assert wait_for(lambda: engine.talking, 2)
    engine.set_talk(on=False)
    assert wait_for(lambda: engine.talking is None, 2)
    engine.remove_input(b)
    assert engine.state()["talk"]["mics"] == []


def test_a_breath_does_not_let_the_overlays_start(engine):  # noqa: F811
    class Mic:
        kind, spec, level = "audio", {"muted": False}, []
    engine._mixing.set()  # only the steps below
    engine.sources, engine.conf["talk"]["mics"] = {"m": Mic}, ["m"]

    def hear(now, *level):
        Mic.level = list(level)
        engine._listen_step(now)
        return engine.talking
    assert hear(100) is False
    assert hear(101, -70, -20) is True  # at once
    assert hear(103.5, -70, -70) is True and hear(104.1, -70, -70) is False
    engine.sources = {}
    assert hear(110) is None
    engine.vmix_levels = {"vmix mic": -20}  # the sound in vMix counts too, once it is chosen
    assert hear(111) is None
    engine.set_talk(mics=["vmix mic", "gone"])
    assert hear(112) is True


def test_overlays_wait_after_a_cut_by_hand(engine, frames):  # noqa: F811
    a, b = engine.add_input("test", "A"), engine.add_input("test", "B")
    engine.connect_frames(f"http://127.0.0.1:{frames.server_port}", "cfst_key", "account")
    assert engine.state()["talk"]["after_cut"] == 300 and not engine.hands_on
    engine._cut(a, False)  # the Studio itself
    assert not engine.hands_on
    engine.take(b)
    assert engine.hands_on and wait_for(lambda: frames.news and frames.news[-1][1]["hands_on"], 3)
    engine.set_talk(after_cut=1)
    assert wait_for(lambda: not engine.hands_on, 2) and wait_for(lambda: not frames.news[-1][1]["hands_on"], 2)
    engine.take(a)
    assert engine.hands_on
    engine.set_talk(after_cut=0)
    assert not engine.hands_on
