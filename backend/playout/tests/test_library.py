import time

import numpy as np
import pytest

from clara_playout import sound
from clara_playout.clock import RATE
from clara_playout.config import Problem
from clara_playout.library import Library
from tools import wait, write_wav


def song(level=0.1, seconds=10.0, tail=2.0):
    """A second of nothing, noise, and an end that fades away."""
    noise = np.random.default_rng(1).normal(0, level, (round(seconds * RATE), 2))
    noise[-round(tail * RATE):] *= np.linspace(1, 0, round(tail * RATE))[:, None] ** 2
    return np.concatenate((np.zeros((RATE, 2)), noise, np.zeros((RATE, 2))))


def test_analyse():
    found = sound.analyse((song() * 32767).astype(np.int16), "song")
    assert found["cue_in"] == pytest.approx(0.99, abs=0.02)
    assert 10.3 < found["cue_out"] <= 11.05
    assert 9 < found["next"] < 10.3
    louder = sound.analyse((song(0.2) * 32767).clip(-32768, 32767).astype(np.int16), "song")
    assert louder["lufs"] - found["lufs"] == pytest.approx(6, abs=0.2)
    assert found["lufs"] + found["gain"] == pytest.approx(-16, abs=0.1) or found["gain"] == 12
    assert len(found["wave"]) == 12 * sound.PEAKS


def test_loudness_is_that_of_the_standard():
    # A sine of 997 Hz at 0 dB in one channel is -3.01 LUFS.
    t = np.arange(20 * RATE) / RATE
    x = np.stack((np.sin(2 * np.pi * 997 * t) * 32767, 0 * t), axis=1).astype(np.int16)
    assert sound._loudness(x) == pytest.approx(-3.01, abs=0.15)


def test_silence_is_refused():
    with pytest.raises(RuntimeError, match="silent"):
        sound.analyse(np.zeros((RATE * 5, 2), np.int16), "song")


@pytest.fixture
def library(tmp_path):
    lib = Library(tmp_path / "home")
    lib.start()
    yield lib
    lib.stop()


def test_import(library, tmp_path):
    wav = tmp_path / "ABBA - Happy_New_Year.wav"
    write_wav(wav, song())
    media = library.add(wav, wav.name, category="Party")
    wait(lambda: library.get(media)["state"] == "ok")
    row = library.get(media)
    assert (row["artist"], row["title"], row["category"]) == ("ABBA", "Happy New Year", "Party")
    assert row["seconds"] == pytest.approx(12, abs=0.01) and library.wave(media)
    assert library.sound(media) is None
    library.prepare(media)
    wait(lambda: library.ready(media))
    assert np.abs(library.sound(media) / 32768 - song()).max() < 1e-3    # not one sample moved
    assert library.search("abba year")["total"] == 1 and library.search("100%")["total"] == 0
    with pytest.raises(Problem):
        library.update(media, next=0.1)
    library.remove(media)
    assert wav.exists()


def test_bad_files(library, tmp_path):
    bad = tmp_path / "bad.mp3"
    bad.write_bytes(b"not music" * 1000)
    media = library.add(bad, "bad.mp3")
    wait(lambda: library.get(media)["state"] == "error")
    assert library.get(media)["error"]
    with pytest.raises(Problem):
        library.add(tmp_path / "x.exe", "x.exe")


def test_rules(library, tmp_path):
    ids = {}
    for artist, title in (("A", "1"), ("A", "2"), ("B", "3")):
        f = tmp_path / f"{artist} - {title}.wav"
        write_wav(f, song(seconds=3, tail=.5))
        ids[title] = library.add(f, f.name)
    wait(lambda: library.busy() == 0)
    library.was_played({**library.get(ids["1"]), "media": ids["1"]}, time.time() - 60, 3)
    since = time.time() - 3600
    assert {library.pick("song", artist_since=since, song_since=since) for _ in range(9)} == {ids["3"]}
    assert library.pick("song", artist_since=since, song_since=since, avoid=[ids["3"]]) == ids["2"]     # the artist gives way first
    assert library.pick("song", artist_since=since, song_since=since, avoid=list(ids.values()))
    assert library.pick("jingle") is None


