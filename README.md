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

| Access | Can do |
| --- | --- |
| Operator | The Operator page: Studio, sound, outputs, flows, data sources and streams. Changes no designs. |
| Editor | Everything that comes on screen: scenes, overlays, flows, forms, sources, assets. No Studio. |
| Presenter | Reads the messages and sees which camera is live. Nothing else. |
| Own account | Everything, in environments of their own. |
| Admin | The same, and manages the users. |

An operator, editor or presenter works in the environments of the admin who gave them access. Every endpoint
names the right it needs with `Depends(allow("..."))` in `server.py`; `test_roles.py` fails when one does not.
Admins and own accounts can switch between the three modes at the top of the page.

## Security tests

    pip install -r backend/requirements.txt mongomock-motor pytest httpx
    cd backend/tests/security && python -m pytest -q

They run on a mocked database. The other files in `backend/tests` need a running server and
`FRAMES_TEST_PASSWORD` and `FRAMES_TEST_TOTP_SECRET`.
