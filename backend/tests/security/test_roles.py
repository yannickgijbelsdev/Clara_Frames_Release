"""An operator, editor or presenter works in the account of an admin, and can do only what fits their mode."""
import pytest
import server
from conftest import PASSWORD


@pytest.fixture
def boss(api):
    return api.user("boss@example.com", "admin")


def member(api, boss, role):
    email = f"{role}@example.com"
    r = boss.post("/api/users", json={"email": email, "password": PASSWORD, "name": role, "role": role})
    assert r.status_code == 200, r.text

    async def go():
        await server.db.users.update_one({"email": email}, {"$set": {"mfa_enabled": True}})
        return (await server.db.users.find_one({"email": email}))["totp_secret"]
    return api.login(email, api.db(go)), r.json()["id"]


def rights_of(route):
    """The right that an endpoint asks for, or None."""
    for dep in route.dependant.dependencies:
        if dep.call.__qualname__ == "allow.<locals>.check":
            return dep.call.__closure__[0].cell_contents
        if dep.call.__name__ in ("get_session_user", "get_current_user", "require_admin", "get_deck_user", "get_studio_user", "get_sync", "get_clara_user", "get_clara_program", "get_clara_browser", "get_clara_place"):
            return dep.call.__name__
    return None


def every_route():
    routes = [r for r in server.api_router.routes if hasattr(r, "dependant")]
    assert len(routes) > 80
    return routes


def test_every_endpoint_says_who_may_use_it():
    """A new endpoint without a right would be open to a presenter."""
    own_login = {"clara_session", "change_password", "update_profile", "reset_2fa", "confirm_2fa", "regen_backup_codes", "me", "upload_file"}
    open_to_all = {"setup_verify", "login", "mfa_verify", "logout", "root",
                   "noxdock_start", "noxdock_login", "noxdock_tenants", "noxdock_sync",  # the last two: signed by Noxdock
                   "clara_browser_line",    # looks itself, before it answers: test_clara_browser.py
                   "clara_assets"}          # the same: test_clara_overlays.py
    for route in every_route():
        name, right = route.endpoint.__name__, rights_of(route)
        if right is None:
            assert route.path.startswith("/api/public/") or name in open_to_all, name
        elif right in ("get_session_user", "get_current_user"):
            assert name in own_login, name
        else:
            assert right in server.FULL_RIGHTS or right in ("require_admin", "get_deck_user", "get_studio_user", "get_sync", "get_clara_user", "get_clara_program", "get_clara_browser", "get_clara_place"), name


@pytest.mark.parametrize("role", ["operator", "editor", "presenter"])
def test_everything_outside_the_mode_is_refused(api, boss, role):
    c, _ = member(api, boss, role)
    refused = 0
    for route in every_route():
        right = rights_of(route)
        if right == "require_admin" or (right in server.FULL_RIGHTS and right not in server.MEMBER_RIGHTS[role]):
            path = route.path.replace("{", "").replace("}", "")
            for method in route.methods:
                r = c.request(method, path, params={"workspace_id": "w"})
                assert r.status_code == 403, (role, method, path, r.status_code)
                refused += 1
    assert refused > 4


def test_members_work_in_the_account_of_the_admin(api, boss):
    ws = boss.get("/api/workspaces").json()[0]["id"]
    scene = boss.post("/api/scenes", json={"name": "Show", "workspace_id": ws}).json()
    form = boss.post("/api/forms", json={"name": "Contact", "workspace_id": ws}).json()
    api.session().post(f"/api/public/form/{form['public_token']}/submit", json={"text": "hello"})
    editor, _ = member(api, boss, "editor")
    operator, _ = member(api, boss, "operator")
    presenter, _ = member(api, boss, "presenter")
    for c in (editor, operator, presenter):
        assert [w["id"] for w in c.get("/api/workspaces").json()] == [ws]
        assert [m["data"]["text"] for m in c.get("/api/submissions", params={"workspace_id": ws}).json()] == ["hello"]
    assert editor.put(f"/api/scenes/{scene['id']}", json={"name": "Edited", "workspace_id": ws}).status_code == 200
    assert operator.get(f"/api/scenes/{scene['id']}").json()["name"] == "Edited"
    made = editor.post("/api/flows", json={"name": "Flow", "workspace_id": ws}).json()
    assert boss.get(f"/api/flows/{made['id']}").status_code == 200
    assert operator.post(f"/api/flows/{made['id']}/trigger").status_code == 200
    sub = boss.get("/api/submissions").json()[0]["id"]
    assert presenter.delete(f"/api/submissions/{sub}").status_code == 403
    assert operator.post(f"/api/submissions/{sub}/ticker", json={"on": True}).status_code == 200
    assert presenter.get("/api/auth/me").json()["name"] == "presenter"


def test_members_do_not_reach_another_account(api, boss, victim):
    scene = victim.post("/api/scenes", json={"name": "private"}).json()
    editor, _ = member(api, boss, "editor")
    assert editor.get(f"/api/scenes/{scene['id']}").status_code == 404


def test_only_who_edits_sees_how_a_source_logs_in(api, boss):
    boss.post("/api/sources", json={"name": "API", "url": "https://api.test/x?key=secret", "headers": {"X-Key": "secret"}})
    operator, _ = member(api, boss, "operator")
    editor, _ = member(api, boss, "editor")
    assert "secret" in editor.get("/api/sources").text
    assert operator.get("/api/sources").json()[0]["name"] == "API"
    assert "secret" not in operator.get("/api/sources").text


