def test_download_needs_a_login(api):
    assert api.session().get("/api/studio/download", follow_redirects=False).status_code == 401


def test_download_is_the_installer(api):
    c = api.user("studio@example.com")
    r = c.get("/api/studio/download", follow_redirects=False)
    assert r.status_code == 302
    assert r.headers["location"].startswith("https://github.com/yannickgijbelsdev/Clara_Frames_Release/releases/")
    assert r.headers["location"].endswith(".exe")
    assert c.get("/api/studio/version").json()["version"]
