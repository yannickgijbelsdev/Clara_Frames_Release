import numpy as np
import pytest

from clara_playout import plan as P
from clara_playout.clock import RATE
from clara_playout.render import Head, render

T0 = 1_800_000_000
S = lambda seconds: round((T0 + seconds) * RATE)     # noqa: E731


def item(id, seconds=200.0, kind="song", **more):
    return {"id": id, "media": id, "kind": kind, "cue_in": 0.0, "cue_out": seconds, "next": seconds - 3, "intro": 0, "linked": True, **more}


def on(id, at=0.0, **more):
    return item(id, started=S(at), **more)


def times(plan):
    return {v.key: ((v.start - S(0)) / RATE, (v.end - S(0)) / RATE) for v in plan.voices}


def test_items_run_on_into_each_other():
    plan = P.make([on("a"), item("b"), item("c")], S(50))
    assert times(plan) == {"a": (0, 200), "b": (197, 397), "c": (394, 594)}


def test_without_an_arrow_it_stops_and_waits():
    plan = P.make([on("a"), item("b", linked=False), item("c"), item("d")], S(50))
    assert list(times(plan)) == ["a", "b"]
    assert not plan.rows["c"]["sure"] and not plan.rows["d"]["sure"]
    assert plan.rows["c"]["at"] == T0 + 397     # the playlist still shows when it could start
    assert plan.ends == S(397)


def test_modes():
    items = [on("a"), item("b"), item("c", hard=T0 + 300)]
    assert set(times(P.make(items, S(5), "assist"))) == {"a", "c"}
    assert set(times(P.make(items, S(5), "manual"))) == {"a"}


def test_hard_start_is_exact_and_the_song_before_fades():
    plan = P.make([on("a"), item("b"), item("c", hard=T0 + 300)], S(5))
    b, c = (next(v for v in plan.voices if v.key == k) for k in "bc")
    assert c.start == S(300) and b.end == S(300)
    assert S(300) in plan.joins     # a stream that lost its lead gets it back here at the latest
    assert b.gain(S(297), 1) == 1 and b.gain(S(300) - 1, 1) < 0.001
    assert plan.rows["b"]["short"] == 97 and plan.rows["b"]["note"] == "short" and plan.rows["c"]["hard"]


def test_the_song_before_does_not_come_back_after_a_hard_start():
    before = P.make([on("a"), item("b", hard=T0 + 100)], S(99.9))
    after = P.make([on("a"), on("b", 100, hard=T0 + 100)], S(99.97))
    assert after.voices == before.voices and times(after)["a"] == (0, 100)
    # Later than planned by hand: the hard start does not count any more.
    assert times(P.make([on("a"), on("b", 120, hard=T0 + 100)], S(121)))["a"] == (0, 200)


