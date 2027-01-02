import json
import time

import numpy as np
import pytest

from clara_playout import config, engine as engines, plan as planning
from clara_playout.clock import RATE, Clock
from clara_playout.config import Problem
from clara_playout.library import Library
from tools import wait, write_wav


def beep(seconds, hz, level=0.2):
    t = np.arange(round(seconds * RATE)) / RATE
    return np.repeat((level * np.sin(2 * np.pi * hz * t))[:, None], 2, axis=1)


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path))
    return tmp_path


@pytest.fixture
def studio(home):
    made = []

    def make(**spec):
        clock = Clock(ask=lambda s: (_ for _ in ()).throw(OSError()))
        e = engines.Engine(Library(home), clock)
        e.conf["schedule"] = ""
        if not e.conf["outputs"]:
            e.conf["outputs"] = [{"id": "main", "name": "Radio", "kind": "soundcard", "device": "test", "lead": 0, "processing": {}, "on": True, **spec}]
        e.start()
        made.append(e)
        wait(lambda: all(o.state == "running" for o in e.outputs.values()))
        return e
    yield make
    for e in made:
        e.stop()


def files(e, home, kinds):
    ids = {}
    for n, (name, kind, seconds) in enumerate(kinds):
        f = home / f"{name}.wav"
        write_wav(f, beep(seconds, 300 + 100 * n))
        ids[name] = e.library.add(f, f.name, kind)
    wait(lambda: e.library.busy() == 0)
    return ids


def item(e, title):
    return next((i for i in e.state()["items"] if i["title"] == title), None)


def warm(e):
    e._warm()
    wait(lambda: all(e.library.ready(i["media"]) for i in e.items if i["media"]))


def test_plays_through_and_stops_without_an_arrow(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 2), ("two", "song", 2), ("three", "song", 2)])
    e.add([ids["one"], ids["two"], ids["three"]])
    e.link(item(e, "two")["id"], False)
    warm(e)
    wait(lambda: [i["letter"] for i in e.state()["items"]] == ["A", "B", "C"])
    e.play()
    assert item(e, "one")["state"] in ("playing", "waiting")
    wait(lambda: (item(e, "two") or {}).get("state") == "playing", 4)
    wait(lambda: item(e, "two") is None, 5)
    time.sleep(0.5)
    assert item(e, "three")["state"] == "waiting" and not item(e, "three")["sure"] and item(e, "three")["letter"] == "C"
    assert [h["title"] for h in e.library.history()] == ["two", "one"]
    with pytest.raises(Problem):
        e.pause(item(e, "three")["id"])


def test_hard_start_and_pause(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 20), ("two", "song", 20)])
    e.add([ids["one"], ids["two"]])
    warm(e)
    e.play()
    at = e.clock.now() + 1.5
    e.set_start(item(e, "two")["id"], hard=at)
    wait(lambda: item(e, "two")["state"] == "playing", 4)
    assert next(i for i in e.items if i["title"] == "two")["started"] == planning.samples(at)
    time.sleep(1)
    e.pause(item(e, "two")["id"])
    two = item(e, "two")
    assert two["state"] == "paused" and 0.8 < two["offset"] < 1.6
    e.play(two["id"])
    assert item(e, "two")["offset"] == two["offset"]
    with pytest.raises(Problem):
        e.set_start(two["id"], hard=at + 60)


def test_watchdog_plays_emergency_music_when_it_is_silent(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 30), ("two", "song", 20), ("bed", "emergency", 3)])
    e.set_watchdog(silence=2)
    e.add([ids["one"], ids["two"]])
    warm(e)
    e.play()
    time.sleep(0.5)
    assert not e.emergency
    e.library._sounds[ids["one"]] = np.zeros((30 * RATE, 2), np.int16)  # it plays, but nothing is heard
    wait(lambda: e.emergency, 5)
    state = e.state()
    assert state["emergency"]["title"] == "one" and state["emergency"]["letter"] == "A"
    assert 1.8 < state["emergency"]["started"] - state["emergency"]["since"] < 2.4
    emergency = next(i for i in state["items"] if i["kind"] == "emergency")
    assert emergency["letter"]
    wait(lambda: e.outputs["main"].silent == 0, 2)
    time.sleep(3.5)     # it goes on when the file is over
    assert e.outputs["main"].silent == 0 and item(e, "one") is None
    e.back_to_playlist()
    wait(lambda: item(e, "two")["state"] == "playing" and not e.emergency, 3)
    assert "No sound for 2 seconds" in [x["what"] for x in e.events]


