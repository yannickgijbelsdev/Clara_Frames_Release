"""A whole playlist that is kept under a name, and used again on another day."""
import time
from datetime import date, datetime, timedelta

import pytest

from clara_playout.config import Problem
from clara_playout.playlists import _moment, _wall
from test_engine import files, home, studio, warm  # noqa: F401
from tools import wait


@pytest.fixture
def made(studio, home):  # noqa: F811
    e = studio()
    ids = files(e, home, [("a", "song", 20), ("b", "song", 20), ("c", "voice", 5), ("spot", "commercial", 4), ("in", "jingle", 2), ("count", "jingle", 10)])
    return e, ids


def test_times_on_the_clock_on_the_wall():
    """Half past eleven is half past eleven, also when the clock changed in between."""
    eve, summer = date(2026, 12, 31), date(2027, 7, 3)
    at = datetime(2027, 1, 1, 0, 30).timestamp()
    wall = _wall(at, eve)
    assert wall[0] == 1 and wall[1] == 1800
    assert _moment(wall, eve) == at and datetime.fromtimestamp(_moment(wall, summer)) == datetime(2027, 7, 4, 0, 30)


def test_keep_a_playlist_and_use_it_again(made):
    e, ids = made
    now = datetime.now().replace(microsecond=0)
    hard, ends = (now + timedelta(hours=1)).timestamp(), (now + timedelta(hours=2)).timestamp()
    e.add([ids["a"], ids["c"], ids["b"]])
    e.add_live("Talk")
    e.add([ids["count"]])
    with e.lock:
        e.items[3:3] = [e._new(e.library.get(ids["in"]), ad="ads/x/1", part="in"), e._new(e.library.get(ids["spot"]), ad="ads/x/1", part="spot")]
        e._changed()
    a, c, b, *_, count = [i["id"] for i in e.items]
    e.set_start(b, hard=hard, over="cut")
    e.set_start(count, ends=ends)
    e.set_mix(c, 2.5)
    e.set_bend(a, [[0, 1], [5, 0.3]])
    e.link(a, False)
    plain = lambda items: [{k: v for k, v in i.items() if k not in ("id", "ad", "letter") and v is not None} for i in items]  # noqa: E731
    before = plain(e.items)
    kept = e.save_playlist("New Year")
    assert kept["count"] == 7
    with pytest.raises(Problem, match="already"):
        e.save_playlist("new year")
    assert e.save_playlist("new year", replace=True)["id"] == kept["id"]
    row, = e.playlists()
    assert (row["count"], row["timed"], row["ads"], row["gone"]) == (7, 2, 1, [])

    # The same again, instead of what waits. Undo brings that back.
    e.use_playlist(kept["id"], day=str(now.date()), replace=True)
    assert plain(e.items) == before
    assert e.items[3]["ad"] == e.items[4]["ad"] and e.items[3]["ad"].startswith("template/")
    e.planner.refresh()     # the planning of the commercials does not know this block, and leaves it alone
    assert len(e.items) == 7
    e.save_ad_block(e.items[3]["ad"], spots=[])
    assert [i.get("part") for i in e.items if i.get("ad")] == ["in"]
    e.undo()
    assert len(e.items) == 13

    # Next year, at the same time on the clock. Without the commercials, or without the start times.
    e.clear()
    day = now.date() + timedelta(days=200)
    e.use_playlist(kept["id"], day=str(day), ads=False)
    assert len(e.items) == 5 and datetime.fromtimestamp(e.items[2]["hard"]) == now.replace(year=day.year, month=day.month, day=day.day) + timedelta(hours=1)
    e.clear()
    with pytest.raises(Problem, match="already over"):
        e.use_playlist(kept["id"], day=str(now.date() - timedelta(days=1)))
    e.use_playlist(kept["id"], times=False)
    assert not any(i.get("hard") or i.get("ends") for i in e.items)

    # A file that is gone is left out, and said.
    e.clear()
    e.remove_media(ids["a"])
    assert e.playlists()[0]["gone"] == ["a"]
    assert e.use_playlist(kept["id"], times=False) == {"items": 6, "gone": ["a"]}
    e.rename_playlist(kept["id"], "Eve")
    assert e.playlists()[0]["name"] == "Eve"
    e.remove_playlist(kept["id"])
    assert not e.playlists()
    with pytest.raises(Problem):
        e.use_playlist(kept["id"])


