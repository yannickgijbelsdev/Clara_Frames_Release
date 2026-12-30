"""The news, with a real SFTP server on this computer."""
import os
import socket
import threading
import time
from datetime import datetime, timedelta

import numpy as np
import paramiko
import pytest

from clara_playout import config, news
from clara_playout.clock import RATE
from clara_playout.config import Problem
from test_ads import ALL, soon
from test_engine import beep, files, home, studio, warm  # noqa: F401
from tools import wait, write_wav

SPEAK, MUSIC, PING = 1000, 300, 3000    # Hz


class Login(paramiko.ServerInterface):
    def check_auth_password(self, user, password):
        return paramiko.AUTH_SUCCESSFUL if (user, password) == ("radio", "test") else paramiko.AUTH_FAILED

    def check_channel_request(self, *_):
        return paramiko.OPEN_SUCCEEDED

    def get_allowed_auths(self, _):
        return "password"


class Door(socket.socket):
    key = None


def serve(root, key):
    class Files(paramiko.SFTPServerInterface):
        def list_folder(self, path):
            try:
                return [paramiko.SFTPAttributes.from_stat(f.stat(), f.name) for f in (root / path.strip("/")).iterdir()]
            except OSError as e:
                return paramiko.SFTPServer.convert_errno(e.errno)

        def stat(self, path):
            return paramiko.SFTPAttributes.from_stat(os.stat(root / path.strip("/")))

        def open(self, path, flags, attr):
            handle = paramiko.SFTPHandle(flags)
            handle.readfile = open(root / path.strip("/"), "rb")
            handle.stat = lambda: self.stat(path)
            return handle
    door = Door()
    door.bind(("127.0.0.1", 0))
    door.listen()
    door.key = key

    def talk(s):
        t = paramiko.Transport(s)
        t.add_server_key(door.key)
        t.set_subsystem_handler("sftp", paramiko.SFTPServer, Files)
        try:
            t.start_server(server=Login())
        except (paramiko.SSHException, EOFError):
            pass

    def loop():
        while True:
            try:
                s, _ = door.accept()
            except OSError:
                return
            threading.Thread(target=talk, args=(s,), daemon=True).start()       # one that hangs does not hold up the next, as on a real server
    threading.Thread(target=loop, daemon=True).start()
    return door


@pytest.fixture
def e(studio, home, tmp_path):  # noqa: F811
    e = studio()
    e.ids = files(e, home, [*[(f"song{n}", "song", 60) for n in range(4)], ("open", "jingle", 1), ("close", "jingle", 1), ("ping", "jingle", 0.5),
                            ("bed", "jingle", 3), ("sunny", "jingle", 4)])
    e.root = tmp_path / "server"
    (e.root / "news").mkdir(parents=True)
    e.door = serve(e.root, paramiko.ECDSAKey.generate())
    yield e
    e.door.close()


def record(e, name, seconds=2.0, hours=0):
    f = e.root / "news" / name
    write_wav(f, beep(seconds, SPEAK))
    at = time.time() - hours * 3600
    os.utime(f, (at, at))


def connect(e, **more):
    e.save_news_source(**{"kind": "sftp", "host": "127.0.0.1", "port": e.door.getsockname()[1], "user": "radio", "password": "test", "folder": "news", **more})


def every_hour(e, at):
    e.save_news_time(first=at.hour, minute=at.minute, days=ALL)


