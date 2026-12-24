import re
from pathlib import Path

import pyotp
import pytest

import server
from conftest import PASSWORD

NEW_PASSWORD = "a brand new passphrase"


def test_no_credentials_in_source():
    src = Path(server.__file__).read_text()
    assert not re.search(r'hash_password\(\s*["\']', src)
    assert "admin123" not in src


def test_registration_is_closed(api):
    r = api.session().post("/api/auth/register", json={"email": "x@example.com", "password": PASSWORD})
    assert r.status_code in (403, 404, 405)


def test_login_is_rate_limited(api):
    api.add_user("victim@example.com")
    c = api.session()
    codes = [c.post("/api/auth/login", json={"email": "victim@example.com", "password": f"wrong{i}"},
                    headers={"X-Forwarded-For": f"203.0.113.{i}, 198.51.100.7"}).status_code for i in range(15)]
    assert codes[0] == 401 and codes[-1] == 429


def test_made_up_addresses_do_not_help_and_owner_stays_in(api):
    _, secret = api.add_user("victim@example.com")
    owner = api.login("victim@example.com", secret)
    wrong = {"email": "victim@example.com", "password": "wrong"}
    c = api.session()
    codes = [c.post("/api/auth/login", json=wrong, headers={"X-Forwarded-For": f"8.8.8.{i}"}).status_code for i in range(33)]
    assert codes[0] == 401 and codes[-1] == 429
    r = owner.post("/api/auth/login", json={"email": "victim@example.com", "password": PASSWORD})
    assert r.status_code == 200
    assert api.session().get("/api/auth/me", headers={"Authorization": f"Bearer {owner.cookies['known_device']}"}).status_code == 401


def test_mfa_code_cannot_be_brute_forced(api):
    api.add_user("victim@example.com")
    c = api.session()
    ticket = c.post("/api/auth/login", json={"email": "victim@example.com", "password": PASSWORD}).json()["mfa_ticket"]
    codes = [c.post("/api/auth/mfa/verify", json={"mfa_ticket": ticket, "code": "abcdef"},
                    headers={"X-Forwarded-For": f"8.8.8.{i}"}).status_code for i in range(12)]
    assert codes[0] == 401 and codes[-1] == 429


def test_totp_code_works_once(api):
    _, secret = api.add_user("victim@example.com")
    code = pyotp.TOTP(secret).now()
    out = []
    for _ in range(2):
        c = api.session()
        t = c.post("/api/auth/login", json={"email": "victim@example.com", "password": PASSWORD}).json()["mfa_ticket"]
        out.append(c.post("/api/auth/mfa/verify", json={"mfa_ticket": t, "code": code}).status_code)
    assert out == [200, 401]


def test_backup_code_works_once(api):
    codes, hashes = server.gen_backup_codes(2)
    api.add_user("victim@example.com", backup_codes=hashes)
    out = []
    for _ in range(2):
        c = api.session()
        t = c.post("/api/auth/login", json={"email": "victim@example.com", "password": PASSWORD}).json()["mfa_ticket"]
        out.append(c.post("/api/auth/mfa/verify", json={"mfa_ticket": t, "code": codes[0]}).status_code)
    assert out == [200, 401]


def test_logout_kills_the_token(api, victim):
    token = victim.cookies["access_token"]
    victim.post("/api/auth/logout")
    r = api.session().get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


def test_password_change_ends_other_sessions(api, victim):
    stolen = victim.cookies["access_token"]
    r = victim.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": NEW_PASSWORD})
    assert r.status_code == 200, r.text
    assert api.session().get("/api/auth/me", headers={"Authorization": f"Bearer {stolen}"}).status_code == 401
    assert victim.get("/api/auth/me").status_code == 200


def test_weak_password_is_refused(victim):
    r = victim.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": "123456"})
    assert r.status_code == 400


@pytest.mark.parametrize("path", ["/api/auth/2fa/reset", "/api/auth/2fa/backup-codes"])
def test_2fa_changes_need_the_password(victim, path):
    assert victim.post(path, json={}).status_code in (401, 422)
    assert victim.post(path, json={"current_password": "wrong password"}).status_code == 401
    assert victim.post(path, json={"current_password": PASSWORD}).status_code == 200


def test_2fa_reset_flow(api, victim):
    secret = victim.post("/api/auth/2fa/reset", json={"current_password": PASSWORD}).json()["secret"]
    r = victim.post("/api/auth/2fa/confirm", json={"code": pyotp.TOTP(secret).now()})
    assert r.status_code == 200 and len(r.json()["backup_codes"]) == 8
    assert victim.get("/api/auth/me").status_code == 200