def test_hard_start_can_cut():
    plan = P.make([on("a"), item("b", hard=T0 + 100, over="cut")], S(5))
    a = plan.voices[0]
    assert a.end == S(100) and np.all(np.asarray(a.gain(S(99), RATE // 2)) == 1)


def test_hard_start_also_without_an_arrow_or_without_anything():
    assert times(P.make([on("a", linked=False), item("b", hard=T0 + 500)], S(5)))["b"][0] == 500
    assert times(P.make([item("b", hard=T0 + 500)], S(5)))["b"][0] == 500


def test_a_song_of_a_few_seconds_is_skipped_and_the_gap_is_filled():
    fills = {"music": [("bed", 0.0, 30.0, 0.0)]}
    plan = P.make([on("a"), item("b"), item("c", hard=T0 + 203)], S(5), fills=fills)
    assert plan.rows["b"]["note"] == "skipped"
    found = times(plan)
    assert "b" not in found and found["fill-c"] == (197, 203) and found["c"][0] == 203


def test_a_long_gap_repeats_the_filler_and_no_gap_after_a_stop():
    fills = {"music": [("bed", 0.0, 30.0, 0.0)]}
    plan = P.make([on("a"), item("b", hard=T0 + 300)], S(5), fills=fills)
    fill = next(v for v in plan.voices if v.role == "fill")
    assert fill.loop == 30 * RATE and fill.end == S(300)
    plan = P.make([on("a", linked=False), item("b", hard=T0 + 300)], S(5), fills=fills)
    assert not [v for v in plan.voices if v.role == "fill"]


def test_a_countdown_ends_exactly():
    plan = P.make([on("a"), item("count", 60.0, "video", ends=T0 + 160, next=60.0), item("b")], S(5))
    found = times(plan)
    assert found["count"] == (100, 160) and found["b"][0] == 160 and found["a"][1] == 100


def test_a_hard_start_in_the_past_is_an_ordinary_item():
    plan = P.make([on("a", 100), item("b", hard=T0 + 50)], S(110))
    assert plan.rows["b"]["note"] == "missed" and times(plan)["b"][0] == 297


def test_two_hard_starts():
    plan = P.make([on("a"), item("b", hard=T0 + 60), item("c", hard=T0 + 120), item("d", hard=T0 + 90)], S(5))
    found = times(plan)
    assert found["b"] == (60, 120) and found["c"][0] == 120 and plan.rows["d"]["note"] == "missed"


def test_nothing_changes_the_volume_by_itself():
    plan = P.make([on("a"), item("v", 10.0, "voice", next=9.5), item("b", intro=6.0), item("c", mix={"overlap": 8.0, "fade": "line", "duck": -14})], S(5))
    found = times(plan)
    assert found["v"][0] == 197 and found["b"][0] == pytest.approx(207 - 5.7)      # the voice still ends where the singing starts
    assert found["c"][0] == pytest.approx(found["b"][1] - 8)
    assert all({g for _, g in v.env} == {1.0} for v in plan.voices)


def test_an_own_mix_can_lie_over_an_outro_and_an_intro():
    plan = P.make([on("a"), item("id", 11.0, "jingle", mix={"overlap": 9.0}), item("b", mix={"overlap": 5.0})], S(5))
    found = times(plan)
    assert found["id"] == (191, 202) and found["b"][0] == 197 and found["a"][1] == 200     # a sounds to its own end
    assert all({g for _, g in v.env} == {1.0} for v in plan.voices)


def test_somebody_bends_the_volume():
    bent = P.bends([[196, 0.0], [190, 1], [5, 1.7]], 200)
    assert bent == [[5, 1.0], [190, 1.0], [196, 0.0]]
    plan = P.make([{**on("a"), "bend": bent}, item("b", mix={"overlap": 8.0})], S(5))
    a = plan.voices[0]
    assert [round(float(np.ravel(a.gain(S(t), 1))[0]), 2) for t in (100, 193, 199)] == [1, 0.5, 0] and times(plan)["b"][0] == 192
    later = P.make([{**item("a", bend=bent, offset=100.0), "started": S(0)}], S(5)).voices[0]      # it was paused halfway
    assert float(np.ravel(later.gain(S(93), 1))[0]) == pytest.approx(0.5, abs=0.01)
    assert P.bends([[3, 1], [3, 0]], 10) == [[3, 1], [3.01, 0]]


def test_emergency_music_goes_on_until_a_hard_start():
    bed = item("e", 30.0, "emergency", started=S(0), linked=False)
    plan = P.make([bed, item("a"), item("b", hard=T0 + 500)], S(90))
    assert plan.voices[0].loop == 30 * RATE and times(plan)["e"][1] == 500 and not plan.rows["a"]["sure"]
    assert P.make([bed, item("a")], S(90)).voices[0].end > S(3600)


def test_the_same_playlist_gives_the_same_plan():
    items = [on("a"), item("b"), item("j", 5.0, "jingle", next=4.5), item("c", hard=T0 + 700)]
    one, two = P.make(items, S(5)), P.make(items, S(120))
    assert one.voices == two.voices


# -- sound
def tone(seconds, level=0.5):
    return np.full((round(seconds * RATE), 2), round(level * 32768), dtype=np.int16)


def run(head, plan, start, seconds, target, size=480):
    out = [head.block(start + i * size, size, plan, target) for i in range(round(seconds * RATE) // size)]
    return np.concatenate(out, axis=1)[0]


def test_first_sample_is_exact():
    sound = {"a": np.zeros((RATE * 100, 2), np.int16), "b": tone(10)}
    plan = P.make([on("a", 0, seconds=100.0), item("b", 10.0, hard=T0 + 50, over="cut")], S(5))
    first = S(49) + 123
    out = render(plan.voices, first, 2 * RATE, sound.get)[0]
    assert np.flatnonzero(out)[0] == S(50) - first
    # An output that is 0.4 seconds late to its listeners sends it 0.4 seconds early.
    out = run(Head(sound.get), plan, S(49), 1.0, round(0.4 * RATE))
    assert np.flatnonzero(out)[0] == round(0.6 * RATE)


def test_loops():
    ramp = np.repeat(np.arange(1000, dtype=np.int16)[:, None], 2, axis=1)
    voice = P.Voice("x", "x", 0, 5000, 100, ((0, 1.0),), 300)
    out = np.round(render([voice], 0, 1000, {"x": ramp}.get)[0] * 32768)
    assert list(out[[0, 299, 300, 650]]) == [100, 399, 100, 150]


def test_a_stream_gives_up_its_lead_and_catches_up():
    sound = {"a": tone(200, 0.2), "b": tone(30, 0.4), "c": tone(200, 0.6)}
    lead = 9 * RATE
    head = Head(sound.get)
    plan = P.make([on("a")], S(5))
    run(head, plan, S(5), 1, lead)
    # Somebody starts b by hand at second 6. The stream already sent the programme up to second 15.
    items = [on("a", 0, cut={"at": S(6), "fade": 0.05}), on("b", 6, seconds=30.0, next=30.0), item("c", hard=None)]
    now = P.make(items, S(6), action=(1, S(6)))
    out = run(head, now, S(6), 1, lead)
    assert head.lead == 0 and out[RATE // 2] == pytest.approx(0.4, abs=0.01)
    other = Head(sound.get)
    run(other, now, S(6), 1, 0)
    other.hurry = True          # somebody does not want to wait for c
    assert run(other, now, S(7), 2, lead)[-1] == pytest.approx(0.4, abs=0.01) and other.lead == lead and not other.hurry
    out = run(head, now, S(7), 25, lead)
    # c starts for listeners at second 36, so it leaves at second 27.
    assert head.lead == lead
    at = 20 * RATE
    assert out[at - 1] < 0.45 < out[at] and out[-1] == pytest.approx(0.6, abs=0.01)


def test_a_change_does_not_click():
    sound = {"a": tone(200, 0.5), "b": tone(200, -0.5)}
    head = Head(sound.get)
    run(head, P.make([on("a")], S(5)), S(5), 0.1, 0)
    out = run(head, P.make([on("b")], S(5)), S(5.1), 0.1, 0)
    assert np.abs(np.diff(out)).max() < 0.01


def test_louder_while_it_plays_does_not_click():
    sound = {"a": tone(200, 0.2)}
    head = Head(sound.get)
    run(head, P.make([on("a")], S(5)), S(5), 0.1, 0)
    out = run(head, P.make([on("a", gain=12)], S(5)), S(5.1), 0.1, 0)
    assert np.abs(np.diff(out)).max() < 0.01 and abs(out[-1] - 0.8) < 0.01


def test_a_join_between_blocks_is_exact():
    sound = {"a": np.zeros((RATE * 200, 2), np.int16), "b": tone(100)}
    plan = P.make([on("a", 0.0001, next=100.0), item("b")], S(5))
    start = plan.joins[0]
    head = Head(sound.get, 0)
    run(head, P.Plan(plan.voices, joins=()), S(80), 0.1, 0)
    out = run(head, plan, S(80.1), 25, 5 * RATE)
    assert np.flatnonzero(out)[0] == start - 5 * RATE - S(80.1)


def test_the_news_waits_for_the_commercials_and_the_show_for_the_news():
    ads = [item("a", seconds=40, ad="x"), item("b", seconds=30, ad="x")]
    ads[0]["started"] = S(0)
    bulletin = item("news", seconds=60, news="n", hard=T0 + 60)
    show = item("show", seconds=100, show="s", hard=T0 + 60)
    rows = P.make([*ads, bulletin, show], S(1), "auto").rows
    assert (rows["news"]["note"], rows["show"]["note"]) == ("after ads", "after news")
    assert rows["news"]["at"] == rows["b"]["end"] - 3 and rows["show"]["at"] == rows["news"]["end"] - 3
    rows = P.make([on("song"), bulletin, show], S(1), "auto").rows
    assert rows["news"]["at"] == T0 + 60 and rows["show"]["note"] == "after news"
