"""New versions: found, downloaded and checked. The update itself is tried on Windows, see update_on_windows.py."""
import functools
import hashlib
import http.server
import json
import threading

import pytest

from clara_playout import config, updates
from clara_playout.config import Problem


class Engine:
    changes = 0

    def on_change(self):
        self.changes += 1


@pytest.fixture
def online(tmp_path, monkeypatch):
    """What the workflow puts online."""
    folder = tmp_path / "online"
    folder.mkdir()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(folder)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path / "home"))
    monkeypatch.setattr(updates, "URL", f"http://127.0.0.1:{server.server_port}/")

    def put(version, data=b"setup" * 1000, told=None):
        (folder / updates.SETUP).write_bytes(data)
        (folder / "version.json").write_text(json.dumps({"version": version, "sha256": hashlib.sha256(told or data).hexdigest(), "size": len(data)}))
    yield put
    server.shutdown()


def test_a_new_version_is_downloaded_once(online):
    u = updates.Updates(Engine())
    online("1.0.0")
    u.look()
    assert u.state() is None        # older than this one
    online("99.10")
    u.look()
    assert u.state() == {"version": "99.10", "busy": False} and u.engine.changes == 1
    at = u.found["file"].stat().st_mtime_ns
    other = updates.Updates(Engine())       # another edition uses the same file
    other.look()
    assert other.state()["version"] == "99.10" and u.found["file"].stat().st_mtime_ns == at
    online("99.11", b"next" * 1000)
    u.look()
    assert u.state()["version"] == "99.11" and len(list(u.folder.iterdir())) == 1


def test_a_damaged_or_strange_download_is_never_used(online):
    u = updates.Updates(Engine())
    online("99.0", told=b"something else")
    with pytest.raises(ValueError, match="damaged"):
        u.look()
    online("../99")
    with pytest.raises(ValueError):
        u.look()
    assert u.state() is None and not list(u.folder.iterdir())
    with pytest.raises(Problem):
        u.install()


def test_a_file_that_changed_on_the_disk_is_not_installed(online, monkeypatch, tmp_path):
    u = updates.Updates(Engine())
    online("99.0")
    u.look()
    monkeypatch.setattr(updates, "program", lambda: tmp_path / "Clara Studio.exe")
    u.found["file"].write_bytes(b"another program")
    with pytest.raises(Problem, match="damaged"):
        u.install()
    assert u.state() is None and not (config.root() / "reopen.json").exists()


def test_what_opens_after_an_update(tmp_path, monkeypatch):
    monkeypatch.setenv("CLARA_PLAYOUT_HOME", str(tmp_path))
    assert updates.reopen() is None
    config.write(tmp_path / "reopen.json", ["main", "ab12"])
    assert updates.reopen() == ["main", "ab12"] and updates.reopen() is None        # only once
