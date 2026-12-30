"""Which player an item is in, without sound."""
import types

import pytest

from clara_playout import config, engine as engines
from clara_playout.config import Problem

ALL = ["music", "jingles", "commercials", "news"]


@pytest.fixture
def e(tmp_path, monkeypatch):
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path))
    e = engines.Engine.__new__(engines.Engine)
    import threading
    e.conf, e.items, e._letter, e.lock, e._changed = config.load(), [], "D", threading.RLock(), lambda: None
    return e


def put(e, *kinds):
    e.items = [{"id": str(n), "kind": k.split("-")[-1], **({"ad": "x"} if k.startswith("ad") else {"news": True} if k.startswith("news") else {})} for n, k in enumerate(kinds)]
    return letters(e)


def letters(e):
    e._letters()
    return "".join(i["letter"] for i in e.items)


def test_four_players_take_turns_and_keep_what_they_have(e):
    assert put(e, *["song"] * 6) == "ABCDAB"
    e.items.insert(1, {"id": "new", "kind": "song"})
    assert letters(e)[:4] == "ADBC"
    e.items.pop(0)
    assert letters(e)[:4] == "DBCA"


def test_two_players(e):
    e.set_players(count=2)
    assert put(e, "song", "jingle", "song", "ad-jingle", "ad-commercial", "news-news") == "ABABAB"
    e.items.pop(0)
    assert letters(e) == "BABAB"


def test_each_player_has_its_own_work(e):
    e.set_players(use=[["music"], ["music"], ["commercials", "news"], ["jingles"]])
    assert put(e, "song", "jingle", "song", "song", "ad-jingle", "ad-commercial", "ad-jingle", "news-news", "song", "jingle", "emergency")[:-1] == "ADBACCCCBD"
    e.items.pop(0)
    assert letters(e)[:-1] == "DBACCCCBD"
    assert config.load()["players"]["use"][3] == ["jingles"]


def test_nothing_is_left_without_a_player(e):
    with pytest.raises(Problem, match="News must play"):
        e.set_players(use=[["music", "jingles", "commercials"]] * 4)
    with pytest.raises(Problem):
        e.set_players(count=3)
    e.set_players(use=[["music"], ["music"], ["commercials", "news"], ["jingles"]])
    e.set_players(count=2)
    assert e.conf["players"]["use"][:2] == [ALL, ALL]
    e.set_players(count=4)
    assert e.conf["players"]["use"][3] == ["jingles"]