def test_first_login_sets_up_2fa(api):
    api.add_user("new@example.com", mfa=False)
    c = api.session()
    d = c.post("/api/auth/login", json={"email": "new@example.com", "password": PASSWORD}).json()
    assert d["mfa_setup_required"]
    r = c.post("/api/auth/mfa/setup-verify", json={"email": "new@example.com", "password": PASSWORD,
                                                   "code": pyotp.TOTP(d["secret"]).now()})
    assert r.status_code == 200
    assert c.get("/api/auth/me").status_code == 200


def test_cookies_are_not_sent_cross_site(api):
    _, secret = api.add_user("victim@example.com")
    c = api.session()
    t = c.post("/api/auth/login", json={"email": "victim@example.com", "password": PASSWORD}).json()["mfa_ticket"]
    r = c.post("/api/auth/mfa/verify", json={"mfa_ticket": t, "code": pyotp.TOTP(secret).now()})
    cookie = next(h.lower() for h in r.headers.get_list("set-cookie") if h.startswith("access_token="))
    assert "samesite=lax" in cookie and "httponly" in cookie and "secure" in cookie


def test_cross_site_write_is_refused(victim):
    h = {"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"}
    assert victim.post("/api/auth/logout", headers=h).status_code == 403
    assert victim.get("/api/auth/me").status_code == 200


def test_localhost_is_not_a_trusted_origin(api):
    r = api.session().get("/api/auth/me", headers={"Origin": "http://localhost:3000"})
    assert "access-control-allow-origin" not in r.headers


def test_api_docs_are_off(api):
    for p in ("/docs", "/redoc", "/openapi.json"):
        assert api.session().get(p).status_code == 404


def test_only_known_roles(api):
    admin = api.user("boss@example.com", role="admin")
    r = admin.post("/api/users", json={"email": "n@example.com", "password": PASSWORD, "role": "superadmin"})
    assert r.status_code == 422
    assert admin.post("/api/users", json={"email": "n@example.com", "password": "123"}).status_code == 400
    assert admin.post("/api/users", json={"email": "n@example.com", "password": PASSWORD}).status_code == 200
    assert admin.put("/api/users/not-an-id", json={"role": "user"}).status_code == 404


def test_normal_user_cannot_manage_users(victim):
    assert victim.get("/api/users").status_code == 403
    assert victim.post("/api/users", json={"email": "n@example.com", "password": PASSWORD}).status_code == 403


def test_me_leaks_no_secrets(victim):
    me = victim.get("/api/auth/me").json()
    assert not {"password_hash", "totp_secret", "totp_secret_pending", "backup_codes"} & set(me)


def test_leaked_password_must_be_changed_first(api, monkeypatch):
    monkeypatch.setattr(server, "LEAKED_SHA256", {server.sha256_hex("leaked password")})
    _, secret = api.add_user("victim@example.com", password="leaked password")
    c = api.login("victim@example.com", secret, "leaked password")
    assert c.get("/api/auth/me").json()["security_actions"] == ["password"]
    assert c.get("/api/scenes").status_code == 403
    bad = c.post("/api/auth/change-password", json={"current_password": "leaked password", "new_password": "leaked password"})
    assert bad.status_code == 400
    ok = c.post("/api/auth/change-password", json={"current_password": "leaked password", "new_password": NEW_PASSWORD})
    assert ok.status_code == 200
    assert c.get("/api/scenes").status_code == 200


def test_leaked_2fa_secret_must_be_renewed_first(api, monkeypatch):
    secret = pyotp.random_base32()
    monkeypatch.setattr(server, "LEAKED_SHA256", {server.sha256_hex(secret)})
    api.add_user("victim@example.com", totp_secret=secret)
    c = api.login("victim@example.com", secret)
    assert c.get("/api/auth/me").json()["security_actions"] == ["2fa"]
    assert c.get("/api/scenes").status_code == 403
    new = c.post("/api/auth/2fa/reset", json={"current_password": PASSWORD}).json()["secret"]
    assert c.post("/api/auth/2fa/confirm", json={"code": pyotp.TOTP(new).now()}).status_code == 200
    assert c.get("/api/scenes").status_code == 200


def test_startup_seeds_no_default_admin(api):
    async def go():
        await server.seed_admin()
        return await server.db.users.count_documents({})
    assert api.db(go) == 0


def test_startup_disables_the_old_default_admin(api):
    api.add_user("boss@example.com", role="admin")
    _, secret = api.add_user("admin@example.com", role="admin", password="old default")
    c = api.login("admin@example.com", secret, "old default")
    api.db(server.seed_admin)
    assert c.get("/api/auth/me").status_code == 401
    r = api.session().post("/api/auth/login", json={"email": "admin@example.com", "password": "old default"})
    assert r.status_code == 401