def strength(sound, hz):
    """How loud one tone is, per tenth of a second."""
    size = RATE // 10
    parts = sound[:len(sound) // size * size, 0].reshape(-1, size)
    return np.abs(parts @ np.exp(-2j * np.pi * hz * np.arange(size) / RATE)) / size * 2


def test_music_goes_under_the_voice_and_a_sound_between():
    voice, bed, ping = beep(3, SPEAK), beep(1, MUSIC), beep(0.5, PING)
    out = news.mix([(voice, bed, "a"), (voice, bed, "a"), (voice, beep(1, 500), "b")], between=(ping, len(ping)), bed_level=-16)
    speak, music, other, pings = (strength(out, hz) for hz in (SPEAK, MUSIC, 500, PING))
    assert speak[4] < 0.01 and music[4] > 0.05                  # first only music
    assert speak[20] > 0.15 and 0.02 < music[20] < 0.04         # 16 dB under the voice, also after it went round
    first = np.flatnonzero(pings > 0.1)
    assert speak[first[1]] < 0.02 and music[first[1]] > 0.05    # between two items of the same kind the music goes on
    assert other[20] < 0.01 and other[-25] > 0.02 and music[-25] < 0.01     # the weather has its own
    assert np.abs(out[-100:]).max() < 0.01 and np.abs(out).max() < 0.9


def test_the_parts_come_in_order_with_their_own_music(e):
    for name in ("10 sport.wav", "2 politics.wav", "weer.wav", "1 opening.wav"):
        record(e, name)
    record(e, "old.wav", hours=30)
    (e.root / "news" / "readme.txt").write_text("no sound")
    parts = e.conf["news"]["parts"]
    e.save_news(sounds={"open": e.ids["open"], "between": e.ids["ping"], "close": e.ids["close"]},
                parts=[{**parts[0], "beds": [e.ids["bed"], e.ids["sunny"]]}, {**parts[1], "beds": [e.ids["sunny"]]}])
    connect(e)
    e.save_news(one=False)
    e.refresh_news()
    status = e.state()["news"]["status"]
    assert status["error"] == ""
    assert [i["file"] for i in status["items"]] == ["1 opening.wav", "2 politics.wav", "10 sport.wav", "weer.wav"]
    assert [i["bed"] for i in status["items"]] == [e.ids[n] for n in ("bed", "sunny", "bed", "sunny")]
    assert 12 < status["seconds"] < 16
    assert "test" not in str(e.state()["news"]) and e.state()["news"]["source"]["has_password"]
    # Nothing changed: the same bulletin. It is not in the way in the database.
    e.refresh_news()
    assert e.state()["news"]["status"]["media"] == status["media"]
    assert all(r["kind"] != "news" for r in e.search(limit=500)["rows"])


def test_the_bulletin_is_in_the_playlist_at_its_time_and_takes_the_latest(e):
    at = soon(3)
    record(e, "one.wav")
    connect(e)
    every_hour(e, at)
    e.add([e.ids[f"song{n}"] for n in range(4)])
    warm(e)
    e.play()
    e.refresh_news()
    found = [i for i in e.items if i.get("news")]
    assert [i["hard"] for i in found] == [at.timestamp()] and found[0]["title"] == f"News {at:%H:%M}"
    first = found[0]["media"]
    e._replan()
    assert e.plan.rows[found[0]["id"]]["at"] == at.timestamp()
    record(e, "two.wav")
    e.refresh_news()
    again = [i for i in e.items if i.get("news")]
    assert len(again) == 1 and again[0]["id"] == found[0]["id"] and again[0]["media"] != first
    # The next recording is still being written: what was there stays, on the same place.
    grows, busy = e.root / "news" / "three.wav", threading.Event()

    def write():
        while not busy.wait(0.05):
            with open(grows, "ab") as f:
                f.write(bytes(4800))
    for name in "one.wav", "two.wav":
        (e.root / "news" / name).unlink()
    threading.Thread(target=write, daemon=True).start()
    wait(grows.exists)
    e.refresh_news()
    busy.set()
    assert "being written" in e.state()["news"]["status"]["error"] and [(i["id"], i["media"]) for i in e.items if i.get("news")] == [(found[0]["id"], again[0]["media"])]
    # The server is gone: what was there stays.
    connect(e, port=1)
    e.refresh_news()
    assert "does not answer" in e.state()["news"]["status"]["error"] and [i["media"] for i in e.items if i.get("news")] == [again[0]["media"]]
    # Somebody takes it out: it does not come back.
    e.remove(ids=[again[0]["id"]])
    e.refresh_news()
    assert not [i for i in e.items if i.get("news")]


def test_old_news_is_never_on_air(e):
    at = soon(3)
    record(e, "one.wav", hours=5)
    connect(e)
    every_hour(e, at)
    e.refresh_news()
    assert e.state()["news"]["status"]["error"] == "There are no new recordings" and not e.items
    e.save_news(hours=8)
    e.refresh_news()
    assert len(e.items) == 1
    (e.root / "news" / "one.wav").unlink()
    e.refresh_news()
    assert not e.items


def test_one_damaged_recording_does_not_stop_the_news(e):
    record(e, "one.wav")
    (e.root / "news" / "two.mp3").write_bytes(b"nonsense" * 500)
    connect(e)
    e.save_news(one=False)
    e.refresh_news()
    status = e.state()["news"]["status"]
    assert status["media"] and [bool(i["problem"]) for i in status["items"]] == [False, True]


def speech(*parts, noise=0.0015):
    """Seconds of voice, and as negative numbers seconds of only the room."""
    rng, sound = np.random.default_rng(1), []
    for p in parts:
        t = np.arange(round(abs(p) * RATE)) / RATE
        x = np.zeros(len(t)) if p < 0 else 0.25 * np.sin(2 * np.pi * SPEAK * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 4 * t))
        sound.append(x + noise * rng.standard_normal(len(t)))
    return np.repeat(np.concatenate(sound)[:, None], 2, axis=1)


