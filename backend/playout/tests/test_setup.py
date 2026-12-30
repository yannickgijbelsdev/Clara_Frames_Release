"""The first start: what has to be right before Clara Studio opens."""
import os

import pytest

from clara_playout import config, folders
from clara_playout.config import Problem
from test_engine import beep, home, studio  # noqa: F401
from tools import wait, write_wav


def test_only_the_first_time(studio, home):  # noqa: F811
    e = studio()
    e.conf["outputs"].clear()
    e.conf["ready"] = False
    assert e.state()["ready"] is False
    with pytest.raises(Problem, match="name"):
        e.finish_setup(name=" ")
    assert not e.conf["ready"] and not e.conf["outputs"]
    e.finish_setup(name="GRK", device="test")
    assert e.state()["ready"] and [(o["name"], o["device"]) for o in e.conf["outputs"]] == [("Radio", "test")]
    assert config.load()["ready"] and config.name() == "GRK"
    config.save({"outputs": [{"id": "x"}]})     # settings of before this existed
    assert config.load()["ready"]
    config.save({})
    assert not config.load()["ready"]


def test_a_folder_with_music(studio, home, tmp_path):  # noqa: F811
    music = tmp_path / "music"
    (music / "Party" / ".hidden").mkdir(parents=True)
    write_wav(music / "01 Artist - Song.wav", beep(2, 300))
    write_wav(music / "Party" / "Other - Dance.wav", beep(2, 500))
    write_wav(music / "Party" / ".hidden" / "no.wav", beep(1, 500))
    (music / "cover.jpg").write_bytes(b"x")
    e = studio()
    seen = e.folders(str(music))
    assert ([f["name"] for f in seen["folders"]], seen["files"], seen["up"]) == (["Party"], 1, str(tmp_path))
    assert e.folders()["folders"]
    assert e.add_folder(str(music)) == {"found": 2, "new": 2}
    assert e.add_folder(str(music)) == {"found": 2, "new": 0}
    rows = lambda: e.search(text="", kind="song")["rows"]  # noqa: E731
    wait(lambda: all(r["state"] == "ok" for r in rows()))
    assert [(r["title"], r["artist"]) for r in rows()] == [("Dance", "Other"), ("Song", "Artist")]
    e.library.remove(rows()[0]["id"])
    assert (music / "Party" / "Other - Dance.wav").exists()     # never a file of the user
    for wrong in ("music", str(tmp_path / "gone"), os.path.abspath(os.sep)):
        with pytest.raises(Problem):
            folders.playable(wrong)


def test_a_file_that_is_read_right_now_is_still_saved(home, monkeypatch):
    real, tries = config.os.replace, []

    def busy(a, b):
        tries.append(b)
        if len(tries) < 3:
            raise PermissionError("Access is denied")
        real(a, b)
    monkeypatch.setattr(config.os, "replace", busy)
    config.write(home / "x.json", {"a": 1})
    assert len(tries) == 3 and config.read(home / "x.json", {}) == {"a": 1} and len(list(home.glob("x.json*"))) == 1
