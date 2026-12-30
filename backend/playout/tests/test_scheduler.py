import time
from datetime import date, datetime, timedelta

import pytest

from clara_playout.config import Problem
from test_engine import files, home, item, studio  # noqa: F401
from tools import wait

SONGS = [(f"{a} - {n}", "song", 20) for n in range(3) for a in ("Ann", "Bob", "Cis", "Dee")]


@pytest.fixture
def e(studio, home):  # noqa: F811
    e = studio()
    files(e, home, [*SONGS, ("jingle", "jingle", 2)])
    return e


def test_fill_follows_the_rules(e):
    day = date.today() + timedelta(days=2)
    e.save_show(title="Morning", start="07:00", end="07:03", days=[day.weekday()])
    e.set_rules(artist_minutes=1, song_hours=3)
    assert e.fill(first=str(day))["filled"] == 1
    show = next(s for d in e.week(str(day))["days"] for s in d["shows"] if d["date"] == str(day))
    assert show["count"] >= 9 and show["short"] == 0
    hour = e.hour(show["key"])
    items = hour["items"]
    assert items[0]["at"] == datetime.combine(day, datetime.min.time()).timestamp() + 7 * 3600
    songs = [i for i in items if i["kind"] == "song"]
    assert len({i["media"] for i in songs}) == len(songs)
    assert all(a["artist"] != b["artist"] for a, b in zip(songs, songs[1:]))
    assert items[0]["kind"] == "jingle"
    e.save_hour(show["key"], [{"media": i["media"], "linked": n != 1} for n, i in enumerate(items[:3])])
    assert [i["linked"] for i in e.hour(show["key"])["items"]] == [True, False, True]
    with pytest.raises(Problem):
        e.save_show(title="x", start="23:00", end="01:00", days=[1])


def test_a_show_goes_to_the_playlist_and_starts_on_time(e, monkeypatch):
    now = datetime.now()
    if now.hour >= 23:
        pytest.skip("Too close to midnight")
    start = now + timedelta(minutes=30)
    e.library.save_show({"id": "x", "title": "Soon", "from": start.hour * 3600 + start.minute * 60, "to": start.hour * 3600 + start.minute * 60 + 60, "date": str(now.date())})
    e.fill()
    e.scheduler.feed()
    e.scheduler.feed()
    items = e.state()["items"]
    assert len({i["id"] for i in items}) == len(items) >= 3
    assert items[0]["hard"] == start.replace(second=0, microsecond=0).timestamp()
    wait(lambda: e.state()["items"][0]["sure"])


def test_programme_of_clara(e, monkeypatch):
    import io
    import json as j
    raw = {"days": [{"date": str(date.today()), "shows": [{"title": "Night", "start_time": "00:01", "end_time": "06:00"}, {"title": "Late", "start_time": "22:00", "end_time": "23:59"}]}]}
    e.conf["schedule"] = "http://clara.test/schedule"
    monkeypatch.setattr("clara_playout.scheduler.urllib.request.urlopen", lambda *a, **k: io.BytesIO(j.dumps(raw).encode()))
    shows = wait(lambda: (lambda found: found if len(found) == 2 else None)(e.week()["days"][0]["shows"]))      # it is asked in the background
    assert [(s["title"], s["from"], s["to"]) for s in shows] == [("Night", 0, 21600), ("Late", 79200, 86400)]
    raw["days"][0]["shows"].pop()
    e.scheduler.refresh()
    assert len(e.week()["days"][0]["shows"]) == 1
    monkeypatch.setattr("clara_playout.scheduler.urllib.request.urlopen", lambda *a, **k: (_ for _ in ()).throw(OSError()))
    e.scheduler.refresh()
    assert len(e.week()["days"][0]["shows"]) == 1 and e.week()["error"]
