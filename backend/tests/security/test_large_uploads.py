"""A video that is too large for one request goes to the storage in parts."""
import pytest
import server
from test_customers import member, new_customer

PART = server.UPLOAD_PART


class S3:
    def __init__(self):
        self.parts, self.files, self.dropped, self.complete = {}, {}, [], 0

    def create_multipart_upload(self, Key, ACL, **k):
        assert ACL == "public-read"
        self.parts[Key] = {}
        return {"UploadId": Key}

    def upload_part(self, Key, PartNumber, Body, **k):
        self.parts[Key][PartNumber] = Body
        return {"ETag": f"tag{PartNumber}"}

    def complete_multipart_upload(self, Key, MultipartUpload, **k):
        self.complete += 1
        parts = self.parts.pop(Key)
        assert [p["PartNumber"] for p in MultipartUpload["Parts"]] == sorted(parts)
        self.files[Key] = b"".join(parts[n] for n in sorted(parts))

    def head_object(self, Key, **k):
        return {"ContentLength": len(self.files[Key])}

    def abort_multipart_upload(self, Key, **k):
        self.dropped.append(Key)


@pytest.fixture
def s3(monkeypatch):
    fake = S3()
    monkeypatch.setattr(server, "get_s3_parts", lambda: fake)
    return fake


def start(who, size, into="media", **more):
    return who.post("/api/large-uploads", json={"name": "hour.mp4", "content_type": "video/mp4", "size": size, "into": into, **more})


def workspace(who):
    return who.get("/api/workspaces").json()[0]["id"]


@pytest.mark.parametrize("into,listed", [("media", "/api/media"), ("overlays", "/api/overlays")])
def test_a_video_in_parts_ends_in_the_library(victim, s3, into, listed):
    whole = b"a" * PART + b"b" * PART + b"end"
    up = start(victim, len(whole), into, workspace_id=workspace(victim)).json()
    url = f"/api/large-uploads/{up['id']}"
    assert victim.put(f"{url}/3", content=b"end").status_code == 200   # in any order
    assert victim.post(f"{url}/done").status_code == 409
    for n in (1, 2, 2):                                                # and again
        assert victim.put(f"{url}/{n}", content=whole[(n - 1) * PART:n * PART]).status_code == 200
    done = victim.post(f"{url}/done")
    assert done.status_code == 200, done.text
    assert s3.files[done.json()["key"]] == whole and done.json()["url"].endswith(".mp4")
    assert victim.post(f"{url}/done").json() == done.json() and s3.complete == 1
    [item] = victim.get(listed).json()
    assert item["size"] == len(whole) and item["name"] == "hour.mp4"
    assert item["is_video"] if into == "media" else item["kind"] == "video"


def test_what_is_refused(victim, attacker, s3):
    assert start(victim, server.MAX_VIDEO + 1).status_code == 400
    assert start(victim, 10, content_type="text/html").status_code == 400
    assert start(victim, 10, "overlays", workspace_id="other").status_code == 404
    up = start(victim, PART + 5).json()
    url = f"/api/large-uploads/{up['id']}"
    for number, data in ((0, b"x"), (3, b"x"), (2, b"six by"), (1, b"short")):
        assert victim.put(f"{url}/{number}", content=data).status_code == 400
    assert attacker.put(f"{url}/2", content=b"12345").status_code == 404
    assert attacker.post(f"{url}/done").status_code == attacker.delete(url).status_code == 404
    assert victim.delete(url).status_code == 200 and len(s3.dropped) == 1
    assert victim.put(f"{url}/2", content=b"12345").status_code == 404


def test_only_for_a_project_of_the_own_customer(api, s3):
    boss = api.user("boss@example.com", "admin")
    cid, ws = new_customer(boss, "Bakery")
    _, other = new_customer(boss, "Butcher")
    c, _ = member(api, boss, "editor", cid)
    assert start(c, 5).status_code == start(c, 5, workspace_id=other).status_code == 404
    up = start(c, 5, workspace_id=ws).json()
    assert c.put(f"/api/large-uploads/{up['id']}/1", content=b"12345").status_code == 200
    assert c.post(f"/api/large-uploads/{up['id']}/done").json()["workspace_id"] == ws