def test_an_empty_playlist_is_not_silent_and_a_stop_is(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 1), ("bed", "emergency", 3)])
    e.set_watchdog(silence=2)
    e.add([ids["one"]])
    warm(e)
    e.play()
    wait(lambda: e.emergency, 6)
    e.back_to_playlist()
    wait(lambda: not e.items, 3)
    e.add([ids["one"]], linked=False)
    warm(e)
    e.play()
    time.sleep(4.5)
    assert not e.emergency and not e.items


def test_goes_on_at_the_right_place_after_a_crash(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 5), ("two", "song", 30)])
    e.add([ids["one"], ids["two"]])
    warm(e)
    e.play()
    before = {i["title"]: i["at"] for i in e.state()["items"]}
    wait(lambda: any(i.get("started") for i in json.loads((home / "state.json").read_text())["items"]))
    for o in e.outputs.values():
        o.stop()
    e._stop.set()       # as if it is gone, without saving
    time.sleep(5)
    again = studio()
    two = item(again, "two")
    assert two["state"] == "playing" and two["at"] == pytest.approx(before["two"], abs=0.001)
    assert item(again, "one") is None or item(again, "one")["end"] < again.clock.now() + 1
    wait(lambda: again.outputs["main"].silent == 0)
    assert again.events[0]["kind"] == "crash"


def test_a_missing_file_is_skipped(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 3), ("two", "song", 3), ("three", "song", 9)])
    e.add([ids["one"], ids["two"], ids["three"]])
    e._do = None
    e.library._do("UPDATE media SET state='error' WHERE id=?", ids["two"])
    e.library._sounds.pop(ids["two"], None)
    (e.library.cache / f"{ids['two']}.pcm").unlink()
    (home / "two.wav").unlink()
    e.library.prepare(ids["one"]), e.library.prepare(ids["three"])
    wait(lambda: e.library.ready(ids["one"]) and e.library.ready(ids["three"]))
    e.play()
    wait(lambda: item(e, "three")["state"] == "playing", 5)
    assert any("two could not play" in x["what"] for x in e.events)


def test_carts(studio, home):
    e = studio()
    ids = files(e, home, [("horn", "jingle", 3)])
    e.save_cart(0, 4, ids["horn"], loop=True)
    e._warm()
    wait(lambda: e.library.ready(ids["horn"]))
    e.cart(0, 4)
    assert "0-4" in e.state()["carts_now"]
    wait(lambda: e.outputs["main"].silent == 0, 2)
    time.sleep(3.5)
    assert e.outputs["main"].silent == 0
    e.cart(0, 4)
    wait(lambda: e.outputs["main"].silent > RATE // 2, 3)
    with pytest.raises(Problem):
        e.cart(0, 5)


def test_settings_stay_and_passwords_are_not_shown(studio, home):
    e = studio()
    id = e.save_output(name="Web", kind="icecast", url="http://127.0.0.1:1/live", password="secret", lead=9.5)
    e.set_processing(id, on=True, preset="radio")
    assert "secret" not in json.dumps(e.state())
    with pytest.raises(Problem):
        e.save_output(id=id, url="http://elsewhere.example:8000/live")
    with pytest.raises(Problem):
        e.save_output(name="Web", kind="icecast", url="ftp://x")
    saved = config.load()["outputs"][1]
    assert saved["password"] == "secret" and saved["lead"] == 9.5 and saved["processing"]["on"]
    e.remove_output(id)
    assert len(config.load()["outputs"]) == 1


def test_measure(studio, home):
    """A microphone that hears the radio 1.234 seconds late, with noise and through a small loudspeaker."""
    from clara_playout import measure
    from clara_playout.render import render
    e = studio(lead=0.4)
    rng = np.random.default_rng(3)
    song = np.cumsum(rng.normal(0, 1, (40 * RATE, 1)), axis=0)
    song = np.diff(song, axis=0, prepend=0) * (0.4 + 0.3 * np.sin(np.arange(40 * RATE) / 9000))[:, None]
    write_wav(home / "noise.wav", np.repeat(song / np.abs(song).max() * 0.8, 2, axis=1))
    media = e.library.add(home / "noise.wav", "noise.wav")
    wait(lambda: e.library.busy() == 0)
    e.add([media])
    warm(e)
    e.play()
    time.sleep(1)

    def record(clock, device, seconds):
        time.sleep(3)
        begin = clock.now() - 1.5       # in the past, for this test
        first = round((begin - 1.234) * RATE)
        sound = render(e.plan.voices, first, 6 * RATE * 1, e.library.sound).mean(axis=0)
        return begin, -0.2 * sound.reshape(-1, 6).mean(axis=1) + rng.normal(0, 0.01, len(sound) // 6)
    late = measure.measure(e, e.outputs["main"], "", 8, record)
    assert late == pytest.approx(1.234, abs=0.001)
    with pytest.raises(Problem):
        measure.measure(e, e.outputs["main"], "", 8, lambda *a: (e.clock.now(), rng.normal(0, 0.1, 48000)))


def test_louder_or_softer(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 5), ("two", "song", 5)])
    e.add([ids["one"], ids["two"], ids["one"]])
    warm(e)
    e.play()
    before = e.library.get(ids["one"])["gain"]
    assert e.set_trim(ids["one"], -3) == -3
    assert [i["gain"] for i in e.items] == [pytest.approx(before - 3, abs=0.02), e.items[1]["gain"], pytest.approx(before - 3, abs=0.02)]
    assert [i["trim"] for i in e.state()["items"]] == [-3, 0, -3]
    e.set_trim(ids["one"], 99)
    assert e.search(text="one")["rows"][0]["trim"] == 12
    e.set_trim(ids["one"], 0)
    assert e.library.get(ids["one"])["gain"] == pytest.approx(before, abs=0.02)