def test_a_template_of_what_was_played(made):
    """The history of an older version only knows what was heard and when."""
    e, ids = made
    e.save_ad_sounds(**{"in": ids["in"], "out": ids["in"]})
    get, at = e.library.get, datetime(2026, 12, 31, 23, 58, 0).timestamp()
    plays = [("a", at, 20), ("b", at + 20 - get(ids["a"])["cue_out"] + get(ids["a"])["next"], 20)]      # mixed as Clara Studio does
    end = plays[-1][1] + 20
    plays += [("c", end - 3.3, 5), ("in", end + 1.7, 2), ("spot", end + 3.7, 4), ("in", end + 7.7, 2), ("a", end + 60.123, 20), ("count", at + 110, 10)]
    for name, when, seconds in plays:
        e.library.was_played({**get(ids[name]), "media": ids[name]}, when, seconds)
    e.library.was_played({**get(ids["spot"]), "media": ids["spot"]}, at + 5, 4, "cart")
    e.library.was_played({**get(ids["spot"]), "media": ids["spot"]}, at + 6, 0, "skipped")
    last = e.played_playlist()
    assert last["first"] == at and last["last"] == at + 120 and len(last["items"]) == 8
    assert [i["hard"] for i in last["items"]] == [True] + [False] * 6 + [True]
    assert [i["linked"] for i in last["items"]] == [True, True, True, True, True, False, True, True]
    id = e.save_playlist("Eve", first=at, last=at + 120)["id"]
    day = date.today() + timedelta(days=3)
    e.use_playlist(id, day=str(day))
    items = e.items
    assert [i["media"] for i in items] == [ids[n] for n, *_ in plays]
    assert items[0]["hard"] == datetime(day.year, day.month, day.day, 23, 58).timestamp() and items[7]["hard"] == items[0]["hard"] + 110
    assert not items[1].get("mix") and items[2]["mix"]["overlap"] == pytest.approx(3.3, abs=0.01)
    assert [i.get("part") for i in items] == [None, None, None, "in", "spot", "out", None, None] and len({i.get("ad") for i in items[3:6]}) == 1
    with pytest.raises(Problem, match="Nothing was played"):
        e.save_playlist("x", first=at - 9000, last=at - 8000)
    with pytest.raises(Problem, match="48"):
        e.save_playlist("x", first=at - 9e6, last=at)


@pytest.mark.timeout(60)
def test_what_plays_now_goes_to_the_history_as_it_was_in_the_playlist(studio, home):  # noqa: F811
    e = studio()
    ids = files(e, home, [("a", "song", 3), ("b", "song", 3)])
    e.add([ids["a"]])
    e.add_live("Talk")
    e.add([ids["b"]])
    warm(e)
    begin = time.time()
    hard = float(round(e.clock.now()) + 3)
    e.set_start(e.items[0]["id"], hard=hard)
    e.set_bend(e.items[0]["id"], [[0, 0.5], [1, 1]])
    wait(lambda: e.items[0]["kind"] == "live" and e.items[0].get("started"), 15)
    time.sleep(1)
    e.play()
    wait(lambda: not e.items, 15)
    assert [r["title"] for r in e.history()] == ["b", "a"]
    found = e.kept._played(begin - 5, begin + 60)
    assert [i["kind"] for i in found] == ["song", "live", "song"]
    assert found[0]["hard"] == hard and found[0]["bend"] == [[0, 0.5], [1, 1]] and found[0]["linked"] and not found[1]["linked"]
    id = e.save_playlist("x", first=begin - 5, last=begin + 60)["id"]
    e.use_playlist(id, times=False)
    assert [i["title"] for i in e.items] == ["a", "Talk", "b"]
