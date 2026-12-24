# Clara Frames

Overlay designer for vMix. `backend/` is a FastAPI app on MongoDB, `frontend/` a React app.

## Settings of the backend (environment)

| Name | Use |
| --- | --- |
| `MONGO_URL`, `DB_NAME`, `FRONTEND_URL`, `S3_*` | Database, address of the site, file storage |
| `JWT_SECRET` | At least 32 random characters. A new value signs everyone out. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Only used when there is no admin yet. The first login sets up 2FA. |
| `SOURCE_ALLOWED_HOSTS` | Hosts on a private network that API sources may reach, comma separated. Empty: public addresses only. |

Accounts are made by an admin under Users; there is no public registration.

## Security tests

    pip install -r backend/requirements.txt mongomock-motor pytest httpx
    cd backend/tests/security && python -m pytest -q

They run on a mocked database. The other files in `backend/tests` need a running server and
`FRAMES_TEST_PASSWORD` and `FRAMES_TEST_TOTP_SECRET`.