def test_play_waits_for_a_song_that_is_still_loading(studio, home, monkeypatch):
    from clara_playout import sound
    real = sound.decode
    monkeypatch.setattr(sound, "decode", lambda *a: (time.sleep(0.5), real(*a))[1])
    path = home / "late.wav"
    write_wav(path, beep(5, 440))
    e = studio()
    media = e.library.add(path, "Late.wav")
    e.add([media])
    begun = time.monotonic()
    e.play()       # not: try again later
    assert item(e, "Late")["state"] == "playing" and 0.3 < time.monotonic() - begun < 3


def test_the_watchdog_follows_a_template_when_nothing_is_left(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 3), ("ding", "jingle", 1), ("a", "song", 2), ("b", "song", 2), ("bed", "emergency", 3), ("new", "song", 30)])
    e.library.save_category("song", "Night")
    e.set_category([ids["a"], ids["b"]], "Night")
    assert e.state()["watchdog"]["plays"] == "music"        # there is emergency music and nobody chose something else
    e.set_watchdog(silence=2, on={"silence": False}, plays="template", template=[{"kind": "jingle"}, {"kind": "song", "category": "Night"}])
    e.add([ids["one"]])
    warm(e)
    wait(lambda: len(e._dogs) == 2)
    e.play()
    wait(lambda: item(e, "one") is None, 6)
    over = time.monotonic()
    assert not e.emergency and not e.items      # first it has to be silent for as long as somebody chose
    time.sleep(1.4)
    assert not e.emergency and not e.items
    wait(lambda: e.emergency and item(e, "ding"), 3)
    assert 1.6 < time.monotonic() - over < 2.8
    assert e.state()["emergency"]["empty"] and 1.8 < e.emergency["started"] - e.emergency["since"] < 2.5
    assert item(e, "ding")["dog"]
    wait(lambda: e.outputs["main"].silent == 0, 2)
    seen = []
    end = time.monotonic() + 6
    while time.monotonic() < end:
        now = next((i["title"] for i in reversed(e.state()["items"]) if i["state"] == "playing"), None)
        if now and (not seen or seen[-1] != now):
            seen.append(now)
        assert e.outputs["main"].silent < 0.3 * RATE
        time.sleep(0.05)
    assert "bed" not in seen and "new" not in seen and "ding" in seen and {"a", "b"} & set(seen), seen
    e.add([ids["new"]])         # what somebody adds goes first, after the song that plays
    wait(lambda: item(e, "new")["state"] == "playing" and not e.emergency, 5)
    assert not any(i["dog"] and i["state"] == "waiting" for i in e.state()["items"])
    assert [x["what"] for x in e.events].count("Nothing was left to play") == 1


def test_the_watchdog_waits_and_what_somebody_adds_goes_first(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 2), ("a", "song", 5), ("two", "song", 20)])
    e.set_watchdog(silence=3, template=[{"kind": "song"}])
    e.add([ids["one"]])
    warm(e)
    e.play()
    wait(lambda: item(e, "one") is None, 5)
    time.sleep(1)
    e.add([ids["two"]])
    e.play()
    time.sleep(3.5)
    assert item(e, "two")["state"] == "playing" and not e.emergency and len(e.items) == 1


