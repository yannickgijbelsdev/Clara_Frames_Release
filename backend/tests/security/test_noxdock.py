"""Admins and Koodh Support come in through Noxdock only, from the first time that worked."""
import hashlib
import hmac
import json
import time
import uuid

import jwt
import pyotp
import pytest

import noxdock
import server
from conftest import PASSWORD

SECRET = "noxdock-test-secret-that-is-long-enough"


@pytest.fixture(autouse=True)
def link(monkeypatch):
    monkeypatch.setenv("NOXDOCK_URL", "https://noxdock.test")
    monkeypatch.setenv("NOXDOCK_SECRET", SECRET)
    noxdock._closed.update(at=0.0, value=False)
    yield
    noxdock._closed.update(at=0.0, value=False)


def ticket(email, secret=SECRET, **claims):
    now = int(time.time())
    return jwt.encode({"aud": "noxdock-login", "iss": "noxdock", "email": email, "sub": "s1", "jti": uuid.uuid4().hex,
                       "iat": now, "exp": now + 60, **claims}, secret, algorithm="HS256")


def come_in(api, email, headers=None, **claims):
    c = api.session()
    return c, c.get("/api/noxdock/login", params={"token": ticket(email, **claims)}, headers=headers, follow_redirects=False)


def sync(api, payload, secret=SECRET):
    body, ts = json.dumps(payload).encode(), int(time.time())
    text = f"{ts}\nPOST\n/api/noxdock/sync\n{hashlib.sha256(body).hexdigest()}".encode()
    sig = hmac.new(secret.encode(), text, hashlib.sha256).hexdigest()
    return api.session().post("/api/noxdock/sync", content=body, headers={"Authorization": f"Noxdock noxdock:{ts}:{sig}"})


def test_only_a_fresh_link_for_a_linked_account_works(api):
    api.add_user("boss@koodh.com", "admin")
    assert come_in(api, "boss@koodh.com")[1].status_code == 403                    # not linked
    assert sync(api, {"staff": [{"email": "Boss@koodh.com", "linked": True}]}, secret="wrong").status_code == 401
    assert sync(api, {"staff": [{"email": "Boss@koodh.com", "linked": True}]}).json()["applied"] == 1
    c, r = come_in(api, "boss@koodh.com")
    assert r.status_code == 303 and r.headers["location"] == "/"
    assert c.get("/api/auth/me").json()["email"] == "boss@koodh.com"
    now = int(time.time())
    for bad in ({"secret": "wrong"}, {"aud": "noxdock-sso"}, {"exp": now - 5}, {"exp": now + 3600}, {"iss": "clara"}):
        assert come_in(api, "boss@koodh.com", **bad)[1].status_code == 401, bad
    t = ticket("boss@koodh.com")
    assert [api.session().get("/api/noxdock/login", params={"token": t}, follow_redirects=False).status_code for _ in range(2)] == [303, 401]


def test_every_other_way_closes_for_admins(api):
    _, s1 = api.add_user("boss@koodh.com", "admin")
    _, s2 = api.add_user("other@koodh.com", "admin")
    _, s3 = api.add_user("klant@example.com", "user", noxdock_linked=True)
    _, s4 = api.add_user("gast@example.com", "user")
    api.add_user("new@koodh.com", "admin", mfa=False)
    old = api.login("other@koodh.com", s2)
    guest = api.login("gast@example.com", s4)
    half = api.session().post("/api/auth/login", json={"email": "other@koodh.com", "password": PASSWORD}).json()["mfa_ticket"]
    assert come_in(api, "klant@example.com")[1].status_code == 303                 # no admin: closes nothing
    assert old.get("/api/users").status_code == 200
    sync(api, {"staff": [{"email": "boss@koodh.com", "linked": True}]})
    boss, r = come_in(api, "boss@koodh.com")
    assert boss.get("/api/users").status_code == 200
    assert old.get("/api/users").status_code == 401 and "Noxdock" in old.get("/api/auth/me").json()["detail"]
    c = api.session()
    for email in ("boss@koodh.com", "other@koodh.com", "new@koodh.com"):
        r = c.post("/api/auth/login", json={"email": email, "password": PASSWORD})
        assert r.status_code == 403 and "Noxdock" in r.json()["detail"]
    assert c.post("/api/auth/login", json={"email": "boss@koodh.com", "password": "wrong"}).status_code == 401
    assert c.post("/api/auth/mfa/verify", json={"mfa_ticket": half, "code": "000000"}).status_code == 401
    assert c.post("/api/auth/mfa/setup-verify", json={"email": "new@koodh.com", "password": PASSWORD, "code": "000000"}).status_code == 403
    assert guest.get("/api/workspaces").status_code == 200                         # everybody else as before
    assert api.login("gast@example.com", s4_new(api, "gast@example.com")).get("/api/auth/me").status_code == 200


