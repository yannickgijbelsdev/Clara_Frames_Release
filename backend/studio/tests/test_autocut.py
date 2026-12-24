"""Automatic cuts: the camera follows who is speaking."""
import pytest

from clara_studio.autocut import Director
from clara_studio.engine import Problem
from test_broadcast import engine, state_of, wait_for  # noqa: F401

LINKS = {"mic a": "cam a", "mic b": "cam b"}
QUIET, TALK = -70, -15


class Talk:
    """Plays a conversation in steps of a tenth of a second and gives the choices after each part."""
    def __init__(self, wide="", live="cam a"):
        self.director, self.now, self.wide, self.live = Director(), 100.0, wide, live

    def __call__(self, seconds, a=QUIET, b=QUIET):
        chosen = []
        for _ in range(round(seconds * 10)):
            self.now += 0.1
            target = self.director.look(self.now, {"mic a": a, "mic b": b}, LINKS, self.wide, self.live, -40)
            if target and target != self.live:
                self.live = target
                chosen.append(target)
        return chosen


def test_the_camera_follows_the_speaker():
    talk = Talk()
    assert talk(3, a=TALK) == []
    assert talk(3, b=TALK) == ["cam b"]
    assert talk(3, a=TALK) == ["cam a"]


def test_a_cough_or_a_pause_changes_nothing():
    talk = Talk()
    talk(3, a=TALK)
    assert talk(0.3, a=TALK, b=TALK) == []
    assert talk(0.3, b=TALK) == []
    assert talk(0.6) == [] and talk(2, a=TALK) == []


def test_sound_of_someone_else_in_a_microphone_does_not_count():
    talk = Talk()
    assert talk(5, a=TALK, b=TALK - 15) == []
    assert talk.director.speaking == ["mic a"]


def test_everybody_at_once_or_nobody_gives_the_wide_shot():
    talk = Talk(wide="cam wide")
    talk(2, a=TALK)
    assert talk(1, a=TALK, b=TALK) == []
    assert talk(2, a=TALK, b=TALK - 3) == ["cam wide"]
    assert talk(3, b=TALK) == ["cam b"]
    assert talk(4) == []
    assert talk(4) == ["cam wide"]


def test_without_a_wide_shot_the_picture_stays():
    talk = Talk()
    assert talk(5, a=TALK, b=TALK) == [] and talk(20) == []


def test_automatic_cuts_in_the_studio(engine):  # noqa: F811
    a, b = engine.add_input("test", "A"), engine.add_input("test", "B")
    with pytest.raises(Problem):
        engine.set_auto_cut(on=True)
    engine.set_auto_cut(links={a: a, b: b, "gone": a, a + "x": b}, min_shot=1)
    assert engine.state()["auto_cut"]["links"] == {a: a, b: b}
    assert wait_for(lambda: all(state_of(engine, "inputs", i)["state"] == "running" for i in (a, b)))
    engine.take(a)
    engine.update_input(a, muted=True)  # a muted microphone has nothing to say
    engine.set_auto_cut(on=True)
    assert wait_for(lambda: engine.live == b, 5)
    engine.update_input(a, muted=False)
    engine.update_input(b, muted=True)
    assert wait_for(lambda: engine.live == a, 5)
    assert engine.state()["auto_cut"]["speaking"] == [a]

    engine.take(b)  # somebody takes over
    assert engine.state()["auto_cut"]["on"] and engine.hands_on
    assert not wait_for(lambda: engine.live != b, 2)
    engine.set_talk(after_cut=3)  # and nobody cuts for that long
    assert wait_for(lambda: engine.live == a, 4) and not engine.hands_on

    engine.fade_to_black()
    engine.end_pause()
    assert not wait_for(lambda: engine.live, 2)  # black stays black
    engine.take(b)
    engine.remove_input(a)
    assert engine.state()["auto_cut"]["links"] == {b: b}