def test_the_template_after_silence_and_back_to_the_playlist(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 30), ("two", "song", 20), ("a", "jingle", 4)])
    e.set_watchdog(silence=2, template=[{"kind": "jingle"}])
    assert e.state()["watchdog"]["plays"] == "template"     # without emergency music
    with pytest.raises(Problem):
        e.set_watchdog(template=[])
    e.add([ids["one"], ids["two"]])
    warm(e)
    wait(lambda: e._dogs)
    e.play()
    time.sleep(0.5)
    e.library._sounds[ids["one"]] = np.zeros((30 * RATE, 2), np.int16)
    wait(lambda: e.emergency, 5)
    assert e.state()["emergency"]["title"] == "one" and not e.state()["emergency"]["empty"] and item(e, "a")["dog"]
    time.sleep(6)       # the playlist waits until somebody goes back to it
    assert e.emergency and item(e, "two")["state"] == "waiting" and e.outputs["main"].silent < RATE
    e.back_to_playlist()
    wait(lambda: item(e, "two")["state"] == "playing" and not e.emergency, 3)


def test_the_template_ends_for_a_hard_start_and_stops_when_somebody_stops_it(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 2), ("a", "song", 5), ("b", "song", 5), ("two", "song", 3)])
    e.library.save_category("song", "Night")
    e.set_category([ids["a"], ids["b"]], "Night")
    e.set_watchdog(silence=2, template=[{"kind": "song", "category": "Night"}])
    e.add([ids["one"], ids["two"]])
    at = e.clock.now() + 14
    e.set_start(item(e, "two")["id"], hard=at)
    warm(e)
    wait(lambda: len(e._dogs) == 2)
    e.play()
    wait(lambda: e.emergency, 5)
    wait(lambda: item(e, "two")["state"] == "playing", 14)
    assert abs(item(e, "two")["at"] - at) < 0.01 and not e.emergency
    wait(lambda: e.emergency, 6)
    time.sleep(1)
    e.stop_item([i["id"] for i in e.state()["items"] if i["state"] == "playing"][-1])
    time.sleep(2)
    assert not e.items and not e.emergency


def test_in_live_nothing_is_linked_until_somebody_does(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 2), ("two", "song", 2), ("three", "song", 9)])
    e.add([ids["one"], ids["two"]])
    e.set_mode("assist")
    e.add([ids["three"]])
    assert [i["linked"] for i in e.state()["items"]] == [False] * 3
    e.link(item(e, "two")["id"], True)
    warm(e)
    e.play()
    wait(lambda: item(e, "one") is None, 4)
    time.sleep(1)
    assert item(e, "two")["state"] == "waiting"
    e.play()
    wait(lambda: item(e, "three")["state"] == "playing", 5)
    e.set_mode("manual")
    with pytest.raises(Problem):
        e.link(item(e, "three")["id"], True)
    e.set_mode("auto")      # there everything runs on, as before
    assert item(e, "three")["linked"]


def test_the_history_and_the_last_one(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 2), ("spot", "commercial", 1), ("two", "song", 30), ("ding", "jingle", 1)])
    assert e.state()["last"] is None and e.history() == []
    e.add([ids["one"], ids["spot"], ids["two"]])
    e.save_cart(0, 0, ids["ding"])
    warm(e)
    e.play()
    wait(lambda: item(e, "two")["state"] == "playing", 8)
    wait(lambda: len(e.history()) == 2, 3)
    assert e.state()["last"]["title"] == "one"      # a commercial is only in the history
    assert [r["title"] for r in e.history()] == ["spot", "one"] and all(r["there"] for r in e.history())
    e.cart(0, 0)
    assert e.state()["last"]["title"] == "ding" and e.history(limit=1)[0]["note"] == "cart"
    assert [r["title"] for r in e.history(text="ON")] == ["one"]
    e.library.was_played({"media": "gone", "title": "Gone", "artist": "", "kind": "song"}, 5, 100)
    assert e.history(text="gone")[0]["there"] is False
    e.add([e.state()["last"]["media"]])     # and back in the playlist
    assert item(e, "ding")["state"] == "waiting"