def test_changing_access_works_at_once(api, boss, victim):
    victim.post("/api/scenes", json={"name": "my own"})
    vid = victim.get("/api/auth/me").json()["id"]
    assert boss.put(f"/api/users/{vid}", json={"role": "editor"}).status_code == 200
    assert victim.get("/api/scenes").json() == []
    assert [u["works_for"] for u in boss.get("/api/users").json() if u["id"] == vid] == ["boss@example.com"]
    assert boss.put(f"/api/users/{vid}", json={"role": "presenter"}).status_code == 200
    assert victim.get("/api/scenes").status_code == 403
    assert boss.put(f"/api/users/{vid}", json={"role": "user"}).status_code == 200
    assert [s["name"] for s in victim.get("/api/scenes").json()] == ["my own"]
    assert boss.put(f"/api/users/{vid}", json={"role": "boss"}).status_code == 422


def test_an_account_with_members_stays(api, boss):
    _, mid = member(api, boss, "editor")
    other = api.user("other@example.com", "admin")
    bid = boss.get("/api/auth/me").json()["id"]
    assert boss.put(f"/api/users/{bid}", json={"role": "presenter"}).status_code == 400
    assert other.put(f"/api/users/{bid}", json={"role": "editor"}).status_code == 400
    assert other.delete(f"/api/users/{bid}").status_code == 400
    assert other.delete(f"/api/users/{mid}").status_code == 200
    assert other.delete(f"/api/users/{bid}").status_code == 200


def test_the_studio_tells_presenters_which_camera_is_live(api, boss, victim):
    operator, oid = member(api, boss, "operator")
    presenter, _ = member(api, boss, "presenter")
    assert presenter.post("/api/studio/link").status_code == 403
    link = operator.post("/api/studio/link").json()
    assert link["account"] == boss.get("/api/auth/me").json()["id"]
    studio = api.session()
    news = {"computer": "PC", "camera": "Camera 1", "next": "Camera 2", "on_air": True}
    assert studio.post("/api/studio/live", json=news).status_code == 401
    studio.headers["Authorization"] = f"Bearer {link['key']}"
    assert studio.post("/api/studio/live", json=news).status_code == 200
    assert presenter.get("/api/studio/live").json() == [news]
    assert victim.get("/api/studio/live").json() == []
    assert studio.post("/api/studio/live", json={**news, "camera": None}).status_code == 200
    assert [s["camera"] for s in presenter.get("/api/studio/live").json()] == [None]
    for path in ("/api/submissions", "/api/scenes", "/api/studio/version", "/api/streamdeck/flows"):
        assert studio.get(path).status_code == 401, path

    async def later():
        await server.db.studio_live.update_many({}, {"$set": {"seen_at": server.datetime.now(server.timezone.utc) - server.timedelta(minutes=1)}})
    api.db(later)
    assert presenter.get("/api/studio/live").json() == []
    # Without the right to use the studio, its key stops too.
    boss.put(f"/api/users/{oid}", json={"role": "presenter"})
    assert studio.post("/api/studio/live", json=news).status_code == 403


def test_presenters_see_the_live_picture(api, boss, victim):
    presenter, _ = member(api, boss, "presenter")
    studio = api.session()
    jpeg, url = b"\xff\xd8\xff" + b"picture", "/api/studio/picture"
    assert studio.post(url, content=jpeg).status_code == 401
    studio.headers["Authorization"] = f"Bearer {boss.post('/api/studio/link').json()['key']}"
    news = {"computer": "PC", "camera": "Camera 1"}
    assert studio.post("/api/studio/live", json=news).json() == {"watched": False}
    assert presenter.get(url, params={"computer": "PC"}).status_code == 204
    assert studio.post("/api/studio/live", json=news).json() == {"watched": True}
    for wrong in (b"", b"<html>", jpeg + b"x" * 200 * 1024):
        assert studio.post(url, params={"computer": "PC"}, content=wrong).status_code == 400
    assert studio.post(url, params={"computer": "PC"}, content=jpeg).json() == {"watched": True}
    r = presenter.get(url, params={"computer": "PC"})
    assert r.content == jpeg and r.headers["content-type"] == "image/jpeg"
    assert presenter.get(url, params={"computer": "PC", "after": r.headers["x-picture"]}).status_code == 204
    assert victim.get(url, params={"computer": "PC"}).status_code == 204
    assert api.session().get(url).status_code == 401 and presenter.post(url, content=jpeg).status_code == 401
    assert "picture" not in presenter.get("/api/studio/live").text and "watched" not in presenter.get("/api/studio/live").text


def test_the_stream_deck_follows_the_access(api, boss):
    operator, oid = member(api, boss, "operator")
    boss.post("/api/flows", json={"name": "Show"})
    d = api.session()
    d.headers["Authorization"] = f"Bearer {operator.post('/api/streamdeck/keys').json()['key']}"
    assert [f["name"] for f in d.get("/api/streamdeck/flows").json()] == ["Show"]
    assert len(operator.get("/api/streamdeck/keys").json()) == 1 and boss.get("/api/streamdeck/keys").json() == []
    boss.put(f"/api/users/{oid}", json={"role": "editor"})
    assert d.get("/api/streamdeck/flows").status_code == 403