def s4_new(api, email):
    """Same person again: a code can't be used twice within 30 seconds."""
    async def go():
        await server.db.users.update_one({"email": email}, {"$unset": {"totp_last_step": ""}})
        return (await server.db.users.find_one({"email": email}))["totp_secret"]
    return api.db(go)


def test_a_code_after_closing_gives_no_session(api):
    _, secret = api.add_user("other@koodh.com", "admin")
    c = api.session()
    half = c.post("/api/auth/login", json={"email": "other@koodh.com", "password": PASSWORD}).json()["mfa_ticket"]
    api.add_user("boss@koodh.com", "admin", noxdock_linked=True)
    come_in(api, "boss@koodh.com")
    r = c.post("/api/auth/mfa/verify", json={"mfa_ticket": half, "code": pyotp.TOTP(secret).now()})
    assert r.status_code == 403 and "access_token" not in c.cookies


def test_a_user_who_becomes_admin_goes_through_noxdock(api):
    _, secret = api.add_user("gast@example.com", "user")
    c = api.login("gast@example.com", secret)
    api.add_user("boss@koodh.com", "admin", noxdock_linked=True)
    boss, _ = come_in(api, "boss@koodh.com")
    uid = c.get("/api/auth/me").json()["id"]
    assert boss.put(f"/api/users/{uid}", json={"role": "admin"}).status_code == 200
    assert c.get("/api/users").status_code == 401


def test_new_password_keeps_the_noxdock_session_and_unlinking_ends_it(api):
    api.add_user("boss@koodh.com", "admin", noxdock_linked=True, password_leaked=True)
    boss, _ = come_in(api, "boss@koodh.com")
    assert boss.get("/api/users").status_code == 200                               # the old password doesn't matter anymore
    r = boss.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": "another good phrase"})
    assert r.status_code == 200 and boss.get("/api/users").status_code == 200
    r = sync(api, {"full": True, "staff": [], "lookup": ["BOSS@koodh.com", "nobody@koodh.com"]})
    assert r.json()["found"] == ["boss@koodh.com"]                                 # Noxdock may link the same address again
    assert boss.get("/api/users").status_code == 401


def test_start_page_way_back_and_marked_browser(api, monkeypatch):
    assert api.session().get("/api/noxdock/start").json() == {"enabled": True, "url": "https://noxdock.test/open/frames"}
    api.add_user("boss@koodh.com", "admin", noxdock_linked=True)
    assert come_in(api, "boss@koodh.com", next="/studio?x=1")[1].headers["location"] == "/studio?x=1"
    for bad in ("https://evil.test", "//evil.test", "/\\evil.test", "javascript:1", "/a\r\nb"):
        assert come_in(api, "boss@koodh.com", next=bad)[1].headers["location"] == "/"
    r = come_in(api, "boss@koodh.com", headers={"X-Forwarded-Host": "frames.koodh.com"})[1]
    assert any(v.startswith("koodh_staff=1") and "Domain=.koodh.com" in v for v in r.headers.get_list("set-cookie"))