def test_own_categories(tmp_path):
    one = Library(tmp_path)
    two = Library(tmp_path, tmp_path / "editions" / "two")
    ids = []
    for n in range(3):
        write_wav(tmp_path / f"{n}.wav", np.zeros((RATE, 2)))
        ids.append(one.add(tmp_path / f"{n}.wav", f"{n}.wav"))
    jingle = one.add(tmp_path / "0.wav", "j.wav", kind="jingle")
    look = lambda lib=one, kind="song": {c["name"]: c["count"] for c in lib.search(kind=kind)["categories"]}     # noqa: E731
    assert one.save_category("song", "  Top  40 ") == "Top 40" and look() == {"Top 40": 0} and not look(kind="jingle")
    one.save_category("song", "Vlaams")
    for kind, name, old in (("song", "top 40", ""), ("song", "", ""), ("nothing", "x", ""), ("song", "vlaams", "Top 40"), ("song", "x", "unknown")):
        with pytest.raises(Problem):
            one.save_category(kind, name, old)
    assert one.set_category(ids[:2], "top 40") == 2 and look() == {"Top 40": 2, "Vlaams": 0}
    with pytest.raises(Problem):
        one.set_category([jingle], "Top 40")        # that one is for songs
    assert one.search(kind="song", category="Top 40")["total"] == 2 and [r["id"] for r in one.search(kind="song", loose=True)["rows"]] == ids[2:]
    # Another name: the files go along, and a template of another edition still finds it.
    one.save_category("song", "Hits", "Top 40")
    one.save_category("song", "HITS", "Hits")
    assert look(two) == {"HITS": 2, "Vlaams": 0} and two.category_now("song", "Top 40") == "HITS" and two.category_now("jingle", "Top 40") == "Top 40"
    assert one.save_category("song", "Top 40") and two.category_now("song", "Top 40") == "Top 40"
    # Another location gets the same.
    other = Library(tmp_path / "other")
    other.save_category("song", "Old")
    other.set_planning(one.planning(0), 0)
    assert set(look(other)) == {"HITS", "Vlaams", "Top 40"}
    # Without the category the files are still there.
    one.remove_category("song", "HITS")
    assert look() == {"Top 40": 0, "Vlaams": 0} and one.search(kind="song")["total"] == 3 and all((tmp_path / f"{n}.wav").exists() for n in range(3))
    assert one.category_now("song", "HITS") == ""
    one.set_category(ids, "Vlaams")
    one.set_category(ids[:1])
    assert look()["Vlaams"] == 2


def test_what_plays_soon_does_not_wait_for_an_import(library, tmp_path, monkeypatch):
    """Files that are imported take their time. Something for the playlist is there at once, also when it is one of those."""
    real, busy, most = sound.decode, [], []

    def slow(path, target, stop=lambda: False):
        busy.append(path)
        most.append(len(busy))
        assert busy.count(path) == 1        # never the same file twice at the same time
        time.sleep(0.4)
        try:
            return real(path, target, stop)
        finally:
            busy.remove(path)
    monkeypatch.setattr(sound, "decode", slow)
    paths = [tmp_path / f"Song {n}.wav" for n in range(12)]
    for p in paths:
        write_wav(p, song(seconds=3))
    library.add_all(paths)
    last = next(r["id"] for r in library.search(limit=50)["rows"] if r["title"] == "Song 11")
    begun = time.monotonic()
    assert library.wait_for(last) and time.monotonic() - begun < 1.5 and library.busy() > 5
    library.keep_only(set())
    assert library.ready(last)      # somebody asked for it, so it stays a little
    wait(lambda: not library.busy(), 20)
    assert max(most) > 1
