def test_download_needs_a_login(api):
    assert api.session().get("/api/studio/download", follow_redirects=False).status_code == 401


def test_download_is_the_installer(api):
    c = api.user("studio@example.com")
    r = c.get("/api/studio/download", follow_redirects=False)
    assert r.status_code == 302
    assert r.headers["location"].startswith("https://github.com/yannickgijbelsdev/Clara_Frames_Release/releases/")
    assert r.headers["location"].endswith(".exe")
    assert c.get("/api/studio/version").json()["version"]


def test_clara_studio_is_another_installer(api):
    assert api.session().get("/api/clara-studio/download", follow_redirects=False).status_code == 401
    r = api.user("studio2@example.com").get("/api/clara-studio/download", follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"].endswith("/clara-studio/Clara-Studio-Setup.exe")


def test_the_version_of_clara_studio(api):
    assert api.session().get("/api/clara-studio/version").status_code == 401
    assert api.user("studio3@example.com").get("/api/clara-studio/version").json()["version"].count(".") == 2
