import io
import zipfile


def test_download_needs_a_login(api):
    assert api.session().get("/api/studio/download").status_code == 401


def test_download_holds_the_program_and_nothing_else(api):
    c = api.user("studio@example.com")
    r = c.get("/api/studio/download")
    assert r.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert "Clara Frames Studio/install.ps1" in names
    assert "Clara Frames Studio/clara_studio/engine.py" in names
    assert {"index.html", "mark.png", "studio.ico", "__init__.py"} <= {n.split("/window/")[1] for n in names if "/window/" in n}
    assert not [n for n in names if "test" in n or "server.env" in n or "__pycache__" in n]
    assert c.get("/api/studio/version").json()["version"]
