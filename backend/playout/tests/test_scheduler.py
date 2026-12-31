import time
from datetime import date, datetime, timedelta

import pytest

from clara_playout.config import Problem
from test_engine import files, home, item, studio, warm  # noqa: F401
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
    e.library.save_show({"id": "y", "title": "Later", "from": start.hour * 3600 + start.minute * 60 + 60, "to": start.hour * 3600 + start.minute * 60 + 120, "date": str(now.date())})
    e.scheduler.feed()
    assert not e.state()["items"]           # only ten minutes before it starts
    about = e.state()["shows"]
    assert about["next"]["title"] == "Soon" and about["next"]["full"] and not about["next"]["loaded"]
    news = e._new(e.library.get(e.search(kind="jingle")["rows"][0]["id"]), news="n", hard=start.replace(second=0, microsecond=0).timestamp() + 30)
    e.items.append(news)
    with pytest.raises(Problem):
        e.load_hour(f"{now.date()}/y")      # nothing in it, and it is not its turn
    e.load_hour(f"{now.date()}/x")          # unless somebody wants it now
    with pytest.raises(Problem, match="already"):
        e.load_hour(f"{now.date()}/x")
    e.scheduler.feed()
    e.scheduler.feed()
    assert e.state()["shows"]["next"]["loaded"]
    assert 0 < [i["news"] for i in e.state()["items"]].index(True)      # the news goes on in the middle of the show
    items = [i for i in e.state()["items"] if not i["news"]]
    assert len({i["id"] for i in items}) == len(items) >= 3
    assert items[0]["hard"] == start.replace(second=0, microsecond=0).timestamp()
    wait(lambda: e.state()["items"][0]["sure"])


def test_a_show_goes_to_the_playlist_by_itself(e):
    now = datetime.now()
    if now.hour >= 23:
        pytest.skip("Too close to midnight")
    at = now + timedelta(minutes=8)
    e.library.save_show({"id": "x", "title": "Soon", "from": at.hour * 3600 + at.minute * 60, "to": at.hour * 3600 + at.minute * 60 + 60, "date": str(now.date())})
    e.fill()
    e.scheduler.feed()
    assert e.state()["items"][0]["slot"] == f"{now.date()}/x" and e.state()["shows"]["next"]["loaded"]


def test_a_show_that_already_goes_on_goes_to_the_playlist(e):
    now = datetime.now()
    begin = now.hour * 3600 + now.minute * 60 + now.second - 65
    if begin < 0 or begin > 86400 - 400:
        pytest.skip("Too close to midnight")
    e.library.save_show({"id": "x", "title": "Now", "from": begin, "to": begin + 300, "date": str(now.date())})
    e.library.save_show({"id": "y", "title": "Later", "from": begin + 300, "to": begin + 360, "date": str(now.date())})
    songs = e.search(kind="song", limit=20)["rows"]
    key = f"{now.date()}/x"
    with pytest.raises(Problem):
        e.push_hour(key)            # nothing in it
    e.save_hour(key, [{"media": s["id"], "linked": True} for s in songs])      # 20 seconds each, so three are over
    e.add([songs[0]["id"], songs[1]["id"]])
    warm(e)
    e.play()
    start = now.timestamp() - 65
    news = e._new(e.library.get(songs[2]["id"]), news="n", hard=start + 180)
    e.items.append(news)
    e.save_hour(f"{now.date()}/y", [{"media": songs[3]["id"]}])
    e.scheduler.feed()          # the next show is there already
    assert not e.hour(key)["fed"] and e.hour(key)["live"]
    planned = [i["media"] for i in e.hour(key)["items"]]
    done = e.push_hour(key)
    assert done["items"] == e.hour(key)["sends"] and 7 <= done["items"] <= 9
    items = wait(lambda: (lambda found: found if all(i["at"] for i in found) else None)(e.state()["items"]))
    assert items[0]["state"] == "playing"
    at = items.index(next(i for i in items if i["news"]))
    sent = [i for i in items[1:] if not i["news"]]
    assert [i["media"] for i in sent[:done["items"]]] == planned[-done["items"]:]
    assert abs(items[1]["at"] - items[0]["end"]) < 0.1 and 2 < at < done["items"]      # the news stays at its time, in between
    assert sent[done["items"]]["media"] == songs[1]["id"]       # what waited comes after it
    e.push_hour(key)            # again: not twice
    assert len(e.state()["items"]) == len(items) and e.hour(key)["fed"]
    with pytest.raises(Problem):
        e.push_hour(f"{now.date()}/y")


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
