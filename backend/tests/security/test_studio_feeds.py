"""Cameras and microphones of the Studio on one computer for the Studio on another one, through this server."""
import threading
import time

import pytest

import feeds
from test_customers import boss, member, new_customer, studio  # noqa: F401

CAM = {"id": "camera:1", "name": "Webcam", "kind": "camera"}


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(feeds, "WAIT", 0.3)
    feeds.FEEDS._feeds.clear()


def tell(s, computer, sources=(), studio_id=None, **more):
    r = s.post("/api/studio/live", json={"computer": computer, "studio": studio_id or computer, "sources": list(sources), **more})
    assert r.status_code == 200, r.text
    return r.json()


def test_a_camera_goes_to_another_computer(api, boss):  # noqa: F811
    s, _ = studio(api, boss)
    tell(s, "hall", [CAM])
    news = tell(s, "studio")
    assert news["studios"] == [{"computer": "hall", "sources": [CAM]}] and news["wanted"] == []
    send = lambda data, **q: s.post("/api/studio/feed", params={"computer": "hall", "source": "camera:1", **q}, content=data).json()  # noqa: E731
    get = lambda after=0, **q: s.get("/api/studio/feed", params={"computer": "hall", "source": "camera:1", "after": after, **q})  # noqa: E731
    assert send(b"early", start=1) == {"wanted": False}     # nobody asked for it
    assert get().status_code == 204
    assert tell(s, "hall", [CAM])["wanted"] == ["camera:1"]
    send(b"half")       # nobody can begin here
    assert get().status_code == 204
    send(b"one", start=1), send(b"two")
    r = get()
    assert r.content == b"onetwo"
    number = int(r.headers["X-Piece"])
    assert get(number).status_code == 204
    late = threading.Timer(0.1, send, (b"three",))
    late.start()
    assert get(number).content == b"three"
    send(b"four", start=1)
    assert get(5).content == b"four"    # too far behind: from the newest place to begin
    send(b"", error="Used by another program")
    r = get(int(get(number).headers["X-Piece"]))
    assert (r.status_code, r.json()["detail"]) == (409, "Used by another program")
    assert get(source="camera:2").status_code == 404 and get(computer="attic").status_code == 404
    # No longer shared.
    tell(s, "hall")
    assert get().status_code == 404
    assert s.post("/api/studio/feed", params={"computer": "hall", "source": "camera:1"}, content=b"x" * (feeds.MAX_PIECE + 1)).status_code == 413


def test_two_computers_with_the_same_name(api, boss):  # noqa: F811
    s, _ = studio(api, boss)
    tell(s, "PC", [CAM], "a")
    assert tell(s, "PC", [], "b") == {"watched": False, "name_taken": True}
    assert "name_taken" not in tell(s, "PC", [CAM], "a")
    # A Studio from before this knows nothing of it, and hears nothing about it.
    assert s.post("/api/studio/live", json={"computer": "old"}).json() == {"watched": False}
    assert [o["computer"] for o in tell(s, "new")["studios"]] == ["PC"]


def test_only_for_the_same_account_and_customer(api, boss):  # noqa: F811
    cid, _ = new_customer(boss, "Bakery")
    did, _ = new_customer(boss, "Butcher")
    c, _ = member(api, boss, "operator", cid)
    d, _ = member(api, boss, "operator", did)
    mine, theirs, koodh = studio(api, c)[0], studio(api, d)[0], studio(api, boss)[0]
    tell(mine, "hall", [CAM])
    place = {"computer": "hall", "source": "camera:1"}
    assert mine.get("/api/studio/feed", params=place).status_code == 204
    assert mine.post("/api/studio/feed", params={**place, "start": 1}, content=b"secret").json() == {"wanted": True}
    for other in (theirs, koodh):
        assert tell(other, "spy")["studios"] == []
        assert other.get("/api/studio/feed", params=place).status_code == 404
        tell(other, "hall", [CAM])      # the same name and source
        assert other.get("/api/studio/feed", params=place).status_code == 204
        other.post("/api/studio/feed", params={**place, "start": 1}, content=b"false")
    assert mine.get("/api/studio/feed", params=place).content == b"secret"
    for nobody in (api.session(), c):   # a browser has no key of a Studio
        assert nobody.get("/api/studio/feed", params=place).status_code == 401
        assert nobody.post("/api/studio/feed", params=place, content=b"x").status_code in (401, 403)


def test_the_memory_has_a_limit(monkeypatch):
    f = feeds.Feed()
    monkeypatch.setattr(feeds, "MAX_FEED", 10)
    for _ in range(5):
        f.add(b"1234", True)
    assert sum(len(p.data) for p in f.pieces) <= 10
    monkeypatch.setattr(feeds, "KEEP", 0.05)
    time.sleep(0.1)
    assert f.after(0) == []