def test_the_volume_only_changes_when_somebody_bends_it(studio, home):
    e = studio()
    ids = files(e, home, [("one", "song", 20), ("two", "song", 20)])
    e.add([ids["one"], ids["two"]])
    one, two = item(e, "one"), item(e, "two")
    e.set_mix(two["id"], overlap=5, fade="smooth", duck=-14)       # an older page still sends the rest
    assert item(e, "two")["mix"] == {"overlap": 5.0} and item(e, "two")["bend"] == []
    e.set_bend(one["id"], [[15, 1], [18, 0.2]])
    warm(e)
    e.play()
    time.sleep(1)
    with pytest.raises(Problem):
        e.set_bend(one["id"], [[0.1, 0.5]])        # that would be a jump in what plays now
    e.set_bend(one["id"], [[10, 1], [12, 0.5]])
    voice = next(v for v in e.plan.voices if v.key == one["id"])
    level = lambda t: float(np.ravel(voice.gain(voice.start + t * RATE, 1) / voice.gain(voice.start + RATE, 1))[0])  # noqa: E731
    assert level(11) == pytest.approx(0.75, abs=0.01) and level(19) == pytest.approx(0.5)
    with pytest.raises(Problem):
        e.set_bend(two["id"], [["x", 1]])
    e.set_bend(two["id"], [[1, 0.5]])
    e.set_bend(two["id"])
    assert item(e, "two")["bend"] == [] and item(e, "one")["bend"] == [[10, 1], [12, 0.5]]


@pytest.mark.parametrize("template", [False, True])
def test_a_watchdog_that_is_off_never_starts(studio, home, template):
    e = studio()
    ids = files(e, home, [("one", "song", 2), ("a", "song", 5), ("two", "song", 20), ("bed", "emergency", 3)])
    e.set_watchdog(silence=2, on={"silence": False, "empty": False}, plays="template" if template else "music", template=[{"kind": "song"}])
    e.add([ids["one"]])
    warm(e)
    e.play()
    wait(lambda: not e.items, 5)
    time.sleep(4)       # nothing is left to play
    assert not e.emergency and not e.items
    with pytest.raises(Problem, match="off"):
        e.test_watchdog()
    e.add([ids["one"], ids["two"]])
    e.set_start(item(e, "two")["id"], hard=e.clock.now() + 600)
    warm(e)
    e.play()
    wait(lambda: item(e, "one") is None, 5)
    time.sleep(4)       # a hole before a hard start
    assert not e.emergency and len(e.items) == 1
    e.set_start(item(e, "two")["id"], hard=None)
    warm(e)
    e.library._sounds[ids["two"]] = np.zeros((20 * RATE, 2), np.int16)
    e.play()
    time.sleep(4)       # it plays, but nothing is heard
    assert not e.emergency and item(e, "two")["state"] == "playing" and len(e.items) == 1
    # On again: it waits the whole time first.
    e.stop_item(item(e, "two")["id"])
    wait(lambda: not e.items)
    e.set_watchdog(on={"silence": True, "empty": True})
    assert not e.emergency


@pytest.mark.parametrize("template", [False, True])
def test_switching_the_watchdog_off_while_it_plays(studio, home, template):
    e = studio()
    ids = files(e, home, [("one", "song", 1), ("a", "jingle", 3), ("two", "song", 60), ("bed", "emergency", 3)])
    e.set_watchdog(silence=2, plays="template" if template else "music", template=[{"kind": "jingle"}])
    e.add([ids["one"]])
    warm(e)
    e.play()
    wait(lambda: e.emergency, 8)
    e.set_watchdog(on={"silence": False, "empty": False})
    assert not e.emergency
    wait(lambda: not e.items, 3)
    time.sleep(4)
    assert not e.items and not e.emergency and e.outputs["main"].silent > 3 * RATE
    # Silence in the middle of the playlist: the playlist goes on.
    e.set_watchdog(on={"silence": True, "empty": True})
    e.add([ids["one"]])
    warm(e)
    e.play()
    wait(lambda: e.emergency, 8)
    e.emergency["empty"] = False
    e.items[-1]["linked"] = False
    e.add([ids["two"]])
    warm(e)
    e.set_watchdog(on={"silence": False, "empty": False})
    wait(lambda: item(e, "two")["state"] == "playing" and not e.emergency and len(e.items) == 1, 4)
    assert "The watchdog was switched off" in [x["what"] for x in e.events]


def test_a_watchdog_that_was_off_stays_off(home):
    from clara_playout import config
    conf = config.load()
    assert conf["watchdog"]["on"]["empty"] and conf["watchdog"]["on"]["silence"]
    conf["watchdog"]["on"].update(silence=False, empty=False)
    config.save(conf)
    assert not config.load()["watchdog"]["on"]["empty"]
    for was in (False, True):       # from before there was a switch for an empty playlist
        conf["watchdog"]["on"] = {"silence": was, "player": True, "stream": True, "file": True, "device": False}
        config.save(conf)
        assert config.load()["watchdog"]["on"] == {"silence": was, "empty": was, "player": True, "stream": True, "file": True, "device": False}