def test_without_the_link_nothing_changes(api, monkeypatch):
    _, secret = api.add_user("boss@koodh.com", "admin", noxdock_linked=True)
    monkeypatch.delenv("NOXDOCK_SECRET")
    assert api.session().get("/api/noxdock/start").json() == {"enabled": False, "url": None}
    assert come_in(api, "boss@koodh.com")[1].status_code == 404
    assert sync(api, {"staff": []}).status_code == 404
    assert api.login("boss@koodh.com", secret).get("/api/users").status_code == 200


def test_noxdock_lists_the_projects_to_link_a_customer_to(api):
    c = api.user("boss@koodh.com", "admin")
    k = c.post("/api/customers", json={"name": "Bakkerij Smets", "color": "#004cb4", "project": "Etalage"}).json()["customer"]
    w = c.post("/api/workspaces", json={"name": "Winkel tv", "color": "#004cb4", "customer_id": k["id"]}).json()

    def ask(payload, secret=SECRET):
        body, ts = json.dumps(payload).encode(), int(time.time())
        text = f"{ts}\nPOST\n/api/noxdock/tenants\n{hashlib.sha256(body).hexdigest()}".encode()
        sig = hmac.new(secret.encode(), text, hashlib.sha256).hexdigest()
        return api.session().post("/api/noxdock/tenants", content=body, headers={"Authorization": f"Noxdock noxdock:{ts}:{sig}"})
    want = {"tenant_id": w["id"], "tenant_name": "Winkel tv", "detail": "Bakkerij Smets"}
    assert want in ask({}).json()["tenants"]
    assert [t["tenant_name"] for t in ask({"q": "smets"}).json()["tenants"]] == ["Etalage", "Winkel tv"]
    assert ask({"q": "winkel"}).json()["tenants"] == [want]
    assert ask({"q": "("}).json()["tenants"] == []
    assert ask({}, secret="wrong").status_code == 401
    assert api.session().post("/api/noxdock/tenants", json={}).status_code == 401


def test_going_out_of_noxdock_ends_the_sessions_but_not_the_equipment(api):
    api.add_user("boss@koodh.com", "admin")
    now, row = int(time.time()), {"email": "Boss@koodh.com", "linked": True}
    sync(api, {"staff": [row]})
    c, _ = come_in(api, "boss@koodh.com", iat=now - 50, exp=now + 30)
    key = {"Authorization": "Bearer " + c.post("/api/clara-studio/session").json()["key"]}
    studio = {"Authorization": "Bearer " + c.post("/api/studio/link").json()["key"]}
    place = {"computer": "pc", "name": "PC"}
    reached = api.session().post("/api/studio/live", json=place, headers=studio).status_code
    assert reached != 401
    sync(api, {"staff": [{**row, "out_at": now - 60}]})                            # an older clock-out
    assert c.get("/api/auth/me").status_code == 200 and api.session().get("/api/clara-studio/me", headers=key).status_code == 200
    sync(api, {"staff": [{**row, "out_at": now - 20}]})
    assert c.get("/api/auth/me").status_code == 401 and c.get("/api/users").status_code == 401
    assert api.session().get("/api/clara-studio/me", headers=key).status_code == 401
    assert api.session().post("/api/studio/live", json=place, headers=studio).status_code == reached     # a broadcast goes on
    assert come_in(api, "boss@koodh.com", iat=now - 30, exp=now + 30)[1].status_code == 401       # a link from before
    c, r = come_in(api, "boss@koodh.com")
    sync(api, {"full": True, "staff": [{**row, "out_at": now - 20}]})
    assert r.status_code == 303 and c.get("/api/auth/me").status_code == 200
    for odd in ("x", -5, True, None, 1.5):
        assert sync(api, {"staff": [{**row, "out_at": odd}]}).status_code == 200
    assert c.get("/api/auth/me").status_code == 200