def test_one_recording_is_split_where_it_is_silent(e):
    # Three news items and the weather. Pauses of half a second are only breaths, and there is a click in one silence.
    sound = speech(-0.7, 4, -0.5, 3, -1.5, 5, -1.4, 2, -0.6, 2, -1.6, 4, -2)
    click = round((0.7 + 4 + 0.5 + 3 + 0.8) * RATE)
    sound[click:click + 200] = 0.3
    f = e.root / "news" / "bulletin.wav"
    write_wav(f, sound)
    record(e, "older.wav", hours=1)
    parts = e.conf["news"]["parts"]
    e.save_news(sounds={"between": e.ids["ping"]}, parts=[{**parts[0], "beds": [e.ids["bed"]]}, {**parts[1], "beds": [e.ids["sunny"]]}])
    connect(e)
    e.refresh_news()
    items = e.state()["news"]["status"]["items"]
    assert [i["part"] for i in items] == ["News", "News", "News", "Weather"] and {i["file"] for i in items} == {"bulletin.wav"}
    assert [i["seconds"] for i in items] == pytest.approx([7.5, 5, 4.6, 4], abs=0.3)
    assert [i["bed"] for i in items] == [e.ids[n] for n in ("bed", "bed", "bed", "sunny")]
    # Shorter silences: more items. The last one can also be news.
    e.save_news(silence=0.4, last="")
    e.refresh_news()
    items = e.state()["news"]["status"]["items"]
    assert len(items) == 6 and {i["part"] for i in items} == {"News"}
    e.save_news(silence=4)
    e.refresh_news()
    assert [i["part"] for i in e.state()["news"]["status"]["items"]] == ["News"]


def test_date_and_hour_in_the_name(e):
    now = datetime.now()
    later = now + timedelta(hours=1)
    for t in (now, later):
        record(e, f"news_{t:%H}.wav")
    connect(e, files="news_{hh}.*")
    e.refresh_news()
    assert [i["file"] for i in e.state()["news"]["status"]["items"]] == [f"news_{now:%H}.wav"]


def test_the_password_only_goes_to_the_server_that_is_known(e):
    record(e, "one.wav")
    connect(e, password="wrong")
    e.refresh_news()
    assert "user name and password" in e.state()["news"]["status"]["error"]
    connect(e)
    e.refresh_news()
    assert not e.state()["news"]["status"]["error"] and config.load()["news"]["source"]["key"]
    e.door.key = paramiko.ECDSAKey.generate()
    e.refresh_news()
    assert "differently" in e.state()["news"]["status"]["error"]
    e.trust_news_server()
    e.refresh_news()
    assert not e.state()["news"]["status"]["error"]
    with pytest.raises(Problem, match="password again"):
        e.save_news_source(kind="sftp", host="elsewhere.test", user="radio")


def test_a_folder_on_this_computer(e):
    record(e, "one.wav")
    e.save_news_source(kind="folder", folder=str(e.root / "news"))
    e.refresh_news()
    assert e.state()["news"]["status"]["media"]
    e.save_news_source(kind="folder", folder=str(e.root / "gone"))
    e.refresh_news()
    assert "does not exist" in e.state()["news"]["status"]["error"]


def test_it_happens_by_itself(studio, home, tmp_path):  # noqa: F811
    e = studio()
    e.root = tmp_path / "server"
    (e.root / "news").mkdir(parents=True)
    record(e, "one.wav")
    e.save_news_source(kind="folder", folder=str(e.root / "news"))
    every_hour(e, soon(3))
    wait(lambda: [i for i in e.items if i.get("news")])
