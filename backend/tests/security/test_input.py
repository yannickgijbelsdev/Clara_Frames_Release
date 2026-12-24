import io
import json

import pytest

import server


def source(c, url, **kw):
    r = c.post("/api/sources", json={"name": "s", "url": url, "format": "text", **kw})
    return c.post(f"/api/sources/{r.json()['id']}/test").json() if r.status_code == 200 else r.json()


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "0.0.0.0", "[::1]", "[::ffff:127.0.0.1]", "2130706433"])
def test_sources_cannot_reach_the_server_itself(attacker, internal, host):
    assert "internal-only" not in json.dumps(source(attacker, f"http://{host}:{internal}/"))


@pytest.mark.parametrize("ip", ["10.0.0.5", "192.168.1.1", "172.17.0.1", "169.254.169.254", "100.64.0.1",
                                "fd00::1", "fe80::1", "::1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "224.0.0.1"])
def test_private_addresses_are_blocked(ip):
    assert not server.is_public_ip(ip)


def test_public_addresses_are_allowed():
    assert server.is_public_ip("77.75.48.93") and server.is_public_ip("2606:4700::1111")


def test_dns_name_pointing_inside_is_blocked(attacker, internal, monkeypatch):
    import socket
    real = socket.getaddrinfo
    monkeypatch.setattr(socket, "getaddrinfo", lambda h, *a, **k: real("127.0.0.1" if h == "rebind.example" else h, *a, **k))
    assert "internal-only" not in json.dumps(source(attacker, f"http://rebind.example:{internal}/"))


def test_allow_list_opens_one_host(attacker, internal, monkeypatch):
    monkeypatch.setattr(server, "SOURCE_ALLOWED_HOSTS", {"127.0.0.1"})
    assert "internal-only" in json.dumps(source(attacker, f"http://127.0.0.1:{internal}/"))


def test_only_websites_from_the_hosts_file_on_web_ports(monkeypatch, tmp_path):
    import socket
    from types import SimpleNamespace
    hosts = tmp_path / "hosts"
    hosts.write_text("127.0.0.1 localhost\n172.17.0.1 clr.example.com grk.example  # sites\n172.17.0.1 host.docker.internal\n172.18.0.3 a1b2c3\n")
    monkeypatch.setattr(server, "HOSTS_FILE", hosts)
    monkeypatch.setattr(socket, "getaddrinfo", lambda h, p, **k: [(2, 1, 6, "", ("172.17.0.1", p))])
    monkeypatch.setattr(server.urllib3.util.connection, "create_connection", lambda *a, **k: "connected")

    def connect(host, port):
        return server._connect_public(SimpleNamespace(_dns_host=host, port=port, timeout=1, source_address=None, socket_options=None))
    assert connect("clr.example.com", 443) == "connected"
    for host, port in (("clr.example.com", 27017), ("evil.example", 443), ("localhost", 80),
                       ("host.docker.internal", 80), ("a1b2c3", 80), ("172.17.0.1", 443)):
        with pytest.raises(server.BlockedAddress):
            connect(host, port)


def test_source_method_is_limited(attacker):
    r = attacker.post("/api/sources", json={"name": "s", "url": "https://example.com", "method": "DELETE"})
    assert r.status_code == 422


def test_overlay_page_cannot_be_broken_out_of(api, attacker):
    evil = "</script><script>alert(1)</script>"
    s = attacker.post("/api/scenes", json={"name": evil, "elements": [
        {"id": "e", "type": "text", "props": {"text": evil}}]}).json()
    html = api.session().get(f"/api/public/scene/{s['public_token']}/overlay").text
    assert evil not in html and "\\u003c/script" in html


def test_overlay_page_checks_frame_urls(api, attacker):
    s = attacker.post("/api/scenes", json={"name": "s"}).json()
    r = api.session().get(f"/api/public/scene/{s['public_token']}/overlay")
    assert "fr.src=safeUrl(p.url)" in r.text and "node.src=safeUrl(ov.url)" in r.text
    assert "object-src 'none'" in r.headers["content-security-policy"]
    assert "cdn.jsdelivr.net" not in r.text


@pytest.fixture
def form(attacker):
    return attacker.post("/api/forms", json={"name": "f", "fields": [
        {"key": "msg", "label": "Message", "type": "text", "required": True},
        {"key": "song", "label": "Song", "type": "song_pick", "max": 2}]}).json()


def test_public_form_limits_size(api, form):
    url, c = f"/api/public/form/{form['public_token']}/submit", api.session()
    assert c.post(url, json={"msg": "x" * 6000}).status_code == 422
    assert c.post(url, json={"msg": "x" * 400_000}).status_code == 413
    assert c.post(url, json={"msg": "x", **{f"k{i}": "y" for i in range(500)}}).status_code == 422
    assert c.post(url, json={"msg": {"a": {"b": "c"}}}).status_code == 422


def test_public_form_still_accepts_normal_input(api, attacker, form):
    song = {"id": 1, "trackName": "Song", "artistName": "Artist", "artworkUrl100": "https://a.example/x.jpg",
            "preview": "javascript:alert(1)"}
    r = api.session().post(f"/api/public/form/{form['public_token']}/submit",
                           json={"msg": "hi", "song": json.dumps([song]), "extra": "kept", "agree": True})
    assert r.status_code == 200, r.text
    d = attacker.get("/api/submissions").json()[0]["data"]
    assert d["msg"] == "hi" and d["extra"] == "kept" and d["agree"] is True
    assert d["song"][0]["trackName"] == "Song" and d["song"][0]["artworkUrl100"].startswith("https://")
    assert not d["song"][0].get("preview")


def test_form_rate_limit_cannot_be_dodged_with_a_header(api, form):
    c = api.session()
    codes = [c.post(f"/api/public/form/{form['public_token']}/submit", json={"msg": "x"},
                    headers={"X-Forwarded-For": f"8.8.4.{i}, 81.82.83.84"}).status_code for i in range(10)]
    assert codes[0] == 200 and codes[-1] == 429


def test_upload_extension_follows_the_type(attacker, monkeypatch):
    class S3:
        def put_object(self, **kw):
            pass
    monkeypatch.setattr(server, "get_s3", lambda: S3())
    r = attacker.post("/api/uploads", files={"file": ("evil.html", io.BytesIO(b"\x89PNG\r\n\x1a\n"), "image/png")})
    assert r.json()["key"].endswith(".png")
    r = attacker.post("/api/uploads", files={"file": ("a.png", io.BytesIO(b"x" * (11 * 1024 * 1024)), "image/png")})
    assert r.status_code == 400


def test_security_headers(api):
    h = api.session().get("/api/auth/me").headers
    assert h["x-content-type-options"] == "nosniff" and h["cache-control"] == "no-store"
    assert "max-age" in h["strict-transport-security"] and h["referrer-policy"]


def test_public_endpoints_stay_open_for_websites(api, form):
    r = api.session().get(f"/api/public/form/{form['public_token']}", headers={"Origin": "https://station.example"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "*"
    assert "access-control-allow-credentials" not in r.headers
    r = api.session().post(f"/api/public/form/{form['public_token']}/submit", json={"msg": "hi"},
                           headers={"Origin": "https://station.example", "Sec-Fetch-Site": "cross-site"})
    assert r.status_code == 200
