from datetime import date, datetime, timedelta

import pytest

from clara_playout import plan as P
from clara_playout.config import Problem
from test_engine import files, home, item, studio, warm  # noqa: F401
from test_plan import S, T0, on, times
from test_plan import item as planned
from tools import wait

ALL = list(range(7))


@pytest.fixture
def e(studio, home):  # noqa: F811
    e = studio()
    e.ids = files(e, home, [*[(f"song{n}", "song", 60) for n in range(4)], ("in", "jingle", 1), ("out", "jingle", 1), ("ping", "jingle", 0.5),
                            ("baker", "commercial", 5), ("garage", "commercial", 5), ("cafe", "commercial", 5)])
    e.save_ad_sounds(**{"in": e.ids["in"], "out": e.ids["out"], "between": e.ids["ping"]})
    return e


def spot(e, name, **more):
    return e.save_ad_spot(**{"media": e.ids[name], "first": str(date.today()), "last": str(date.today() + timedelta(days=30)), "days": ALL, **more})


def parts(block):
    return [(i["part"], i["title"]) for i in block["items"]]


def soon(minutes):
    at = datetime.now().replace(second=0, microsecond=0) + timedelta(minutes=minutes)
    if at.date() != date.today():
        pytest.skip("Too close to midnight")
    return at


def test_a_block_has_its_sounds_and_the_spots_of_that_day(e):
    e.save_ad_time(first=7, last=18, minute=58, days=ALL)
    day = str(date.today() + timedelta(days=1))
    assert [b["items"] for b in e.ads(day)] == [[]] * 12        # nothing planned: no sounds around nothing
    spot(e, "baker")
    spot(e, "garage", hours=[7, 9])
    spot(e, "cafe", per_day=3, hours=[10, 18])
    blocks = e.ads(day)
    assert parts(blocks[0]) == [("in", "in"), ("spot", "baker"), ("between", "ping"), ("spot", "garage"), ("out", "out")]
    assert parts(blocks[1])[1] == ("spot", "garage")            # not always the same one first
    assert sum(("spot", "cafe") in parts(b) for b in blocks) == 3
    assert sum(("spot", "garage") in parts(b) for b in blocks) == 3
    assert not any(b["items"] for b in e.ads(str(date.today() + timedelta(days=31))))
    e.save_ad_block(blocks[0]["key"], [e.ids["cafe"]])
    assert parts(e.ads(day)[0]) == [("in", "in"), ("spot", "cafe"), ("out", "out")]
    e.save_ad_block(blocks[0]["key"])
    assert len(e.ads(day)[0]["items"]) == 5
    for bad in ({"first": 8, "minute": 70, "days": ALL}, {"first": 9, "last": 8, "minute": 0, "days": ALL}, {"first": 9, "minute": 0, "days": []}):
        with pytest.raises(Problem):
            e.save_ad_time(**bad)


def test_an_exact_block_in_the_playlist(e):
    e.add([e.ids[f"song{n}"] for n in range(4)] * 2)
    warm(e)
    e.play()
    spot(e, "baker"), spot(e, "garage")
    at = soon(3)
    e.save_ad_time(first=at.hour, minute=at.minute, days=ALL)
    wait(lambda: any(i["ad"] for i in e.state()["items"]))
    items = e.state()["items"]
    block = [i for i in items if i["ad"]]
    assert [i["part"] for i in block] == ["in", "spot", "between", "spot", "out"]
    assert block[0]["hard"] == at.timestamp() and all(i["linked"] for i in block)
    first = items.index(block[0])
    assert 0 < first < len(items) - 5 and items[first:first + 5] == block
    # It moves and leaves as one, and nothing comes between.
    with pytest.raises(Problem):
        e.link(block[1]["id"], False)
    e.move(items[-1]["id"], block[2]["id"])
    assert [i["id"] for i in e.state()["items"]].index(items[-1]["id"]) == first
    e.move(block[3]["id"])
    assert [i["id"] for i in e.state()["items"]][-5:] == [i["id"] for i in block]
    e.remove(block[2]["id"])
    assert not any(i["ad"] for i in e.state()["items"])
    assert e.undo() == 5
    assert [i["id"] for i in e.state()["items"]][-5:] == [i["id"] for i in block]
    # Another spot in the planning comes in a block that is not on air yet.
    spot(e, "cafe")
    assert sum(i["part"] == "spot" for i in e.state()["items"]) == 3
    e.scheduler.feed(), e.planner.feed()
    assert sum(i["part"] == "in" for i in e.state()["items"]) == 1


def test_a_block_between_two_songs_stays_near_its_time(e):
    e.add([e.ids[f"song{n}"] for n in range(4)] * 2)
    warm(e)
    e.play()
    spot(e, "baker")
    at = soon(4)
    e.save_ad_time(first=at.hour, minute=at.minute, days=ALL, exact=False)
    wait(lambda: any(i["ad"] for i in e.state()["items"]))

    def where():
        return next((i for i in e.state()["items"] if i["part"] == "in" and i["sure"]), {"at": 0})
    wait(lambda: abs(where()["at"] - at.timestamp()) <= 31)
    assert where()["hard"] is None and where()["short"] == 0
    waiting = [i for i in e.state()["items"] if i["state"] == "waiting" and not i["ad"]]
    e.remove(ids=[waiting[0]["id"], waiting[1]["id"]])
    wait(lambda: abs(where()["at"] - at.timestamp()) <= 31)


def test_a_block_plays_to_its_end_also_when_each_item_waits_for_start(e):
    e.add([e.ids["song0"]])
    e.items[0]["linked"] = False
    e.items += [e._new(e.library.get(e.ids[n]), ad="x", part=p) for n, p in (("in", "in"), ("cafe", "spot"), ("out", "out"))]
    e.set_mode("assist")
    warm(e)
    e.play(item(e, "cafe")["id"])
    rows = [i for i in e.state()["items"] if i["ad"]]
    assert [i["part"] for i in rows] == ["in", "spot", "out"] and all(i["sure"] for i in rows)


def test_a_show_starts_after_the_commercials():
    ads = [planned(f"ad{n}", 10, "commercial", ad="k", next=10) for n in range(3)]
    ads[0]["hard"] = T0 + 100
    plan = P.make([on("a"), *ads, planned("show", hard=T0 + 120, show="News"), planned("z")], S(5))
    assert times(plan)["ad2"] == (120, 130) and times(plan)["show"][0] == 130
    assert plan.rows["show"]["note"] == "after ads"
    # Somebody who sets a hard start on a song wants exactly that time.
    plan = P.make([on("a"), *ads, planned("song", hard=T0 + 120)], S(5))
    assert times(plan)["song"][0] == 120
