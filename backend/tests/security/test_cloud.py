"""Broadcasts from the server: who may do it, what stays secret, how much runs, and what an update does."""
import cloud
import pytest
import server


class FakeBroadcast:
    def __init__(self, spec, page, key):
        self.spec, self.page, self.key = spec, page, key
        self.state, self.error, self.live_since, self.cpu, self.fps, self.light, self.drawn, self.plain = "starting", "", None, 0, None, False, 1, False
        self.stopped, self.volume, self.processed = False, None, [(1, {"lufs": -16.0})]

    def set_sound(self, processing=None, volume=None):
        self.settings = processing or getattr(self, "settings", None)
        self.volume = self.volume if volume is None else volume

    def sound(self):
        return [(1, -12.0, -14.0)]

    def start(self):
        self.state = "running"

    def stop(self, wait=0):
        self.stopped = True


@pytest.fixture(autouse=True)
def no_browser(monkeypatch):
    monkeypatch.setattr(cloud, "Broadcast", FakeBroadcast)
    monkeypatch.setattr(cloud, "check_public", lambda url: None)
    monkeypatch.setattr(cloud, "too_busy", lambda: False)
    server.BROADCASTS.clear()
    yield
    server.BROADCASTS.clear()


def tick(api, told=None):
    api.db(lambda: server.cloud_tick({} if told is None else told))


def make(c, name="Live", scene=None, **more):
    ws = c.get("/api/workspaces").json()[0]["id"]
    scene = scene or c.post("/api/scenes", json={"name": "S", "workspace_id": ws}).json()["id"]
    return {"workspace_id": ws, "name": name, "source": {"kind": "scene", "id": scene}, "key": "top-secret",
            "dest": {"kind": "rtmp", "url": "rtmps://live.example.com/app"}, **more}


def stored(api, sid):
    return api.db(lambda: server.db.cloud_streams.find_one({"id": sid}))


def test_the_stream_key_stays_on_the_server(api, victim):
    r = victim.post("/api/cloud/streams", json=make(victim))
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    assert r.json()["has_key"] and "top-secret" not in r.text + victim.get("/api/cloud").text
    doc = stored(api, sid)
    assert "top-secret" not in str(doc) and cloud.unseal(doc["key"], server.JWT_SECRET) == "top-secret"
    # Without a new key the old one stays, but it never goes to another server.
    body = make(victim, key=None)
    assert victim.put(f"/api/cloud/streams/{sid}", json=body).json()["has_key"]
    assert stored(api, sid)["key"]
    body["dest"]["url"] = "rtmps://evil.example/app"
    victim.put(f"/api/cloud/streams/{sid}", json=body)
    assert stored(api, sid)["key"] == ""


def test_only_your_own(api, victim, attacker):
    body = make(victim)
    sid = victim.post("/api/cloud/streams", json=body).json()["id"]
    assert attacker.get("/api/cloud").json()["streams"] == []
    for method, path in (("PUT", ""), ("DELETE", ""), ("POST", "/start"), ("POST", "/stop"), ("GET", "/picture")):
        assert attacker.request(method, f"/api/cloud/streams/{sid}{path}", json=make(attacker)).status_code == 404
    assert attacker.post("/api/cloud/streams", json=make(attacker, scene=body["source"]["id"])).status_code == 400


@pytest.mark.parametrize("change", [
    {"dest": {"kind": "rtmp", "url": "http://a.b/c"}}, {"dest": {"kind": "clara", "site": "x", "endpoint": "y"}},
    {"sound_url": "http://radio.example/live"}, {"sound_url": "file:///etc/passwd"}, {"timezone": "Nowhere/At all"},
    {"key": "a b"}, {"background": "red;}"}, {"format": "4k"}, {"timezone": "../../etc/passwd"}])
def test_wrong_settings(victim, change):
    assert victim.post("/api/cloud/streams", json=make(victim, **change)).status_code in (400, 422)


def test_from_start_to_stop(api, victim, monkeypatch):
    sid = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    page = "/api/public/cloud/" + stored(api, sid)["page_token"]
    assert api.session().get(page).status_code == 404  # only there during a broadcast
    assert victim.post(f"/api/cloud/streams/{sid}/start").json()["state"] == "starting"
    tick(api)
    running = server.BROADCASTS[sid]
    assert running.key == "top-secret" and running.page == "https://testserver" + page
    now = api.session().get(page + "/now").json()
    assert now["src"].startswith("/api/public/scene/") and (now["width"], now["height"]) == (1920, 1080)
    api.session().get(page + "/now?fps=3.5&size=0.5")
    shown = victim.get("/api/cloud").json()["streams"][0]
    assert shown["state"] == "running" and shown["fps"] == 3.5 and shown["drawn"] == 0.5
    # What it shows can change on air, where it goes can't.
    other = make(victim, key=None, background="#112233")
    assert victim.put(f"/api/cloud/streams/{sid}", json=other).status_code == 200
    assert api.session().get(page + "/now").json()["src"] != now["src"]
    assert victim.put(f"/api/cloud/streams/{sid}", json={**other, "format": "1080p25"}).status_code == 409
    assert victim.put(f"/api/cloud/streams/{sid}", json=make(victim)).status_code == 409
    assert victim.delete(f"/api/cloud/streams/{sid}").status_code == 409
    victim.post(f"/api/cloud/streams/{sid}/stop")
    tick(api)
    assert sid not in server.BROADCASTS
    assert victim.delete(f"/api/cloud/streams/{sid}").status_code == 200


