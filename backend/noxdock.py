"""Noxdock, Koodh Support's own platform: where admins of Clara Frames sign in.

Turned on with two settings in the environment (Koodh VDC fills them in):
  NOXDOCK_URL     https://noxdock.com
  NOXDOCK_SECRET  shared with Noxdock, never sent to a browser

A colleague opens Clara Frames from Noxdock, or is sent there by the sign-in page, and comes back with a signed
link that works once and for one minute. Noxdock only gives it to who is on the Koodh VPN, passed the two-step
check and is clocked in. From the first time an admin comes in that way, it is the only way in for admins and for
accounts that are linked to a colleague: also for sessions that were already open. Everybody else keeps their
own password. Emergency (Noxdock gone): take NOXDOCK_SECRET out of the environment.
"""
import hashlib
import hmac
import os
import re
import time
from datetime import datetime, timezone
from typing import Optional

import jwt
from fastapi import HTTPException, Request, Response

VIA = "noxdock"
THROUGH_NOXDOCK = "Admins and Koodh Support sign in through Noxdock, on the Koodh VPN"
CLOSED_CHECK_SECONDS = 30
_closed = {"at": 0.0, "value": False}


def config() -> tuple:
    return os.environ.get("NOXDOCK_URL", "").rstrip("/"), os.environ.get("NOXDOCK_SECRET", "")


def enabled() -> bool:
    url, secret = config()
    return bool(secret) and url.startswith("https://")


def is_staff(user: Optional[dict]) -> bool:
    """An admin, or linked to a Noxdock colleague. Users, operators, editors and presenters are not."""
    return (user or {}).get("role") == "admin" or bool((user or {}).get("noxdock_linked"))


OUT = "You clocked out or signed out in Noxdock. Sign in there again"


async def closed(db) -> bool:
    """Is every other way in closed for staff? Once closed it is remembered; before that it is looked up every 30 s."""
    if not enabled():
        return False
    if not _closed["value"] and time.time() - _closed["at"] > CLOSED_CHECK_SECONDS:
        _closed.update(at=time.time(), value=bool(await db.settings.find_one({"_id": "noxdock_signin"}, {"_id": 1})))
    return _closed["value"]


async def close_other_ways(db, user: dict):
    if user.get("role") == "admin" and not await closed(db):
        await db.settings.update_one({"_id": "noxdock_signin"}, {"$set": {
            "closed_at": datetime.now(timezone.utc).isoformat(), "by": str(user["_id"])}}, upsert=True)
        _closed.update(at=time.time(), value=True)


def out_moment(row: dict) -> int:
    """From Noxdock: when this colleague last clocked out or signed out there (unix seconds, 0 = not known). Never in the future."""
    at = row.get("out_at")
    return min(at, int(time.time())) if isinstance(at, int) and not isinstance(at, bool) and at > 0 else 0


def went_out(user: Optional[dict], made: Optional[int]) -> bool:
    """Was this session made before they clocked out or signed out in Noxdock? `made`: when Noxdock made the sign-in link
    (its own clock, as out_at). Sessions from before this was kept count as old."""
    out = (user or {}).get("noxdock_out_at") or 0
    return bool(out) and (made or 0) <= out


async def check_session(db, user: dict, via: Optional[str], made: Optional[int] = None):
    """For every request: may this account go on with a session that was made this way?"""
    if via == VIA:
        if enabled() and not user.get("noxdock_linked"):
            raise HTTPException(status_code=401, detail="Your account is no longer linked in Noxdock")
        if enabled() and went_out(user, made):
            raise HTTPException(status_code=401, detail=OUT)
    elif is_staff(user) and await closed(db):
        raise HTTPException(status_code=401, detail=THROUGH_NOXDOCK)


async def refuse_password(db, user: dict):
    """After a correct password or code: staff go to Noxdock instead."""
    if user.get("noxdock_linked") and enabled():
        raise HTTPException(status_code=403, detail=THROUGH_NOXDOCK)
    if is_staff(user) and await closed(db):
        raise HTTPException(status_code=403, detail=f"{THROUGH_NOXDOCK}. This account isn't linked to a Noxdock colleague yet "
                                                    "(Noxdock → Koodh Support staff → Accounts)")


def read_login(token: str) -> dict:
    try:
        claims = jwt.decode(token or "", config()[1], algorithms=["HS256"], audience="noxdock-login", issuer="noxdock",
                            options={"require": ["exp", "iat", "jti", "email"]})
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="This sign-in link is invalid or expired. Open Clara Frames again from Noxdock")
    if claims["exp"] - claims["iat"] > 120:
        raise HTTPException(status_code=401, detail="This sign-in link is not valid")
    return claims


def safe_next(path) -> str:
    """The page they were on their way to; anything that could lead to another website becomes the start page."""
    path = str(path or "")
    return path if len(path) <= 600 and re.match(r"^/(?![/\\])[^\s\\]*$", path) else "/"


def verify(request: Request, body: bytes) -> bool:
    """A call from Noxdock's server, signed with the shared secret."""
    secret = config()[1]
    m = re.fullmatch(r"Noxdock noxdock:(\d{10}):([0-9a-f]{64})", request.headers.get("authorization", "").strip())
    if not secret or not m or abs(time.time() - int(m[1])) > 300:
        return False
    text = f"{m[1]}\n{request.method}\n{request.url.path}\n{hashlib.sha256(body).hexdigest()}".encode()
    return hmac.compare_digest(m[2], hmac.new(secret.encode(), text, hashlib.sha256).hexdigest())


def remember_browser(response: Response, request: Request):
    """Not a secret and no right to anything: it tells the sign-in pages of all Koodh apps that a colleague uses
    this browser, so they go to Noxdock by themselves."""
    host = (request.headers.get("x-forwarded-host") or request.url.hostname or "").split(",")[0].strip().split(":")[0].lower()
    if host.endswith(".koodh.com"):
        response.set_cookie("koodh_staff", "1", max_age=180 * 86400, domain=".koodh.com", secure=True, samesite="lax", path="/")


def same_address(email: str) -> dict:
    return {"$regex": f"^{re.escape(email.strip())}$", "$options": "i"}

AGENT_PREFIX = "nox_"


def read_agent(token: str) -> Optional[str]:
    """An agent of Noxdock that works for a colleague. Noxdock signs a pass of two minutes for every call; returns the address of
    the account it acts as, or None. The caller still checks that the account is linked and not blocked."""
    if not enabled() or not (token or "").startswith(AGENT_PREFIX) or len(token) > 1500:
        return None
    try:
        claims = jwt.decode(token[len(AGENT_PREFIX):], config()[1], algorithms=["HS256"], audience="noxdock-agent", issuer="noxdock",
                            options={"require": ["exp", "iat", "email", "app"]})
    except jwt.PyJWTError:
        return None
    if claims["app"] != "frames" or claims["exp"] - claims["iat"] > 180:
        return None
    return str(claims["email"]).strip().lower() or None
