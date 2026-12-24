"""In-process harness: the real FastAPI app on a mocked MongoDB, no network."""
import http.server
import os
import sys
import threading
from pathlib import Path

import pyotp
import pytest

os.environ.update({
    "MONGO_URL": "mongodb://localhost:27017", "DB_NAME": "frames_security_tests",
    "JWT_SECRET": "unit-test-secret-that-is-long-enough-1234567890",
    "FRONTEND_URL": "https://testserver",
    "S3_ENDPOINT": "https://s3.test", "S3_BUCKET": "bucket", "CLOUD_INSTALL": "0",
})
for _k in ("ADMIN_EMAIL", "ADMIN_PASSWORD", "ADMIN_TOTP_SECRET", "SOURCE_ALLOWED_HOSTS"):
    os.environ.pop(_k, None)
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import motor.motor_asyncio  # noqa: E402
from mongomock_motor import AsyncMongoMockClient  # noqa: E402

motor.motor_asyncio.AsyncIOMotorClient = AsyncMongoMockClient

import server  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

PASSWORD = "correct horse battery"


class Api:
    def __init__(self):
        self.app = TestClient(server.app, base_url="https://testserver")

    def db(self, coro_fn):
        """Run an async function against the database inside the app's event loop."""
        return self.app.portal.call(coro_fn)

    def session(self):
        """A new browser: own cookies, same running app."""
        c = TestClient(server.app, base_url="https://testserver")
        c.portal = self.app.portal
        return c

    def add_user(self, email, role="user", password=PASSWORD, mfa=True, **extra):
        secret = extra.pop("totp_secret", pyotp.random_base32())
        doc = {"email": email, "password_hash": server.hash_password(password), "name": email,
               "role": role, "totp_secret": secret, "mfa_enabled": mfa, **extra}

        async def go():
            await server.db.users.delete_many({"email": email})
            return str((await server.db.users.insert_one(dict(doc))).inserted_id)
        return self.db(go), secret

    def login(self, email, secret, password=PASSWORD):
        c = self.session()
        r = c.post("/api/auth/login", json={"email": email, "password": password})
        assert r.status_code == 200, r.text
        r = c.post("/api/auth/mfa/verify", json={"mfa_ticket": r.json()["mfa_ticket"],
                                                 "code": pyotp.TOTP(secret).now()})
        assert r.status_code == 200, r.text
        return c

    def user(self, email, role="user"):
        _, secret = self.add_user(email, role)
        return self.login(email, secret)


@pytest.fixture(scope="session")
def api():
    a = Api()
    with a.app:
        yield a


@pytest.fixture(autouse=True)
def clean(api):
    async def go():
        for name in await server.db.list_collection_names():
            await server.db[name].delete_many({})
    api.db(go)
    getattr(server, "_submit_hits", {}).clear()


@pytest.fixture
def victim(api):
    return api.user("victim@example.com")


@pytest.fixture
def attacker(api):
    return api.user("attacker@example.com")


@pytest.fixture
def internal():
    """Stands in for a service that is only reachable from the server itself."""
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = b'{"secret": "internal-only"}'
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield s.server_address[1]
    s.shutdown()