def test_there_is_a_maximum_for_everyone_together(api, victim, attacker, monkeypatch):
    monkeypatch.setattr(cloud, "CAPACITY", 2)
    big = attacker.post("/api/cloud/streams", json=make(attacker, format="1080p25")).json()["id"]
    small = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    assert victim.post(f"/api/cloud/streams/{small}/start").status_code == 200
    assert attacker.post(f"/api/cloud/streams/{big}/start").status_code == 409
    monkeypatch.setattr(cloud, "too_busy", lambda: True)
    victim.post(f"/api/cloud/streams/{small}/stop")
    assert victim.post(f"/api/cloud/streams/{small}/start").status_code == 503


def test_it_continues_after_an_update_and_says_so(api, victim, monkeypatch):
    sid = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    victim.post(f"/api/cloud/streams/{sid}/start")
    told = {}
    tick(api, told), tick(api, told)
    assert stored(api, sid)["alive_at"] and not stored(api, sid)["notes"]
    server.BROADCASTS.clear()  # the new server knows nothing yet
    told = {}
    tick(api, told), tick(api, told)
    assert server.BROADCASTS[sid].state == "running"
    assert "updated" in victim.get("/api/cloud").json()["streams"][0]["notes"][0]["text"]
    # The backup server gets a copy of the database, and may not start a second one.
    server.BROADCASTS.clear()
    monkeypatch.setattr(cloud, "this_machine", lambda: "backup")
    tick(api)
    assert not server.BROADCASTS and "restarted" in victim.get("/api/cloud").json()["streams"][0]["error"]


def test_clara_keys(api, victim, monkeypatch):
    asked = []

    def call(key, method, path, data):
        asked.append((key, method, path, data))
        return {"site": {"id": "s1", "name": "GRK"}, "endpoints": [{"id": "e1", "name": "Live"}]}
    monkeypatch.setattr(server, "call_clara", call)
    assert victim.post("/api/cloud/clara/connect_clara", json={"key": "clv_secret"}).json() == "s1"
    assert victim.post("/api/cloud/clara/clara_endpoints", json={"site": "s1"}).json()[0]["id"] == "e1"
    assert {a[0] for a in asked} == {"clv_secret"}
    assert "clv_secret" not in str(api.db(lambda: server.db.cloud_clara.find_one({}))) + victim.get("/api/cloud").text
    dest = {"kind": "clara", "site": "s1", "endpoint": "e1", "endpoint_name": "Live"}
    sid = victim.post("/api/cloud/streams", json=make(victim, key=None, dest=dest)).json()["id"]
    assert victim.post("/api/cloud/clara/disconnect_clara", json={"site": "s1"}).status_code == 409
    victim.post(f"/api/cloud/streams/{sid}/start")
    tick(api)
    assert server.BROADCASTS[sid].key == "clv_secret" and server.BROADCASTS[sid].spec["endpoint"] == "e1"


def test_a_video_of_the_library(api, victim, attacker):
    async def add():
        owner = (await server.db.users.find_one({"email": "victim@example.com"}))["_id"]
        await server.db.media.insert_many([
            {"id": "film", "user_id": str(owner), "url": 'https://s3.test/a.mp4"><script>', "is_video": True, "name": "Film"},
            {"id": "photo", "user_id": str(owner), "url": "https://s3.test/a.png", "is_video": False, "name": "Photo"}])
    api.db(add)
    video = {"source": {"kind": "video", "id": "film"}, "background": "#000000"}
    assert attacker.post("/api/cloud/streams", json=make(attacker, **video)).status_code == 400
    assert victim.post("/api/cloud/streams", json=make(victim, source={"kind": "video", "id": "photo"})).status_code == 400
    sid = victim.post("/api/cloud/streams", json=make(victim, **video)).json()["id"]
    victim.post(f"/api/cloud/streams/{sid}/start")
    page = api.session().get("/api/public/cloud/" + stored(api, sid)["page_token"] + "/now").json()["src"]
    r = api.session().get(page)
    assert r.status_code == 200 and "a.mp4" in r.text and "<script>" not in r.text and "muted" not in r.text


def test_only_the_owner_sees_the_sound(api, victim, attacker):
    sid = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    victim.post(f"/api/cloud/streams/{sid}/start")
    tick(api)
    assert victim.get("/api/cloud/sound").json() == {sid: {"levels": [[1, -12.0, -14.0]], "processing": []}}
    assert victim.get(f"/api/cloud/sound?processing={sid}").json()[sid]["processing"] == [[1, {"lufs": -16.0}]]
    assert attacker.get(f"/api/cloud/sound?processing={sid}").json() == {}
    assert api.session().get("/api/cloud/sound").status_code == 401


def test_the_volume_of_a_broadcast(api, victim, attacker):
    sid = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    address = f"/api/cloud/streams/{sid}/volume"
    assert victim.put(address, json={"volume": 0.5}).json()["volume"] == 0.5
    victim.post(f"/api/cloud/streams/{sid}/start")
    tick(api)
    running = server.BROADCASTS[sid]
    assert running.spec["volume"] == 0.5
    victim.put(address, json={"muted": True})
    assert running.volume == 0
    assert victim.put(address, json={"muted": False}).json()["volume"] == 0.5 and running.volume == 0.5
    # Another scene or name leaves the volume alone.
    scene = victim.get("/api/cloud").json()["streams"][0]["source"]["id"]
    assert victim.put(f"/api/cloud/streams/{sid}", json=make(victim, name="New", scene=scene, key=None)).status_code == 200
    assert victim.get("/api/cloud").json()["streams"][0]["volume"] == 0.5
    assert attacker.put(address, json={"volume": 1}).status_code == 404
    for bad in (-1, 2, "loud"):
        assert victim.put(address, json={"volume": bad}).status_code == 422
    assert running.volume == 0.5


def test_the_sound_processing_of_a_broadcast(api, victim, attacker):
    sid = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    address = f"/api/cloud/streams/{sid}/processing"
    assert victim.get("/api/cloud").json()["streams"][0]["processing"]["on"] is False
    bands = [{"amount": 70, "gain": 2, "limit": -12}] * 5
    saved = victim.put(address, json={"on": True, "loudness": None, "bands": bands}).json()["processing"]
    assert saved["on"] and saved["loudness"] is None and saved["bands"] == bands
    victim.post(f"/api/cloud/streams/{sid}/start")
    tick(api)
    running = server.BROADCASTS[sid]
    assert running.spec["processing"] == saved
    victim.put(address, json={"loudness": -14})
    assert running.settings["loudness"] == -14 and running.settings["bands"] == bands
    # A page from before there were limiters in the bands does not send them.
    old = [{"amount": 70, "gain": 2}] * 5
    assert victim.put(address, json={"bands": old}).json()["processing"]["bands"][0]["limit"] == 0
    for bad in ({"loudness": -3}, {"bands": bands[:2]}, {"bands": [{"amount": 1}] * 5}, {"bands": bands * 2}):
        assert victim.put(address, json=bad).status_code in (400, 422)
    assert attacker.put(address, json={"on": False}).status_code == 404
    assert victim.get("/api/cloud").json()["streams"][0]["processing"]["loudness"] == -14


def test_own_presets_for_the_sound(api, victim, attacker):
    ws = victim.get("/api/workspaces").json()[0]["id"]
    preset = {"name": " Kerst ", "workspace_id": ws, "loudness": -14, "width": 120, "bands": [{"amount": 70, "gain": 2, "limit": -12}] * 5}
    saved = victim.post("/api/sound-presets", json=preset).json()
    assert saved["name"] == "Kerst" and saved["loudness"] == -14 and "on" not in saved
    again = victim.post("/api/sound-presets", json={**preset, "loudness": None}).json()
    assert again["id"] == saved["id"]
    address = f"/api/sound-presets?workspace_id={ws}"
    assert victim.get(address).json() == [again] and again["loudness"] is None
    # A broadcast remembers which one it uses.
    sid = victim.post("/api/cloud/streams", json=make(victim)).json()["id"]
    put = victim.put(f"/api/cloud/streams/{sid}/processing", json={"on": True, "preset": saved["id"]})
    assert put.json()["processing"]["preset"] == saved["id"]
    for bad in ({"name": " "}, {"loudness": -3}, {"bands": preset["bands"][:2]}):
        assert victim.post("/api/sound-presets", json={**preset, **bad}).status_code in (400, 422)
    assert attacker.get(address).json() == []
    attacker.delete(f"/api/sound-presets/{saved['id']}")
    assert len(victim.get(address).json()) == 1
    victim.delete(f"/api/sound-presets/{saved['id']}")
    assert victim.get(address).json() == []
