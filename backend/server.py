from dotenv import load_dotenv
from pathlib import Path
import os

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

import html
import io
import re
import uuid
import zipfile
import base64
import hashlib
import ipaddress
import json
import secrets
import socket
import time
import asyncio
import logging
from contextlib import asynccontextmanager
from dataclasses import replace
from zoneinfo import ZoneInfo
from datetime import date, datetime, timezone, timedelta
from typing import Annotated, List, Literal, Optional, Any, Dict, Union
from urllib.parse import quote, urlsplit

import jwt
import bcrypt
import pyotp
import qrcode
import qrcode.image.svg
import requests
import urllib3
import websockets
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
import boto3
from botocore.config import Config
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import FastAPI, APIRouter, Request, Response, HTTPException, Depends, UploadFile, File, Form, Body, Query, WebSocket, WebSocketDisconnect
from fastapi import Path as PathParam
from fastapi.responses import HTMLResponse, PlainTextResponse, JSONResponse, RedirectResponse
from starlette.middleware.cors import CORSMiddleware
from starlette.datastructures import Headers, MutableHeaders
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field, EmailStr, StringConstraints
from pymongo.errors import DuplicateKeyError

import cloud
import noxdock
import clara_browser
import clara_remote
import clara_sync
import feeds
import scope
import shows
from studio.clara_studio import processing as sound_processing
from studio.clara_studio.clara_link import ClaraError, call as call_clara

# ---------------------------------------------------------------------------
# Config / DB
# ---------------------------------------------------------------------------
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
everything = client[os.environ['DB_NAME']]
db = scope.Database(everything)  # what the person of this request may see; use `everything` only for what goes over customers

JWT_SECRET = os.environ['JWT_SECRET']
JWT_ALGORITHM = "HS256"
ISSUER = "Clara Frames"

# S3 / object storage (Hetzner, public-read)
S3_ENDPOINT = os.environ.get("S3_ENDPOINT", "")
S3_BUCKET = os.environ.get("S3_BUCKET", "")
S3_REGION = os.environ.get("S3_REGION", "eu-central")
_s3_client = _s3_parts = None

def get_s3():
    global _s3_client
    if _s3_client is None:
        _s3_client = boto3.client(
            "s3",
            endpoint_url=S3_ENDPOINT,
            region_name=S3_REGION,
            aws_access_key_id=os.environ.get("S3_ACCESS_KEY"),
            aws_secret_access_key=os.environ.get("S3_SECRET_KEY"),
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )
    return _s3_client

def get_s3_parts():
    """For files that go in parts. The checksums that boto3 adds by itself have to be repeated for every part at the end: without them."""
    global _s3_parts
    if _s3_parts is None:
        _s3_parts = boto3.client(
            "s3",
            endpoint_url=S3_ENDPOINT,
            region_name=S3_REGION,
            aws_access_key_id=os.environ.get("S3_ACCESS_KEY"),
            aws_secret_access_key=os.environ.get("S3_SECRET_KEY"),
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}, request_checksum_calculation="when_required"),
        )
    return _s3_parts

@asynccontextmanager
async def lifespan(_: FastAPI):
    await startup()
    runners = [asyncio.create_task(run_shows()), asyncio.create_task(run_cloud()), asyncio.create_task(run_clara_browser())]
    yield
    for runner in runners:
        runner.cancel()
    await asyncio.gather(*runners, return_exceptions=True)
    client.close()

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
api_router = APIRouter(prefix="/api")

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger("overlay")

# ---------------------------------------------------------------------------
# Auth helpers
# ---------------------------------------------------------------------------

MIN_PASSWORD_LENGTH = 10

# SHA-256 of credentials that were once committed to this repository. They stay in the git
# history, so an account that still uses one has to replace it before it can do anything else.
LEAKED_SHA256 = {
    "a3d77b1b41209e095518de6e0f6a3cfb02dcd2b08391335d911e47759faa1689",
    "240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9",
    "de045a46b586c1fe6518517304c10386a0e9b76d09a3eb8cc336609161b458bd",
    "8be5d113c0871ce1a122d68a7dff940ab7b09ad8dfcfd9a85aa5c1acc026279e",
}

def sha256_hex(value: str) -> str:
    return hashlib.sha256((value or "").encode("utf-8")).hexdigest()

def is_leaked(value: str) -> bool:
    return sha256_hex(value) in LEAKED_SHA256

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")

def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False

def check_new_password(password: str):
    if len(password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=f"Password must be at least {MIN_PASSWORD_LENGTH} characters")
    if len(password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Password can be at most 72 characters")
    if is_leaked(password):
        raise HTTPException(status_code=400, detail="This password is known to be leaked, choose another one")

_DUMMY_HASH = hash_password(secrets.token_hex(16))

async def check_credentials(email: str, password: str) -> Optional[dict]:
    """The user for this e-mail and password. Takes equally long for unknown e-mails,
    so the response time doesn't tell which accounts exist."""
    user = await db.users.find_one({"email": email})
    ok = await asyncio.to_thread(verify_password, password, user["password_hash"] if user else _DUMMY_HASH)
    return user if user and ok and not user.get("disabled") else None

def create_access_token(user: dict, via: Optional[str] = None, made: Optional[int] = None) -> str:
    payload = {"sub": str(user["_id"]), "type": "access", "jti": uuid.uuid4().hex,
               "tv": user.get("token_version", 0),
               "exp": datetime.now(timezone.utc) + timedelta(hours=12)}
    if via:
        payload.update(via=via, nx=made or 0)      # nx: when Noxdock made the sign-in link
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

def create_mfa_ticket(user: dict) -> str:
    payload = {"sub": str(user["_id"]), "type": "mfa", "tv": user.get("token_version", 0),
               "exp": datetime.now(timezone.utc) + timedelta(minutes=5)}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

def set_auth_cookies(response: Response, user: dict, via: Optional[str] = None, made: Optional[int] = None):
    response.set_cookie("access_token", create_access_token(user, via, made), httponly=True, secure=True,
                        samesite="lax", max_age=43200, path="/")
    response.delete_cookie("refresh_token", path="/")  # left over from older versions

async def end_other_sessions(user_id: ObjectId, response: Response, via: Optional[str] = None, made: Optional[int] = None):
    """Make every token of this user invalid and give this browser a new one."""
    await db.users.update_one({"_id": user_id}, {"$inc": {"token_version": 1}})
    set_auth_cookies(response, await db.users.find_one({"_id": user_id}), via, made)

async def use_totp(user: dict, code: str) -> bool:
    """Check a TOTP code and mark it as used, so an intercepted code can't be used again."""
    now = int(time.time()) // 30
    totp = pyotp.TOTP(user["totp_secret"])
    for step in (now - 1, now, now + 1):
        if secrets.compare_digest(totp.at(step * 30).encode(), code.encode()):
            res = await db.users.update_one(
                {"_id": user["_id"], "$or": [{"totp_last_step": {"$lt": step}}, {"totp_last_step": None}]},
                {"$set": {"totp_last_step": step}})
            return res.modified_count == 1
    return False

def make_qr_data_url(uri: str) -> str:
    buf = io.BytesIO()
    qrcode.make(uri, image_factory=qrcode.image.svg.SvgPathFillImage).save(buf)
    return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode()

def gen_backup_codes(n: int = 8):
    codes = ["-".join([secrets.token_hex(2), secrets.token_hex(2)]) for _ in range(n)]
    hashes = [hash_password(c) for c in codes]
    return codes, hashes

def check_backup(code: str, hashes: list):
    if not re.fullmatch(r"[0-9a-f]{4}-[0-9a-f]{4}", code):
        return None
    for h in hashes:
        if verify_password(code, h):
            return h
    return None

# ---- Rate limits (in MongoDB, so they hold across restarts and workers) ----
def client_ip(request: Request) -> str:
    """The address our own proxy saw. Everything a client puts in X-Forwarded-For itself
    ends up on the left, so read from the right and skip our internal proxies."""
    hops = [h.strip() for h in request.headers.get("x-forwarded-for", "").split(",") if h.strip()]
    for hop in reversed(hops):
        if is_public_ip(hop):
            return hop
    return hops[-1] if hops else (request.client.host if request.client else "unknown")

async def rate_limit(key: str, limit: int, window: int, detail: str = "Too many attempts, please try again later"):
    now = datetime.now(timezone.utc)
    await db.rate_limits.insert_one({"key": key, "expires_at": now + timedelta(seconds=window)})
    if await db.rate_limits.count_documents({"key": key, "expires_at": {"$gt": now}}) > limit:
        raise HTTPException(status_code=429, detail=detail)

async def clear_rate_limit(key: str):
    await db.rate_limits.delete_many({"key": key})

_WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

def format_clock_py(tz: str, fmt: str) -> str:
    try:
        now = datetime.now(ZoneInfo(tz or "UTC"))
    except Exception:
        now = datetime.now(timezone.utc)
    f = fmt or "HH:mm:ss"
    return (f.replace("dddd", _WEEKDAYS[now.weekday()])
             .replace("YYYY", f"{now.year}")
             .replace("MMMM", _MONTHS[now.month - 1])
             .replace("MM", f"{now.month:02d}")
             .replace("DD", f"{now.day:02d}")
             .replace("HH", f"{now.hour:02d}")
             .replace("mm", f"{now.minute:02d}")
             .replace("ss", f"{now.second:02d}"))

def _hhmm(v):
    try:
        h, m = v.split(":")
        return int(h) * 60 + int(m)
    except Exception:
        return None

def security_actions(user: dict) -> List[str]:
    """What this account has to replace before it can be used (see LEAKED_SHA256)."""
    out = []
    if user.get("password_leaked"):
        out.append("password")
    if is_leaked(user.get("totp_secret", "")):
        out.append("2fa")
    return out

def account_out(user: dict) -> dict:
    """The account as the app may see it: no hashes and no 2FA secrets."""
    return {
        "id": str(user["_id"]), "email": user["email"], "name": user.get("name"),
        "role": user.get("role", "user"), "account_id": user.get("account_id") or str(user["_id"]), "customer_id": user.get("customer_id"), "avatar": user.get("avatar"),
        "mfa_enabled": user.get("mfa_enabled", False), "created_at": user.get("created_at"),
        "backup_codes_count": len(user.get("backup_codes", [])),
        "security_actions": security_actions(user),
    }

async def get_session_user(request: Request) -> dict:
    token = request.cookies.get("access_token")
    if not token:
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            token = auth[7:]
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")
    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Invalid token type")
    user = await db.users.find_one({"_id": ObjectId(payload["sub"])})
    if not user or user.get("disabled"):
        raise HTTPException(status_code=401, detail="User not found")
    if payload.get("tv", 0) != user.get("token_version", 0) or (
            payload.get("jti") and await db.revoked_tokens.find_one({"jti": payload["jti"]})):
        raise HTTPException(status_code=401, detail="Session ended, please log in again")
    via = payload.get("via")
    await noxdock.check_session(everything, user, via, payload.get("nx"))
    request.state.token = payload
    out = {**account_out(user), "via": via, "nx": payload.get("nx")}
    if via == noxdock.VIA:
        out["security_actions"] = []  # their password and two-step check are those of Noxdock
    return out

async def get_current_user(user: dict = Depends(get_session_user)) -> dict:
    if user["security_actions"]:
        raise HTTPException(status_code=403, detail="Renew your password and two-step check in Settings first")
    scope.enter(await scope_of(user))
    return user

async def scope_of(user: dict) -> scope.Scope:
    """Somebody with a customer sees the projects of that customer and nothing else of the account."""
    customer = user["customer_id"]
    if not customer:
        return scope.Scope()
    mine = everything.workspaces.find({"user_id": user["account_id"], "customer_id": customer}, {"id": 1})
    return scope.Scope(customer, tuple([w["id"] async for w in mine]), True)

async def equipment_user(user: dict) -> dict:
    """The Studio and the Stream Deck of somebody without a customer keep away from those of the customers."""
    user = as_account(await get_current_user(account_out(user)), "studio")
    scope.enter(replace(scope.here(), own_equipment=True))
    return user

# What each kind of account may do. An admin and a "user" have their own scenes, overlays and
# messages; an operator, editor or presenter works in those of the admin who gave them access.
FULL_RIGHTS = {"messages", "view", "air", "studio", "edit", "manage"}  # manage: customers and their projects
MEMBER_RIGHTS = {
    "operator": {"messages", "view", "air", "studio"},  # runs the broadcast, changes no designs
    "editor": {"messages", "view", "air", "edit"},      # makes everything that comes on screen
    "presenter": {"messages"},                          # reads the messages and sees which camera is live
}

def may(user: dict, right: str) -> bool:
    return right in MEMBER_RIGHTS.get(user["role"], FULL_RIGHTS if user["role"] in ("admin", "user") else set())

def as_account(user: dict, right: str) -> dict:
    """The user as the owner of the data: "id" is the account they work in, "self_id" their own."""
    if not may(user, right):
        raise HTTPException(status_code=403, detail="Your access to Clara Frames does not include this")
    return {**user, "id": user["account_id"], "self_id": user["id"]}

def allow(right: str):
    """For every endpoint that is not about someone's own login. Without it, everyone gets in."""
    async def check(user: dict = Depends(get_current_user)) -> dict:
        return as_account(user, right)
    return check

async def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user

# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------
class LoginInput(BaseModel):
    email: EmailStr
    password: str

class MfaVerifyInput(BaseModel):
    mfa_ticket: str
    code: str

class SetupVerifyInput(BaseModel):
    email: EmailStr
    password: str
    code: str

class SourceField(BaseModel):
    key: str
    label: str = ""
    path: str = ""

class SourceInput(BaseModel):
    name: str
    type: str = "custom"  # custom | builtin_weather | builtin_time
    url: str = ""
    method: Literal["GET", "POST", "HEAD"] = "GET"
    headers: Dict[str, str] = {}
    refresh_interval: int = 30
    fields: List[SourceField] = []
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    timezone: Optional[str] = None
    song_path: Optional[str] = None
    separator: Optional[str] = None
    artwork: Optional[bool] = None
    fallback_artwork: Optional[str] = None
    reverse: Optional[bool] = None
    format: Optional[str] = None  # custom API: text | json | image
    image_path: Optional[str] = None
    workspace_id: Optional[str] = None

class LiveSongInput(BaseModel):
    workspace_id: str
    title: str = ""
    artist: str = ""
    artwork: str = ""
    preview: str = ""

class SceneInput(BaseModel):
    name: str
    width: int = 1920
    height: int = 1080
    background: Dict[str, Any] = {"mode": "transparent"}
    elements: List[Dict[str, Any]] = []
    flows: List[Dict[str, Any]] = []
    clara_studio: Optional[bool] = None     # what belongs to a sound in Clara Studio is seen on top of this scene. None: as it was
    workspace_id: Optional[str] = None

class PancarteInput(BaseModel):
    name: str
    width: int = 1920
    height: int = 1080
    background: Dict[str, Any] = {"color": "#0b1020"}
    elements: List[Dict[str, Any]] = []
    workspace_id: Optional[str] = None

class NowPlayingInput(BaseModel):
    """How the song on air looks. `style` is explained in frontend/public/engine/now-playing.js."""
    name: str
    width: int = Field(1920, ge=16, le=7680)
    height: int = Field(1080, ge=16, le=7680)
    source_id: str = ""
    fields: Dict[Literal["title", "artist", "artwork"], str] = {}  # only for a source with other field names
    show_source_id: str = ""  # who is live, for a design that also shows the presenter
    style: Dict[str, Any] = {}
    workspace_id: Optional[str] = None

_COLOR = r"^#[0-9a-fA-F]{6}$"
_ITEM_ID = r"^[\w-]{1,64}$"

class ScreenContent(BaseModel):
    """What a picture on a TV and a part of a free layout have in common."""
    id: str = Field(pattern=_ITEM_ID)
    ref: str = Field("", max_length=64)  # the now playing design, scene or overlay
    url: str = Field("", max_length=2000)
    text: str = Field("", max_length=2000)
    look: Literal["full", "rings", "circle", "square", "vinyl"] = "full"
    fit: Literal["cover", "contain"] = "contain"
    size: float = Field(70, ge=5, le=200)
    color: str = Field("#ffffff", pattern=_COLOR)
    background: str = Field("#0b1020", pattern=_COLOR)
    backdrop: Literal["none", "color", "cover"] = "color"
    accent: str = Field("#5fa8ff", pattern=_COLOR)  # behind a presenter, and what stands out in the programme
    font: str = Field("", max_length=200)
    weight: int = Field(700, ge=100, le=900)
    align: Literal["left", "center", "right"] = "center"
    valign: Literal["top", "middle", "bottom"] = "middle"
    upper: bool = False
    shadow: bool = False
    run: bool = False  # the text runs from right to left, over all screens when it is on the whole wall
    speed: float = Field(25, ge=1, le=100)
    timezone: str = Field("Europe/Brussels", max_length=64)
    seconds_shown: bool = False
    who: Literal["now", "next"] = "now"  # which presenter
    times: Literal["ends", "now", "left", "none"] = "ends"  # beside the bar of a show
    span: Literal["today", "tomorrow", "week"] = "today"  # of the programme, with `layout`, `rows` and `heading`
    layout: Literal["list", "cards", "week"] = "list"
    rows: int = Field(5, ge=1, le=12)
    heading: bool = True
    photos: bool = True

_SCREEN_KINDS = Literal["cover", "title", "artist", "song", "text", "clock", "now_playing", "scene", "overlay", "image", "video", "programme"]

class ScreenPart(ScreenContent):
    """A part of a free layout. Its place is in % of the screen, or of all screens together."""
    kind: Union[_SCREEN_KINDS, Literal["photo", "bar", "box"]]
    backdrop: Literal["none", "color"] = "none"
    x: float = Field(0, ge=-300, le=300)
    y: float = Field(0, ge=-300, le=300)
    w: float = Field(50, ge=0.2, le=500)
    h: float = Field(50, ge=0.2, le=500)
    turn: float = Field(0, ge=-180, le=180)
    opacity: float = Field(1, ge=0, le=1)
    round: float = Field(0, ge=0, le=100)  # 100: the short sides are half circles
    border: float = Field(0, ge=0, le=100)  # in thousandths of the height
    border_color: str = Field("#ffffff", pattern=_COLOR)
    when: Literal["always", "song", "no_song", "live", "not_live", "next"] = "always"
    hidden: bool = False

class ScreenItem(ScreenContent):
    """Something that can be on a TV. frontend/public/engine/screens.js draws it."""
    kind: Union[_SCREEN_KINDS, Literal["black", "free"]]
    seconds: int = Field(15, ge=3, le=86400)  # how long it stays when there are more items
    parts: List[ScreenPart] = Field([], max_length=400)  # of a "free" one, from back to front

class Screen(BaseModel):
    id: str = Field(pattern=_ITEM_ID)
    name: str = Field("", max_length=100)
    inch: float = Field(55, ge=3, le=1000)
    ratio: Literal["16:9", "21:9", "32:9", "16:10", "4:3", "1:1"] = "16:9"
    portrait: bool = False
    turn: Literal[90, 270] = 90  # which way a portrait TV hangs
    x: float = Field(0, ge=-100000, le=100000)  # place on the wall in centimetres
    y: float = Field(0, ge=-100000, le=100000)
    use: Literal["wall", "own"] = "wall"
    items: List[ScreenItem] = Field([], max_length=30)

class ScreensInput(BaseModel):
    """TVs that belong together. `items` is the picture that runs over all screens with use == "wall"."""
    name: str = Field(max_length=200)
    screens: List[Screen] = Field([], max_length=50)
    items: List[ScreenItem] = Field([], max_length=30)
    source_id: str = Field("", max_length=64)
    fields: Dict[Literal["title", "artist", "artwork"], str] = {}
    show_source_id: str = Field("", max_length=64)  # who is live, and the programme
    workspace_id: Optional[str] = None

class ScreenTemplateInput(BaseModel):
    """A layout that somebody made, to use again. `ratio` is the shape that it was made for."""
    name: str = Field(min_length=1, max_length=200)
    wall: bool = False  # made for all screens together
    ratio: float = Field(16 / 9, gt=0.01, lt=100)
    item: ScreenItem
    workspace_id: str = Field(max_length=64)

class ScreensOffInput(BaseModel):
    off: bool

class TvPairInput(BaseModel):
    code: str = Field(max_length=20)
    screen_id: str = Field(max_length=64)

class TvHello(BaseModel):
    key: str = Field("", max_length=100)
    v: str = Field("", max_length=64)  # the version of the content it already shows

_CLOCK = r"^([01]\d|2[0-3]):[0-5]\d$"
ClockTime = Annotated[str, Field(pattern=_CLOCK)]
Weekday = Annotated[int, Field(ge=0, le=6)]        # 0 = Sunday, like Date.getDay()

class FlowTrigger(BaseModel):
    """One reason for a flow to start. A flow without triggers only starts by hand."""
    id: str = Field(min_length=1, max_length=64)
    type: Literal["always", "every", "times", "data", "flow"]
    # every: clock-aligned minutes, optionally only between two clock times
    minutes: Optional[float] = Field(default=None, ge=1, le=1440)
    start: Optional[ClockTime] = None
    end: Optional[ClockTime] = None
    # times: fixed clock times
    times: Optional[List[ClockTime]] = Field(default=None, max_length=200)
    # every + times: only on these weekdays (none = every day)
    days: Optional[List[Weekday]] = Field(default=None, max_length=7)
    # data: a field of an API source
    sourceId: Optional[str] = Field(default=None, max_length=64)
    fieldKey: Optional[str] = Field(default=None, max_length=200)
    match: Optional[Literal["change", "equals", "contains"]] = None
    value: Optional[str] = Field(default=None, max_length=500)
    # flow: another flow in the same scene
    flowId: Optional[str] = Field(default=None, max_length=64)
    on: Optional[Literal["start", "end"]] = None
    # data + flow: wait this many seconds before starting
    delay: Optional[float] = Field(default=None, ge=0, le=86400)

class FlowDuring(BaseModel):
    """Programmes of Clara: the flow only comes by itself while one of them is on, and leaves with it. With `hide` the other way around."""
    sourceId: str = Field(min_length=1, max_length=64)  # a source of the type builtin_onair
    # The name of a show, for every time it is on, or 'Name@1 10:00' for only Monday at ten, like `gShows` of a design.
    shows: List[Annotated[str, Field(min_length=1, max_length=300)]] = Field(default=[], max_length=200)
    hide: bool = False

class FlowLiveInput(BaseModel):
    """Playing a flow by hand: start, go to an item, let the clock take over from here, or end."""
    action: Literal["start", "go", "auto", "end"]
    pos: int = Field(default=0, ge=0)

class HoldInput(BaseModel):
    workspace_id: str
    on: bool

class FlowInput(BaseModel):
    name: str
    triggers: Optional[List[FlowTrigger]] = Field(default=None, max_length=50)  # None = derived from the legacy repeat fields
    after: Optional[Literal["loop", "stop", "wait"]] = None  # what happens after the last overlay (wait uses repeatEvery)
    retrigger: Optional[Literal["ignore", "restart"]] = None  # triggered again while playing
    during: Optional[FlowDuring] = None  # only while one of these programmes is on
    interval: int = 5
    entrance: str = "fade"
    entranceDuration: float = 0.6
    pancarte_ids: List[str] = []
    pools: Optional[List[List[str]]] = None    # per item: other overlays, one of them all is picked at random each time
    shuffle: Optional[bool] = False           # play the items in a random order
    rounds: int = Field(default=1, ge=1, le=100)  # times the overlays are played between intro and outro
    overTalk: Optional[bool] = False          # may start by itself while somebody speaks or cuts by hand
    button: Optional[bool] = False            # a button that shows the first overlay, and takes it off when pressed again
    group: Optional[str] = Field(default=None, max_length=100)  # only one flow of a group is on screen; stays as it was made
    durations: Optional[List[float]] = None   # per-item seconds (parallel to pancarte_ids)
    playouts: Optional[List[bool]] = None     # per-item "play out" flag (wait for media end)
    repeat: Optional[str] = "loop"            # loop | once | interval | schedule
    repeatEvery: Optional[float] = 5          # minutes, used when repeat == interval
    scheduleMode: Optional[str] = "everyMin"  # times | everyMin (used when repeat == schedule)
    scheduleTimes: Optional[List[str]] = None # ["08:00","12:30"] clock times
    scheduleEveryMin: Optional[float] = 15    # clock-aligned minutes
    showCountdown: Optional[bool] = False     # show on-screen countdown while waiting
    countdownLabel: Optional[str] = None      # optional prefix label for the countdown
    # {seconds, playout} plus an asset {overlayId,url,kind,name,fit} or an overlay {pancarteId}
    intro: Optional[Dict[str, Any]] = None
    transition: Optional[Dict[str, Any]] = None  # shown between overlays
    outro: Optional[Dict[str, Any]] = None
    loop: Optional[bool] = True               # legacy (kept for back-compat)
    workspace_id: Optional[str] = None

class FormInput(BaseModel):
    name: str
    description: str = ""
    fields: List[Dict[str, Any]] = []
    workspace_id: Optional[str] = None

class StreamInput(BaseModel):
    name: str
    url: str
    kind: Optional[str] = None  # hls | vimeo (auto-detected from url when omitted)
    workspace_id: Optional[str] = None

class RenameInput(BaseModel):
    name: str

class ChangePassword(BaseModel):
    current_password: str
    new_password: str

class ProfileUpdate(BaseModel):
    name: Optional[str] = None
    avatar: Optional[str] = None

class PasswordConfirm(BaseModel):
    current_password: str

class TwoFAConfirm(BaseModel):
    code: str

Role = Literal["admin", "user", "operator", "editor", "presenter"]

class UserCreate(BaseModel):
    email: EmailStr
    password: str
    name: str = "User"
    role: Role = "user"
    customer_id: Optional[str] = Field(None, max_length=64)  # sees only the projects of this customer

class UserUpdate(BaseModel):
    name: Optional[str] = None
    role: Optional[Role] = None
    customer_id: Optional[str] = Field(None, max_length=64)

ShortName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
DotColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]

class WorkspaceInput(BaseModel):
    """A project. Its customer only changes when the request names one, or null."""
    name: ShortName
    color: DotColor = "#5f6da6"
    customer_id: Optional[str] = Field(None, max_length=64)

class CustomerInput(BaseModel):
    name: ShortName
    color: DotColor = "#5f6da6"

class CustomerCreate(CustomerInput):
    project: ShortName = "Main project"

BrandColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
BrandLogo = Annotated[str, Field(max_length=2000, pattern=r"^(https?://[^\s\"'<>\\]+)?$")]
BrandFont = Annotated[str, Field(max_length=200, pattern=r"^[^;{}<>\\]*$")]

class BrandingInput(BaseModel):
    """The colours, logo and fonts of a project. frontend/src/lib/branding.js puts them in what is new."""
    background: BrandColor
    main: BrandColor
    accent: BrandColor
    text: BrandColor
    soft: BrandColor
    extra: List[BrandColor] = Field([], max_length=8)
    logo: BrandLogo = ""
    logoRatio: float = Field(0, ge=0, le=50)  # width / height, 0: not known
    logoLight: BrandLogo = ""  # for on a light background
    logoLightRatio: float = Field(0, ge=0, le=50)
    logoOn: bool = True  # in the corner of new designs that fill the screen
    logoPlace: Literal["left", "right"] = "right"
    titleFont: BrandFont = ""
    textFont: BrandFont = ""

# ---------------------------------------------------------------------------
# Auth endpoints
# ---------------------------------------------------------------------------
LOGIN_WINDOW = 15 * 60

DEVICE_COOKIE = "known_device"

def known_device(request: Request, email: str) -> Optional[str]:
    try:
        device = jwt.decode(request.cookies.get(DEVICE_COOKIE, ""), JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.InvalidTokenError:
        return None
    return device.get("jti") if device.get("type") == "device" and device.get("email") == email else None

def remember_device(response: Response, email: str):
    """After a full login. It gives no access, only its own number of attempts."""
    days = 180
    token = jwt.encode({"type": "device", "email": email, "jti": uuid.uuid4().hex,
                        "exp": datetime.now(timezone.utc) + timedelta(days=days)}, JWT_SECRET, algorithm=JWT_ALGORITHM)
    response.set_cookie(DEVICE_COOKIE, token, httponly=True, secure=True, samesite="lax",
                        max_age=days * 86400, path="/api/auth")

async def limit_login(request: Request, email: str) -> str:
    ip = client_ip(request)
    await rate_limit(f"login-ip:{ip}", 60, LOGIN_WINDOW)
    # Someone with many addresses gets around that, so an account also has one limit for them all. A browser that got in before has its own, so that someone who
    # keeps guessing can't keep the owner out.
    device = known_device(request, email)
    await rate_limit(f"login-device:{device}" if device else f"login-all:{email}", 30, LOGIN_WINDOW)
    key = f"login:{ip}:{email}"
    await rate_limit(key, 10, LOGIN_WINDOW)
    return key

async def limit_mfa(user: dict) -> str:
    """Per account, not per address: whoever gets here already knows the password."""
    key = f"mfa:{user['_id']}"
    await rate_limit(key, 10, LOGIN_WINDOW)
    return key

@api_router.post("/auth/mfa/setup-verify")
async def setup_verify(body: SetupVerifyInput, request: Request, response: Response):
    email = body.email.lower()
    key = await limit_login(request, email)
    user = await check_credentials(email, body.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    if user.get("mfa_enabled"):
        raise HTTPException(status_code=400, detail="Two-step check is already set up, please log in")
    await noxdock.refuse_password(everything, user)
    mfa_key = await limit_mfa(user)
    if not await use_totp(user, body.code.strip()):
        raise HTTPException(status_code=401, detail="Invalid authentication code")
    await db.users.update_one({"_id": user["_id"]}, {"$set": {
        "mfa_enabled": True, "password_leaked": is_leaked(body.password)}})
    await clear_rate_limit(key)
    await clear_rate_limit(mfa_key)
    user = await db.users.find_one({"_id": user["_id"]})
    set_auth_cookies(response, user)
    remember_device(response, user["email"])
    return account_out(user)

@api_router.post("/auth/login")
async def login(body: LoginInput, request: Request):
    email = body.email.lower()
    key = await limit_login(request, email)
    user = await check_credentials(email, body.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    await clear_rate_limit(key)
    await noxdock.refuse_password(everything, user)
    if not user.get("mfa_enabled"):
        # Force MFA setup before granting access
        uri = pyotp.TOTP(user["totp_secret"]).provisioning_uri(name=email, issuer_name=ISSUER)
        return {"mfa_setup_required": True, "email": email,
                "otpauth_url": uri, "secret": user["totp_secret"], "qr": make_qr_data_url(uri)}
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"password_leaked": is_leaked(body.password)}})
    return {"mfa_required": True, "mfa_ticket": create_mfa_ticket(user)}

@api_router.post("/auth/mfa/verify")
async def mfa_verify(body: MfaVerifyInput, response: Response):
    try:
        payload = jwt.decode(body.mfa_ticket, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="MFA session expired, please log in again")
    if payload.get("type") != "mfa":
        raise HTTPException(status_code=401, detail="Invalid ticket")
    user = await db.users.find_one({"_id": ObjectId(payload["sub"])})
    if not user or user.get("disabled") or payload.get("tv", 0) != user.get("token_version", 0):
        raise HTTPException(status_code=401, detail="MFA session expired, please log in again")
    key = await limit_mfa(user)
    code = body.code.strip()
    ok = await use_totp(user, code)
    if not ok:
        h = await asyncio.to_thread(check_backup, code.lower(), user.get("backup_codes", []))
        if h:
            res = await db.users.update_one({"_id": user["_id"], "backup_codes": h}, {"$pull": {"backup_codes": h}})
            ok = res.modified_count == 1
    if not ok:
        raise HTTPException(status_code=401, detail="Invalid authentication code")
    await clear_rate_limit(key)
    await noxdock.refuse_password(everything, user)  # linked or closed since the password
    set_auth_cookies(response, user)
    remember_device(response, user["email"])
    return account_out(user)

# ---- Sign in through Noxdock (see noxdock.py) ----
@api_router.get("/noxdock/start")
async def noxdock_start():
    """For the sign-in page: where admins and Koodh Support sign in."""
    on = noxdock.enabled()
    return {"enabled": on, "url": f"{noxdock.config()[0]}/open/frames" if on else None}

@api_router.get("/noxdock/login")
async def noxdock_login(token: str, request: Request):
    """A colleague comes back from Noxdock, onto the account that is linked to them there."""
    if not noxdock.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    claims = noxdock.read_login(token)
    try:
        await everything.noxdock_logins.insert_one({"_id": str(claims["jti"]), "expires_at": datetime.now(timezone.utc) + timedelta(days=1)})
    except DuplicateKeyError:
        raise HTTPException(status_code=401, detail="This sign-in link was already used. Open Clara Frames again from Noxdock")
    user = await db.users.find_one({"email": noxdock.same_address(str(claims["email"])), "noxdock_linked": True})
    if not user or user.get("disabled"):
        raise HTTPException(status_code=403, detail="Your Noxdock account isn't linked to an active Clara Frames account")
    if noxdock.went_out(user, claims["iat"]):
        raise HTTPException(status_code=401, detail=noxdock.OUT)
    response = RedirectResponse(noxdock.safe_next(claims.get("next")), status_code=303)
    set_auth_cookies(response, user, noxdock.VIA, int(claims["iat"]))
    await noxdock.close_other_ways(everything, user)
    noxdock.remember_browser(response, request)
    logger.info("Signed in through Noxdock: %s", user["_id"])
    return response

@api_router.post("/noxdock/tenants")
async def noxdock_tenants(request: Request):
    """Signed by Noxdock: the projects here, to link a customer of Noxdock to one. Id, name and the customer's name only."""
    if not noxdock.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    body = await request.body()
    if len(body) > 10_000 or not noxdock.verify(request, body):
        raise HTTPException(status_code=401, detail="Invalid signature")
    try:
        q = str(json.loads(body or b"{}").get("q") or "").strip()[:80]
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Bad body")
    names = {c["id"]: c["name"] async for c in everything.customers.find({}, {"_id": 0, "id": 1, "name": 1})}
    rx = {"$regex": re.escape(q), "$options": "i"}
    query = {"$or": [{"name": rx}, {"customer_id": {"$in": [i for i, n in names.items() if q.lower() in n.lower()]}}]} if q else {}
    rows = await everything.workspaces.find(query, {"_id": 0, "id": 1, "name": 1, "customer_id": 1}).sort("name", 1).to_list(300)
    return {"platform": "frames", "tenants": [{"tenant_id": w["id"], "tenant_name": w.get("name") or w["id"], "detail": names.get(w.get("customer_id"), "")} for w in rows]}


@api_router.post("/noxdock/sync")
async def noxdock_sync(request: Request):
    """Noxdock tells which accounts belong to a colleague (signed). With "lookup" it asks which colleagues without a
    link have an admin account here with their own address."""
    if not noxdock.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    body = await request.body()
    if not noxdock.verify(request, body):
        raise HTTPException(status_code=401, detail="Invalid signature")
    try:
        data = json.loads(body)
        rows = [r for r in data.get("staff") or [] if isinstance(r, dict)][:500]
        lookup = [str(e) for e in data.get("lookup") or []][:200]
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(status_code=400, detail="Bad body")
    linked = []
    for row in rows:
        user = await db.users.find_one({"email": noxdock.same_address(str(row.get("email") or ""))}, {"_id": 1})
        if user:
            if row.get("linked"):
                linked.append(user["_id"])
            await db.users.update_one({"_id": user["_id"]}, {"$set": {"noxdock_linked": bool(row.get("linked"))},
                                                                   "$max": {"noxdock_out_at": noxdock.out_moment(row)}})
    if data.get("full"):
        await db.users.update_many({"noxdock_linked": True, "_id": {"$nin": linked}}, {"$set": {"noxdock_linked": False}})
    found = [e.strip().lower() for e in lookup
             if await db.users.find_one({"email": noxdock.same_address(e), "role": "admin", "disabled": {"$ne": True}}, {"_id": 1})]
    return {"ok": True, "applied": len(linked), "found": found}

# ---- Account management ----
async def confirm_password(user: dict, password: str) -> dict:
    """Ask for the password again before a change that could lock the owner out."""
    key = f"confirm:{user['id']}"
    await rate_limit(key, 10, LOGIN_WINDOW)
    doc = await db.users.find_one({"_id": ObjectId(user["id"])})
    if not await asyncio.to_thread(verify_password, password, doc["password_hash"]):
        raise HTTPException(status_code=401, detail="Current password is incorrect")
    await clear_rate_limit(key)
    return doc

@api_router.post("/auth/change-password")
async def change_password(body: ChangePassword, response: Response, user: dict = Depends(get_session_user)):
    doc = await confirm_password(user, body.current_password)
    check_new_password(body.new_password)
    await db.users.update_one({"_id": doc["_id"]}, {"$set": {
        "password_hash": await asyncio.to_thread(hash_password, body.new_password), "password_leaked": False}})
    await end_other_sessions(doc["_id"], response, user["via"], user["nx"])
    return {"ok": True}

@api_router.put("/auth/profile")
async def update_profile(body: ProfileUpdate, user: dict = Depends(get_current_user)):
    upd = {}
    if body.name is not None:
        upd["name"] = body.name[:200]
    if body.avatar is not None:
        if body.avatar and not re.match(r"https?://", body.avatar):
            raise HTTPException(status_code=400, detail="Avatar must be a web address")
        upd["avatar"] = body.avatar[:2000]
    if upd:
        await db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": upd})
    return {**user, **upd}

@api_router.post("/auth/2fa/reset")
async def reset_2fa(body: PasswordConfirm, user: dict = Depends(get_session_user)):
    await confirm_password(user, body.current_password)
    secret = pyotp.random_base32()
    await db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": {"totp_secret_pending": secret}})
    uri = pyotp.TOTP(secret).provisioning_uri(name=user["email"], issuer_name=ISSUER)
    return {"otpauth_url": uri, "secret": secret, "qr": make_qr_data_url(uri)}

@api_router.post("/auth/2fa/confirm")
async def confirm_2fa(body: TwoFAConfirm, response: Response, user: dict = Depends(get_session_user)):
    doc = await db.users.find_one({"_id": ObjectId(user["id"])})
    pending = doc.get("totp_secret_pending")
    if not pending:
        raise HTTPException(status_code=400, detail="Start a 2FA reset first")
    if not pyotp.TOTP(pending).verify(body.code.strip(), valid_window=1):
        raise HTTPException(status_code=401, detail="Invalid authentication code")
    codes, hashes = await asyncio.to_thread(gen_backup_codes)
    await db.users.update_one({"_id": doc["_id"]}, {"$set": {
        "totp_secret": pending, "mfa_enabled": True, "backup_codes": hashes},
        "$unset": {"totp_secret_pending": "", "totp_last_step": ""}})
    await end_other_sessions(doc["_id"], response, user["via"], user["nx"])
    return {"ok": True, "backup_codes": codes}

@api_router.post("/auth/2fa/backup-codes")
async def regen_backup_codes(body: PasswordConfirm, user: dict = Depends(get_current_user)):
    await confirm_password(user, body.current_password)
    codes, hashes = await asyncio.to_thread(gen_backup_codes)
    await db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": {"backup_codes": hashes}})
    return {"backup_codes": codes}

# ---- User management (admin) ----
@api_router.get("/users")
async def list_users(admin: dict = Depends(require_admin)):
    docs = await db.users.find({}).to_list(500)
    names = {str(d["_id"]): d.get("name") or d["email"] for d in docs}
    customers = {c["id"]: c["name"] async for c in db.customers.find({}, {"id": 1, "name": 1})}
    return [{"id": str(d["_id"]), "email": d["email"], "name": d.get("name"),
             "role": d.get("role", "user"), "mfa_enabled": d.get("mfa_enabled", False),
             "created_at": d.get("created_at"), "works_for": names.get(d.get("account_id")),
             "customer_id": d.get("customer_id"), "customer": customers.get(d.get("customer_id")),
             "mine": d.get("account_id") == admin["id"]} for d in docs]

def user_oid(user_id: str) -> ObjectId:
    try:
        return ObjectId(user_id)
    except InvalidId:
        raise HTTPException(status_code=404, detail="User not found")

@api_router.post("/users")
async def create_user(body: UserCreate, admin: dict = Depends(require_admin)):
    check_new_password(body.password)
    email = body.email.lower()
    if await db.users.find_one({"email": email}):
        raise HTTPException(status_code=400, detail="Email already registered")
    doc = {"email": email, "password_hash": hash_password(body.password), "name": body.name,
           "role": body.role, "totp_secret": pyotp.random_base32(), "mfa_enabled": False,
           "created_at": datetime.now(timezone.utc).isoformat()}
    if body.role in MEMBER_RIGHTS:
        doc["account_id"] = admin["id"]
        doc["customer_id"] = await check_customer(body.customer_id, admin["id"])
    res = await db.users.insert_one(doc)
    return {"id": str(res.inserted_id), "email": email, "name": body.name, "role": body.role, "mfa_enabled": False}

async def check_no_members(user_id: str):
    if await db.users.count_documents({"account_id": user_id}):
        raise HTTPException(status_code=400, detail="Other people work in the projects of this user. Change their access first")

@api_router.put("/users/{user_id}")
async def update_user(user_id: str, body: UserUpdate, admin: dict = Depends(require_admin)):
    target = await db.users.find_one({"_id": user_oid(user_id)})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if body.role and body.role != "admin":
        if target and target.get("role") == "admin":
            admin_count = await db.users.count_documents({"role": "admin"})
            if admin_count <= 1:
                raise HTTPException(status_code=400, detail="You cannot demote the last admin")
    upd = {k: v for k, v in {"name": body.name, "role": body.role}.items() if v is not None}
    if body.role in MEMBER_RIGHTS:
        if user_id == admin["id"]:
            raise HTTPException(status_code=400, detail="You cannot take away your own admin access")
        await check_no_members(user_id)
        upd["account_id"] = (target or {}).get("account_id") or admin["id"]
    elif body.role:
        upd["account_id"] = upd["customer_id"] = None  # back to their own scenes and messages
    if "customer_id" in body.model_fields_set and (body.role or target.get("role")) in MEMBER_RIGHTS:
        upd["customer_id"] = await check_customer(body.customer_id, upd.get("account_id") or target.get("account_id"))
    if upd:
        await db.users.update_one({"_id": user_oid(user_id)}, {"$set": upd})
    return {"ok": True}

@api_router.delete("/users/{user_id}")
async def delete_user(user_id: str, admin: dict = Depends(require_admin)):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="You cannot delete your own account")
    target = await db.users.find_one({"_id": user_oid(user_id)})
    if target and target.get("role") == "admin":
        admin_count = await db.users.count_documents({"role": "admin"})
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="You cannot delete the last admin")
    await check_no_members(user_id)
    await db.users.delete_one({"_id": user_oid(user_id)})
    for sync in await db.clara_sync.find({"user_id": user_id}).to_list(None):
        await _end_sync(sync)
    return {"ok": True}

# ---- Customers, and their projects (called workspaces here) ----
async def check_customer(customer_id: Optional[str], account: str) -> Optional[str]:
    if customer_id and not await db.customers.find_one({"id": customer_id, "user_id": account}):
        raise HTTPException(status_code=404, detail="Customer not found")
    return customer_id or None

@api_router.get("/customers")
async def list_customers(user: dict = Depends(allow("messages"))):
    """With who works for them, for those who manage them."""
    docs = await db.customers.find({"user_id": user["id"]}, {"_id": 0, "user_id": 0}).sort("name", 1).to_list(1000)
    if may(user, "manage"):
        people = await db.users.find({"account_id": user["id"], "customer_id": {"$ne": None}}).to_list(1000)
        for c in docs:
            c["people"] = [{"id": str(p["_id"]), "name": p.get("name") or p["email"], "role": p.get("role")} for p in people if p["customer_id"] == c["id"]]
    return docs

def _new_project(account: str, name: str, color: str = "#5f6da6", customer_id: Optional[str] = None) -> dict:
    return {"id": str(uuid.uuid4()), "user_id": account, "name": name, "color": color, "customer_id": customer_id,
            "created_at": datetime.now(timezone.utc).isoformat()}

@api_router.post("/customers")
async def create_customer(body: CustomerCreate, user: dict = Depends(allow("manage"))):
    """A customer starts with a first project, so there is something to open."""
    customer = {"id": str(uuid.uuid4()), "user_id": user["id"], "name": body.name, "color": body.color,
                "created_at": datetime.now(timezone.utc).isoformat()}
    project = _new_project(user["id"], body.project, body.color, customer["id"])
    await db.customers.insert_one(dict(customer))
    await db.workspaces.insert_one(dict(project))
    customer.pop("user_id")
    return {"customer": {**customer, "people": []}, "project": project}

@api_router.put("/customers/{customer_id}")
async def update_customer(customer_id: str, body: CustomerInput, user: dict = Depends(allow("manage"))):
    r = await db.customers.update_one({"id": customer_id, "user_id": user["id"]}, {"$set": body.model_dump()})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Customer not found")
    return {"ok": True}

@api_router.delete("/customers/{customer_id}")
async def delete_customer(customer_id: str, user: dict = Depends(allow("manage"))):
    """Only an empty one, so nobody loses the work of a customer with one click."""
    await check_customer(customer_id, user["id"])
    if await db.workspaces.count_documents({"user_id": user["id"], "customer_id": customer_id}):
        raise HTTPException(status_code=409, detail="Move or delete the projects of this customer first")
    if await db.users.count_documents({"customer_id": customer_id}):
        raise HTTPException(status_code=409, detail="People still work for this customer. Change their access under Users first")
    await db.customers.delete_one({"id": customer_id, "user_id": user["id"]})
    return {"ok": True}

async def ensure_default_workspace(user_id: str):
    if not await db.workspaces.find_one({"user_id": user_id}):
        await db.workspaces.insert_one(_new_project(user_id, "My Project"))

@api_router.get("/workspaces")
async def list_workspaces(user: dict = Depends(allow("messages"))):
    if not scope.here().limited:
        await ensure_default_workspace(user["id"])
    return await db.workspaces.find({"user_id": user["id"]}, {"_id": 0}).to_list(1000)

@api_router.post("/workspaces")
async def create_workspace(body: WorkspaceInput, user: dict = Depends(allow("manage"))):
    doc = _new_project(user["id"], body.name, body.color, await check_customer(body.customer_id, user["id"]))
    await db.workspaces.insert_one(dict(doc))
    return doc

@api_router.put("/workspaces/{ws_id}")
async def update_workspace(ws_id: str, body: WorkspaceInput, user: dict = Depends(allow("manage"))):
    change = body.model_dump(exclude_unset=True)
    if "customer_id" in change:
        change["customer_id"] = await check_customer(body.customer_id, user["id"])
    r = await db.workspaces.update_one({"id": ws_id, "user_id": user["id"]}, {"$set": change})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"ok": True}

async def _save_branding(ws_id: str, user: dict, change: dict):
    done = await db.workspaces.update_one({"id": ws_id, "user_id": user["id"]}, change)
    if not done.matched_count:
        raise HTTPException(status_code=404, detail="Project not found")

@api_router.put("/workspaces/{ws_id}/branding")
async def set_branding(ws_id: str, body: BrandingInput, user: dict = Depends(allow("edit"))):
    await _save_branding(ws_id, user, {"$set": {"branding": body.model_dump()}})
    return body

@api_router.delete("/workspaces/{ws_id}/branding")
async def remove_branding(ws_id: str, user: dict = Depends(allow("edit"))):
    await _save_branding(ws_id, user, {"$unset": {"branding": ""}})
    return {"ok": True}

@api_router.delete("/workspaces/{ws_id}")
async def delete_workspace(ws_id: str, user: dict = Depends(allow("manage"))):
    """With everything in it. The files of the media library stay: other projects may use them."""
    existing = await db.workspaces.find_one({"id": ws_id, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Project not found")
    if await db.workspaces.count_documents({"user_id": user["id"]}) <= 1:
        raise HTTPException(status_code=400, detail="You need at least one project")
    inside = {"user_id": user["id"], "workspace_id": ws_id}
    if await db.cloud_streams.find_one({**inside, "on": True}):
        raise HTTPException(status_code=409, detail="A broadcast from this project is on air. Stop it first")
    if await db.shows.find_one({**inside, "run": {"$ne": None}}):
        raise HTTPException(status_code=409, detail="A show of this project is running. Stop it first")
    await db.workspaces.delete_one({"id": ws_id, "user_id": user["id"]})
    for name in sorted(scope.PROJECT - {"media"}):
        await db[name].delete_many(inside)
    await db.media.update_many(inside, {"$set": {"workspace_id": None}})
    return {"ok": True}

@api_router.post("/auth/logout")
async def logout(request: Request, response: Response):
    try:
        user = await get_session_user(request)
    except HTTPException:
        user = None
    if user and request.state.token.get("jti"):
        await db.revoked_tokens.insert_one({
            "jti": request.state.token["jti"],
            "expires_at": datetime.fromtimestamp(request.state.token["exp"], timezone.utc)})
    response.delete_cookie("access_token", path="/")
    response.delete_cookie("refresh_token", path="/")
    return {"ok": True}

@api_router.get("/auth/me")
async def me(user: dict = Depends(get_session_user)):
    return user

# ---------------------------------------------------------------------------
# Uploads (S3 object storage)
# ---------------------------------------------------------------------------
ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/svg+xml"}
ALLOWED_VIDEO_TYPES = {"video/mp4", "video/webm", "video/quicktime", "video/ogg"}
ALLOWED_UPLOAD_TYPES = ALLOWED_IMAGE_TYPES | ALLOWED_VIDEO_TYPES
_TYPE_EXT = {
    "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/gif": "gif",
    "image/svg+xml": "svg", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
}

@api_router.post("/uploads")
async def upload_file(file: UploadFile = File(...), workspace_id: Optional[str] = Query(None, max_length=64), user: dict = Depends(get_current_user)):
    if file.content_type not in ALLOWED_UPLOAD_TYPES:
        raise HTTPException(status_code=400, detail="Only image or video files are allowed")
    is_video = file.content_type in ALLOWED_VIDEO_TYPES
    limit = 50 * 1024 * 1024 if is_video else 10 * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status_code=400, detail=f"File too large (max {50 if is_video else 10} MB)")
    ext = _TYPE_EXT[file.content_type]
    # Everyone may upload a profile photo. Only who edits puts files in the shared library.
    shared = may(user, "edit")
    owner = user["account_id"] if shared else user["id"]
    if shared:
        # The project says which customer may find the file in the library.
        project = await db.workspaces.find_one({"user_id": owner, **({"id": workspace_id} if workspace_id else {})}) if workspace_id or scope.here().limited else None
        if scope.here().limited and not project:
            scope.refuse()
        workspace_id = project and project["id"]
    key = f"uploads/{owner}/{uuid.uuid4().hex}.{ext}"
    try:
        await asyncio.to_thread(
            get_s3().put_object,
            Bucket=S3_BUCKET, Key=key, Body=data,
            ContentType=file.content_type, ACL="public-read",
        )
    except Exception as e:
        logger.error(f"S3 upload failed: {e}")
        raise HTTPException(status_code=502, detail="Upload to storage failed")
    url = f"{S3_ENDPOINT.rstrip('/')}/{S3_BUCKET}/{key}"
    media = {
        "id": str(uuid.uuid4()), "user_id": owner, "workspace_id": workspace_id if shared else None, "key": key, "url": url,
        "content_type": file.content_type, "size": len(data),
        "name": file.filename or key.split("/")[-1], "is_video": is_video,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await (db if shared else everything).media.insert_one(media)
    return {"url": url, "key": key, "id": media["id"]}

@api_router.get("/media")
async def list_media(user: dict = Depends(allow("view"))):
    docs = await db.media.find({"user_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return docs

@api_router.delete("/media/{media_id}")
async def delete_media(media_id: str, user: dict = Depends(allow("edit"))):
    doc = await db.media.find_one({"id": media_id, "user_id": user["id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Media not found")
    try:
        await asyncio.to_thread(get_s3().delete_object, Bucket=S3_BUCKET, Key=doc["key"])
    except Exception as e:
        logger.error(f"S3 delete failed: {e}")
    await db.media.delete_one({"id": media_id})
    return {"ok": True}

# ---------------------------------------------------------------------------
# Overlays (uploadable HTML / video / image overlays, usable in scenes & pancartes)
# ---------------------------------------------------------------------------
ALLOWED_OVERLAY_HTML = {"text/html", "application/xhtml+xml"}
ALLOWED_OVERLAY_TYPES = ALLOWED_OVERLAY_HTML | ALLOWED_IMAGE_TYPES | ALLOWED_VIDEO_TYPES

def _overlay_kind(content_type: str, filename: str) -> str:
    name = (filename or "").lower()
    if content_type in ALLOWED_OVERLAY_HTML or name.endswith((".html", ".htm")):
        return "html"
    if content_type in ALLOWED_VIDEO_TYPES or name.endswith((".mp4", ".webm", ".mov", ".ogg")):
        return "video"
    return "image"

@api_router.post("/overlays/upload")
async def upload_overlay(file: UploadFile = File(...), workspace_id: str = Form(...), user: dict = Depends(allow("edit"))):
    name = (file.filename or "").lower()
    is_html = file.content_type in ALLOWED_OVERLAY_HTML or name.endswith((".html", ".htm"))
    if file.content_type not in ALLOWED_OVERLAY_TYPES and not is_html:
        raise HTTPException(status_code=400, detail="Only HTML, video or image files are allowed")
    is_video = file.content_type in ALLOWED_VIDEO_TYPES
    limit = 50 * 1024 * 1024 if is_video else (5 * 1024 * 1024 if is_html else 10 * 1024 * 1024)
    data = await file.read(limit + 1)
    if len(data) > limit:
        mb = 50 if is_video else (5 if is_html else 10)
        raise HTTPException(status_code=400, detail=f"File too large (max {mb} MB)")
    ext = "html" if is_html else _TYPE_EXT[file.content_type]
    content_type = "text/html; charset=utf-8" if is_html else file.content_type
    key = f"overlays/{user['id']}/{uuid.uuid4().hex}.{ext}"
    try:
        await asyncio.to_thread(
            get_s3().put_object,
            Bucket=S3_BUCKET, Key=key, Body=data,
            ContentType=content_type, ACL="public-read",
        )
    except Exception as e:
        logger.error(f"S3 overlay upload failed: {e}")
        raise HTTPException(status_code=502, detail="Upload to storage failed")
    url = f"{S3_ENDPOINT.rstrip('/')}/{S3_BUCKET}/{key}"
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": workspace_id,
        "key": key, "url": url, "name": file.filename or key.split("/")[-1],
        "kind": _overlay_kind(file.content_type, file.filename), "content_type": content_type,
        "size": len(data), "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.overlays.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/overlays")
async def list_overlays(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.overlays.find(q, {"_id": 0}).sort("created_at", -1).to_list(500)
    return docs

@api_router.delete("/overlays/{overlay_id}")
async def delete_overlay(overlay_id: str, user: dict = Depends(allow("edit"))):
    doc = await db.overlays.find_one({"id": overlay_id, "user_id": user["id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Overlay not found")
    try:
        if doc.get("key"):
            await asyncio.to_thread(get_s3().delete_object, Bucket=S3_BUCKET, Key=doc["key"])
    except Exception as e:
        logger.error(f"S3 overlay delete failed: {e}")
    await db.overlays.delete_one({"id": overlay_id})
    return {"ok": True}

# ---- An empty asset: no file, it shows a flow ----
# For everything that uses assets it is a page in HTML with an address that stays the same, whatever flow is chosen later.
class EmptyAsset(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    flow_id: Optional[str] = Field(None, max_length=64)

class NewEmptyAsset(EmptyAsset):
    workspace_id: str = Field(max_length=64)

async def _check_asset_flow(flow_id: Optional[str], workspace_id: str, user: dict):
    if flow_id and not await db.flows.find_one({"id": flow_id, "user_id": user["id"], "workspace_id": workspace_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Flow not found")

@api_router.post("/overlays/empty")
async def create_empty_asset(body: NewEmptyAsset, user: dict = Depends(allow("edit"))):
    if not await db.workspaces.find_one({"id": body.workspace_id, "user_id": user["id"]}, {"_id": 1}):
        scope.refuse()
    await _check_asset_flow(body.flow_id, body.workspace_id, user)
    token, now = secrets.token_urlsafe(16), datetime.now(timezone.utc).isoformat()
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": body.workspace_id, "name": body.name.strip() or "Empty asset",
        "kind": "html", "empty": True, "flow_id": body.flow_id or None, "public_token": token,
        "url": f"{os.environ.get('FRONTEND_URL', '').rstrip('/')}/api/public/asset/{token}/overlay",
        "size": 0, "created_at": now, "updated_at": now,
    }
    await db.overlays.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.put("/overlays/{overlay_id}")
async def update_empty_asset(overlay_id: str, body: EmptyAsset, user: dict = Depends(allow("edit"))):
    doc = await db.overlays.find_one({"id": overlay_id, "user_id": user["id"], "empty": True}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Asset not found")
    await _check_asset_flow(body.flow_id, doc["workspace_id"], user)
    change = {"name": body.name.strip() or doc["name"], "flow_id": body.flow_id or None, "updated_at": datetime.now(timezone.utc).isoformat()}
    await db.overlays.update_one({"id": overlay_id}, {"$set": change})
    return {**doc, **change}

# ---- Large videos, in parts ----
# The web server in front refuses a request of more than about 50 MB, and a part that fails can be sent again on its own.
UPLOAD_PART = 8 * 2**20
MAX_VIDEO = 2 * 2**30

class LargeUpload(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    content_type: str = Field(max_length=100)
    size: int = Field(gt=0)
    into: Literal["media", "overlays"]
    workspace_id: Optional[str] = Field(None, max_length=64)

async def _drop_upload(doc: dict):
    try:
        await asyncio.to_thread(get_s3_parts().abort_multipart_upload, Bucket=S3_BUCKET, Key=doc["key"], UploadId=doc["upload_id"])
    except Exception as e:  # noqa: BLE001 - it may be gone already
        logger.warning(f"A large upload was not removed from the storage: {e}")
    await db.large_uploads.delete_one({"id": doc["id"]})

async def _large_upload(upload_id: str, user: dict) -> dict:
    doc = await db.large_uploads.find_one({"id": upload_id, "user_id": user["id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="This upload no longer exists. Start again")
    return doc

@api_router.post("/large-uploads")
async def start_large_upload(body: LargeUpload, user: dict = Depends(allow("edit"))):
    if body.content_type not in ALLOWED_VIDEO_TYPES:
        raise HTTPException(status_code=400, detail="Only videos can be this large")
    if body.size > MAX_VIDEO:
        raise HTTPException(status_code=400, detail=f"File too large (max {MAX_VIDEO // 2**30} GB)")
    limited = scope.here().limited
    if (body.workspace_id or limited or body.into == "overlays") and not await db.workspaces.find_one({"id": body.workspace_id, "user_id": user["id"]}):
        scope.refuse()
    for old in await db.large_uploads.find({"user_id": user["id"], "at": {"$lt": datetime.now(timezone.utc) - timedelta(days=1)}}).to_list(100):
        await _drop_upload(old)
    key = f"{'uploads' if body.into == 'media' else 'overlays'}/{user['id']}/{uuid.uuid4().hex}.{_TYPE_EXT[body.content_type]}"
    try:
        made = await asyncio.to_thread(get_s3_parts().create_multipart_upload, Bucket=S3_BUCKET, Key=key, ContentType=body.content_type, ACL="public-read")
    except Exception as e:
        logger.error(f"S3 large upload failed to start: {e}")
        raise HTTPException(status_code=502, detail="Upload to storage failed")
    doc = {**body.model_dump(), "id": str(uuid.uuid4()), "user_id": user["id"], "key": key, "upload_id": made["UploadId"],
           "parts": {}, "at": datetime.now(timezone.utc)}
    await db.large_uploads.insert_one(doc)
    return {"id": doc["id"], "part_size": UPLOAD_PART}

@api_router.put("/large-uploads/{upload_id}/{number}")
async def put_large_part(upload_id: str, number: int, request: Request, user: dict = Depends(allow("edit"))):
    """Part 1, 2, and so on. The same part may come again."""
    doc = await _large_upload(upload_id, user)
    expected = min(UPLOAD_PART, doc["size"] - (number - 1) * UPLOAD_PART)
    if number < 1 or expected <= 0:
        raise HTTPException(status_code=400, detail="This part does not belong to the file")
    data = await request.body()
    if len(data) != expected:
        raise HTTPException(status_code=400, detail="This part did not arrive completely")
    try:
        done = await asyncio.to_thread(get_s3_parts().upload_part, Bucket=S3_BUCKET, Key=doc["key"], UploadId=doc["upload_id"], PartNumber=number, Body=data)
    except Exception as e:
        logger.error(f"S3 upload of a part failed: {e}")
        raise HTTPException(status_code=502, detail="Upload to storage failed")
    await db.large_uploads.update_one({"id": upload_id}, {"$set": {f"parts.{number}": done["ETag"]}})
    return {"ok": True}

@api_router.post("/large-uploads/{upload_id}/done")
async def finish_large_upload(upload_id: str, user: dict = Depends(allow("edit"))):
    """Answers with the same as an upload in one piece. May be asked again when the answer got lost."""
    for name in ("media", "overlays"):
        if ready := await db[name].find_one({"id": upload_id, "user_id": user["id"]}, {"_id": 0}):
            return ready
    doc = await _large_upload(upload_id, user)
    parts = [doc["parts"].get(str(n + 1)) for n in range(-(-doc["size"] // UPLOAD_PART))]
    if None in parts:
        raise HTTPException(status_code=409, detail="The file did not arrive completely")
    where = {"Bucket": S3_BUCKET, "Key": doc["key"]}
    try:
        try:
            await asyncio.to_thread(get_s3_parts().complete_multipart_upload, **where, UploadId=doc["upload_id"],
                                    MultipartUpload={"Parts": [{"PartNumber": n, "ETag": tag} for n, tag in enumerate(parts, 1)]})
        except Exception:  # noqa: BLE001 - an earlier try may have finished it
            head = await asyncio.to_thread(get_s3_parts().head_object, **where)
            if head["ContentLength"] != doc["size"]:
                raise
    except Exception as e:
        logger.error(f"S3 large upload failed to finish: {e}")
        raise HTTPException(status_code=502, detail="Upload to storage failed")
    saved = {k: doc[k] for k in ("id", "user_id", "workspace_id", "key", "content_type", "size", "name")}
    saved |= {"url": f"{S3_ENDPOINT.rstrip('/')}/{S3_BUCKET}/{doc['key']}", "created_at": datetime.now(timezone.utc).isoformat(),
              **({"is_video": True} if doc["into"] == "media" else {"kind": "video"})}
    await db[doc["into"]].insert_one(saved)
    await db.large_uploads.delete_one({"id": upload_id})
    saved.pop("_id", None)
    return saved

@api_router.delete("/large-uploads/{upload_id}")
async def cancel_large_upload(upload_id: str, user: dict = Depends(allow("edit"))):
    await _drop_upload(await _large_upload(upload_id, user))
    return {"ok": True}


# Custom fonts (upload .ttf/.otf/.woff/.woff2, usable in any text element)
_FONT_FORMATS = {"woff2": "woff2", "woff": "woff", "ttf": "truetype", "otf": "opentype"}

def _font_family_from_name(filename: str) -> str:
    base = re.sub(r"\.[^.]+$", "", filename or "Font")
    base = re.sub(r"[_\-]+", " ", base).strip()
    base = re.sub(r"[^A-Za-z0-9 ]", "", base)[:40].strip()
    return base or "Custom Font"

@api_router.post("/fonts/upload")
async def upload_font(file: UploadFile = File(...), workspace_id: str = Form(...), family: Optional[str] = Form(None), user: dict = Depends(allow("edit"))):
    name = (file.filename or "").lower()
    ext = re.sub(r"[^a-z0-9]", "", name.rsplit(".", 1)[-1] if "." in name else "")[:5]
    if ext not in _FONT_FORMATS:
        raise HTTPException(status_code=400, detail="Only .ttf, .otf, .woff or .woff2 font files are allowed")
    data = await file.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Font too large (max 10 MB)")
    fam = _font_family_from_name(family or file.filename or "Custom Font")
    key = f"fonts/{user['id']}/{uuid.uuid4().hex}.{ext}"
    try:
        await asyncio.to_thread(
            get_s3().put_object,
            Bucket=S3_BUCKET, Key=key, Body=data,
            ContentType="font/" + ext, ACL="public-read",
        )
    except Exception as e:
        logger.error(f"S3 font upload failed: {e}")
        raise HTTPException(status_code=502, detail="Upload to storage failed")
    url = f"{S3_ENDPOINT.rstrip('/')}/{S3_BUCKET}/{key}"
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": workspace_id,
        "key": key, "url": url, "family": fam, "format": _FONT_FORMATS[ext],
        "size": len(data), "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.fonts.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/fonts")
async def list_fonts(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.fonts.find(q, {"_id": 0}).sort("created_at", -1).to_list(200)
    return docs

@api_router.delete("/fonts/{font_id}")
async def delete_font(font_id: str, user: dict = Depends(allow("edit"))):
    doc = await db.fonts.find_one({"id": font_id, "user_id": user["id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Font not found")
    try:
        await asyncio.to_thread(get_s3().delete_object, Bucket=S3_BUCKET, Key=doc["key"])
    except Exception as e:
        logger.error(f"S3 font delete failed: {e}")
    await db.fonts.delete_one({"id": font_id})
    return {"ok": True}


@api_router.get("/public/font/{font_id}")
async def public_font(font_id: str):
    doc = await db.fonts.find_one({"id": font_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Font not found")
    try:
        r = await asyncio.to_thread(requests.get, doc["url"], timeout=10)
        r.raise_for_status()
    except Exception as e:
        logger.error(f"Font proxy fetch failed: {e}")
        raise HTTPException(status_code=502, detail="Font fetch failed")
    ext = (doc.get("url") or "").rsplit(".", 1)[-1].lower()
    ctype = {"woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf", "otf": "font/otf"}.get(ext, "application/octet-stream")
    return Response(content=r.content, media_type=ctype, headers={
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=86400",
    })


def _font_faces_css(fonts: list, backend: str = "") -> str:
    out = []
    base = (backend or "").rstrip("/")
    for f in fonts or []:
        fam = (f.get("family") or "").replace("'", "")
        fmt = f.get("format") or "woff2"
        fid = f.get("id")
        src = f"{base}/api/public/font/{fid}" if (base and fid) else (f.get("url") or "")
        if fam and src:
            out.append(f"@font-face{{font-family:'{fam}';src:url('{src}') format('{fmt}');font-display:swap;}}")
    return "".join(out)


# ---------------------------------------------------------------------------
# API Sources
# ---------------------------------------------------------------------------
def _resolve_path(data: Any, path: str) -> Any:
    if not path:
        return data
    tokens = re.findall(r'[^.\[\]]+', path)
    cur = data
    for t in tokens:
        try:
            if isinstance(cur, list):
                cur = cur[int(t)]
            elif isinstance(cur, dict):
                cur = cur.get(t)
            else:
                return None
        except (ValueError, IndexError, KeyError):
            return None
        if cur is None:
            return None
    return cur

# Hosts that sources may reach although they are on a private network (comma separated).
SOURCE_ALLOWED_HOSTS = {h.strip().lower() for h in os.environ.get("SOURCE_ALLOWED_HOSTS", "").split(",") if h.strip()}
MAX_SOURCE_BYTES = 5 * 1024 * 1024
SOURCE_DEADLINE = 30  # seconds

def is_public_ip(value: str) -> bool:
    try:
        ip = ipaddress.ip_address(value.split("%", 1)[0])
    except ValueError:
        return False
    if ip.version == 6:
        inner = ip.ipv4_mapped or ip.sixtofour
        if inner is None and ip in ipaddress.ip_network("64:ff9b::/96"):
            inner = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if inner is not None:
            ip = inner
    return ip.is_global and not ip.is_multicast

class BlockedAddress(Exception):
    pass

HOSTS_FILE = Path("/etc/hosts")

def _cohosted_domains() -> set:
    """Websites on the same server. The VDC writes them in the hosts file with the address of its
    own web server, because the public address doesn't work from in here. Visitors reach the same
    websites on ports 80 and 443, and a source can't change this file."""
    try:
        lines = HOSTS_FILE.read_text().splitlines()
    except OSError:
        return set()
    names = {name.lower() for line in lines for name in line.split("#", 1)[0].split()[1:]}
    return {n for n in names if "." in n and not n.endswith((".internal", ".local", ".localdomain"))}

def _connect_public(conn) -> socket.socket:
    """Look the host up once, refuse internal addresses and connect to exactly the address
    that was checked. Runs for every connection, so also for redirects."""
    host = conn._dns_host.strip("[]")
    infos = socket.getaddrinfo(host, conn.port, type=socket.SOCK_STREAM)
    trusted = host.lower() in SOURCE_ALLOWED_HOSTS or (conn.port in (80, 443) and host.lower() in _cohosted_domains())
    if not trusted and not all(is_public_ip(i[4][0]) for i in infos):
        raise BlockedAddress("This address is on a private network and can't be used as a source")
    error = OSError("No address found")
    for info in infos:
        try:
            return urllib3.util.connection.create_connection(
                (info[4][0], conn.port), conn.timeout, source_address=conn.source_address,
                socket_options=conn.socket_options)
        except OSError as e:
            error = e
    raise urllib3.exceptions.NewConnectionError(conn, f"Failed to connect: {error}")

class _PublicHTTPConnection(urllib3.connection.HTTPConnection):
    def _new_conn(self):
        return _connect_public(self)

class _PublicHTTPSConnection(urllib3.connection.HTTPSConnection):
    def _new_conn(self):
        return _connect_public(self)

class _PublicHTTPPool(urllib3.HTTPConnectionPool):
    ConnectionCls = _PublicHTTPConnection

class _PublicHTTPSPool(urllib3.HTTPSConnectionPool):
    ConnectionCls = _PublicHTTPSConnection

class PublicOnlyAdapter(HTTPAdapter):
    def init_poolmanager(self, *args, **kwargs):
        super().init_poolmanager(*args, **kwargs)
        self.poolmanager.pool_classes_by_scheme = {"http": _PublicHTTPPool, "https": _PublicHTTPSPool}

_http_session = None

def _get_http_session() -> requests.Session:
    """Shared HTTP session: connection pooling + automatic retries with backoff on
    transient network errors and 5xx/429 — makes external API fetches reliable."""
    global _http_session
    if _http_session is None:
        s = requests.Session()
        s.trust_env = False  # a proxy from the environment would skip the address check
        retry = Retry(total=2, connect=2, read=2, backoff_factor=0.5,
                      status_forcelist=[429, 500, 502, 503, 504],
                      allowed_methods=frozenset(["GET", "POST", "HEAD"]),
                      raise_on_status=False)
        adapter = PublicOnlyAdapter(max_retries=retry, pool_connections=20, pool_maxsize=20)
        s.mount("http://", adapter)
        s.mount("https://", adapter)
        _http_session = s
    return _http_session

def _fetch_source_sync(url: str, method: str, headers: dict) -> Any:
    hdrs = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36",
        "Accept": "*/*",
    }
    hdrs.update(headers or {})
    sess = _get_http_session()

    def _do(u: str) -> Any:
        # (connect, read) timeout — generous read so slow radio/now-playing servers don't false-fail.
        started = time.monotonic()
        with sess.request(method or "GET", u, headers=hdrs, timeout=(6, 20), allow_redirects=True, stream=True) as r:
            r.raise_for_status()
            body = b""
            for chunk in r.iter_content(65536):
                body += chunk
                if len(body) > MAX_SOURCE_BYTES:
                    raise ValueError("The response is too large")
                if time.monotonic() - started > SOURCE_DEADLINE:
                    raise ValueError("The response took too long")
            r._content = body
            try:
                return r.json()
            except Exception:
                return {"_text": r.text}

    try:
        return _do(url)
    except BlockedAddress:
        raise
    except Exception:
        # Transparently try the alternate scheme once (http<->https). Handles endpoints that
        # only serve over HTTPS, odd redirects, or a flaky scheme on a given network. Never
        # from https to http when there are custom headers: those often hold an API key.
        alt = None
        if isinstance(url, str):
            if url.startswith("http://"):
                alt = "https://" + url[len("http://"):]
            elif url.startswith("https://") and not headers:
                alt = "http://" + url[len("https://"):]
        if alt:
            return _do(alt)
        raise

async def _itunes_artwork(term: str) -> str:
    term = (term or "").strip()
    if not term:
        return ""
    try:
        r = await asyncio.to_thread(_get_http_session().get, "https://itunes.apple.com/search",
                                    params={"term": term, "media": "music", "entity": "song", "limit": 1}, timeout=(5, 12))
        results = r.json().get("results", [])
    except Exception:
        return ""
    if not results:
        return ""
    art = results[0].get("artworkUrl100") or results[0].get("artworkUrl60") or ""
    return art.replace("100x100bb", "600x600bb") if art else ""

def _split_now_playing(song: str, sep: str, reverse: bool):
    song = (song or "").strip()
    sep = sep or " - "
    artist, title = "", ""
    if sep and sep in song:
        a, b = song.split(sep, 1)
        if reverse:
            title, artist = a.strip(), b.strip()
        else:
            artist, title = a.strip(), b.strip()
    else:
        title = song
    return artist, title

# Who is live, from the public schedule of Clara: the same address as the website of the radio uses.
CLARA_SCHEDULE = "https://clr.koodh.com/api/public/schedule/grk/grk"
CLARA_ZONE = ZoneInfo("Europe/Brussels")
PROGRAMME_DAYS = 7
MAX_PRESENTERS = 3  # Clara has a photo for the first three

def on_air_url(base: str, now: datetime) -> str:
    """Yesterday, so shows around midnight are complete, to a week from now for the programme."""
    day = now.astimezone(CLARA_ZONE).date()
    return f"{base.rstrip('/')}/range?from={day - timedelta(days=1)}&to={day + timedelta(days=PROGRAMME_DAYS)}"

# Hours without a programme are the non-stop music of GRK: the same name and the same shortest gap as on grk.fm.
STATION_NAME = "the feelgood station"
STATION_GAP = timedelta(minutes=5)  # Clara often ends a show at 23:59 and starts the next at 00:01

def _is_grk(base: str) -> bool:
    return "/schedule/grk/" in f"{base}/"

def _station_logo() -> str:
    return f"{os.environ.get('FRONTEND_URL', '').rstrip('/')}/engine/grk-logo.png"

def _on_screen(base: str, show: dict, start: datetime, end: datetime) -> Dict[str, str]:
    """A show that is on or comes next. Without presenters it has the logo of the station."""
    told = _told_of(base, show, start, end)
    return {**told, "photo": _station_logo()} if _is_grk(base) and not told["presenter"] and "photo" not in told else told

def _station_row(start: datetime, end: datetime) -> Dict[str, str]:
    return {"show": STATION_NAME, "photo": _station_logo(), "start": start.strftime("%H:%M"), "end": end.strftime("%H:%M"),
            "start_at": start.isoformat(), "end_at": end.isoformat()}

def _show_times(show: dict) -> Optional[tuple]:
    try:
        day = datetime.strptime(show["date"], "%Y-%m-%d")
        start, end = (datetime.combine(day, datetime.strptime(show[k], "%H:%M").time(), CLARA_ZONE) for k in ("start_time", "end_time"))
    except (KeyError, TypeError, ValueError):
        return None
    return start, end if end > start else end + timedelta(days=1)

def on_air_values(base: str, raw: Any, now: datetime) -> Dict[str, str]:
    """The show of this moment and the one after it, or the station itself when nothing is programmed. A show past midnight is two shows in Clara; here it is one again."""
    days = raw.get("days") if isinstance(raw, dict) else None
    found = []
    for show in (s for d in (days if isinstance(days, list) else []) if isinstance(d, dict) for s in d.get("shows") or [] if isinstance(s, dict)):
        times = _show_times(show)
        if times:
            found.append({"show": show, "start": times[0], "end": times[1]})
    found.sort(key=lambda s: s["start"])
    joined = []
    for s in found:
        same = next((j for j in joined if j["show"].get("title") == s["show"].get("title") and j["show"].get("presenter_ids") == s["show"].get("presenter_ids")
                     and j["end"].date() == s["start"].date() and s["start"].hour == 0
                     and timedelta(0) <= s["start"].astimezone(timezone.utc) - j["end"].astimezone(timezone.utc) <= timedelta(minutes=1)), None)
        if same:
            same["end"] = s["end"]
        else:
            joined.append(s)
    # When two overlap, the one that ends first is the special inside the longer one.
    on_at = lambda at: min((s for s in joined if s["start"] <= at < s["end"]), key=lambda s: s["end"], default=None)
    live = on_at(now)
    known = [str(d["date"]) for d in (days if isinstance(days, list) else []) if isinstance(d, dict) and re.fullmatch(r"\d{4}-\d\d-\d\d", str(d.get("date")))]

    def station_at(at: datetime) -> Optional[Dict[str, str]]:
        """The station itself, when nothing is programmed at this moment."""
        if not known or not _is_grk(base) or on_at(at):
            return None
        first, last = (datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=CLARA_ZONE) for d in (min(known), max(known)))
        start = max((s["end"] for s in joined if s["end"] <= at), default=first)
        end = min((s["start"] for s in joined if s["start"] > at), default=last + timedelta(days=1))
        return _station_row(start, end) if start <= at < end and end - start >= STATION_GAP else None
    out = {f["key"]: "" for f in ONAIR_FIELDS}
    today = now.astimezone(CLARA_ZONE).date()
    out["programme"] = json.dumps({"today": str(today), **({"logo": _station_logo()} if _is_grk(base) else {}), "shows": [_programme_row(base, s, today) for s in joined if s["end"] > now or s["start"].date() >= today]})
    if live:
        out.update(_on_screen(base, live["show"], live["start"], live["end"]))
    else:
        out.update(station_at(now) or {})
    # Who comes after: whoever is on at the first change. After a special that can be the longer show again.
    for at in sorted({t for s in joined for t in (s["start"], s["end"]) if t > now}):
        then = on_at(at)
        if then and then is not live:
            out.update({f"next_{k}": v for k, v in _on_screen(base, then["show"], at, then["end"]).items()})
            break
        gap = None if then else station_at(at)
        if gap:
            out.update({f"next_{k}": v for k, v in gap.items()})
            break
    return out

def _programme_row(base: str, s: dict, today: date) -> Dict[str, Any]:
    told = _told_of(base, s["show"], s["start"], s["end"])
    return {"day": str(max(s["start"].date(), today)), "photos": [told.pop(k) for k in ("photo", "photo2", "photo3") if k in told], **told}

def _told_of(base: str, show: dict, start: datetime, end: datetime) -> Dict[str, str]:
    """What an overlay can say about one show."""
    text = lambda v: v.strip() if isinstance(v, str) else ""
    names = [text(n) for n in show.get("presenter_names") or [] if text(n)]
    out = {"presenter": " & ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names), "show": text(show.get("title")),
           "start": start.strftime("%H:%M"), "end": end.strftime("%H:%M"), "start_at": start.isoformat(), "end_at": end.isoformat()}
    parts, avatars = urlsplit(base), show.get("presenter_avatars") or []
    for i in range(min(len(show.get("presenter_ids") or []), MAX_PRESENTERS)):
        # The address of the avatar changes with the photo; the address of the cutout doesn't.
        avatar = text(avatars[i].get("avatar_url")) if i < len(avatars) and isinstance(avatars[i], dict) else ""
        out[f"photo{i + 1 if i else ''}"] = (f"{parts.scheme}://{parts.netloc}/api/rds/show/{quote(str(show.get('id')), safe='')}"
                                            f"/presenter-image/{i + 1}.png?v={hashlib.sha256(avatar.encode()).hexdigest()[:10]}")
    return out

_source_fetches: Dict[tuple, asyncio.Task] = {}  # one at a time for a source
_source_failed: Dict[str, float] = {}  # source id -> when its last fetch failed
SOURCE_PAUSE = 20  # seconds before a source that failed is asked again
SOURCE_PATIENCE = 5  # seconds that somebody waits for a source; after that its last answer counts

async def _fetch_source(source: dict, url: str) -> Any:
    same = {"id": source["id"], "url": source.get("url")}  # the answer of an address that was changed meanwhile doesn't count
    try:
        raw = await asyncio.to_thread(_fetch_source_sync, url, source.get("method", "GET"), source.get("headers", {}))
        await db.sources.update_one(same, {"$set": {
            "last_raw": raw, "last_fetched": datetime.now(timezone.utc).isoformat(), "last_error": None}})
        _source_failed.pop(source["id"], None)
        return raw
    except Exception as e:
        _source_failed[source["id"]] = time.monotonic()
        logger.warning("Source %s could not be fetched: %s", source["id"], e)
        await db.sources.update_one(same, {"$set": {"last_error": str(e)}})
        return source.get("last_raw")
    finally:
        _source_fetches.pop((source["id"], url), None)

async def _source_answer(source: dict, url: str, patience: float) -> Any:
    """The newest answer. A slow or broken source keeps nobody waiting: it goes on in the background."""
    sid, old = source["id"], source.get("last_raw")
    if time.monotonic() - _source_failed.get(sid, -SOURCE_PAUSE) < SOURCE_PAUSE:
        return old
    task = _source_fetches.get((sid, url))
    if task is None:
        task = _source_fetches[(sid, url)] = asyncio.create_task(_fetch_source(source, url))
    try:
        return await asyncio.wait_for(asyncio.shield(task), patience)
    except asyncio.TimeoutError:
        return old

async def resolve_source_values(source: dict, patience: Optional[float] = None) -> Dict[str, Any]:
    """Fetch (respecting cache) and resolve configured field values."""
    if source.get("type") == "builtin_time":
        tz = source.get("timezone") or "UTC"
        return {"_tz": tz}
    if source.get("type") == "builtin_live":
        live = source.get("live") or {}
        return {"title": live.get("title", ""), "artist": live.get("artist", ""),
                "text": live.get("text", ""), "artwork": live.get("artwork", "")}
    now = datetime.now(timezone.utc)
    url = on_air_url(source["url"], now) if source.get("type") == "builtin_onair" else source.get("url")
    interval = max(2, int(source.get("refresh_interval") or 30))
    last = source.get("last_fetched")
    raw = source.get("last_raw")
    stale = True
    if last:
        try:
            stale = (now - datetime.fromisoformat(last)).total_seconds() > interval
        except Exception:
            stale = True
    if stale or raw is None:
        raw = await _source_answer(source, url, patience or SOURCE_PATIENCE)
    if source.get("type") == "builtin_onair":
        return on_air_values(source["url"], raw, now)
    if source.get("type") == "builtin_nowplaying":
        song = ""
        if isinstance(raw, dict):
            if set(raw.keys()) == {"_text"}:
                song = (raw.get("_text") or "").strip()
            else:
                sp = source.get("song_path") or ""
                val = _resolve_path(raw, sp) if sp else None
                if not val:
                    for k in ("song_title", "raw_song_title", "original_song_title", "title", "np", "nowplaying", "song"):
                        if raw.get(k):
                            val = raw.get(k); break
                song = (str(val) if val else "").strip()
        else:
            song = str(raw or "").strip()
        artist, title = _split_now_playing(song, source.get("separator") or " - ", bool(source.get("reverse")))
        artwork = ""
        if source.get("artwork", True) and song:
            cache = source.get("np_cache") or {}
            if cache.get("song") == song and cache.get("artwork") is not None:
                artwork = cache.get("artwork") or ""
            else:
                artwork = await _itunes_artwork(((artist + " " + title).strip()) or song)
                await db.sources.update_one({"id": source["id"]}, {"$set": {"np_cache": {"song": song, "artwork": artwork}}})
        if not artwork:
            artwork = (source.get("fallback_artwork") or "").strip()
        return {"song": song, "artist": artist, "title": title, "artwork": artwork}
    values = {}
    for f in source.get("fields", []):
        if not (f.get("key") or "").strip():
            continue
        values[f["key"]] = _resolve_path(raw, f.get("path", ""))
    # Plain-text (non-JSON) APIs are wrapped as {"_text": ...}; always expose as "text"
    if isinstance(raw, dict) and set(raw.keys()) == {"_text"}:
        values.setdefault("text", raw.get("_text", ""))
    return values

LIVE_FIELDS = [
    {"key": "text", "label": "Artiest — Titel", "path": "text"},
    {"key": "title", "label": "Titel", "path": "title"},
    {"key": "artist", "label": "Artiest", "path": "artist"},
    {"key": "artwork", "label": "Hoesje (afbeelding)", "path": "artwork"},
]

NOWPLAYING_FIELDS = [
    {"key": "artist", "label": "Artist", "path": "artist"},
    {"key": "title", "label": "Title", "path": "title"},
    {"key": "song", "label": "Song (full)", "path": "song"},
    {"key": "artwork", "label": "Album cover", "path": "artwork"},
]

ONAIR_FIELDS = [
    {"key": "presenter", "label": "Presenter", "path": "presenter"},
    {"key": "show", "label": "Show", "path": "show"},
    {"key": "photo", "label": "Photo of the presenter", "path": "photo"},
    {"key": "photo2", "label": "Photo of the second presenter", "path": "photo2"},
    {"key": "photo3", "label": "Photo of the third presenter", "path": "photo3"},
    {"key": "start", "label": "Starts at", "path": "start"},
    {"key": "end", "label": "Ends at", "path": "end"},
    {"key": "start_at", "label": "Start (date and time)", "path": "start_at"},
    {"key": "end_at", "label": "End (date and time)", "path": "end_at"},
]
ONAIR_FIELDS += [{"key": f"next_{f['key']}", "label": f"Next: {f['label'][0].lower()}{f['label'][1:]}", "path": f"next_{f['key']}"} for f in ONAIR_FIELDS]

def _prep_builtin(body: SourceInput) -> dict:
    if body.type == "builtin_onair":
        # Also when somebody pastes one of the addresses that end in a day.
        url = re.sub(r"(/schedule/[^/?#]+/[^/?#]+).*$", r"\1", body.url.strip()) or CLARA_SCHEDULE
        return {"url": url, "fields": [dict(f) for f in ONAIR_FIELDS]}
    if body.type == "builtin_nowplaying":
        return {"url": body.url, "fields": [dict(f) for f in NOWPLAYING_FIELDS],
                "song_path": body.song_path or "", "separator": body.separator or " - ",
                "artwork": True if body.artwork is None else bool(body.artwork),
                "fallback_artwork": (body.fallback_artwork or "").strip(),
                "reverse": bool(body.reverse), "refresh_interval": int(body.refresh_interval or 15)}
    if body.type == "builtin_live":
        return {"url": "", "fields": [dict(f) for f in LIVE_FIELDS]}
    if body.type == "builtin_weather":
        lat = body.latitude if body.latitude is not None else 50.85
        lon = body.longitude if body.longitude is not None else 4.35
        url = (f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
               "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code")
        fields = [
            {"key": "temperature", "label": "Temperature (°C)", "path": "current.temperature_2m"},
            {"key": "humidity", "label": "Humidity (%)", "path": "current.relative_humidity_2m"},
            {"key": "wind", "label": "Wind (km/h)", "path": "current.wind_speed_10m"},
        ]
        return {"url": url, "fields": fields, "latitude": lat, "longitude": lon}
    if body.type == "builtin_time":
        return {"url": "", "fields": [], "timezone": body.timezone or "Europe/Brussels"}
    # Custom API: respect explicit response format (text | json | image)
    fmt = (body.format or "").strip().lower()
    if fmt == "text":
        return {"url": body.url, "fields": [{"key": "text", "label": "Response text", "path": "_text"}], "format": "text"}
    if fmt == "image":
        img_path = (body.image_path or "").strip() or "_text"
        return {"url": body.url, "fields": [{"key": "image", "label": "Image URL", "path": img_path}],
                "format": "image", "image_path": (body.image_path or "").strip()}
    fields = [f.model_dump() for f in body.fields]
    has_mapping = any((f.get("key") or "").strip() for f in fields)
    if not has_mapping:
        # No explicit format & no mappings: expose the whole response as "text"
        fields = [{"key": "text", "label": "Response text", "path": "_text"}]
        return {"url": body.url, "fields": fields, "format": "text"}
    return {"url": body.url, "fields": fields, "format": "json"}

async def _get_or_create_live_source(user: dict, workspace_id: str) -> dict:
    src = await db.sources.find_one({"user_id": user["id"], "workspace_id": workspace_id, "type": "builtin_live"})
    if src:
        return src
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": workspace_id,
        "name": "Nu Speelt (live)", "type": "builtin_live", "url": "", "method": "GET",
        "headers": {}, "refresh_interval": 5, "fields": [dict(f) for f in LIVE_FIELDS],
        "live": {}, "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.sources.insert_one(doc)
    return doc

@api_router.get("/sources/live")
async def get_live_source(workspace_id: str, user: dict = Depends(allow("view"))):
    src = await _get_or_create_live_source(user, workspace_id)
    src.pop("_id", None)
    src.pop("last_raw", None)
    return src

@api_router.post("/sources/live")
async def set_live_song(body: LiveSongInput, user: dict = Depends(allow("air"))):
    src = await _get_or_create_live_source(user, body.workspace_id)
    title = (body.title or "").strip()
    artist = (body.artist or "").strip()
    text = " - ".join([x for x in [artist, title] if x])
    live = {
        "title": title, "artist": artist, "artwork": body.artwork or "",
        "preview": body.preview or "", "text": text,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.sources.update_one({"id": src["id"]}, {"$set": {"live": live}})
    return {"ok": True, "source_id": src["id"], "live": live}

@api_router.delete("/sources/live")
async def clear_live_song(workspace_id: str, user: dict = Depends(allow("air"))):
    src = await _get_or_create_live_source(user, workspace_id)
    await db.sources.update_one({"id": src["id"]}, {"$set": {"live": {}}})
    return {"ok": True}


@api_router.get("/sources")
async def list_sources(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.sources.find(q, {"last_raw": 0}).to_list(500)
    for d in docs:
        d.pop("_id", None)
        if d.get("type") == "builtin_onair":  # also a source from before a field was added
            d["fields"] = [dict(f) for f in ONAIR_FIELDS]
        if not may(user, "edit"):  # these can hold the password of an API
            d.pop("headers", None)
            d.pop("url", None)
    return docs

@api_router.get("/sources/values")
async def resolve_all_source_values(workspace_id: str, user: dict = Depends(allow("view"))):
    """Resolve every source in a workspace to a {sourceId:fieldKey -> value} map for live editor previews."""
    srcs = await db.sources.find({"user_id": user["id"], "workspace_id": workspace_id}).to_list(200)
    out = {}
    # All at once: a source that doesn't answer may not hold up the others.
    for s, vals in zip(srcs, await asyncio.gather(*(resolve_source_values(s) for s in srcs), return_exceptions=True)):
        if isinstance(vals, BaseException):
            continue
        for k, v in (vals or {}).items():
            if k.startswith("_"):
                continue
            out[f"{s['id']}:{k}"] = v
    if await db.workspaces.find_one({"id": workspace_id, "user_id": user["id"]}, {"id": 1}):
        out[SNOW_KEY] = await _snow(user["id"], workspace_id)
    return out


@api_router.post("/sources")
async def create_source(body: SourceInput, user: dict = Depends(allow("edit"))):
    prep = _prep_builtin(body)
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "workspace_id": body.workspace_id,
        "name": body.name,
        "type": body.type,
        "url": prep.get("url", body.url),
        "method": body.method,
        "headers": body.headers,
        "refresh_interval": body.refresh_interval,
        "fields": prep.get("fields", []),
        "latitude": prep.get("latitude", body.latitude),
        "longitude": prep.get("longitude", body.longitude),
        "timezone": prep.get("timezone", body.timezone),
        "song_path": prep.get("song_path"),
        "separator": prep.get("separator"),
        "artwork": prep.get("artwork"),
        "fallback_artwork": prep.get("fallback_artwork"),
        "reverse": prep.get("reverse"),
        "format": prep.get("format"),
        "image_path": prep.get("image_path"),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.sources.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.put("/sources/{source_id}")
async def update_source(source_id: str, body: SourceInput, user: dict = Depends(allow("edit"))):
    existing = await db.sources.find_one({"id": source_id, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Source not found")
    prep = _prep_builtin(body)
    upd = {
        "name": body.name, "type": body.type, "url": prep.get("url", body.url),
        "method": body.method, "headers": body.headers,
        "refresh_interval": body.refresh_interval, "fields": prep.get("fields", []),
        "latitude": prep.get("latitude", body.latitude),
        "longitude": prep.get("longitude", body.longitude),
        "timezone": prep.get("timezone", body.timezone),
        "song_path": prep.get("song_path"),
        "separator": prep.get("separator"),
        "artwork": prep.get("artwork"),
        "fallback_artwork": prep.get("fallback_artwork"),
        "reverse": prep.get("reverse"),
        "format": prep.get("format"),
        "image_path": prep.get("image_path"),
        "last_raw": None, "last_fetched": None,
    }
    _source_failed.pop(source_id, None)
    await db.sources.update_one({"id": source_id}, {"$set": upd})
    doc = await db.sources.find_one({"id": source_id}, {"_id": 0, "last_raw": 0})
    return doc

@api_router.delete("/sources/{source_id}")
async def delete_source(source_id: str, user: dict = Depends(allow("edit"))):
    await db.sources.delete_one({"id": source_id, "user_id": user["id"]})
    return {"ok": True}

@api_router.post("/sources/{source_id}/test")
async def test_source(source_id: str, user: dict = Depends(allow("edit"))):
    source = await db.sources.find_one({"id": source_id, "user_id": user["id"]})
    if not source:
        raise HTTPException(status_code=404, detail="Source not found")
    # "Test" is an explicit connectivity check — always force a fresh fetch (bypass the
    # cache) so a stale last_error from a past failure never lingers once the API is back.
    probe = {**source, "last_fetched": None, "last_raw": None}
    _source_failed.pop(source_id, None)
    values = await resolve_source_values(probe, patience=60)
    refreshed = await db.sources.find_one({"id": source_id})
    return {"values": values, "error": refreshed.get("last_error"),
            "raw": refreshed.get("last_raw")}

# ---------------------------------------------------------------------------
# Scenes
# ---------------------------------------------------------------------------
@api_router.get("/scenes")
async def list_scenes(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.scenes.find(q).to_list(500)
    for d in docs:
        d.pop("_id", None)
    return docs

@api_router.post("/scenes")
async def create_scene(body: SceneInput, user: dict = Depends(allow("edit"))):
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "workspace_id": body.workspace_id,
        "name": body.name,
        "width": body.width,
        "height": body.height,
        "background": body.background,
        "elements": body.elements,
        "flows": body.flows,
        "clara_studio": bool(body.clara_studio),
        "public_token": uuid.uuid4().hex,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.scenes.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/scenes/{scene_id}")
async def get_scene(scene_id: str, user: dict = Depends(allow("view"))):
    doc = await db.scenes.find_one({"id": scene_id, "user_id": user["id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Scene not found")
    return doc

@api_router.put("/scenes/{scene_id}")
async def update_scene(scene_id: str, body: SceneInput, user: dict = Depends(allow("edit"))):
    existing = await db.scenes.find_one({"id": scene_id, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Scene not found")
    await db.scenes.update_one({"id": scene_id}, {"$set": {
        "name": body.name, "width": body.width, "height": body.height,
        "background": body.background, "elements": body.elements,
        "flows": body.flows, **({} if body.clara_studio is None else {"clara_studio": body.clara_studio}),
        "updated_at": datetime.now(timezone.utc).isoformat()}})
    doc = await db.scenes.find_one({"id": scene_id}, {"_id": 0})
    return doc

@api_router.delete("/scenes/{scene_id}")
async def delete_scene(scene_id: str, user: dict = Depends(allow("edit"))):
    await db.scenes.delete_one({"id": scene_id, "user_id": user["id"]})
    return {"ok": True}

@api_router.post("/scenes/{scene_id}/rename")
async def rename_scene(scene_id: str, body: RenameInput, user: dict = Depends(allow("edit"))):
    existing = await db.scenes.find_one({"id": scene_id, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Scene not found")
    await db.scenes.update_one({"id": scene_id}, {"$set": {"name": body.name, "updated_at": datetime.now(timezone.utc).isoformat()}})
    return {"ok": True, "name": body.name}

@api_router.post("/scenes/{scene_id}/regenerate-token")
async def regenerate_token(scene_id: str, user: dict = Depends(allow("edit"))):
    existing = await db.scenes.find_one({"id": scene_id, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Scene not found")
    token = uuid.uuid4().hex
    await db.scenes.update_one({"id": scene_id}, {"$set": {"public_token": token}})
    return {"public_token": token}

# ---------------------------------------------------------------------------
# Pancartes (reusable card designs) CRUD
# ---------------------------------------------------------------------------
@api_router.get("/pancartes")
async def list_pancartes(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.pancartes.find(q).to_list(500)
    for d in docs:
        d.pop("_id", None)
        if not d.get("public_token"):
            d["public_token"] = uuid.uuid4().hex
            await db.pancartes.update_one({"id": d["id"]}, {"$set": {"public_token": d["public_token"]}})
    return docs

@api_router.post("/pancartes")
async def create_pancarte(body: PancarteInput, user: dict = Depends(allow("edit"))):
    now = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": body.workspace_id,
        "name": body.name, "width": body.width, "height": body.height,
        "background": body.background, "elements": body.elements,
        "public_token": uuid.uuid4().hex,
        "created_at": now, "updated_at": now,
    }
    await db.pancartes.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/pancartes/{pid}")
async def get_pancarte(pid: str, user: dict = Depends(allow("view"))):
    doc = await db.pancartes.find_one({"id": pid, "user_id": user["id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Pancarte not found")
    if not doc.get("public_token"):
        doc["public_token"] = uuid.uuid4().hex
        await db.pancartes.update_one({"id": pid}, {"$set": {"public_token": doc["public_token"]}})
    return doc

@api_router.put("/pancartes/{pid}")
async def update_pancarte(pid: str, body: PancarteInput, user: dict = Depends(allow("edit"))):
    existing = await db.pancartes.find_one({"id": pid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Pancarte not found")
    await db.pancartes.update_one({"id": pid}, {"$set": {
        "name": body.name, "width": body.width, "height": body.height,
        "background": body.background, "elements": body.elements,
        "updated_at": datetime.now(timezone.utc).isoformat()}})
    return await db.pancartes.find_one({"id": pid}, {"_id": 0})

@api_router.delete("/pancartes/{pid}")
async def delete_pancarte(pid: str, user: dict = Depends(allow("edit"))):
    await db.pancartes.delete_one({"id": pid, "user_id": user["id"]})
    return {"ok": True}

# ---------------------------------------------------------------------------
# Now playing: designs for the song on air, on their own or as an element in scenes and overlays
# ---------------------------------------------------------------------------
@api_router.get("/now-playing")
async def list_now_playing(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    return await db.now_playing.find(q, {"_id": 0}).to_list(500)

@api_router.post("/now-playing")
async def create_now_playing(body: NowPlayingInput, user: dict = Depends(allow("edit"))):
    now = datetime.now(timezone.utc).isoformat()
    doc = {"id": str(uuid.uuid4()), "user_id": user["id"], **body.model_dump(),
           "public_token": uuid.uuid4().hex, "created_at": now, "updated_at": now}
    await db.now_playing.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/now-playing/{nid}")
async def get_now_playing(nid: str, user: dict = Depends(allow("view"))):
    doc = await find_owned("now_playing", user["id"], nid)
    if not doc:
        raise HTTPException(status_code=404, detail="Now playing design not found")
    return doc

@api_router.put("/now-playing/{nid}")
async def update_now_playing(nid: str, body: NowPlayingInput, user: dict = Depends(allow("edit"))):
    r = await db.now_playing.update_one({"id": nid, "user_id": user["id"]}, {"$set": {
        **body.model_dump(exclude={"workspace_id"}), "updated_at": datetime.now(timezone.utc).isoformat()}})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Now playing design not found")
    return await find_owned("now_playing", user["id"], nid)

@api_router.delete("/now-playing/{nid}")
async def delete_now_playing(nid: str, user: dict = Depends(allow("edit"))):
    await db.now_playing.delete_one({"id": nid, "user_id": user["id"]})
    return {"ok": True}

def now_playing_key(design: dict, part: str) -> tuple:
    """The source and field that give the title, artist or artwork of a design."""
    return design.get("source_id"), (design.get("fields") or {}).get(part) or part

DESIGN_PARTS = ("width", "height", "source_id", "fields", "show_source_id", "style")  # what the engine gets
SHOW_PARTS = ("presenter", "show", "photo", "photo2", "photo3", "start", "end", "start_at", "end_at")
NEXT_PARTS = tuple(f"next_{part}" for part in SHOW_PARTS)

def design_keys(design: dict) -> list:
    """Every (source, field) that a design needs to draw itself."""
    if (design.get("style") or {}).get("content") == "schedule":
        return [(design.get("show_source_id"), "programme")]
    if of_one_show(design):
        return [now_playing_key(design, part) for part in ("title", "artist", "artwork")] + [(design["show_source_id"], "programme")]
    keys = [now_playing_key(design, part) for part in ("title", "artist", "artwork")]
    if shows_presenter(design):
        keys += [(design.get("show_source_id"), part) for part in SHOW_PARTS + (NEXT_PARTS if shows_next(design) else ())]
    return keys

def shows_presenter(design: dict) -> bool:
    return bool(design.get("show_source_id")) and (design.get("style") or {}).get("content") in ("both", "presenter", "next")

def of_one_show(design: dict) -> bool:
    """A design about one show that somebody chose, whether it is on now or not."""
    return shows_presenter(design) and design["style"]["content"] == "presenter" and bool(design["style"].get("ofShow"))

def shows_next(design: dict) -> bool:
    """The presenter who is live, together with the one who comes after."""
    return shows_presenter(design) and design["style"]["content"] == "next"

async def design_of(el: dict, owner: Optional[str]) -> Optional[dict]:
    """The design that a "now_playing" element in a scene or overlay shows."""
    if el.get("type") != "now_playing":
        return None
    return await find_owned("now_playing", owner, (el.get("props") or {}).get("designId"))

# ---------------------------------------------------------------------------
# Flows (ordered sequences of pancartes) CRUD
# ---------------------------------------------------------------------------
def flow_trigger_fields(body: FlowInput) -> dict:
    triggers = None if body.triggers is None else [t.model_dump(exclude_none=True) for t in body.triggers]
    return {"triggers": triggers, "after": body.after, "retrigger": body.retrigger or "ignore",
            "pools": body.pools, "shuffle": bool(body.shuffle), "rounds": body.rounds, "during": body.during.model_dump() if body.during else None, "overTalk": bool(body.overTalk), "button": bool(body.button)}

def slot_ids(flow: dict, pos: int) -> List[str]:
    """The overlays that can play at one place in a flow: one, or several for a random place."""
    pools = flow.get("pools") or []
    return list(dict.fromkeys([flow["pancarte_ids"][pos], *(pools[pos] if pos < len(pools) else [])]))

def flow_pancarte_ids(flow: Optional[dict]) -> List[Any]:
    """Every overlay that a flow can show, its intro, transition and outro included."""
    if not flow:
        return []
    ids = [pid for pos in range(len(flow.get("pancarte_ids") or [])) for pid in slot_ids(flow, pos)]
    ids += [part_pancarte_id(flow, part) for part in FLOW_PARTS]
    return [i for i in dict.fromkeys(ids) if i]

def part_pancarte_id(flow: dict, part: str) -> str:
    """The overlay that plays as intro, transition or outro. Free-form JSON, so only a string counts."""
    pid = (flow.get(part) or {}).get("pancarteId")
    return pid if isinstance(pid, str) else ""

FLOW_PARTS = ("intro", "transition", "outro")

@api_router.get("/flows")
async def list_flows(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.flows.find(q).to_list(500)
    for d in docs:
        d.pop("_id", None)
    return docs

@api_router.post("/flows")
async def create_flow(body: FlowInput, user: dict = Depends(allow("edit"))):
    now = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": body.workspace_id,
        "name": body.name, "interval": body.interval, "entrance": body.entrance,
        **flow_trigger_fields(body), "group": body.group,
        "entranceDuration": body.entranceDuration, "pancarte_ids": body.pancarte_ids,
        "durations": body.durations, "playouts": body.playouts,
        "repeat": body.repeat or "loop", "repeatEvery": body.repeatEvery,
        "scheduleMode": body.scheduleMode or "everyMin", "scheduleTimes": body.scheduleTimes,
        "scheduleEveryMin": body.scheduleEveryMin, "showCountdown": bool(body.showCountdown),
        "countdownLabel": body.countdownLabel,
        "intro": body.intro, "transition": body.transition, "outro": body.outro,
        "loop": True if body.loop is None else bool(body.loop),
        "created_at": now, "updated_at": now,
    }
    await db.flows.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/flows/{fid}")
async def get_flow(fid: str, user: dict = Depends(allow("view"))):
    doc = await db.flows.find_one({"id": fid, "user_id": user["id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Flow not found")
    return doc

@api_router.post("/flows/{fid}/duplicate")
async def duplicate_flow(fid: str, user: dict = Depends(allow("edit"))):
    src = await db.flows.find_one({"id": fid, "user_id": user["id"]}, {"_id": 0})
    if not src:
        raise HTTPException(status_code=404, detail="Flow not found")
    now = datetime.now(timezone.utc).isoformat()
    copy = {**src, "id": str(uuid.uuid4()), "name": f"{src.get('name', 'Sequence')} (copy)",
            "created_at": now, "updated_at": now}
    copy.pop("manual_trigger", None)
    copy.pop("manual_stop", None)
    copy.pop("paused", None)
    copy.pop("live", None)
    await db.flows.insert_one(copy)
    copy.pop("_id", None)
    return copy

@api_router.post("/flows/{fid}/rename")
async def rename_flow(fid: str, body: RenameInput, user: dict = Depends(allow("edit"))):
    existing = await db.flows.find_one({"id": fid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Flow not found")
    await db.flows.update_one({"id": fid}, {"$set": {"name": body.name, "updated_at": datetime.now(timezone.utc).isoformat()}})
    return {"ok": True, "name": body.name}

@api_router.put("/flows/{fid}")
async def update_flow(fid: str, body: FlowInput, user: dict = Depends(allow("edit"))):
    existing = await db.flows.find_one({"id": fid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Flow not found")
    await db.flows.update_one({"id": fid}, {"$set": {
        "name": body.name, "interval": body.interval, "entrance": body.entrance,
        **flow_trigger_fields(body),
        "entranceDuration": body.entranceDuration, "pancarte_ids": body.pancarte_ids,
        "durations": body.durations, "playouts": body.playouts,
        "repeat": body.repeat or "loop", "repeatEvery": body.repeatEvery,
        "scheduleMode": body.scheduleMode or "everyMin", "scheduleTimes": body.scheduleTimes,
        "scheduleEveryMin": body.scheduleEveryMin, "showCountdown": bool(body.showCountdown),
        "countdownLabel": body.countdownLabel,
        "intro": body.intro, "transition": body.transition, "outro": body.outro,
        "loop": True if body.loop is None else bool(body.loop),
        "updated_at": datetime.now(timezone.utc).isoformat()}})
    return await db.flows.find_one({"id": fid}, {"_id": 0})

@api_router.delete("/flows/{fid}")
async def delete_flow(fid: str, user: dict = Depends(allow("edit"))):
    await db.flows.delete_one({"id": fid, "user_id": user["id"]})
    return {"ok": True}

# ---------------------------------------------------------------------------
# Streams (HLS / Vimeo) CRUD — live source overview on the Timeline
# ---------------------------------------------------------------------------
def _detect_stream_kind(url: str, kind: Optional[str]) -> str:
    if kind in ("hls", "vimeo"):
        return kind
    return "vimeo" if re.search(r"vimeo\.com", url or "", re.I) else "hls"

@api_router.get("/streams")
async def list_streams(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.streams.find(q).to_list(200)
    for d in docs:
        d.pop("_id", None)
    return docs

@api_router.post("/streams")
async def create_stream(body: StreamInput, user: dict = Depends(allow("air"))):
    now = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": body.workspace_id,
        "name": body.name, "url": body.url, "kind": _detect_stream_kind(body.url, body.kind),
        "created_at": now, "updated_at": now,
    }
    await db.streams.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.put("/streams/{sid}")
async def update_stream(sid: str, body: StreamInput, user: dict = Depends(allow("air"))):
    existing = await db.streams.find_one({"id": sid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Stream not found")
    await db.streams.update_one({"id": sid}, {"$set": {
        "name": body.name, "url": body.url, "kind": _detect_stream_kind(body.url, body.kind),
        "updated_at": datetime.now(timezone.utc).isoformat()}})
    return await db.streams.find_one({"id": sid}, {"_id": 0})

@api_router.delete("/streams/{sid}")
async def delete_stream(sid: str, user: dict = Depends(allow("air"))):
    await db.streams.delete_one({"id": sid, "user_id": user["id"]})
    return {"ok": True}

@api_router.post("/flows/{fid}/trigger")
async def trigger_flow(fid: str, user: dict = Depends(allow("air"))):
    """Manually start a sequence right now (overlays pick this up via /version polling)."""
    existing = await db.flows.find_one({"id": fid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Flow not found")
    ts = int(datetime.now(timezone.utc).timestamp() * 1000)
    await db.flows.update_one({"id": fid}, {"$set": {"manual_trigger": ts, "paused": False, "live": None}})
    return {"ok": True, "manual_trigger": ts, "live": None}

@api_router.post("/flows/{fid}/stop")
async def stop_flow(fid: str, user: dict = Depends(allow("air"))):
    """Interrupt a sequence: stop its countdown and break off now, playing the outro."""
    existing = await db.flows.find_one({"id": fid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Flow not found")
    ts = int(datetime.now(timezone.utc).timestamp() * 1000)
    await db.flows.update_one({"id": fid}, {"$set": {"manual_stop": ts, "paused": True, "live": None}})
    return {"ok": True, "manual_stop": ts, "paused": True, "live": None}

@api_router.post("/flows/{fid}/live")
async def live_flow(fid: str, body: FlowLiveInput, user: dict = Depends(allow("air"))):
    """Play a flow by hand. The overlay pages follow `live`, so one that opens later
    shows the same item. `run` also decides the random picks, so every page agrees."""
    flow = await db.flows.find_one({"id": fid, "user_id": user["id"]})
    if not flow:
        raise HTTPException(status_code=404, detail="Flow not found")
    now = int(datetime.now(timezone.utc).timestamp() * 1000)
    live = flow.get("live") or {}
    if body.action in ("start", "go") and body.pos >= len(flow.get("pancarte_ids") or []):
        raise HTTPException(status_code=400, detail="This flow has no overlay at that place")
    if body.action != "start" and live.get("state") != "live":
        raise HTTPException(status_code=409, detail="This flow is not being played live")
    ts = max(now, (live.get("ts") or 0) + 1)
    new = {"state": {"auto": "auto", "end": "off"}.get(body.action, "live"), "ts": ts,
           "run": ts if body.action == "start" else live["run"],
           "pos": body.pos if body.action in ("start", "go") else live["pos"]}
    if body.action == "start" and flow.get("group"):
        # The one that was on makes way for this one.
        others = {"user_id": user["id"], "workspace_id": flow.get("workspace_id"), "group": flow["group"], "id": {"$ne": fid}, "live.state": "live"}
        async for other in db.flows.find(others, {"_id": 0, "id": 1, "live": 1}):
            await db.flows.update_one({"id": other["id"], "live.ts": other["live"]["ts"]}, {"$set": {"live": {**other["live"], "state": "off", "ts": max(now, other["live"]["ts"] + 1)}}})
    await db.flows.update_one({"id": fid}, {"$set": {"live": new, "paused": False}})
    return {"ok": True, "live": new, "paused": False}

@api_router.post("/flows/{fid}/resume")
async def resume_flow(fid: str, user: dict = Depends(allow("air"))):
    """Resume an interrupted sequence (re-enable its schedule / loop)."""
    existing = await db.flows.find_one({"id": fid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Flow not found")
    await db.flows.update_one({"id": fid}, {"$set": {"paused": False}})
    return {"ok": True, "paused": False}

async def find_owned(coll: str, owner: Optional[str], item_id: Any) -> Optional[dict]:
    """An item that a scene refers to, only if it belongs to the owner of that scene. The id
    comes from the free-form scene JSON, so anything but a string would be a query operator."""
    if not owner or not isinstance(item_id, str) or not item_id:
        return None
    return await db[coll].find_one({"id": item_id, "user_id": owner}, {"_id": 0})

def without_owner(doc: Optional[dict]) -> Optional[dict]:
    return {k: v for k, v in doc.items() if k != "user_id"} if doc else doc

async def expand_scene_flows(scene: dict) -> dict:
    """Attach resolved flow + pancarte docs to each scene flow placement (for the overlay)."""
    owner = scene.get("user_id")
    for pl in scene.get("flows", []):
        flow = await find_owned("flows", owner, pl.get("flow_id"))
        pl["_flow"] = without_owner(flow)
        pans = []
        disabled = set(pl.get("disabledPancartes") or [])
        if flow and pl.get("enabled", True) is not False:
            docs = {pid: without_owner(await find_owned("pancartes", owner, pid)) for pid in flow_pancarte_ids(flow)}
            for pos in range(len(flow.get("pancarte_ids") or [])):
                pool = [docs[pid] for pid in slot_ids(flow, pos) if pid not in disabled and docs.get(pid)]
                if pool:
                    # _pos: the same overlay can be in a flow twice, each time with its own duration
                    pans.append({"_pos": pos, "_pool": pool})
            for part in FLOW_PARTS:
                pan = docs.get(part_pancarte_id(flow, part))
                if pan:
                    pl["_flow"][part] = {**flow[part], "_pan": pan}
        pl["_pancartes"] = pans
    overlays = [p for pl in scene.get("flows", []) for slot in pl["_pancartes"] for p in slot["_pool"]]
    overlays += [pl["_flow"][part]["_pan"] for pl in scene.get("flows", []) for part in FLOW_PARTS
                 if isinstance((pl["_flow"] or {}).get(part), dict) and pl["_flow"][part].get("_pan")]
    for holder in [scene, *overlays]:
        for el in holder.get("elements", []):
            if el.get("type") == "now_playing":
                design = await design_of(el, owner)
                el["_design"] = {k: design.get(k) for k in DESIGN_PARTS} if design else None
    return scene

# ---------------------------------------------------------------------------
# Data resolution for a scene (shared by data.json / xml / overlay)
# ---------------------------------------------------------------------------
def _sanitize_key(s: str) -> str:
    s = re.sub(r'[^a-zA-Z0-9_]+', '_', (s or "").strip())
    return s.strip('_') or "field"

async def build_scene_data(scene: dict) -> Dict[str, Any]:
    """Return a flat {column: value} dict for vMix data source binding."""
    out: Dict[str, Any] = {}
    # cache source resolution to avoid duplicate fetches
    source_cache: Dict[str, Dict[str, Any]] = {}

    async def source_value(sid, field_key):
        if not isinstance(sid, str) or not isinstance(field_key, str):
            return ""
        if sid not in source_cache:
            src = await find_owned("sources", scene.get("user_id"), sid)
            source_cache[sid] = await resolve_source_values(src) if src else {}
        val = source_cache[sid].get(field_key)
        return val if val is not None else ""

    for el in scene.get("elements", []):
        etype = el.get("type")
        props = el.get("props", {})
        name = _sanitize_key(props.get("name") or f"{etype}_{el.get('id','')[:6]}")
        if etype in ("text", "timed_text"):
            out[name] = props.get("text", "")
        elif etype == "clock":
            out[name] = datetime.now(timezone.utc).isoformat()
        elif etype == "api_field" or (etype == "image" and props.get("sourceId") and props.get("fieldKey")):
            out[name] = await source_value(props.get("sourceId"), props.get("fieldKey"))
        elif etype == "now_playing":
            design = await design_of(el, scene.get("user_id"))
            for part in ("title", "artist", "artwork"):
                out[f"{name}_{part}"] = await source_value(*now_playing_key(design, part)) if design else ""
            parts = ("presenter", "show", "photo", "start", "end") if design and shows_presenter(design) and not of_one_show(design) else ()
            for part in (*parts, *(f"next_{p}" for p in parts if shows_next(design))):
                out[f"{name}_{part}"] = await source_value(design["show_source_id"], part)
    return out

async def resolve_element_value(el: dict, owner: Optional[str]) -> str:
    p = el.get("props", {})
    t = el.get("type")
    if t == "text":
        return p.get("text", "")
    if t == "image":
        return p.get("src", "")
    if t == "clock":
        return format_clock_py(p.get("timezone"), p.get("format"))
    if t == "timed_text":
        text = p.get("text", "")
        s, e = p.get("start"), p.get("end")
        if not s or not e:
            return text
        try:
            now = datetime.now(ZoneInfo(p.get("timezone") or "UTC"))
        except Exception:
            now = datetime.now(timezone.utc)
        n = now.hour * 60 + now.minute
        sm, em = _hhmm(s), _hhmm(e)
        if sm is None or em is None:
            return text
        vis = (sm <= n <= em) if sm <= em else (n >= sm or n <= em)
        return text if vis else ""
    if t == "api_field":
        src = await find_owned("sources", owner, p.get("sourceId"))
        vals = await resolve_source_values(src) if src else {}
        v = vals.get(p.get("fieldKey"))
        return (p.get("prefix", "") + (str(v) if v is not None else "") + p.get("suffix", ""))
    if t == "now_playing":
        design = await design_of(el, owner)
        src = await find_owned("sources", owner, design.get("source_id")) if design else None
        vals = await resolve_source_values(src) if src else {}
        return " - ".join(str(vals[k]) for k in (now_playing_key(design, part)[1] for part in ("artist", "title")) if vals.get(k)) if src else ""
    return ""

# ---------------------------------------------------------------------------
# Public endpoints (consumed by vMix) - no auth
# ---------------------------------------------------------------------------
async def _get_public_scene(token: str) -> dict:
    scene = await db.scenes.find_one({"public_token": token}, {"_id": 0})
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    return scene

@api_router.get("/public/scene/{token}/data.json")
async def public_data_json(token: str):
    scene = await _get_public_scene(token)
    data = await build_scene_data(scene)
    return JSONResponse([data])

@api_router.get("/public/scene/{token}/data.xml")
async def public_data_xml(token: str):
    scene = await _get_public_scene(token)
    data = await build_scene_data(scene)
    def esc(v):
        return (str(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
    cols = "".join(f"<{k}>{esc(v)}</{k}>" for k, v in data.items())
    xml = f'<?xml version="1.0" encoding="UTF-8"?>\n<vmix><item>{cols}</item></vmix>'
    return PlainTextResponse(xml, media_type="application/xml")

@api_router.get("/public/scene/{token}/settings")
async def public_settings(token: str):
    scene = await _get_public_scene(token)
    scene.pop("user_id", None)
    backend = os.environ.get("FRONTEND_URL", "")
    scene["vmix"] = {
        "overlay_url": f"{backend}/api/public/scene/{token}/overlay",
        "data_json_url": f"{backend}/api/public/scene/{token}/data.json",
        "data_xml_url": f"{backend}/api/public/scene/{token}/data.xml",
    }
    headers = {"Content-Disposition": f'attachment; filename="{_sanitize_key(scene.get("name","scene"))}.vmixoverlay.json"'}
    return JSONResponse(scene, headers=headers)

def _pancarte_as_scene(pan: dict) -> dict:
    """Wrap a single design (pancarte) into a scene-shaped dict so the overlay
    renderer / data endpoints can serve it as its own standalone vMix overlay."""
    return {
        "id": pan.get("id"),
        "name": pan.get("name", "overlay"),
        "width": pan.get("width", 1920),
        "height": pan.get("height", 1080),
        "background": pan.get("background") or {"mode": "transparent"},
        "elements": pan.get("elements", []),
        "flows": [],
        "workspace_id": pan.get("workspace_id"),
        "user_id": pan.get("user_id"),
        "public_token": pan.get("public_token"),
        "updated_at": pan.get("updated_at") or "",
    }

async def _get_public_overlay_scene(token: str) -> dict:
    pan = await db.pancartes.find_one({"public_token": token}, {"_id": 0})
    if not pan:
        raise HTTPException(status_code=404, detail="Overlay not found")
    return _pancarte_as_scene(pan)

async def _get_public_now_playing(token: str) -> dict:
    """A design on its own: a transparent scene that it fills completely. Only another size loads that page again."""
    design = await db.now_playing.find_one({"public_token": token}, {"_id": 0})
    if not design:
        raise HTTPException(status_code=404, detail="Now playing design not found")
    return {**_pancarte_as_scene({**design, "background": {"mode": "transparent"}, "elements": [
        {"id": design["id"], "type": "now_playing", "x": 0, "y": 0, "w": design["width"], "h": design["height"],
         "props": {"name": "now_playing", "designId": design["id"]}}]}), "_stamp": f"{design['width']}x{design['height']}"}

async def _get_public_asset(token: str) -> dict:
    """An empty asset: a transparent scene with only its flow."""
    asset = await db.overlays.find_one({"public_token": token, "empty": True}, {"_id": 0})
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    scene = _pancarte_as_scene({**asset, "background": {"mode": "transparent"}})
    if asset.get("flow_id"):
        scene["flows"] = [{"id": asset["id"], "flow_id": asset["flow_id"], "x": 0, "y": 0, "w": scene["width"], "h": scene["height"], "enabled": True}]
    return scene

# Whoever shows the asset decides when: its flow starts with it and goes on until it is gone, whatever it does in a scene.
ASSET_FLOW = {"triggers": [{"id": "asset", "type": "always"}], "after": "loop", "during": None, "live": None, "paused": False, "overTalk": True}

async def _drawn_scene(scene: dict, pubkind: str) -> dict:
    """The scene with everything that is in it, as the page needs it."""
    v, parts, *_ = await _scene_control(scene)
    scene = {**without_owner(await expand_scene_flows(scene)), "_v": v, "_parts": parts}
    if pubkind == "asset":
        for pl in scene["flows"]:
            pl["_flow"] = pl["_flow"] and {**pl["_flow"], **ASSET_FLOW}
    return scene

@api_router.get("/public/{pubkind}/{token}/parts.json")
async def public_parts(pubkind: Literal["scene", "overlay", "asset", "now-playing"], token: str):
    """What is in a scene as it is now, for a page that is open and goes on."""
    find = {"scene": _get_public_scene, "overlay": _get_public_overlay_scene, "asset": _get_public_asset, "now-playing": _get_public_now_playing}[pubkind]
    scene = await _drawn_scene(await find(token), pubkind)
    return JSONResponse({"parts": scene["_parts"], "flows": [{k: pl.get(k) for k in ("id", "flow_id", "_flow", "_pancartes")} for pl in scene.get("flows") or []],
                         "designs": {str(el.get("id")): el["_design"] for el in scene.get("elements") or [] if el.get("_design")}},
                        headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

async def _render_overlay_html(scene: dict, token: str, pubkind: str) -> str:
    owner = scene.get("user_id")
    scene = await _drawn_scene(scene, pubkind)
    # Escaped, so no text in a scene can close the <script> tag it is written into.
    scene_json = (json.dumps(scene).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026"))
    backend = os.environ.get("FRONTEND_URL", "")
    fonts = await db.fonts.find({"user_id": owner, "workspace_id": scene.get("workspace_id")}, {"_id": 0}).to_list(200)
    return (OVERLAY_HTML
            .replace("__FONTFACES__", _font_faces_css(fonts, backend))
            .replace("__PUBKIND__", pubkind)
            .replace("__SCENE__", scene_json).replace("__TOKEN__", token).replace("__BACKEND__", backend))

OVERLAY_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0", "Pragma": "no-cache",
    "Content-Security-Policy": "script-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'",
}

@api_router.get("/public/scene/{token}/overlay", response_class=HTMLResponse)
async def public_overlay(token: str):
    scene = await _get_public_scene(token)
    html = await _render_overlay_html(scene, token, "scene")
    return HTMLResponse(html, headers=OVERLAY_HEADERS)

# ---- Standalone per-overlay (design) public endpoints — individually selectable in vMix ----
@api_router.get("/public/overlay/{token}/overlay", response_class=HTMLResponse)
async def public_overlay_single(token: str):
    scene = await _get_public_overlay_scene(token)
    html = await _render_overlay_html(scene, token, "overlay")
    return HTMLResponse(html, headers=OVERLAY_HEADERS)

@api_router.get("/public/asset/{token}/overlay", response_class=HTMLResponse)
async def public_asset(token: str):
    return HTMLResponse(await _render_overlay_html(await _get_public_asset(token), token, "asset"), headers=OVERLAY_HEADERS)

@api_router.get("/public/asset/{token}/values.json")
async def public_asset_values(token: str):
    return JSONResponse(await _scene_values(await _get_public_asset(token)))

@api_router.get("/public/asset/{token}/version")
async def public_asset_version(token: str):
    v, parts, *_ = await _scene_control(await _get_public_asset(token))
    return JSONResponse({"v": v, "parts": parts}, headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

@api_router.get("/public/now-playing/{token}/overlay", response_class=HTMLResponse)
async def public_now_playing(token: str):
    html = await _render_overlay_html(await _get_public_now_playing(token), token, "now-playing")
    return HTMLResponse(html, headers=OVERLAY_HEADERS)

# ---------------------------------------------------------------------------
# Overlay HTML/JS renderer (self-contained, loaded by vMix Web Browser input)
# ---------------------------------------------------------------------------
OVERLAY_HTML = r"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<script src="/vendor/hls-1.7.5.min.js"></script>
<script src="/engine/now-playing.js?v=16"></script>
<script src="/engine/messages.js?v=3"></script>
<style>
  __FONTFACES__
  html,body{margin:0;padding:0;background:transparent;overflow:hidden;font-family:'Plus Jakarta Sans',Arial,sans-serif;}
  #stage{position:absolute;top:0;left:0;transform-origin:top left;}
  .el{position:absolute;box-sizing:border-box;display:flex;}
  img.el-img{width:100%;height:100%;}
  @keyframes clara-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.08)}}
  @keyframes clara-fade{0%,100%{opacity:.15}50%{opacity:1}}
  @keyframes clara-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
  @keyframes clara-bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-12%)}}
  @keyframes clara-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-6%)}}
  @keyframes clara-blink{0%,49%{opacity:1}50%,100%{opacity:0}}
  @keyframes clara-slide{0%{transform:translateX(-18%)}100%{transform:translateX(18%)}}
  @keyframes clara-in-fade{from{opacity:0}to{opacity:1}}
  @keyframes clara-in-up{from{opacity:0;transform:translateY(40px)}to{opacity:1;transform:translateY(0)}}
  @keyframes clara-in-down{from{opacity:0;transform:translateY(-40px)}to{opacity:1;transform:translateY(0)}}
  @keyframes clara-in-left{from{opacity:0;transform:translateX(40px)}to{opacity:1;transform:translateX(0)}}
  @keyframes clara-in-right{from{opacity:0;transform:translateX(-40px)}to{opacity:1;transform:translateX(0)}}
  @keyframes clara-in-zoom{from{opacity:0;transform:scale(0.8)}to{opacity:1;transform:scale(1)}}
  @keyframes clara-ex-fade{from{opacity:1}to{opacity:0}}
  @keyframes clara-ex-up{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(-40px)}}
  @keyframes clara-ex-down{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(40px)}}
  @keyframes clara-ex-left{from{opacity:1;transform:translateX(0)}to{opacity:0;transform:translateX(-40px)}}
  @keyframes clara-ex-right{from{opacity:1;transform:translateX(0)}to{opacity:0;transform:translateX(40px)}}
  @keyframes clara-ex-zoom{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(0.8)}}
  @keyframes clara-ticker{from{transform:translateX(0)}to{transform:translateX(-50%)}}
</style></head>
<script>
function safeUrl(u){
  try{ var x=new URL(u, location.href); return (x.protocol==='http:'||x.protocol==='https:') ? x.href : 'about:blank'; }catch(e){ return 'about:blank'; }
}
function applyAnim(node, p){
  var a = p.animation; if(!a || a==='none') return;
  var dur = p.animationDuration || 2;
  var map = {pulse:'clara-pulse',fade:'clara-fade',spin:'clara-spin',bounce:'clara-bounce',float:'clara-float',blink:'clara-blink',slide:'clara-slide'};
  var name = map[a]; if(!name) return;
  var timing = a==='spin' ? 'linear' : 'ease-in-out';
  var dir = a==='slide' ? ' alternate' : '';
  node.style.animation = name+' '+dur+'s '+timing+' infinite'+dir;
}
function entranceAnim(p){
  var e = p.entrance; if(!e || e==='none') return null;
  var map = {fade:'clara-in-fade','slide-up':'clara-in-up','slide-down':'clara-in-down','slide-left':'clara-in-left','slide-right':'clara-in-right',zoom:'clara-in-zoom'};
  var name = map[e]; if(!name) return null;
  var dur = p.entranceDuration || 0.6; var delay = p.entranceDelay || 0;
  return name+' '+dur+'s ease-out '+delay+'s both';
}
function retriggerEntrance(node, p){
  var a = entranceAnim(p); if(!a) return;
  node.style.animation = 'none'; void node.offsetWidth; node.style.animation = a;
}
function exitAnim(p){
  var e = p.exit; if(!e || e==='none') return null;
  var map = {fade:'clara-ex-fade','slide-up':'clara-ex-up','slide-down':'clara-ex-down','slide-left':'clara-ex-left','slide-right':'clara-ex-right',zoom:'clara-ex-zoom'};
  var name = map[e]; if(!name) return null;
  var dur = p.exitDuration || 0.6;
  return name+' '+dur+'s ease-in both';
}
</script>
<body>
<div id="stage" data-stage></div>
<script>
const SCENE = __SCENE__;
const TOKEN = "__TOKEN__";
const BACKEND = "__BACKEND__";
const PUBKIND = "__PUBKIND__";
const PUBBASE = BACKEND + '/api/public/' + PUBKIND + '/' + TOKEN;
const stage = document.getElementById('stage');
stage.style.width = SCENE.width + 'px';
stage.style.height = SCENE.height + 'px';
var BG = SCENE.background || {};
var BGMODE = BG.mode || (BG.type === 'stream' ? 'stream' : ((BG.src && BG.type !== 'color') ? 'media' : (BG.type === 'color' ? 'color' : 'transparent')));
if (BGMODE === 'color' && BG.color) stage.style.background = BG.color;
if (BGMODE === 'stream' && BG.src) {
  var sb = document.createElement('div');
  sb.style.position='absolute'; sb.style.top=0; sb.style.left=0; sb.style.width='100%'; sb.style.height='100%'; sb.style.overflow='hidden';
  var surl = BG.src;
  if (BG.stream === 'vimeo') {
    var vm = (surl.match(/vimeo\.com\/(?:video\/)?(\d+)/) || [])[1] || (surl.match(/(\d{6,})/) || [])[1];
    var ifr = document.createElement('iframe');
    ifr.src = 'https://player.vimeo.com/video/' + vm + '?background=1&autoplay=1&loop=1&muted=1&autopause=0';
    ifr.setAttribute('allow','autoplay; fullscreen; encrypted-media; picture-in-picture'); ifr.setAttribute('frameborder','0');
    ifr.style.position='absolute'; ifr.style.width='100vw'; ifr.style.height='56.25vw'; ifr.style.minHeight='100vh'; ifr.style.minWidth='177.78vh';
    ifr.style.top='50%'; ifr.style.left='50%'; ifr.style.transform='translate(-50%,-50%)'; ifr.style.border='0';
    sb.appendChild(ifr);
  } else {
    var sv = document.createElement('video');
    sv.autoplay=true; sv.loop=true; sv.muted=true; sv.setAttribute('playsinline',''); sv.setAttribute('muted','');
    sv.style.width='100%'; sv.style.height='100%'; sv.style.objectFit=(BG.fit==='contain'?'contain':'cover');
    if (window.Hls && window.Hls.isSupported()) { var h=new window.Hls(); h.loadSource(surl); h.attachMedia(sv); }
    else { sv.src = surl; }
    sb.appendChild(sv);
  }
  stage.appendChild(sb);
}
if (BGMODE === 'media' && BG.src) {
  var bfit = BG.fit || 'cover';
  var bg;
  if (BG.type === 'video') {
    bg = document.createElement('video');
    bg.src = BG.src; bg.autoplay = true; bg.loop = true; bg.muted = true;
    bg.setAttribute('playsinline', ''); bg.setAttribute('muted', '');
    bg.style.width = '100%'; bg.style.height = '100%'; bg.style.objectFit = bfit === 'contain' ? 'contain' : 'cover';
  } else if (bfit === 'repeat') {
    bg = document.createElement('div');
    bg.style.width = '100%'; bg.style.height = '100%';
    bg.style.backgroundImage = 'url(' + BG.src + ')'; bg.style.backgroundRepeat = 'repeat';
  } else {
    bg = document.createElement('img'); bg.src = BG.src;
    bg.style.width = '100%'; bg.style.height = '100%'; bg.style.objectFit = bfit === 'contain' ? 'contain' : 'cover';
  }
  bg.style.position = 'absolute'; bg.style.top = 0; bg.style.left = 0;
  stage.appendChild(bg);
}
if (SCENE.background && SCENE.background.overlayColor && (SCENE.background.overlayOpacity || 0) > 0) {
  var ov = document.createElement('div');
  ov.style.position = 'absolute'; ov.style.top = 0; ov.style.left = 0;
  ov.style.width = '100%'; ov.style.height = '100%';
  ov.style.background = SCENE.background.overlayColor; ov.style.opacity = SCENE.background.overlayOpacity;
  stage.appendChild(ov);
}

function fit(){
  const sx = window.innerWidth / SCENE.width;
  const sy = window.innerHeight / SCENE.height;
  const s = Math.min(sx, sy);
  stage.style.transform = 'scale(' + s + ')';
}
window.addEventListener('resize', fit); fit();

function baseStyle(el){
  const st = el.style || {};
  const d = document.createElement('div');
  d.className = 'el';
  d.style.left = el.x + 'px'; d.style.top = el.y + 'px';
  d.style.width = el.w + 'px'; d.style.height = el.h + 'px';
  if (el.rotation) d.style.transform = 'rotate(' + el.rotation + 'deg)';
  if (el.opacity != null) d.style.opacity = el.opacity;
  if (st.backgroundColor) d.style.background = st.backgroundColor;
  if (st.borderRadius != null) d.style.borderRadius = st.borderRadius + 'px';
  if (st.borderWidth) d.style.border = st.borderWidth + 'px solid ' + (st.borderColor||'#fff');
  if (st.padding != null) d.style.padding = st.padding + 'px';
  d.style.color = st.color || '#ffffff';
  d.style.fontSize = (st.fontSize||40) + 'px';
  d.style.fontFamily = st.fontFamily || "'Plus Jakarta Sans',Arial,sans-serif";
  d.style.fontWeight = st.fontWeight || 600;
  if (st.fontStyle) d.style.fontStyle = st.fontStyle;
  if (st.letterSpacing) d.style.letterSpacing = st.letterSpacing + 'px';
  if (st.lineHeight) d.style.lineHeight = st.lineHeight;
  if (st.textShadow) d.style.textShadow = st.textShadow;
  const align = st.textAlign || 'left';
  d.style.justifyContent = align === 'center' ? 'center' : (align === 'right' ? 'flex-end' : 'flex-start');
  d.style.alignItems = st.verticalAlign === 'top' ? 'flex-start' : (st.verticalAlign === 'bottom' ? 'flex-end' : 'center');
  d.style.textAlign = align;
  d.style.overflow = el.type === 'messages' ? 'visible' : 'hidden';  // a bubble grows with its text
  return d;
}

function fmtClock(tz, format){
  const now = new Date();
  const parts = {};
  try{
    const df = new Intl.DateTimeFormat('en-GB', {timeZone: tz||'UTC', hour12:false,
      year:'numeric', month:'long', day:'2-digit', weekday:'long',
      hour:'2-digit', minute:'2-digit', second:'2-digit'});
    df.formatToParts(now).forEach(p => parts[p.type] = p.value);
  }catch(e){}
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  let f = format || 'HH:mm:ss';
  return f
    .replace('dddd', parts.weekday||'')
    .replace('YYYY', parts.year||'')
    .replace('MMMM', parts.month||'')
    .replace('MM', String((months.indexOf(parts.month)+1)||'').padStart(2,'0'))
    .replace('DD', parts.day||'')
    .replace('HH', parts.hour||'')
    .replace('mm', parts.minute||'')
    .replace('ss', parts.second||'');
}

function nowMinutes(tz){
  const parts = {};
  try{
    new Intl.DateTimeFormat('en-GB',{timeZone:tz||'UTC',hour12:false,hour:'2-digit',minute:'2-digit'})
      .formatToParts(new Date()).forEach(p=>parts[p.type]=p.value);
  }catch(e){ return new Date().getHours()*60+new Date().getMinutes(); }
  return parseInt(parts.hour||'0')*60 + parseInt(parts.minute||'0');
}
function toMin(hhmm){ if(!hhmm) return null; const [h,m]=hhmm.split(':'); return parseInt(h)*60+parseInt(m); }

const clocks = [];
const timeds = [];
const timedEls = [];
const apiEls = [];
const imageApis = [];
const songs = [];
var lastValues = {};

function buildElementNode(el){
  const p = el.props || {};
  const d = baseStyle(el);
  const ent = document.createElement('div');
  ent.style.width='100%'; ent.style.height='100%'; ent.style.display='flex';
  ent.style.justifyContent='inherit'; ent.style.alignItems='inherit';
  var ea = entranceAnim(p); if(ea) ent.style.animation = ea;
  const inner = document.createElement('div');
  inner.style.width='100%'; inner.style.height='100%'; inner.style.display='flex';
  inner.style.justifyContent='inherit'; inner.style.alignItems='inherit';
  applyAnim(inner, p);
  var ref = {node:d, clock:null, api:null, timed:null, imgApi:null, timedEl:null, song:null};
  if(el.type==='image'){
    var img=document.createElement('img'); img.style.width='100%'; img.style.height='100%';
    img.style.objectFit=(el.style&&el.style.objectFit)||'contain';
    if(p.sourceId && p.fieldKey){ ref.imgApi={img:img, p:p}; if(p.src) img.src=p.src; }
    else if(p.src){ img.src=p.src; }
    inner.appendChild(img);
  } else if(el.type==='clock'){
    inner.textContent = fmtClock(p.timezone, p.format);
    ref.clock = {d:inner, p:p};
  } else if(el.type==='timed_text'){
    var wrap=document.createElement('div'); wrap.style.display='flex'; wrap.style.flexDirection=p.imagePosition==='top'?'column':'row';
    wrap.style.alignItems='center'; wrap.style.gap='16px'; wrap.style.width='100%'; wrap.style.height='100%';
    if(p.image){ var im=document.createElement('img'); im.src=p.image; im.style.objectFit='cover';
      im.style.height=p.imagePosition==='top'?'60%':'100%'; im.style.borderRadius='12px'; wrap.appendChild(im); }
    var txt=document.createElement('div'); txt.textContent=p.text||''; txt.style.flex='1'; wrap.appendChild(txt);
    inner.appendChild(wrap);
    ref.timed = {d:d, p:p, ent:ent};
  } else if(el.type==='api_field'){
    if(p.display==='image'){
      var aim=document.createElement('img'); aim.style.width='100%'; aim.style.height='100%';
      aim.style.objectFit=(el.style&&el.style.objectFit)||'contain';
      if(p.src) aim.src=p.src;
      inner.appendChild(aim);
      ref.imgApi={img:aim, p:p};
    } else {
      inner.textContent = (p.prefix||'') + '\u2026' + (p.suffix||'');
      ref.api = {d:inner, p:p};
    }
  } else if(el.type==='overlay'){
    var ok = p.kind||''; var ofit = (el.style&&el.style.objectFit)||'contain';
    if(ok==='html' && p.url){ var fr=document.createElement('iframe'); fr.src=safeUrl(p.url); fr.setAttribute('scrolling','no');
      fr.setAttribute('allowtransparency','true'); fr.style.width='100%'; fr.style.height='100%'; fr.style.border='0'; fr.style.background='transparent'; inner.appendChild(fr); }
    else if(ok==='video' && p.url){ var vo=document.createElement('video'); vo.src=p.url; vo.autoplay=true; vo.loop=true; vo.muted=true;
      vo.setAttribute('playsinline',''); vo.setAttribute('muted',''); vo.style.width='100%'; vo.style.height='100%'; vo.style.objectFit=ofit; inner.appendChild(vo); }
    else if(p.url){ var io=document.createElement('img'); io.src=p.url; io.style.width='100%'; io.style.height='100%'; io.style.objectFit=ofit; inner.appendChild(io); }
  } else if(el.type==='ticker'){
    inner.style.overflow='hidden'; inner.style.whiteSpace='nowrap'; inner.style.display='flex'; inner.style.alignItems='center';
    var track=document.createElement('div'); track.style.display='inline-block'; track.style.whiteSpace='nowrap'; track.style.willChange='transform'; track.style.flex='0 0 auto';
    inner.appendChild(track);
    var _lastTick='';
    function renderTicker(items){
      var sep = ' \u00A0'+(p.icon||'\u25CF')+'\u00A0 ';
      var base = [];
      if(p.freeText) base.push(p.freeText);
      (items||[]).forEach(function(s){ if(s) base.push(s); });
      var one = base.length ? (base.join(sep) + sep) : (p.freeText||'');
      var sig = one;
      if(sig === _lastTick) return;   // nothing changed -> don't restart the scroll
      _lastTick = sig;
      if(!one){ track.textContent=''; track.style.animation='none'; return; }
      track.textContent = one + one;
      var secs = Math.max(8, Math.round((one.length) * (parseFloat(p.speed)||0.35)));
      track.style.animation = 'clara-ticker ' + secs + 's linear infinite';
    }
    renderTicker([]);
    if(p.formId){
      var fq = (p.fields && p.fields.length) ? ('?fields=' + encodeURIComponent(p.fields.join(','))) : '';
      function pullTicker(){ fetch(PUBBASE + '/ticker/' + p.formId + fq, {cache:'no-store'}).then(function(r){return r.json();}).then(function(d){ renderTicker(d.items||[]); }).catch(function(){}); }
      pullTicker(); setInterval(pullTicker, 3000);
    }
  } else if(el.type==='messages'){
    if(window.ClaraMessages) buildMessages(el, inner, inOverlay);
  } else if(el.type==='now_playing'){
    if(el._design && window.ClaraNowPlaying) ref.song = buildNowPlaying(el, inner);
  } else {
    inner.textContent = p.text || '';
  }
  ent.appendChild(inner); d.appendChild(ent);
  var during=el.timing && el.timing.during;
  if(!during || !(during.shows||[]).length) during=null;
  if(during || (el.timing && el.timing.mode && el.timing.mode!=='always')){
    var tkey = null;
    if(el.timing.triggerSource && el.timing.triggerField){ tkey = el.timing.triggerSource+':'+el.timing.triggerField; }
    else if(p.sourceId && p.fieldKey){ tkey = p.sourceId+':'+p.fieldKey; }
    else if(el._design){ tkey = el._design.source_id+':'+((el._design.fields||{}).title||'title'); }
    d.style.display='none';
    ref.timedEl = {d:d, ent:ent, p:p, timing:el.timing, key:tkey, during:during, _vis:null, _lastVal:undefined, _showUntil:0};
    if(ref.timed) ref.timed.timedEl=ref.timedEl;
    // One that follows a programme fades, unless it has a move of its own.
    var moves=function(m){ return m && m!=='none'; };
    if(during) ref.timedEl.p=Object.assign({}, p, moves(p.entrance) ? {} : {entrance:'fade', entranceDelay:0}, moves(p.exit) ? {} : {exit:'fade'});
  }
  return ref;
}

// Approved messages as speech bubbles. An overlay in a flow is drawn anew each time it comes on, so this
// stops by itself once it is off the page. There they take turns: the flow already decides when to start.
var inOverlay = PUBKIND==='overlay';
function buildMessages(el, host, takeTurns){
  var view=null, put=false;
  function look(){
    if(host.isConnected) put=true; else if(put){ if(view) view.destroy(); return; }
    fetch(PUBBASE + '/messages/' + encodeURIComponent(el.id), {cache:'no-store'})
      .then(function(r){ if(!r.ok) throw r; return r.json(); })
      .then(function(d){
        if(!host.isConnected) return;
        if(!view) view=ClaraMessages.mount(host, takeTurns ? Object.assign({}, el, {props:Object.assign({}, el.props, {once:false})}) : el);
        view.update(takeTurns ? {items:d.items, now:d.now, hold:false} : d);
      })
      .catch(function(){})
      .then(function(){ setTimeout(look, 2000); });
  }
  look();
}

// A Now playing design keeps its own size and is scaled to fit the element.
function buildNowPlaying(el, host){
  var g=el._design, hold=document.createElement('div');
  host.style.position='relative';
  hold.style.position='absolute'; hold.style.transformOrigin='top left';
  function place(g){
    var k=Math.min(el.w/g.width, el.h/g.height);
    hold.style.width=g.width+'px'; hold.style.height=g.height+'px';
    hold.style.left=((el.w-g.width*k)/2)+'px'; hold.style.top=((el.h-g.height*k)/2)+'px'; hold.style.transform='scale('+k+')';
  }
  place(g); host.appendChild(hold);
  var view=ClaraNowPlaying.mount(hold, g);
  var song={id:el.id, design:g, view:view, node:hold};
  // The design was changed: it gets its new look, and what it shows goes on.
  song.restyle=function(d){
    if(!d || same(d, song.design)) return;
    song.design=el._design=d; place(d); view.setDesign(d); updateSongs([song], lastValues);
  };
  updateSongs([song], lastValues);
  return song;
}
function same(a, b){ return JSON.stringify(a)===JSON.stringify(b); }
function updateSongs(list, values){
  if(!Object.keys(values).length) return;
  list.forEach(function(n){ n.view.update(ClaraNowPlaying.songOf(n.design, values)); });
}

function applyBackground(host, bg){
  if(!bg) return;
  if(bg.color) host.style.background = bg.color;
  if(bg.src){
    var bfit = bg.fit || 'cover'; var b;
    if(bg.type==='video'){ b=document.createElement('video'); b.src=bg.src; b.autoplay=true; b.loop=true; b.muted=true;
      b.setAttribute('playsinline',''); b.setAttribute('muted',''); b.style.width='100%'; b.style.height='100%'; b.style.objectFit=bfit==='contain'?'contain':'cover'; }
    else if(bfit==='repeat'){ b=document.createElement('div'); b.style.width='100%'; b.style.height='100%'; b.style.backgroundImage='url('+bg.src+')'; b.style.backgroundRepeat='repeat'; }
    else { b=document.createElement('img'); b.src=bg.src; b.style.width='100%'; b.style.height='100%'; b.style.objectFit=bfit==='contain'?'contain':'cover'; }
    b.style.position='absolute'; b.style.top=0; b.style.left=0; host.appendChild(b);
  }
  if(bg.overlayColor && (bg.overlayOpacity||0)>0){
    var ov=document.createElement('div'); ov.style.position='absolute'; ov.style.top=0; ov.style.left=0;
    ov.style.width='100%'; ov.style.height='100%'; ov.style.background=bg.overlayColor; ov.style.opacity=bg.overlayOpacity; host.appendChild(ov);
  }
}

var elementNodes={};
(SCENE.elements||[]).forEach(function(el){
  if(el.hidden) return;
  var ref = buildElementNode(el);
  if(ref.clock) clocks.push(ref.clock);
  if(ref.api) apiEls.push(ref.api);
  if(ref.imgApi) imageApis.push(ref.imgApi);
  if(ref.song) songs.push(ref.song);
  if(ref.timed) timeds.push(ref.timed);
  if(ref.timedEl) timedEls.push(ref.timedEl);
  stage.appendChild(ref.node); elementNodes[el.id]=ref.node;
});
// A flow lies over the elements in `over` and under the rest, and without it in front of everything. Same rule as frontend/src/lib/layers.js.
function layerSpot(over){
  if(!Array.isArray(over)) return null;
  var els=SCENE.elements||[], spot=0;
  els.forEach(function(el,i){ if(over.indexOf(el.id)>=0) spot=i+1; });
  for(;spot<els.length;spot++) if(elementNodes[els[spot].id]) return elementNodes[els[spot].id];
  return null;
}

// ---- Flows of pancartes ----
function renderPancarte(pan, w, h){
  var box = document.createElement('div');
  box.style.position='absolute'; box.style.top=0; box.style.left=0; box.style.width=w+'px'; box.style.height=h+'px'; box.style.overflow='hidden';
  var pw = pan.width||1920, ph = pan.height||1080;
  var scale = Math.min(w/pw, h/ph);
  var sw = pw*scale, sh = ph*scale;
  var st = document.createElement('div'); st.setAttribute('data-stage', '');
  st.style.position='absolute'; st.style.left=((w-sw)/2)+'px'; st.style.top=((h-sh)/2)+'px';
  st.style.width=pw+'px'; st.style.height=ph+'px'; st.style.transformOrigin='top left'; st.style.transform='scale('+scale+')'; st.style.overflow='hidden';
  applyBackground(st, pan.background);
  var res = {node:box, clocks:[], apis:[], images:[], songs:[]};
  var outer = inOverlay; inOverlay = true;
  (pan.elements||[]).forEach(function(el){
    if(el.hidden) return;
    var ref = buildElementNode(el);
    if(ref.clock) res.clocks.push(ref.clock);
    if(ref.api) res.apis.push(ref.api);
    if(ref.imgApi) res.images.push(ref.imgApi);
    if(ref.song) res.songs.push(ref.song);
    st.appendChild(ref.node);
  });
  inOverlay = outer;
  box.appendChild(st);
  return res;
}

function updateApis(list, values){
  list.forEach(function(a){ var v = values[a.p.sourceId+':'+a.p.fieldKey]; if(v==null) v=''; a.d.textContent=(a.p.prefix||'')+v+(a.p.suffix||''); });
}
function updateImages(list, values){
  list.forEach(function(a){ var v = values[a.p.sourceId+':'+a.p.fieldKey]; if(v && a.img.getAttribute('src')!==v){ a.img.src=v; } });
}
function buildOverlayNode(ov){
  if(!ov || !(ov.url || ov._pan)) return null;
  var wrap=document.createElement('div');
  wrap.style.position='absolute'; wrap.style.top=0; wrap.style.left=0; wrap.style.width='100%'; wrap.style.height='100%'; wrap.style.display='none';
  if(ov._pan) return wrap;
  var k=ov.kind||''; var fit=ov.fit||'contain'; var node;
  if(k==='html'){ node=document.createElement('iframe'); node.src=safeUrl(ov.url); node.setAttribute('scrolling','no'); node.setAttribute('allowtransparency','true'); node.style.border='0'; node.style.background='transparent'; }
  else if(k==='video'){ node=document.createElement('video'); node.src=ov.url; node.autoplay=true; node.loop=true; node.muted=true; node.setAttribute('playsinline',''); node.setAttribute('muted',''); node.style.objectFit=fit; }
  else { node=document.createElement('img'); node.src=ov.url; node.style.objectFit=fit; }
  node.style.width='100%'; node.style.height='100%';
  wrap.appendChild(node); return wrap;
}

function restartPart(wrap){
  if(!wrap) return;
  var v=wrap.querySelector('video'); if(v){ try{ v.currentTime=0; v.play(); }catch(e){} }
  var f=wrap.querySelector('iframe'); if(f){ var s=f.src; f.src='about:blank'; setTimeout(function(){ f.src=s; }, 20); }
}
function waitMediaEnd(root, cb, fallbackSec){
  var done=false, timers=[];
  var v = root ? root.querySelector('video') : null;
  if(root && !v && root.querySelector('[data-clara-series]')){  // a programme with pages: until the last one was on
    var last=function(e){ if(done) return; e.preventDefault(); finish(); };
    root.addEventListener('clara-series-end', last); timers.push(setTimeout(finish, 900*1000));
    return function(){ done=true; timers.forEach(clearTimeout); root.removeEventListener('clara-series-end', last); };
  }
  function finish(){ if(done) return; done=true; timers.forEach(clearTimeout); if(v){ try{ v.removeEventListener('ended', finish); }catch(e){} } cb(); }
  if(v){ v.loop=false; try{ v.currentTime=0; v.play(); }catch(e){}
    v.addEventListener('ended', finish);
    var fb = (fallbackSec && fallbackSec>0) ? fallbackSec : 3600;
    timers.push(setTimeout(finish, fb*1000 + 2000));
  } else {
    var sec = (fallbackSec && fallbackSec>0) ? fallbackSec : 10;
    timers.push(setTimeout(finish, sec*1000));
  }
  return function(){ done=true; timers.forEach(clearTimeout); if(v){ try{ v.removeEventListener('ended', finish); }catch(e){} } };
}

// [flow-triggers] Same rules as frontend/src/lib/flow.js; flow.test.js compares the two.
function flowTriggers(flow){
  if(!flow) return [];
  if(flow.triggers) return flow.triggers;
  var r = flow.repeat || (flow.loop===false ? 'once' : 'loop');
  if(r!=='schedule') return [{id:'legacy', type:'always'}];
  if(flow.scheduleMode==='times') return [{id:'legacy', type:'times', times:flow.scheduleTimes||[]}];
  return [{id:'legacy', type:'every', minutes:flow.scheduleEveryMin!=null?flow.scheduleEveryMin:15}];
}
function flowAfter(flow){
  if(flow && flow.after) return flow.after;
  var r = (flow && flow.repeat) || (flow && flow.loop===false ? 'once' : 'loop');
  return r==='loop' ? 'loop' : (r==='interval' ? 'wait' : 'stop');
}
function clockMin(t){ var p=String(t).split(':'); return (parseInt(p[0],10)||0)*60 + (parseInt(p[1],10)||0); }
// Next start (ms epoch) after fromMs of one time trigger, or null.
function nextTriggerMs(t, fromMs){
  var from=new Date(fromMs);
  for(var day=0; day<8; day++){
    var date=new Date(from.getFullYear(), from.getMonth(), from.getDate()+day);
    if(t.days && t.days.length && t.days.indexOf(date.getDay())<0) continue;
    var mins=[];
    if(t.type==='times'){ mins=(t.times||[]).map(clockMin).sort(function(a,b){ return a-b; }); }
    else if(t.type==='every'){
      var n=Math.max(1, t.minutes||15), s=t.start?clockMin(t.start):0, e=t.end?clockMin(t.end):1439;
      for(var m=0; m<1440; m+=n){ if(s<=e ? (m>=s && m<=e) : (m>=s || m<=e)) mins.push(m); }
    }
    for(var i=0;i<mins.length;i++){
      var at=new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, Math.round(mins[i]*60)).getTime();
      if(at>fromMs+500) return at;
    }
  }
  return null;
}
// `windows`: only starts while one of the chosen programmes is on.
function nextStartMs(flow, fromMs, windows){
  var best=null;
  flowTriggers(flow).forEach(function(t){
    if(t.type!=='every' && t.type!=='times') return;
    var at=null;
    if(!windows) at=nextTriggerMs(t, fromMs);
    else for(var i=0;i<windows.length && at===null;i++){
      if(windows[i][1]<=fromMs) continue;
      at=nextTriggerMs(t, Math.max(fromMs, windows[i][0]-501));
      if(at!==null && at>=windows[i][1]) at=null;
    }
    if(at!==null && (best===null || at<best)) best=at;
  });
  return best;
}
// When one of the chosen shows is on: [[from, to]] in ms, from the programme that a Clara source gives.
// When two overlap, the one that ends first is on: the special inside the longer show.
function showWindows(programme, shows){
  var rows=[], edges=[], out=[];
  try{ rows=JSON.parse(programme||'{}').shows||[]; }catch(e){}
  rows=rows.map(function(x){
    var name=String(x.show||x.presenter||'').trim(), day=new Date(String(x.start_at||'').slice(0,10)+'T12:00:00Z').getUTCDay();
    return {from:Date.parse(x.start_at), to:Date.parse(x.end_at), on:!!name && (shows.indexOf(name)>=0 || shows.indexOf(name+'@'+day+' '+x.start)>=0)};
  }).filter(function(r){ return r.from<r.to; }).sort(function(a,b){ return a.from-b.from; });
  rows.forEach(function(r){ edges.push(r.from, r.to); });
  edges.sort(function(a,b){ return a-b; });
  for(var i=0;i<edges.length-1;i++){
    var a=edges[i], b=edges[i+1], live=null;
    if(a===b) continue;
    rows.forEach(function(r){ if(r.from<=a && r.to>a && (!live || r.to<live.to)) live=r; });
    if(!live || !live.on) continue;
    if(out.length && out[out.length-1][1]===a) out[out.length-1][1]=b; else out.push([a,b]);
  }
  return out;
}
// The windows of a `during`: when its programmes are on, or with `hide` all the time that they are not.
function duringWindows(during, programme){
  var on=showWindows(programme, during.shows||[]), out=[], from=0;
  if(!during.hide) return on;
  on.forEach(function(w){ out.push([from, w[0]]); from=w[1]; });
  out.push([from, Infinity]);
  return out;
}
function inWindows(windows, ms){ return !windows || windows.some(function(w){ return ms>=w[0] && ms<w[1]; }); }
// Whether a data trigger fires when its field goes from prev to next (prev undefined = first look).
function dataFires(t, prev, next){
  if(prev===undefined) return false;
  var a=String(prev==null?'':prev).trim(), b=String(next==null?'':next).trim();
  if(a===b) return false;
  if(t.match==='equals' || t.match==='contains'){
    var want=String(t.value||'').trim().toLowerCase(); if(!want) return false;
    var hit=function(x){ x=x.toLowerCase(); return t.match==='equals' ? x===want : x.indexOf(want)>=0; };
    return hit(b) && !hit(a);
  }
  return b!=='';
}
// Random numbers that are the same everywhere for the same seed, so that every
// overlay page with this flow picks the same overlays.
function seeded(seed){
  var h=2166136261, s=String(seed);
  for(var i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619); }
  return function(){
    h=(h+0x6D2B79F5)|0;
    var t=Math.imul(h^(h>>>15), 1|h);
    t=(t+Math.imul(t^(t>>>7), 61|t))^t;
    return ((t^(t>>>14))>>>0)/4294967296;
  };
}
// What one round plays: [{pos, id}]. slots: [{pos, ids}]; before: { pos: id } of the round before.
// A random place avoids what is already in this round, and what it showed the round before.
function pickRound(slots, seed, before, shuffle){
  var rnd=seeded(seed), used={};
  slots.forEach(function(slot){ if(slot.ids.length===1) used[slot.ids[0]]=true; });
  var out=slots.map(function(slot){
    var ids=slot.ids;
    if(ids.length>1){
      var fresh=ids.filter(function(id){ return !used[id]; }); if(fresh.length) ids=fresh;
      var other=ids.filter(function(id){ return id!==(before||{})[slot.pos]; }); if(other.length) ids=other;
    }
    var id=ids[Math.floor(rnd()*ids.length)];
    used[id]=true;
    return {pos:slot.pos, id:id};
  });
  if(shuffle){ for(var i=out.length-1;i>0;i--){ var k=Math.floor(rnd()*(i+1)), x=out[i]; out[i]=out[k]; out[k]=x; } }
  return out;
}
// [/flow-triggers]
function fmtCountdown(ms){
  if(ms<0) ms=0;
  var s=Math.floor(ms/1000), h=Math.floor(s/3600), m=Math.floor((s%3600)/60), ss=s%60;
  function p(x){ return (x<10?'0':'')+x; }
  return (h>0? p(h)+':' : '') + p(m)+':'+p(ss);
}

var placements = [];
(SCENE.flows||[]).forEach(function(pl){
  var flow = pl._flow || null;
  var slots = pl._pancartes || [];
  var pans = [];  // what this run plays, picked from the slots
  var sc = pl.schedule||{};
  var cont = document.createElement('div');
  cont.style.position='absolute'; cont.style.left=pl.x+'px'; cont.style.top=pl.y+'px';
  cont.style.width=pl.w+'px'; cont.style.height=pl.h+'px'; cont.style.overflow='hidden';
  stage.insertBefore(cont, layerSpot(pl.over));
  if(pl.enabled===false){ cont.style.display='none'; return; }

  var seriesLayer=document.createElement('div');
  seriesLayer.style.position='absolute'; seriesLayer.style.top=0; seriesLayer.style.left=0; seriesLayer.style.width='100%'; seriesLayer.style.height='100%';
  cont.appendChild(seriesLayer);

  // On-screen countdown shown while waiting (schedule/interval + showCountdown)
  var cdNode=document.createElement('div');
  cdNode.style.cssText='position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#fff;font-family:Inter,system-ui,sans-serif;text-align:center;';
  var cdLabel=document.createElement('div'); cdLabel.style.cssText='font-size:28px;opacity:.75;font-weight:600;';
  var cdTime=document.createElement('div'); cdTime.style.cssText='font-size:88px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1;';
  cdNode.appendChild(cdLabel); cdNode.appendChild(cdTime); cont.appendChild(cdNode);

  // Timing/overlays live on the sequence (flow); fall back to legacy placement intro/outro.
  var fIntro = (flow && flow.intro) || sc.intro || null;
  var fTrans = (flow && flow.transition) || null;
  var fOutro = (flow && flow.outro) || sc.outro || null;
  var triggers = flowTriggers(flow);
  var after = flowAfter(flow);
  var introNode = buildOverlayNode(fIntro);
  var transNode = buildOverlayNode(fTrans);
  var outroNode = buildOverlayNode(fOutro);
  if(introNode) cont.appendChild(introNode);
  if(transNode) cont.appendChild(transNode);
  if(outroNode) cont.appendChild(outroNode);

  var cur={clocks:[],apis:[],images:[],songs:[]};
  function partSec(o, def){ if(!o) return def; if(o.seconds!=null) return Math.max(0.2, o.seconds); if(o.leadSeconds!=null) return Math.max(0.2, o.leadSeconds); return def; }
  function panPos(i){ return pans[((i%pans.length)+pans.length)%pans.length]._pos; }
  function durFor(i){
    var d = (flow && flow.interval!=null) ? flow.interval : 5;
    var pos = panPos(i);
    if(flow && flow.durations && pos>=0 && flow.durations[pos]!=null && flow.durations[pos]>0) d = flow.durations[pos];
    return Math.max(0.2, d);
  }
  function playoutFor(i){ var pos=panPos(i); return !!(flow && flow.playouts && pos>=0 && flow.playouts[pos]); }
  // The overlay that is seen, and the one that is still getting ready behind it. The old one only goes when the new one is there.
  var shown=-1, front=null, coming=null, stopWait=null, endSwap=null;
  function drop(node){ if(!node) return; (node._songs||[]).forEach(function(n){ n.view.destroy(); }); if(node.parentNode) node.parentNode.removeChild(node); }
  function clearSeries(){
    if(stopWait) stopWait(); if(endSwap) endSwap();
    drop(coming); drop(front); front=coming=stopWait=endSwap=null; seriesLayer.innerHTML=''; cur={clocks:[],apis:[],images:[],songs:[]};
  }
  function hideSeries(){ seriesLayer.style.display='none'; clearSeries(); }
  // An overlay about one show that is not in the coming days has nothing to show.
  function isEmpty(pan){
    var bg=pan.background||{}, els=(pan.elements||[]).filter(function(el){ return !el.hidden; });
    if(!window.ClaraNowPlaying || !Object.keys(lastValues).length || bg.src || (bg.color && bg.color!=='transparent') || !els.length) return false;
    return els.every(function(el){ return el.type==='now_playing' && el._design && ClaraNowPlaying.isOneShow(el._design.style) && lastValues[el._design.show_source_id+':programme'] && !ClaraNowPlaying.songOf(el._design, lastValues).onAir; });
  }
  // The pictures of the next overlay, so it is there at once when its turn comes.
  var early={};
  function fetchEarly(pan){
    if(!pan || !window.ClaraNowPlaying) return;
    var urls=[];
    (pan.elements||[]).forEach(function(el){
      if(el.type==='now_playing' && el._design){ var on=ClaraNowPlaying.songOf(el._design, lastValues); urls=urls.concat((on.onAir && on.onAir.photos)||[], on.artwork||[]); }
    });
    var next={};
    urls.forEach(function(u){ var src=ClaraNowPlaying.imageUrl(u); if(!src) return; next[src]=early[src]; if(!next[src]){ var i=next[src]=new Image(); i.crossOrigin='anonymous'; i.src=src; } });
    early=next;
  }
  function renderPan(i, covered){
    shown=i;
    if(!pans.length){ clearSeries(); return null; }
    var pan = pans[((i%pans.length)+pans.length)%pans.length];
    var r = renderPancarte(pan, pl.w, pl.h);
    var ea = entranceAnim({entrance: flow?flow.entrance:'none', entranceDuration: flow?flow.entranceDuration:0.6});
    if(stopWait) stopWait(); if(endSwap) endSwap();
    stopWait=null; drop(coming); coming=null;
    r.node._songs=r.songs;
    if(front && window.ClaraNowPlaying){
      var old=front, node=coming=r.node;
      node.style.opacity=0;
      stopWait=ClaraNowPlaying.whenReady(node, function(){
        stopWait=null; coming=null; front=node;
        var over=false, end=ClaraNowPlaying.takeOver(old, node, ea ? ea.split(' ')[0] : '', (flow && flow.entranceDuration)||0.6, function(){ over=true; endSwap=null; drop(old); });
        if(!over) endSwap=end;
      }, 2000);
    } else {
      drop(front); front=r.node;
      if(ea && !covered) r.node.style.animation = ea;
    }
    seriesLayer.appendChild(r.node);
    fetchEarly(pans[(i+1)%pans.length]);
    cur = {clocks:r.clocks, apis:r.apis, images:r.images, songs:r.songs};
    cur.clocks.forEach(function(c){ c.d.textContent = fmtClock(c.p.timezone, c.p.format); });
    updateApis(cur.apis, lastValues);
    updateImages(cur.images, lastValues);
    return r.node;
  }
  var partSecs=entranceAnim({entrance: flow?flow.entrance:'none'}) ? (flow.entranceDuration||0.6) : 0;
  var partNodes=[introNode, transNode, outroNode].filter(Boolean);
  // The flow was changed while the page is open. What is on screen stays, and the rest goes on as it is now.
  function text(pan){ return JSON.stringify(pan, function(k, v){ return k==='updated_at' || k==='_design' || k==='_pos' ? undefined : v; }); }
  function partsOf(f){ return [(f && f.intro)||sc.intro||null, (f && f.transition)||null, (f && f.outro)||sc.outro||null]; }
  var newParts=false, picked=null;
  function swapParts(){
    if(!newParts || partNodes.some(isUp)) return;  // one is on screen: when it is gone
    newParts=false;
    partNodes.forEach(function(n){ hidePart(n); n.remove(); });
    var p=partsOf(flow); fIntro=p[0]; fTrans=p[1]; fOutro=p[2];
    introNode=buildOverlayNode(fIntro); transNode=buildOverlayNode(fTrans); outroNode=buildOverlayNode(fOutro);
    partNodes=[introNode, transNode, outroNode].filter(Boolean);
    partNodes.forEach(function(n){ cont.appendChild(n); });
    refit();
  }
  // The list of what this run plays, made again, and the place in it where it is now.
  function refit(){
    if(!playing) return;
    if(live){ pans=pickPans(runSeed, 1, null, false); shown=liveIndex(); if(shown<0) hideEverything(); return; }
    var st=stepArr[sIdx]||{}, at=st.t==='pan' ? st.i : st.trans ? st.nextPan-1 : st.node && sIdx===0 ? 0 : pans.length-1, was=pans[at], ready=preRendered>=0 ? pans[preRendered] : null;
    if(picked) pans=pickPans(picked[0], Math.max(1,(flow&&flow.rounds)||1), picked[1], !!(flow&&flow.shuffle));
    if(!pans.length){ clearTmr(); playing=false; stepArr=[]; idle(); return; }
    function find(pan, near){
      var best=-1;
      pans.forEach(function(p, i){ if(pan && p.id===pan.id && (best<0 || Math.abs(i-near)<Math.abs(best-near))) best=i; });
      return best;
    }
    var i=find(was, at), gone=i<0; if(gone) i=Math.min(at, pans.length);
    preRendered=ready ? find(ready, preRendered) : -1; if(preRendered<0) preRenderedNode=null;
    if(shown>=0) shown=Math.min(i, pans.length-1);
    stepArr=buildSteps();
    var pos=stepArr.length;
    for(var k=0;k<stepArr.length;k++) if(stepArr[k].t==='pan' && stepArr[k].i===i){ pos=k; break; }
    // Timers go to the step after sIdx.
    if(st.t==='part' && !st.trans) sIdx=at===0 && sIdx===0 && introNode ? 0 : stepArr.length-1;
    else if(st.trans && !gone) sIdx=stepArr[pos+1] && stepArr[pos+1].trans ? pos+1 : pos;
    else sIdx=gone ? pos-1 : pos;
  }
  function change(next){
    if(same([flow, slots], [next._flow, next._pancartes])) return;
    var old=flow, on=playing && shown>=0 && pans.length ? pans[((shown%pans.length)+pans.length)%pans.length] : null, wasAlways=always;
    flow=next._flow||null; slots=next._pancartes||[]; me.flow=flow; pl._flow=flow; pl._pancartes=slots;
    triggers=flowTriggers(flow); after=flowAfter(flow); always=triggers.some(function(t){ return t.type==='always'; });
    partSecs=entranceAnim({entrance: flow?flow.entrance:'none'}) ? (flow.entranceDuration||0.6) : 0;
    if(!same((old&&old.during)||null, (flow&&flow.during)||null)){
      during=(flow&&flow.during)||null; programme='';
      var told=during && lastValues[during.sourceId+':programme'];
      if(told) programme=told;
      windows=during ? told ? duringWindows(during, told) : [] : null;
      if(!during) inShow=true;  // otherwise the next look decides
    }
    nextTimed=nextStartMs(flow, Date.now(), windows);
    if(!flow || !slots.length){ clearDelays(); clearTmr(); waitUntil=0; playing=false; live=null; hideEverything(); cdNode.style.display='none'; return; }
    refit();
    if(!same(partsOf(old), partsOf(flow))){ newParts=true; swapParts(); }
    if(playing && on && shown>=0){
      var now=pans[shown];
      if(now && now.id===on.id && !same(now, on)){
        var designs={}; (now.elements||[]).forEach(function(el){ if(el._design) designs[el.id]=el._design; });
        if(text(now)===text(on)) cur.songs.forEach(function(n){ n.restyle(designs[n.id]); });
        else if(!mediaCleanup && preRendered<0) renderPan(shown);  // its time goes on. One that waits for a video keeps that video
      }
    }
    if(!playing && !stopped){
      if(always && inShow && !(wasAlways && due)) startSoon(Date.now()); else idle();
    }
  }
  function isUp(node){ return !!node && node.style.display!=='none'; }
  function hidePart(node){
    clearTimeout(node._leave); node.style.display='none'; node.style.animation='';
    if(node._r) node._r.songs.forEach(function(n){ n.view.destroy(); });
    node._r=null;
  }
  function hideParts(but){ partNodes.forEach(function(n){ if(n!==but) hidePart(n); }); }
  // An intro or outro goes, and shows what is behind it.
  function leavePart(node){
    hideParts(node);
    if(!isUp(node) || !partSecs){ hidePart(node); return; }
    node.style.animation='clara-ex-fade '+partSecs+'s ease-in-out both';
    clearTimeout(node._leave); node._leave=setTimeout(function(){ hidePart(node); }, partSecs*1000);
  }
  // Puts an intro, transition or outro on top. One that is an overlay is drawn anew each time.
  // `under`: a part that is still on top of it, which goes as soon as this one is there.
  function openPart(node, o, under){
    hideParts(under); node.style.display='block';
    if(o._pan){
      var r=node._r=renderPancarte(o._pan, pl.w, pl.h);
      node.innerHTML=''; node.appendChild(r.node);
      var ea=entranceAnim({entrance:flow.entrance, entranceDuration:flow.entranceDuration}); if(ea && !under) r.node.style.animation=ea;
      r.clocks.forEach(function(c){ c.d.textContent = fmtClock(c.p.timezone, c.p.format); });
      updateApis(r.apis, lastValues); updateImages(r.images, lastValues);
    } else restartPart(node);
    if(under) goWhenReady(node, under);
  }
  function goWhenReady(node, part){
    var go=function(){ if(!isUp(part)) return; part.style.animation='clara-ex-fade '+partSecs+'s ease-in-out both'; clearTimeout(part._leave); part._leave=setTimeout(function(){ hidePart(part); }, partSecs*1000); };
    if(window.ClaraNowPlaying) ClaraNowPlaying.whenReady(node, go, 2000); else go();
  }
  // Calls back as soon as this part covers what is behind it.
  function whenOver(node, o, go){
    var frame=node.querySelector('iframe');
    if(!frame || o._pan){ transMidTmr=setTimeout(go, o._pan ? partSecs*1000 : 150); return; }
    var mine=transMidTmr=setTimeout(go, 1500);  // a page has to load first
    frame.onload=function(){ if(transMidTmr!==mine || frame.src==='about:blank') return; clearTimeout(mine); transMidTmr=setTimeout(go, 200); };
  }
  // The first overlay is already behind the intro. Its own time only starts when the intro is over.
  function showIntro(i){
    seriesLayer.style.display='block'; preRendered=-1; preRenderedNode=null;
    openPart(introNode, fIntro, isUp(outroNode) ? outroNode : null); fetchEarly(pans[i]);
    whenOver(introNode, fIntro, function(){ preRenderedNode=renderPan(i); preRendered=i; standBy(true); });
  }
  function standBy(on){ cur.songs.forEach(function(n){ if(n.view.standBy) n.view.standBy(on); }); }
  // The overlay stays until the outro covers it.
  function showOutro(){
    openPart(outroNode, fOutro);
    whenOver(outroNode, fOutro, hideSeries);
  }
  // Calls next when the part is over: after its seconds, or when its video ends.
  function afterPart(node, o, sec, next){
    if(o.playout && o.kind==='video') mediaCleanup=waitMediaEnd(node, next, sec); else tmr=setTimeout(next, sec*1000);
  }
  var before={};
  function pickPans(seed, rounds, avoid, shuffle){
    var bySlot={}; slots.forEach(function(s){ bySlot[s._pos]=s; });
    var ask=slots.map(function(s){ return {pos:s._pos, ids:s._pool.map(function(p){ return p.id; })}; });
    var out=[], last=avoid;
    for(var r=0;r<rounds;r++){
      var round=pickRound(ask, r ? seed+'/'+r : seed, last, shuffle); last={};
      round.forEach(function(x){
        last[x.pos]=x.id;
        var doc=bySlot[x.pos]._pool.filter(function(p){ return p.id===x.id; })[0];
        out.push(Object.assign({}, doc, {_pos:x.pos}));
      });
    }
    before=last;
    return out;
  }
  function buildSteps(){
    var s=[];
    if(introNode) s.push({t:'part', node:introNode, o:fIntro, sec:partSec(fIntro,3)});
    for(var i=0;i<pans.length;i++){
      s.push({t:'pan', i:i});
      if(transNode && i<pans.length-1) s.push({t:'part', node:transNode, o:fTrans, sec:partSec(fTrans,1), trans:true, nextPan:i+1});
    }
    if(outroNode) s.push({t:'part', node:outroNode, o:fOutro, sec:partSec(fOutro,3)});
    return s;
  }
  var stepArr=[], sIdx=-1, tmr=null, mediaCleanup=null, transMidTmr=null, preRendered=-1, preRenderedNode=null;
  function clearTmr(){ if(tmr){ clearTimeout(tmr); tmr=null; } if(transMidTmr){ clearTimeout(transMidTmr); transMidTmr=null; } if(mediaCleanup){ mediaCleanup(); mediaCleanup=null; } }
  function play(k){
    clearTmr();
    if(!pans.length) return;
    if(k>=stepArr.length){ onEnd(); return; }
    sIdx=k; var st=stepArr[k];
    var to=st.t==='pan' ? st.i : st.trans ? st.nextPan : -1;
    if(to>=0 && isEmpty(pans[to]) && pans.some(function(p){ return !isEmpty(p); })){ play(k+1); return; }
    if(st.t==='part'){
      if(st.trans){
        // Overlap transition: keep the current overlay (A) visible underneath, play the
        // transition on top, then swap in the next overlay (B) behind it at the midpoint
        // so there is no blank gap — when the transition clears, B is already there.
        seriesLayer.style.display='block';
        openPart(st.node, st.o);
        transMidTmr=setTimeout(function(){ preRenderedNode=renderPan(st.nextPan); preRendered=st.nextPan; }, Math.max(0, st.sec*1000*0.5));
        tmr=setTimeout(function(){
          if(preRendered!==st.nextPan){ preRenderedNode=renderPan(st.nextPan); preRendered=st.nextPan; }
          st.node.style.display='none';
          play(sIdx+1);
        }, st.sec*1000);
      } else {
        if(st.node===introNode){ var first=0; while(first<pans.length-1 && isEmpty(pans[first])) first++; showIntro(isEmpty(pans[first]) ? 0 : first); }
        else showOutro();
        afterPart(st.node, st.o, st.sec, function(){ play(sIdx+1); });
      }
    }
    else {
      var ending=isUp(outroNode);  // the outro of the round before, over this one until it is there
      if(isUp(introNode)) leavePart(introNode); else hideParts(ending ? outroNode : null);
      seriesLayer.style.display='block';
      var node;
      if(preRendered===st.i){ node=preRenderedNode; preRendered=-1; preRenderedNode=null; standBy(false); }
      else { node=renderPan(st.i, ending); }
      if(ending) goWhenReady(node, outroNode);
      if(playoutFor(st.i)){ mediaCleanup=waitMediaEnd(node, function(){ play(sIdx+1); }, durFor(st.i)); }
      else { tmr=setTimeout(function(){ play(sIdx+1); }, durFor(st.i)*1000); }
    }
  }
  function hideEverything(){ if(isUp(outroNode)) leavePart(outroNode); else hideParts(); hideSeries(); }
  // nextTimed: next clock trigger. waitUntil: end of the pause when the flow repeats by itself.
  var waitUntil=0, nextTimed=null, stopped=false, playing=false, delays=[];
  // Only while one of the chosen programmes is on. Until the programme is known, nothing starts by itself.
  var during=(flow && flow.during) || null, windows=during ? [] : null, inShow=!during, programme='';
  function clearDelays(){ delays.forEach(clearTimeout); delays=[]; due=null; }
  // An automatic start that has to happen: at once, or as soon as nobody speaks. byHand: somebody
  // pressed play, so the rounds of a loop go on whatever is said.
  var due=null, asking=false, byHand=false;
  function startSoon(seed, loop){
    if(flow && flow.overTalk){ byHand=false; start(seed, loop); return; }
    due={seed:seed, loop:loop}; startDue();
  }
  function startDue(){
    if(asking) return;
    asking=true;
    askHold(function(hold){
      asking=false;
      if(!due) return;
      if(hold){ if(!playing) idle(); return; }
      var d=due; due=null; byHand=false; start(d.seed, d.loop);
    });
  }
  function nextAt(){ return waitUntil && (nextTimed===null || waitUntil<nextTimed) ? waitUntil : nextTimed; }
  function idle(){
    clearTmr(); hideEverything(); playing=false;
    var show=!!(flow && flow.showCountdown && !due && nextAt());
    cdNode.style.display=show?'flex':'none';
    if(show) cdLabel.textContent=(flow.countdownLabel||'Starts in');
  }
  // The seed goes along to the flows that follow, so their random picks agree on every page too.
  var runSeed='', round=0, live=null;
  function onEnd(){
    playing=false;
    if(flow) flowEvent(flow.id, 'end', runSeed);
    if(after==='loop' && (byHand || inShow)){ round+=1; if(byHand) start(runSeed, round); else startSoon(runSeed, round); }
    else {
      waitUntil = after==='wait' ? Date.now()+Math.max(0.1,(flow&&flow.repeatEvery!=null?flow.repeatEvery:5))*60000 : 0;
      idle();
    }
  }
  function start(seed, loop){
    if(stopped) return;
    runSeed=String(seed); round=loop||0; live=null;
    waitUntil=0; preRendered=-1; preRenderedNode=null; cdNode.style.display='none'; playing=true;
    picked=[round ? runSeed+'#'+round : runSeed, before];
    pans=pickPans(picked[0], Math.max(1,(flow&&flow.rounds)||1), before, !!(flow&&flow.shuffle));
    stepArr=buildSteps(); play(0);
    if(flow) flowEvent(flow.id, 'start', runSeed);
  }
  // A trigger went off. While the flow is on screen it is ignored, unless it should start over.
  // A flow that is played live only listens to whoever plays it.
  function fire(delay, seed){
    if(stopped || !slots.length || !inShow) return;
    if(delay>0){ delays.push(setTimeout(function(){ fire(0, seed); }, delay*1000)); return; }
    if(live || (playing && !(flow && flow.retrigger==='restart'))) return;
    startSoon(seed);
  }
  // Follows what is pressed in the live panel: {state, run, pos, ts}.
  function setLive(l, booting){
    if(l.state==='live'){
      var fresh=!live || live.run!==l.run;
      stopped=false; clearDelays(); live=l;
      if(fresh){
        clearTmr(); waitUntil=0; preRendered=-1; preRenderedNode=null; cdNode.style.display='none'; playing=true; runSeed=String(l.run); round=0;
        pans=pickPans(runSeed, 1, null, false);
        if(flow) flowEvent(flow.id, 'start', runSeed);
        if(introNode && !booting){ showIntro(Math.max(0, liveIndex())); afterPart(introNode, fIntro, partSec(fIntro,3), function(){ showLive(false); }); return; }
      }
      showLive(!fresh);
    } else if(live){
      if(l.state==='auto'){
        // From here on the clock takes over; what is on screen stays, for its own time.
        var at=liveIndex(); live=null; byHand=true; stepArr=buildSteps();
        if(shown===at && seriesLayer.style.display!=='none'){ preRendered=at; preRenderedNode=coming||front; }
        for(var k=0;k<stepArr.length;k++) if(stepArr[k].t==='pan' && stepArr[k].i===at) break;
        play(k);
      } else {
        live=null; clearTmr();
        var done=function(){ clearTmr(); playing=false; if(flow) flowEvent(flow.id, 'end', runSeed); arm(); };
        if(outroNode){ showOutro(); afterPart(outroNode, fOutro, partSec(fOutro,3), done); } else done();
      }
    }
  }
  function liveIndex(){ for(var i=0;i<pans.length;i++) if(live && pans[i]._pos===live.pos) return i; return -1; }
  function showLive(withTransition){
    clearTmr();
    var i=liveIndex();
    if(i<0){ hideEverything(); return; }  // left out in this scene
    if(withTransition && transNode && seriesLayer.style.display!=='none'){
      var sec=partSec(fTrans,1);
      openPart(transNode, fTrans);
      transMidTmr=setTimeout(function(){ renderPan(i); }, sec*500);
      tmr=setTimeout(function(){ hideParts(); }, sec*1000);
    } else {
      if(isUp(introNode)) leavePart(introNode); else hideParts();
      seriesLayer.style.display='block';
      if(preRendered===i) standBy(false); else renderPan(i);
      preRendered=-1; preRenderedNode=null;
    }
  }
  // Interrupt: break off whatever is on screen now, play the outro (if any), then stay hidden.
  function stopNow(){
    stopped=true; playing=false; live=null; clearTmr(); clearDelays(); waitUntil=0; cdNode.style.display='none';
    if(outroNode){ showOutro();
      tmr=setTimeout(function(){ hideEverything(); }, partSec(fOutro,3)*1000); }
    else { hideEverything(); }
  }
  var always=triggers.some(function(t){ return t.type==='always'; });
  // A chosen programme starts or ends. At its end the flow leaves the screen, unless it is played live.
  function followShow(nowMs){
    if(!during || inWindows(windows, nowMs)===inShow) return;
    inShow=!inShow;
    if(stopped || live) return;
    if(inShow){
      if(always && !playing) startSoon(windows.filter(function(w){ return nowMs<w[1]; })[0][0]);
      return;
    }
    clearDelays(); waitUntil=0;
    if(!playing){ idle(); return; }
    var st=stepArr[sIdx]; byHand=false;
    if(st && st.t==='part' && st.node===outroNode) return;  // already leaving
    var gone=function(){ playing=false; if(flow) flowEvent(flow.id, 'end', runSeed); idle(); };
    clearTmr();
    if(outroNode){ showOutro(); afterPart(outroNode, fOutro, partSec(fOutro,3), gone); } else gone();
  }
  // Ready for the triggers again; an "always" flow starts right away.
  function arm(){
    stopped=false; nextTimed=nextStartMs(flow, Date.now(), windows);
    if(always && inShow){ idle(); startSoon(Date.now()); } else idle();
  }
  function startNow(ts){ if(!slots.length) return; stopped=false; me._paused=false; clearDelays(); nextTimed=nextStartMs(flow, Date.now(), windows); byHand=true; start(ts); }

  function tickPlacement(nowMs){
    swapParts();
    followShow(nowMs);
    if(stopped) return;
    var turn=0;
    if(nextTimed && nowMs>=nextTimed){ turn=nextTimed; nextTimed=nextStartMs(flow, nowMs, windows); }
    if(waitUntil && nowMs>=waitUntil){ turn=turn||(runSeed+'w'); waitUntil=0; }
    if(turn) fire(0, turn); else if(due && !holding) startDue();
    if(!playing && nextAt()) cdTime.textContent=fmtCountdown(nextAt()-nowMs);
  }
  var seen={};
  function onValues(values){
    var told=during && values[during.sourceId+':programme'];
    // Without an answer the programme of the last time still counts. When there never was one, nothing is left out.
    if(told ? told!==programme : during && told!==undefined && during.hide && !windows.length){
      programme=told; windows=duringWindows(during, told);
      if(slots.length) followShow(Date.now());
      if(!nextTimed || nextTimed>Date.now()) nextTimed=nextStartMs(flow, Date.now(), windows);
    }
    triggers.forEach(function(t){
      if(t.type!=='data') return;
      var key=t.sourceId+':'+t.fieldKey; if(!(key in values)) return;
      var next=values[key];
      if(dataFires(t, seen[t.id], next)) fire(t.delay||0, 'data:'+next);
      // A blank value is a gap in the source, not something to compare the next value with.
      if(seen[t.id]===undefined || t.match==='equals' || t.match==='contains' || String(next==null?'':next).trim()!=='') seen[t.id]=next;
    });
  }
  function onFlowEvent(fid, what, seed){
    if(flow && fid===flow.id) return;
    triggers.forEach(function(t){ if(t.type==='flow' && t.flowId===fid && (t.on||'end')===what) fire(t.delay||0, seed); });
  }

  var me={pl:pl, flow:flow, cont:cont, seriesLayer:seriesLayer,
    getCur:function(){
      var all={}, on=partNodes.filter(function(n){ return n._r; });
      ['clocks','apis','images','songs'].forEach(function(k){ all[k]=on.reduce(function(l,n){ return l.concat(n._r[k]); }, cur[k]); });
      return all;
    }, tickPlacement:tickPlacement, change:change, onValues:onValues, onFlowEvent:onFlowEvent, _state:null,
    early:function(){ if(slots.length) fetchEarly(slots[0]._pool[0]); },
    boot:function(){ if(!slots.length) return; if(flow && flow.live && flow.live.state==='live'){ nextTimed=nextStartMs(flow, Date.now(), windows); setLive(flow.live, true); } else if(flow && flow.paused){ stopped=true; hideEverything(); } else { arm(); } },
    _lastTrig:(flow && flow.manual_trigger) || 0, triggerNow:startNow,
    _lastStop:(flow && flow.manual_stop) || 0, stopNow:stopNow,
    _paused:!!(flow && flow.paused), _lastLive:(flow && flow.live && flow.live.ts) || 0, setLive:function(l){ if(slots.length) setLive(l); },
    setPaused:function(p){ if(!slots.length) return; if(p){ if(!stopped) stopNow(); } else { arm(); } }};
  placements.push(me);
});
// Tells the other flows in this scene that a flow started or ended. Not in the same call
// stack, so flows that start each other can never recurse.
function flowEvent(fid, what, seed){
  setTimeout(function(){ placements.forEach(function(f){ f.onFlowEvent(fid, what, seed); }); }, 0);
}
// Nothing comes on screen by itself while somebody is speaking, just after a cut by hand, or while
// automatic starts are on hold. Asked again right before every start, because the last look can be a second old.
var holding=false, askers=null;
function askHold(cb){
  if(PUBKIND!=='scene'){ cb(false); return; }
  if(askers){ askers.push(cb); return; }
  askers=[cb];
  var done=function(){ if(!askers) return; clearTimeout(late); var list=askers; askers=null; list.forEach(function(f){ f(holding); }); };
  var late=setTimeout(done, 1500);  // no answer: go by the last one
  fetch(PUBBASE + '/control', {cache:'no-store'})
    .then(function(r){ if(!r.ok) throw r; return r.json(); })
    .then(function(d){ holding=!!d.hold; })
    .catch(function(){})
    .then(done);
}
// An empty asset that a scene loaded beforehand waits for its turn, with the pictures already there.
var waiting=PUBKIND==='asset' && location.hash==='#wait';
if(waiting) window.addEventListener('message', function(e){
  if(!waiting || e.source!==window.parent || e.data!=='clara:go') return;
  waiting=false; location.replace('#go');  // when it loads again after a change it does not wait
  placements.forEach(function(f){ f.boot(); });
});
else placements.forEach(function(f){ f.boot(); });
function showTimedPart(node, on){
  if(!node) return;
  if(on){ if(node.style.display!=='block'){ node.style.display='block'; node.style.animation='clara-in-fade .4s ease-out both'; } }
  else { node.style.display='none'; }
}
function elGapSeconds(tm){ var g=Math.max(0, parseFloat(tm.gap)||0); var u=tm.gapUnit||'min'; return u==='hour'?g*3600:(u==='min'?g*60:g); }
function setElVis(t, vis){
  if(vis && t._vis!==true){
    if(t._exT){ clearTimeout(t._exT); t._exT=null; }
    t.d.style.display='flex';
    var ea=entranceAnim(t.p);
    t.ent.style.animation='none'; void t.ent.offsetWidth;
    if(ea) t.ent.style.animation=ea;
    t._vis=true;
  } else if(!vis && t._vis!==false){
    t._vis=false;
    var ex = exitAnim(t.p);
    if(ex){
      t.ent.style.animation='none'; void t.ent.offsetWidth; t.ent.style.animation=ex;
      var dur=(t.p.exitDuration||0.6)*1000;
      if(t._exT) clearTimeout(t._exT);
      t._exT=setTimeout(function(){ if(t._vis===false) t.d.style.display='none'; }, dur+40);
    } else { t.d.style.display='none'; }
  }
}

// Whether the programme of this moment lets an element be on screen. Until Clara was heard, it stays away.
function elAllowed(t){ return !t.during || (!!t._windows && inWindows(t._windows, Date.now())); }
function followProgramme(values){
  timedEls.forEach(function(t){
    var told=t.during && values[t.during.sourceId+':programme'];
    if(!t.during || told===undefined || (t._windows && (!told || told===t._told))) return;
    t._told=told; t._windows=duringWindows(t.during, told);
  });
  showTimedEls();
}

// A loose element that comes and goes. When its turn comes while starts are on hold, it waits
// and then gets its full time.
function elTurn(t, turn, seconds){
  if(turn && !t._turn) t._due=true;
  t._turn=turn;
  if(!turn) t._open=false;
  if(t._due && !t._asking && !(t._late && holding)){
    t._asking=true;
    askHold(function(hold){
      t._asking=false;
      if(hold){ t._late=true; return; }
      if(!t._due) return;  // its programme changed meanwhile
      t._due=false; t._open=t._turn;
      if(!t._turn || t._late) t._until=Date.now()+seconds*1000;
      t._late=false; setElVis(t, true);
    });
  }
  setElVis(t, t._open || Date.now()<(t._until||0));
}

function tick(){
  clocks.forEach(function(c){ c.d.textContent = fmtClock(c.p.timezone, c.p.format); });
  timeds.forEach(function(t){
    if(t.timedEl && !(t.p.start && t.p.end)) return;  // showTimedEls decides
    var s=toMin(t.p.start), e=toMin(t.p.end); var vis=true;
    if(s!=null && e!=null){ var n=nowMinutes(t.p.timezone); vis = s<=e ? (n>=s && n<=e) : (n>=s || n<=e); }
    if(t.timedEl && !elAllowed(t.timedEl)) vis=false;
    if(vis && t._vis!==true){ t.d.style.display='flex'; retriggerEntrance(t.ent, t.p); }
    else if(!vis && t._vis!==false){ t.d.style.display='none'; }
    t._vis=vis;
  });
  placements.forEach(function(f){
    if(f.tickPlacement) f.tickPlacement(Date.now());
    var cur=f.getCur(); cur.clocks.forEach(function(c){ c.d.textContent=fmtClock(c.p.timezone,c.p.format); });
  });
  showTimedEls();
}
function showTimedEls(){
  var _tn=new Date(); var _sod=_tn.getHours()*3600+_tn.getMinutes()*60+_tn.getSeconds();
  timedEls.forEach(function(t){
    if(!elAllowed(t)){ t._turn=t._due=t._open=false; t._until=t._showUntil=0; if(t.timing.mode==='onchange' && t.key && lastValues[t.key]) t._lastVal=lastValues[t.key]; setElVis(t, false); return; }
    if(!t.timing.mode || t.timing.mode==='always'){
      if(!(t.p.start && t.p.end)) setElVis(t, true);  // hours of its own: see timeds
    } else if(t.timing.mode==='interval'){
      var show=Math.max(1, t.timing.showSeconds||10);
      var cyc=show+elGapSeconds(t.timing);
      elTurn(t, (_sod % cyc) < show, show);
    } else if(t.timing.mode==='onchange'){
      var v = t.key ? lastValues[t.key] : null;
      if(v!=null && v!=='' && v!==t._lastVal){ t._lastVal=v; t._showUntil=Date.now()+Math.max(1,(t.timing.showSeconds||10))*1000; }
      var visible = !!(t._showUntil && Date.now()<t._showUntil);
      if(t.timing.alsoInterval){
        var oshow=Math.max(1, t.timing.showSeconds||10);
        var ocyc=oshow+elGapSeconds(t.timing);
        if((_sod % ocyc) < oshow) visible=true;
      }
      elTurn(t, visible, Math.max(1, t.timing.showSeconds||10));
    }
  });
}
setInterval(tick, 1000); tick();

async function poll(){
  try{
    const r = await fetch(PUBBASE + '/values.json');
    const data = await r.json();
    lastValues = data;
    if(waiting) placements.forEach(function(f){ f.early(); });
    updateApis(apiEls, data);
    updateImages(imageApis, data);
    updateSongs(songs, data);
    followProgramme(data);
    placements.forEach(function(f){ f.onValues(data); updateSongs(f.getCur().songs, data); updateApis(f.getCur().apis, data); updateImages(f.getCur().images, data); });
  }catch(e){}
}
setInterval(poll, 5000); poll();

// What a show puts on top of this scene: a page of its own per overlay or video, that fades in and out.
var cuesOn={};
function showCues(list){
  var now={};
  list.forEach(function(c){
    now[c.id]=true;
    if(cuesOn[c.id]) return;
    var k=Math.min(SCENE.width/c.width, SCENE.height/c.height), f=document.createElement('iframe');
    f.setAttribute('scrolling','no'); f.setAttribute('allowtransparency','true'); f.setAttribute('allow','autoplay');
    f.style.cssText='position:absolute;border:0;background:transparent;opacity:0;transition:opacity .4s;transform-origin:top left;z-index:1000;';
    f.style.width=c.width+'px'; f.style.height=c.height+'px'; f.style.transform='scale('+k+')';
    f.style.left=((SCENE.width-c.width*k)/2)+'px'; f.style.top=((SCENE.height-c.height*k)/2)+'px';
    f.onload=function(){ f.style.opacity=1; };
    setTimeout(f.onload, 1500); // a slow font or cover does not keep it away
    f.src=PUBBASE+'/cue/'+c.id;
    stage.appendChild(f); cuesOn[c.id]=f;
  });
  Object.keys(cuesOn).forEach(function(id){
    if(now[id]) return;
    var f=cuesOn[id]; delete cuesOn[id];
    f.style.opacity=0; setTimeout(function(){ f.remove(); }, 500);
  });
}

// What belongs to a sound in Clara Studio: an animation, a video or a picture over the whole scene, exactly while it sounds.
// It is told some seconds before, so a video is there in time.
var claraOn={};
// Under the elements: only pictures and videos at the back that fill the whole scene lie under it, or it would not be seen.
function claraSpot(){
  var els=SCENE.elements||[], n=0;
  function picture(el){ return el.type==='image' || (el.type==='overlay' && (el.props||{}).kind!=='html'); }
  while(n<els.length && picture(els[n]) && els[n].x<=0 && els[n].y<=0 && els[n].x+els[n].w>=SCENE.width && els[n].y+els[n].h>=SCENE.height) n++;
  return layerSpot(els.slice(0,n).map(function(el){ return el.id; }));
}
function showClara(d){
  var now={}, offset=d ? d.now-Date.now() : 0;
  (d ? d.cues : []).forEach(function(c){
    now[c.id]=true;
    var o=claraOn[c.id];
    if(o){ o.until=c.until-offset; return; }
    var kind=c.kind==='video' ? 'video' : c.kind==='image' ? 'img' : 'iframe', node=document.createElement(kind);
    o=claraOn[c.id]={node:node, until:c.until-offset};
    var at=c.at-offset, url=safeUrl(c.url);
    node.style.cssText='position:absolute;left:0;top:0;width:100%;height:100%;border:0;background:transparent;object-fit:contain;opacity:0;transition:opacity .15s;pointer-events:none;'+(c.under ? '' : 'z-index:900;');
    function see(){ if(claraOn[c.id]===o) node.style.opacity=1; }
    function place(){ return (Date.now()-at)/1000; }
    if(kind==='video'){
      node.muted=true; node.playsInline=true; node.preload='auto'; node.loop=!!c.loop; node.src=url;
      node.onended=function(){ node.style.opacity=0; };
      node.onplaying=see;
    } else if(kind==='iframe'){
      node.setAttribute('scrolling','no'); node.setAttribute('allowtransparency','true'); node.setAttribute('sandbox','allow-scripts');
      node.onload=function(){ if(!node.src) return; if(c.empty){ o.there=true; if(!o.due) return; node.contentWindow.postMessage('clara:go','*'); } see(); };
      if(c.empty) node.src=url+'#wait';  // a flow of this program: it is loaded before and starts exactly on time
    } else node.src=url;
    stage.insertBefore(node, c.under ? claraSpot() : null);
    function begin(){
      if(claraOn[c.id]!==o) return;
      if(kind==='video'){
        var go=function(){
          var t=place(), all=node.duration||0;
          if(!c.loop && all && t>=all) return;
          if(t>0.15) node.currentTime=c.loop && all ? t%all : t;
          var p=node.play(); if(p) p.catch(function(){});
        };
        if(node.readyState>0) go(); else node.onloadedmetadata=go;
      } else if(c.empty){ o.due=true; if(o.there) node.onload(); }
      else if(kind==='iframe'){ node.src=url; setTimeout(see, 1500); } // an animation starts when it is loaded
      else see();
    }
    setTimeout(begin, Math.max(0, at-Date.now()));
  });
  var t=Date.now();
  Object.keys(claraOn).forEach(function(id){ if(!now[id]) claraOn[id].until=Math.min(claraOn[id].until, t); });
}
setInterval(function(){
  var t=Date.now();
  Object.keys(claraOn).forEach(function(id){
    var o=claraOn[id]; if(o.until>t) return;
    delete claraOn[id]; o.node.style.opacity=0;
    setTimeout(function(){ o.node.remove(); }, 200);
  });
}, 50);

// Play, stop, resume, the live panel and shows: looked at every second, one request at a time.
(function(){
  if(PUBKIND!=='scene') return;
  function look(){
    fetch(PUBBASE + '/control', {cache:'no-store'})
      .then(function(r){ if(!r.ok) throw r; return r.json(); })
      .then(function(d){
        holding=!!d.hold;
        showCues(d.cues||[]);
        showClara(d.clara);
        placements.forEach(function(f){
          var c=f.flow && d[f.flow.id]; if(!c) return;
          var go=c.trigger>f._lastTrig, halt=c.stop>f._lastStop, lv=c.live && c.live.ts>f._lastLive ? c.live : null;
          f._lastTrig=Math.max(c.trigger, f._lastTrig); f._lastStop=Math.max(c.stop, f._lastStop);
          // Several buttons since the last look: only the last one counts. Play and stop clear `live`.
          if(lv){ f._lastLive=lv.ts; f._paused=c.paused; f.setLive(lv); }
          else if(go && (!halt || c.trigger>=c.stop)) f.triggerNow(c.trigger);
          else if(halt){ f.stopNow(); f._paused=true; }
          if(c.paused!==f._paused){ f._paused=c.paused; f.setPaused(c.paused); }
        });
      })
      .catch(function(){})
      .then(function(){ setTimeout(look, 1000); });
  }
  look();
})();

// Follows changes. Only a change of the scene itself loads the page again. A flow, an overlay or a design that was changed
// comes in here, while everything on screen goes on.
(function(){
  var ver=SCENE._v, parts=SCENE._parts;
  function ask(what){ return fetch(PUBBASE + what, {cache:'no-store'}).then(function(r){ if(!r.ok) throw r; return r.json(); }); }
  setInterval(function(){
    ask('/version').then(function(d){
      if(d.v!==ver){ ver=d.v; location.reload(); return; }
      if(!d.parts || d.parts===parts) return;
      return ask('/parts.json').then(function(p){
        parts=p.parts;
        songs.forEach(function(n){ n.restyle(p.designs[n.id]); });
        var byId={}; p.flows.forEach(function(pl){ byId[pl.id]=pl; });
        placements.forEach(function(f){ var next=byId[f.pl.id]; if(next && next.flow_id===f.pl.flow_id) f.change(next); });
        poll();
      });
    }).catch(function(){});
  }, 4000);
})();
</script>
</body></html>"""

def _scene_stamp(scene: dict) -> str:
    return f"2:{scene.get('_stamp') or scene.get('updated_at') or ''}"  # another number in front loads every open page again after an update

async def _scene_control(scene: dict):
    """What the page of a scene looks at: the version of the scene itself, the version of all that is in it, and the state per flow.
    Only a change of the scene itself loads the page again. A change of a flow, an overlay or a design comes in while everything goes on."""
    trig: Dict[str, int] = {}
    stops: Dict[str, int] = {}
    paused: Dict[str, bool] = {}
    stamps = [scene.get("updated_at") or ""]
    seen = set()
    pan_ids = set()
    owner = scene.get("user_id")
    for pl in scene.get("flows", []):
        fid = pl.get("flow_id")
        if not isinstance(fid, str) or fid in seen:
            continue
        seen.add(fid)
        flow = await find_owned("flows", owner, fid)
        if not flow:
            continue
        if flow.get("manual_trigger"):
            trig[fid] = flow["manual_trigger"]
        if flow.get("manual_stop"):
            stops[fid] = flow["manual_stop"]
        if flow.get("paused"):
            paused[fid] = True
        if flow.get("updated_at"):
            stamps.append(flow["updated_at"])
        pan_ids.update(flow_pancarte_ids(flow))
    for pid in pan_ids:
        pan = await find_owned("pancartes", owner, pid)
        if pan and pan.get("updated_at"):
            stamps.append(pan["updated_at"])
        for el in (pan or {}).get("elements", []):
            stamps.append((await design_of(el, owner) or {}).get("updated_at") or "")
    for el in scene.get("elements", []):
        stamps.append((await design_of(el, owner) or {}).get("updated_at") or "")
    return _scene_stamp(scene), f"{max(stamps)}|{len(stamps)}", trig, stops, paused

@api_router.get("/public/scene/{token}/version")
async def public_version(token: str):
    scene = await _get_public_scene(token)
    v, parts, trig, stops, paused = await _scene_control(scene)
    return JSONResponse({"v": v, "parts": parts, "triggers": trig, "stops": stops, "paused": paused}, headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

def _equipment_for(customer: Optional[str]) -> dict:
    """A project can use the studios of its customer and those of the account itself, never those of another customer."""
    return {"customer_id": {"$in": [customer, None]}}

async def _customer_of(owner: str, workspace_id: Optional[str]) -> Optional[str]:
    ws = await everything.workspaces.find_one({"id": workspace_id, "user_id": owner}, {"customer_id": 1}) if workspace_id else None
    return (ws or {}).get("customer_id")

async def _auto_hold(owner: str, workspace_id: Optional[str]) -> dict:
    """Why flows may not start by themselves now: somebody pressed hold, a Studio hears somebody speak,
    or somebody cut by hand not long ago."""
    ws = await db.workspaces.find_one({"id": workspace_id, "user_id": owner}, {"_id": 0, "hold": 1, "customer_id": 1}) if workspace_id else None
    studios = await everything.studio_live.find({"user_id": owner, **_equipment_for((ws or {}).get("customer_id")), "seen_at": {"$gt": _seconds_ago(STUDIO_SILENT)}}, {"_id": 0, "talking": 1, "hands_on": 1}).to_list(20)
    heard = [s["talking"] for s in studios if s.get("talking") is not None]
    return {"held": bool((ws or {}).get("hold")), "talking": any(heard), "listening": bool(heard), "cutting": any(s.get("hands_on") for s in studios)}

@api_router.get("/hold")
async def get_hold(workspace_id: str, user: dict = Depends(allow("view"))):
    if scope.here().limited and workspace_id not in scope.here().projects:
        scope.refuse()
    return await _auto_hold(user["id"], workspace_id)

@api_router.post("/hold")
async def set_hold(body: HoldInput, user: dict = Depends(allow("air"))):
    """Automatic starts wait in this project until it is turned off. Playing by hand still works."""
    r = await db.workspaces.update_one({"id": body.workspace_id, "user_id": user["id"]}, {"$set": {"hold": body.on}})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Project not found")
    return await _auto_hold(user["id"], body.workspace_id)

@api_router.get("/public/scene/{token}/control")
async def public_control(token: str):
    """What was pressed for the flows in this scene. Asked every second, so only what is needed."""
    scene = await db.scenes.find_one({"public_token": token}, {"_id": 0, "id": 1, "user_id": 1, "workspace_id": 1, "clara_studio": 1, "flows.flow_id": 1})
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    ids = [pl["flow_id"] for pl in scene.get("flows") or [] if isinstance(pl.get("flow_id"), str)]
    flows = await db.flows.find({"id": {"$in": ids}, "user_id": scene.get("user_id")},
                                {"_id": 0, "id": 1, "manual_trigger": 1, "manual_stop": 1, "paused": 1, "live": 1}).to_list(200)
    hold = await _auto_hold(scene.get("user_id"), scene.get("workspace_id"))
    cues = await db.show_cues.find({**_on_now(), "scene_id": scene["id"], "user_id": scene.get("user_id")}, {"_id": 0, "id": 1, "width": 1, "height": 1}).sort("at", 1).to_list(20)
    clara = await _clara_seen(scene) if scene.get("clara_studio") else []
    return JSONResponse({"hold": hold["held"] or hold["talking"] or hold["cutting"], **({"cues": cues} if cues else {}), **({"clara": {"now": _now_ms(), "cues": clara}} if clara else {}), **{f["id"]: {"trigger": f.get("manual_trigger") or 0, "stop": f.get("manual_stop") or 0,
                                   "paused": bool(f.get("paused")), "live": f.get("live")} for f in flows}},
                        headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

@api_router.get("/public/overlay/{token}/version")
async def public_overlay_version(token: str):
    scene = await _get_public_overlay_scene(token)
    v, parts, trig, stops, paused = await _scene_control(scene)
    return JSONResponse({"v": v, "parts": parts, "triggers": trig, "stops": stops, "paused": paused}, headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

SNOW_KEY = "clara:snow"  # between the values of the sources, so a page that is open follows it by itself

async def _snow(owner: str, workspace_id: Optional[str]) -> str:
    """Whether it may snow on the designs of a project: "on" or "off"."""
    ws = await everything.workspaces.find_one({"id": workspace_id, "user_id": owner}, {"snow_off": 1}) if workspace_id else None
    return "off" if (ws or {}).get("snow_off") else "on"

@api_router.post("/snow")
async def set_snow(body: HoldInput, user: dict = Depends(allow("air"))):
    """The snow of all designs in this project at once. How much snow a design has stays as it is."""
    r = await db.workspaces.update_one({"id": body.workspace_id, "user_id": user["id"]}, {"$set": {"snow_off": not body.on}})
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"snow": "on" if body.on else "off"}

async def _scene_values(scene: dict) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    cache: Dict[str, Dict[str, Any]] = {}
    owner = scene.get("user_id")

    async def add_key(sid, fk):
        if not (isinstance(sid, str) and isinstance(fk, str) and sid and fk):
            return
        if sid not in cache:
            src_doc = await find_owned("sources", owner, sid)
            cache[sid] = await resolve_source_values(src_doc) if src_doc else {}
        out[f"{sid}:{fk}"] = cache.get(sid, {}).get(fk, "")

    async def add_el(el):
        p = el.get("props", {})
        if el.get("type") in ("api_field", "image"):
            await add_key(p.get("sourceId"), p.get("fieldKey"))
        design = await design_of(el, owner)
        if design and SNOW_KEY not in out:
            out[SNOW_KEY] = await _snow(owner, design.get("workspace_id"))
        for key in design_keys(design) if design else ():
            await add_key(*key)
        tm = el.get("timing") or {}
        if tm.get("triggerSource") and tm.get("triggerField"):
            await add_key(tm["triggerSource"], tm["triggerField"])
        if isinstance(tm.get("during"), dict):
            await add_key(tm["during"].get("sourceId"), "programme")

    for el in scene.get("elements", []):
        await add_el(el)
    for pl in scene.get("flows", []):
        flow = await find_owned("flows", owner, pl.get("flow_id"))
        if not flow:
            continue
        for trig in flow.get("triggers") or []:
            if trig.get("type") == "data":
                await add_key(trig.get("sourceId"), trig.get("fieldKey"))
        if flow.get("during"):
            await add_key(flow["during"].get("sourceId"), "programme")
        for pid in flow_pancarte_ids(flow):
            pan = await find_owned("pancartes", owner, pid)
            if not pan:
                continue
            for el in pan.get("elements", []):
                await add_el(el)
    return out

@api_router.get("/public/scene/{token}/values.json")
async def public_values(token: str):
    """Raw source values keyed by sourceId:fieldKey for overlay polling (scene + pancarte elements)."""
    scene = await _get_public_scene(token)
    return JSONResponse(await _scene_values(scene))

@api_router.get("/public/overlay/{token}/values.json")
async def public_overlay_values(token: str):
    scene = await _get_public_overlay_scene(token)
    return JSONResponse(await _scene_values(scene))

@api_router.get("/public/now-playing/{token}/version")
async def public_now_playing_version(token: str):
    v, parts, *_ = await _scene_control(await _get_public_now_playing(token))
    return JSONResponse({"v": v, "parts": parts}, headers={"Cache-Control": "no-store, no-cache, must-revalidate"})

@api_router.get("/public/now-playing/{token}/values.json")
async def public_now_playing_values(token: str):
    return JSONResponse(await _scene_values(await _get_public_now_playing(token)))

@api_router.get("/public/scene/{token}/element/{element_id}.txt", response_class=PlainTextResponse)
async def public_element_txt(token: str, element_id: str):
    scene = await _get_public_scene(token)
    el = next((e for e in scene.get("elements", []) if e.get("id") == element_id), None)
    if not el:
        raise HTTPException(status_code=404, detail="Element not found")
    return PlainTextResponse(str(await resolve_element_value(el, scene.get("user_id"))))

@api_router.get("/public/scene/{token}/element/{element_id}.json")
async def public_element_json(token: str, element_id: str):
    scene = await _get_public_scene(token)
    el = next((e for e in scene.get("elements", []) if e.get("id") == element_id), None)
    if not el:
        raise HTTPException(status_code=404, detail="Element not found")
    p = el.get("props", {})
    return JSONResponse({"id": element_id, "name": p.get("name"), "type": el.get("type"),
                         "value": await resolve_element_value(el, scene.get("user_id"))})

# ---------------------------------------------------------------------------
# Forms (website form builder) + Submissions (messages)
# ---------------------------------------------------------------------------
@api_router.get("/forms")
async def list_forms(workspace_id: Optional[str] = None, user: dict = Depends(allow("messages"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    docs = await db.forms.find(q).sort("created_at", -1).to_list(500)
    for d in docs:
        d.pop("_id", None)
    return docs

@api_router.post("/forms")
async def create_form(body: FormInput, user: dict = Depends(allow("edit"))):
    now = datetime.now(timezone.utc).isoformat()
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": body.workspace_id,
        "name": body.name, "description": body.description, "fields": body.fields,
        "public_token": uuid.uuid4().hex,
        "created_at": now, "updated_at": now,
    }
    await db.forms.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/forms/{fid}")
async def get_form(fid: str, user: dict = Depends(allow("view"))):
    doc = await db.forms.find_one({"id": fid, "user_id": user["id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Form not found")
    return doc

@api_router.put("/forms/{fid}")
async def update_form(fid: str, body: FormInput, user: dict = Depends(allow("edit"))):
    existing = await db.forms.find_one({"id": fid, "user_id": user["id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Form not found")
    await db.forms.update_one({"id": fid}, {"$set": {
        "name": body.name, "description": body.description, "fields": body.fields,
        "updated_at": datetime.now(timezone.utc).isoformat()}})
    return await db.forms.find_one({"id": fid}, {"_id": 0})

@api_router.delete("/forms/{fid}")
async def delete_form(fid: str, user: dict = Depends(allow("edit"))):
    await db.forms.delete_one({"id": fid, "user_id": user["id"]})
    await db.submissions.delete_many({"form_id": fid, "user_id": user["id"]})
    return {"ok": True}

@api_router.get("/submissions")
async def list_submissions(workspace_id: Optional[str] = None, form_id: Optional[str] = None,
                           limit: Annotated[int, Query(ge=1, le=1000)] = 1000, user: dict = Depends(allow("messages"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    if form_id:
        q["form_id"] = form_id
    docs = await db.submissions.find(q).sort("created_at", -1).to_list(limit)
    for d in docs:
        d.pop("_id", None)
    return docs

@api_router.get("/submissions/unread-count")
async def unread_count(workspace_id: Optional[str] = None, user: dict = Depends(allow("messages"))):
    q = {"user_id": user["id"], "read": False}
    if workspace_id:
        q["workspace_id"] = workspace_id
    return {"count": await db.submissions.count_documents(q)}

@api_router.post("/submissions/{sid}/read")
async def mark_submission_read(sid: str, user: dict = Depends(allow("air"))):
    await db.submissions.update_one({"id": sid, "user_id": user["id"]}, {"$set": {"read": True}})
    return {"ok": True}

@api_router.put("/submissions/{sid}")
async def edit_submission(sid: str, body: Dict[str, Any] = Body(...), user: dict = Depends(allow("air"))):
    data = body.get("data")
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="data object required")
    res = await db.submissions.update_one({"id": sid, "user_id": user["id"]}, {"$set": {"data": data}})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Message not found")
    doc = await db.submissions.find_one({"id": sid}, {"_id": 0})
    return doc

@api_router.delete("/submissions/{sid}")
async def delete_submission(sid: str, user: dict = Depends(allow("air"))):
    await db.submissions.delete_one({"id": sid, "user_id": user["id"]})
    return {"ok": True}

def _submission_ticker_text(form: dict, data: dict, keys: list = None) -> str:
    fields_by_key = {f.get("key"): f for f in (form.get("fields") or [])}
    order = [k for k in keys if k in fields_by_key] if keys else [f.get("key") for f in (form.get("fields") or [])]
    parts = []
    for k in order:
        v = (data or {}).get(k)
        if v is None or v == "":
            continue
        if isinstance(v, list):
            if v and isinstance(v[0], dict):
                s = v[0]
                combo = " - ".join([x for x in [s.get("artist") or "", s.get("title") or s.get("trackName") or ""] if x])
                if combo:
                    parts.append(combo)
            continue
        if isinstance(v, (str, int, float)):
            sv = str(v).strip()
            if sv:
                parts.append(sv)
    return " \u00B7 ".join(parts)

@api_router.post("/submissions/{sid}/ticker")
async def toggle_submission_ticker(sid: str, body: Dict[str, Any], user: dict = Depends(allow("air"))):
    on = bool(body.get("on", True))
    await db.submissions.update_one({"id": sid, "user_id": user["id"]}, {"$set": {"ticker": on}})
    return {"ok": True, "ticker": on}

async def _ticker_items_for_form(form: dict, keys: list = None) -> list:
    if not form:
        return []
    subs = await db.submissions.find({"form_id": form["id"], "ticker": True}).sort("created_at", -1).to_list(50)
    items = []
    for s in subs:
        t = _submission_ticker_text(form, s.get("data") or {}, keys)
        if t:
            items.append(t)
    return items

def _parse_keys(fields: Optional[str]) -> Optional[list]:
    if not fields:
        return None
    ks = [k.strip() for k in fields.split(",") if k.strip()]
    return ks or None

@api_router.get("/forms/{fid}/ticker-items")
async def form_ticker_items(fid: str, fields: Optional[str] = None, user: dict = Depends(allow("view"))):
    form = await db.forms.find_one({"id": fid, "user_id": user["id"]})
    return {"items": await _ticker_items_for_form(form, _parse_keys(fields))}

async def _elements_in(scene: dict) -> list:
    """Every element that a public link can show, those of the overlays in its flows included."""
    owner = scene.get("user_id")
    elements = list(scene.get("elements") or [])
    for pl in scene.get("flows") or []:
        flow = await find_owned("flows", owner, pl.get("flow_id"))
        for pid in flow_pancarte_ids(flow):
            elements += (await find_owned("pancartes", owner, pid) or {}).get("elements") or []
    return elements

async def _public_ticker(scene: dict, form_id: str, requested: Optional[list]) -> dict:
    """Ticker items for a public link: only of forms that a ticker in this scene shows, and
    only the fields chosen there. Other answers (phone numbers, e-mail) stay private."""
    owner = scene.get("user_id")
    chosen = [(e.get("props") or {}).get("fields") or [] for e in await _elements_in(scene)
              if e.get("type") == "ticker" and (e.get("props") or {}).get("formId") == form_id]
    form = await find_owned("forms", owner, form_id) if chosen else None
    if not form:
        return {"items": []}
    if all(chosen):  # a ticker without chosen fields shows them all
        allowed = [k for fields in chosen for k in fields]
        requested = [k for k in requested if k in allowed] if requested else allowed
        if not requested:
            return {"items": []}
    return {"items": await _ticker_items_for_form(form, requested)}

@api_router.get("/public/scene/{token}/ticker/{form_id}")
async def public_ticker_items(token: str, form_id: str, fields: Optional[str] = None):
    return await _public_ticker(await _get_public_scene(token), form_id, _parse_keys(fields))

@api_router.get("/public/overlay/{token}/ticker/{form_id}")
async def public_overlay_ticker_items(token: str, form_id: str, fields: Optional[str] = None):
    return await _public_ticker(await _get_public_overlay_scene(token), form_id, _parse_keys(fields))

# ---- Message bubbles: approved messages as speech bubbles on screen ----
BUBBLES_KEPT = 20      # only the last approved ones take part
_PRIVATE_FIELD = re.compile(r"\b(tel|telefoon\w*|telephone\w*|phone\w*|gsm\w*|mobiel\w*|mobile\w*|e ?mail\w*|mail\w*|adres\w*|address\w*"
                            r"|straat\w*|street\w*|postcode\w*|geboorte\w*|birth\w*|rijksregister\w*|iban|rekening\w*)\b", re.I)
_EMAIL_IN_TEXT = re.compile(r"[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+")
_PHONE_IN_TEXT = re.compile(r"(?<![\d/.-])(?:(?:\+|0)[\d\s./()-]{7,}\d|3[1-3]\d{8,9}(?!\d))")

def _bubble_fields(form: Optional[dict]) -> list:
    """The fields that may come on screen: nothing to contact a visitor with, whatever an element asks for."""
    def private(f):
        words = re.sub(r"[^\w]+|_", " ", f"{f.get('key')} {f.get('label')}")
        return f.get("type") in ("tel", "email", "checkbox") or _PRIVATE_FIELD.search(words)
    return [f for f in (form or {}).get("fields") or [] if f.get("key") and not private(f)]

def _for_screen(text: str) -> str:
    """People also type their number or address in the message itself."""
    text = _EMAIL_IN_TEXT.sub("\u2022\u2022\u2022", text)
    return _PHONE_IN_TEXT.sub(lambda m: "\u2022\u2022\u2022" if sum(c.isdigit() for c in m[0]) >= 9 else m[0], text)

async def _bubble_items(form: Optional[dict], name_key: Any, text_key: Any) -> list:
    """The approved messages, oldest approval first: [{id, at, name, text}]."""
    allowed = {f["key"] for f in _bubble_fields(form)}
    if not isinstance(text_key, str) or text_key not in allowed:
        return []
    subs = await db.submissions.find({"form_id": form["id"], "user_id": form["user_id"], "bubble_at": {"$gt": 0}}) \
        .sort("bubble_at", -1).to_list(BUBBLES_KEPT)
    out = []
    for s in reversed(subs):
        def value(key):
            return _for_screen(_submission_ticker_text(form, s.get("data") or {}, [key]))
        text = value(text_key)
        if text:
            out.append({"id": s["id"], "at": s["bubble_at"], "text": text,
                        "name": value(name_key) if isinstance(name_key, str) and name_key in allowed else ""})
    return out

def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)

@api_router.post("/submissions/{sid}/bubble")
async def approve_submission_bubble(sid: str, body: Dict[str, Any], user: dict = Depends(allow("air"))):
    """Approve a message for the bubbles. Doing it again shows it again."""
    at = _now_ms() if body.get("on", True) else None
    res = await db.submissions.update_one({"id": sid, "user_id": user["id"]}, {"$set": {"bubble_at": at}})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Message not found")
    return {"ok": True, "bubble_at": at}

@api_router.get("/forms/{fid}/bubbles")
async def form_bubbles(fid: str, name: str = "", text: str = "", user: dict = Depends(allow("view"))):
    form = await find_owned("forms", user["id"], fid)
    if not form:
        raise HTTPException(status_code=404, detail="Form not found")
    return {"items": await _bubble_items(form, name, text), "now": _now_ms(),
            "fields": [{k: f.get(k) for k in ("key", "label", "type")} for f in _bubble_fields(form)]}

async def _public_bubbles(scene: dict, element_id: str) -> JSONResponse:
    """The bubbles of one element. The element says which form and fields, never the visitor of the link."""
    owner = scene.get("user_id")
    el = next((e for e in await _elements_in(scene) if e.get("type") == "messages" and e.get("id") == element_id), None)
    if not el:
        raise HTTPException(status_code=404, detail="Element not found")
    p = el.get("props") or {}
    form = await find_owned("forms", owner, p.get("formId"))
    hold = await _auto_hold(owner, scene.get("workspace_id"))
    return JSONResponse({"items": await _bubble_items(form, p.get("nameField"), p.get("textField")) if form else [],
                         "now": _now_ms(), "hold": hold["held"] or hold["talking"] or hold["cutting"]},
                        headers={"Cache-Control": "no-store"})

@api_router.get("/public/scene/{token}/messages/{element_id}")
async def public_scene_bubbles(token: str, element_id: str):
    return await _public_bubbles(await _get_public_scene(token), element_id)

@api_router.get("/public/overlay/{token}/messages/{element_id}")
async def public_overlay_bubbles(token: str, element_id: str):
    return await _public_bubbles(await _get_public_overlay_scene(token), element_id)

# ---- Public form endpoints (consumed by external websites, permissive CORS) ----
HONEYPOT_FIELD = "_gotcha"
RATE_LIMIT_MAX = 8            # max submissions ...
RATE_LIMIT_WINDOW = 60       # ... per this many seconds, per IP + form
MAX_FORM_KEYS = 100
MAX_FORM_TEXT = 5000
_SONG_KEYS = {"id", "title", "artist", "album", "artwork", "preview", "name", "trackId", "trackName", "artistName",
              "collectionName", "artworkUrl", "artworkUrl60", "artworkUrl100", "previewUrl"}
_SONG_URLS = {"artwork", "preview", "artworkUrl", "artworkUrl60", "artworkUrl100", "previewUrl"}

def _clean_text(v: Any) -> Any:
    if v is None or isinstance(v, (bool, int, float)):
        return v
    if isinstance(v, str) and len(v) <= MAX_FORM_TEXT:
        return v
    raise HTTPException(status_code=422, detail="A field has an invalid or too long value")

def _clean_song(song: Any) -> Any:
    if not isinstance(song, dict):
        return _clean_text(song)
    out = {k: _clean_text(v) for k, v in song.items() if k in _SONG_KEYS}
    return {k: v for k, v in out.items() if k not in _SONG_URLS or re.match(r"https?://", str(v or ""))}

def _clean_value(v: Any, song: bool) -> Any:
    """Visitors can send any JSON; keep plain values and lists of plain values or songs."""
    if isinstance(v, list):
        return [_clean_song(x) if song else _clean_text(x) for x in v[:50]]
    return _clean_text(v)

@api_router.get("/public/form/{token}")
async def public_get_form(token: str):
    form = await db.forms.find_one({"public_token": token}, {"_id": 0})
    if not form:
        raise HTTPException(status_code=404, detail="Form not found")
    base = os.environ.get("FRONTEND_URL", "")
    def field_out(f):
        o = {
            "key": f.get("key"), "label": f.get("label", ""), "type": f.get("type", "text"),
            "required": bool(f.get("required", False)), "options": f.get("options", []),
        }
        if f.get("type") == "song_pick":
            o["max"] = int(f.get("max", 1) or 1)
            o["mode"] = f.get("mode", "single")
            o["search_url"] = f"{base}/api/public/itunes/search"
            o["result_fields"] = ["id", "title", "artist", "artwork", "preview"]
        return o
    return {
        "id": form["id"], "name": form.get("name", ""), "description": form.get("description", ""),
        "fields": [field_out(f) for f in form.get("fields", [])],
        "submit_url": f"{base}/api/public/form/{token}/submit",
        "song_search_url": f"{base}/api/public/itunes/search",
        "honeypot_field": HONEYPOT_FIELD,
    }

@api_router.get("/public/itunes/search")
async def public_itunes_search(request: Request, term: str = "", limit: int = 12):
    """Live song search proxy (iTunes). Returns cover + 30s preview per track. Open CORS."""
    term = (term or "").strip()[:200]
    if not term:
        return JSONResponse([])
    await rate_limit(f"itunes:{client_ip(request)}", 120, 60, "Too many searches, please try again later")
    limit = max(1, min(int(limit or 12), 25))
    url = "https://itunes.apple.com/search"
    params = {"term": term, "media": "music", "entity": "song", "limit": limit}
    try:
        r = await asyncio.to_thread(requests.get, url, params=params, timeout=10)
        results = r.json().get("results", [])
    except Exception:
        return JSONResponse([])
    out = []
    for t in results:
        art = t.get("artworkUrl100") or t.get("artworkUrl60") or ""
        out.append({
            "id": str(t.get("trackId") or t.get("collectionId") or ""),
            "title": t.get("trackName", ""),
            "artist": t.get("artistName", ""),
            "album": t.get("collectionName", ""),
            "artwork": art.replace("100x100bb", "200x200bb") if art else "",
            "preview": t.get("previewUrl", ""),
        })
    return JSONResponse(out)

@api_router.post("/public/form/{token}/submit")
async def public_submit_form(token: str, payload: Dict[str, Any], request: Request):
    form = await db.forms.find_one({"public_token": token})
    if not form:
        raise HTTPException(status_code=404, detail="Form not found")
    data = payload.get("data") if isinstance(payload, dict) and isinstance(payload.get("data"), dict) else payload
    if not isinstance(data, dict):
        raise HTTPException(status_code=422, detail="Invalid payload")
    # Honeypot: real users leave the hidden field empty; bots fill it.
    # Pretend success (so bots don't retry) but store nothing.
    if data.get(HONEYPOT_FIELD):
        return {"ok": True, "id": None}
    # Simple rate limit per IP + form.
    await rate_limit(f"form:{client_ip(request)}:{token}", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW,
                     "Too many submissions, please try again later")
    await rate_limit(f"form-all:{token}", 300, RATE_LIMIT_WINDOW, "This form is very busy, please try again in a minute")
    # Drop internal/honeypot keys (real field keys never start with "_").
    data = {k: v for k, v in data.items() if not k.startswith(("_", "$")) and len(k) <= 200}
    if len(data) > MAX_FORM_KEYS:
        raise HTTPException(status_code=422, detail="Too many fields")
    for f in form.get("fields", []):
        key = f.get("key")
        # Normalize song_pick values so stored data is always a clean array (be tolerant
        # of integrators who send a JSON string or a single object), then cap to max.
        if f.get("type") == "song_pick":
            v = data.get(key)
            if isinstance(v, str) and v.strip().startswith(("[", "{")):
                try:
                    v = json.loads(v)
                except Exception:
                    pass
            if isinstance(v, dict):
                v = [v]
            if isinstance(v, list):
                data[key] = v[:int(f.get("max", 1) or 1)]
        if f.get("required"):
            v = data.get(key)
            if v is None or v == "" or v == []:
                raise HTTPException(status_code=422, detail=f"Missing required field: {f.get('label') or key}")
    songs = {f.get("key") for f in form.get("fields", []) if f.get("type") == "song_pick"}
    data = {k: _clean_value(v, k in songs) for k, v in data.items()}
    sub = {
        "id": str(uuid.uuid4()), "form_id": form["id"], "user_id": form["user_id"],
        "workspace_id": form.get("workspace_id"), "data": data, "read": False,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.submissions.insert_one(sub)
    return {"ok": True, "id": sub["id"]}

# ---------------------------------------------------------------------------
# Studio: the program for the studio computer that mixes and broadcasts without vMix
# ---------------------------------------------------------------------------
STUDIO_DIR = ROOT_DIR / "studio"
# The installer that the workflow "Studio on Windows" builds, tests and publishes from main.
STUDIO_INSTALLER = "https://github.com/yannickgijbelsdev/Clara_Frames_Release/releases/latest/download/Clara-Frames-Studio-Setup.exe"

def _studio_version() -> str:
    return re.search(r'__version__ = "([^"]+)"', (STUDIO_DIR / "clara_studio" / "__init__.py").read_text("utf-8"))[1]

@api_router.get("/studio/version")
async def studio_version(user: dict = Depends(allow("studio"))):
    return {"version": _studio_version()}

@api_router.get("/studio/download")
async def studio_download(user: dict = Depends(allow("studio"))):
    return RedirectResponse(STUDIO_INSTALLER, status_code=302)

# Clara Studio, the radio automation: another program, with an installer of its own.
CLARA_STUDIO_INSTALLER = "https://github.com/yannickgijbelsdev/Clara_Frames_Release/releases/download/clara-studio/Clara-Studio-Setup.exe"

@api_router.get("/clara-studio/version")
async def clara_studio_version(user: dict = Depends(allow("studio"))):
    return {"version": re.search(r'__version__ = "([^"]+)"', (ROOT_DIR / "playout" / "clara_playout" / "__init__.py").read_text("utf-8"))[1]}

@api_router.get("/clara-studio/download")
async def clara_studio_download(user: dict = Depends(allow("studio"))):
    return RedirectResponse(CLARA_STUDIO_INSTALLER, status_code=302)

# ---- Who may open the settings, commercials and news of Clara Studio, and Clara Studio from another computer ----
# The program asks this server who somebody is. It then checks itself what they may do, also for commands from here.
CLARA_RIGHTS = ("settings", "commercials", "news")
CLARA_KEY, CLARA_PROGRAM = "cfcs_", "cfcp_"
CLARA_SESSION = timedelta(hours=16)

class ClaraRights(BaseModel):
    rights: List[Literal["settings", "commercials", "news"]] = Field(max_length=3)

class ClaraProgram(BaseModel):
    name: str = Field(min_length=1, max_length=60)

class ClaraAnswer(BaseModel):
    id: str = Field(max_length=40)
    ok: bool
    result: Any = None
    error: Optional[str] = Field(None, max_length=2000)

class ClaraTell(BaseModel):
    name: str = Field(default="", max_length=60)
    version: str = Field(default="", max_length=20)
    now: float = 0
    parts: dict[Literal["state", "ads", "news", "settings"], Annotated[str, Field(max_length=clara_remote.MAX_STATE)]] = {}
    answers: List[ClaraAnswer] = Field([], max_length=200)
    knows: bool = False
    wait: float = Field(default=0, ge=0, le=30)

class NewSync(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    hash: str = Field(pattern=r"^[0-9a-f]{64}$")

class ClaraOrder(BaseModel):
    cmd: str = Field(min_length=1, max_length=40)
    args: dict = {}

def clara_who(user: dict) -> dict:
    """What the program has to know of somebody. Admins, and people with an account of their own, may do everything."""
    every = may(user, "manage")
    return {"id": user["id"], "name": user.get("name") or user["email"], "email": user["email"], "account": user["account_id"], "staff": user["role"] == "admin",
            "admin": every, "rights": list(CLARA_RIGHTS) if every else [r for r in CLARA_RIGHTS if r in (user.get("clara") or [])]}

async def _clara_user(user: dict) -> dict:
    doc = await db.users.find_one({"_id": ObjectId(user["id"])}, {"clara": 1})
    return {**user, "clara": (doc or {}).get("clara")}

@api_router.post("/clara-studio/session")
async def clara_session(user: dict = Depends(get_current_user)):
    """Somebody who is signed in here also signs in to the program, with a key that is only for that."""
    key, now = CLARA_KEY + secrets.token_urlsafe(32), datetime.now(timezone.utc)
    await db.clara_keys.delete_many({"expires_at": {"$lt": now}})
    await db.clara_keys.insert_one({"hash": sha256_hex(key), "user_id": user["id"], "via": user["via"], "nx": user.get("nx"), "tv": await _token_version(user["id"]), "expires_at": now + CLARA_SESSION})
    return {"key": key, "who": clara_who(await _clara_user(user))}

async def get_clara_user(request: Request) -> dict:
    key = request.headers.get("Authorization", "").removeprefix("Bearer ")
    doc = await db.clara_keys.find_one({"hash": sha256_hex(key), "expires_at": {"$gt": datetime.now(timezone.utc)}}) if key.startswith(CLARA_KEY) else None
    user = doc and await db.users.find_one({"_id": ObjectId(doc["user_id"])})
    if not user or user.get("disabled") or doc["tv"] != user.get("token_version", 0):
        raise HTTPException(status_code=401, detail="Sign in again")
    await noxdock.check_session(everything, user, doc["via"], doc.get("nx"))
    out = await get_current_user({**account_out(user), **({"security_actions": []} if doc["via"] == noxdock.VIA else {})})
    return {**out, "clara": user.get("clara")}

@api_router.get("/clara-studio/me")
async def clara_me(user: dict = Depends(get_clara_user)):
    return clara_who(user)

@api_router.post("/clara-studio/sign-out")
async def clara_sign_out(request: Request, user: dict = Depends(get_clara_user)):
    await db.clara_keys.delete_one({"hash": sha256_hex(request.headers["Authorization"].removeprefix("Bearer "))})
    return {"ok": True}

def _clara_admin(user: dict) -> dict:
    if not may(user, "manage"):
        raise HTTPException(status_code=403, detail="Only an administrator may do this")
    return user

@api_router.get("/clara-studio/accounts")
async def clara_accounts(user: dict = Depends(get_clara_user)):
    """Everybody who works for this account, and what they may open."""
    _clara_admin(user)
    docs = await db.users.find({"$or": [{"account_id": user["id"]}, {"_id": ObjectId(user["id"])}, *([{"role": "admin"}] if user["role"] == "admin" else [])]}).to_list(500)
    return sorted([{k: w[k] for k in ("id", "name", "email", "admin", "rights")} for w in (clara_who({**account_out(d), "clara": d.get("clara")}) for d in docs)],
                  key=lambda w: (not w["admin"], w["name"].lower()))

@api_router.put("/clara-studio/accounts/{user_id}")
async def set_clara_account(user_id: str, body: ClaraRights, user: dict = Depends(get_clara_user)):
    _clara_admin(user)
    done = await db.users.update_one({"_id": user_oid(user_id), "account_id": user["id"], "role": {"$in": list(MEMBER_RIGHTS)}},
                                     {"$set": {"clara": [r for r in CLARA_RIGHTS if r in body.rights]}})
    if not done.matched_count:
        raise HTTPException(status_code=404, detail="This account cannot be changed here")
    return {"ok": True}

@api_router.post("/clara-studio/programs")
async def add_clara_program(body: ClaraProgram, user: dict = Depends(get_clara_user)):
    """The program gets a key of its own, so the people of this account can use it from another computer."""
    _clara_admin(user)
    if await db.clara_programs.count_documents({"user_id": user["account_id"]}) >= 50:
        raise HTTPException(status_code=400, detail="Too many programs are connected with this account")
    key, id = CLARA_PROGRAM + secrets.token_urlsafe(32), str(uuid.uuid4())
    await db.clara_programs.insert_one({"id": id, "user_id": user["account_id"], "name": body.name, "hash": sha256_hex(key), "created_at": datetime.now(timezone.utc).isoformat()})
    return {"id": id, "key": key}

async def get_clara_program(request: Request) -> dict:
    key = request.headers.get("Authorization", "").removeprefix("Bearer ")
    doc = await db.clara_programs.find_one({"hash": sha256_hex(key)}) if key.startswith(CLARA_PROGRAM) else None
    owner = doc and await db.users.find_one({"_id": ObjectId(doc["user_id"])})
    if not owner or owner.get("disabled"):
        raise HTTPException(status_code=401, detail="This program is no longer connected with an account")
    return doc

@api_router.post("/clara-studio/remote")
async def clara_program_turn(body: ClaraTell, program: dict = Depends(get_clara_program)):
    """The program tells what it does and hears what people on other computers want."""
    if body.name and body.name != program["name"]:
        await db.clara_programs.update_one({"id": program["id"]}, {"$set": {"name": body.name}})
    desk = clara_remote.desk(program["id"])
    desk.tell(body.version, body.now, body.parts, [a.model_dump() for a in body.answers])
    return await desk.orders(body.knows, body.wait)

@api_router.delete("/clara-studio/remote")
async def remove_clara_program(program: dict = Depends(get_clara_program)):
    await db.clara_programs.delete_one({"id": program["id"]})
    clara_remote.DESKS.pop(program["id"], None)
    return {"ok": True}

# ---- What is seen while something sounds in Clara Studio: an asset from here, on every scene that wants it ----
CLARA_SEEN = {}         # which Clara Studio -> its cues. Like the desks only in memory: it tells them again every few seconds

class ClaraCue(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    asset: str = Field(max_length=64)
    starts: float = Field(ge=-86400, le=120)        # seconds from now, so no clocks have to be compared
    ends: float = Field(ge=-86400, le=86400)
    loop: bool = False
    under: bool = False     # the elements of the scene stay on top of it

class ClaraCues(BaseModel):
    cues: List[ClaraCue] = Field(max_length=20)

async def get_clara_place(request: Request) -> dict:
    """A Clara Studio itself: a program with its own key, or one that runs on this server. Which account, and which customer when it has one."""
    if found := clara_browser.by_key(request.headers.get("Authorization", "").removeprefix("Bearer ")):
        doc = await everything.clara_browser.find_one({"id": found.id})
        if not doc:
            raise HTTPException(status_code=401, detail="Unknown Clara Studio")
        return {"id": doc["id"], "user_id": doc["user_id"], "customer": doc.get("customer_id"), "only": bool(doc.get("customer_id"))}
    program = await get_clara_program(request)
    return {"id": program["id"], "user_id": program["user_id"], "customer": None, "only": False}

async def _clara_assets(owner: str, projects: Optional[dict] = None, **more) -> list:
    """projects: of a customer, when only those may be seen."""
    names = {w["id"]: w.get("name", "") for w in await db.workspaces.find({"user_id": owner}, {"_id": 0, "id": 1, "name": 1, "customer_id": 1}).to_list(1000) if projects is None or w["id"] in projects}
    docs = await db.overlays.find({"user_id": owner, **more, **({"workspace_id": {"$in": list(names)}} if projects is not None else {})}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return [{**{k: d.get(k) for k in ("id", "name", "kind", "url")}, "project": names.get(d.get("workspace_id"), "")} for d in docs]

async def _place_assets(place: dict, **more) -> list:
    projects = {w["id"] async for w in everything.workspaces.find({"user_id": place["user_id"], "customer_id": place["customer"]}, {"id": 1})} if place["only"] else None
    return await _clara_assets(place["user_id"], projects, **more)

@api_router.get("/clara-studio/assets")
async def clara_assets(request: Request, id: str = Query("", max_length=64)):
    """The assets that can belong to a sound, for somebody who signed in to the program or for the program itself."""
    more = {"id": id} if id else {}
    if request.headers.get("Authorization", "").startswith(f"Bearer {CLARA_KEY}"):
        user = await get_clara_user(request)
        if not may(user, "view"):
            raise HTTPException(status_code=403, detail="Your account may not see the assets")
        return await _clara_assets(user["account_id"], **more)
    return await _place_assets(await get_clara_place(request), **more)

@api_router.post("/clara-studio/overlays")
async def clara_overlays(body: ClaraCues, place: dict = Depends(get_clara_place)):
    """What is seen now or very soon. The whole list every time."""
    now = _now_ms()
    assets = {a["id"]: a for a in await _place_assets(place, **{"id": {"$in": [c.asset for c in body.cues]}})} if body.cues else {}
    docs = {d["id"]: d for d in await everything.overlays.find({"user_id": place["user_id"], "id": {"$in": list(assets)}}, {"id": 1, "workspace_id": 1, "empty": 1}).to_list(20)} if assets else {}
    homes = {id: await _customer_of(place["user_id"], d.get("workspace_id")) for id, d in docs.items()}
    before = {c["id"]: c for c in CLARA_SEEN.get(place["id"], {"cues": []})["cues"]}
    cues = []
    for c in body.cues:
        if not (a := assets.get(c.asset)):
            continue
        at, old = now + round(c.starts * 1000), before.get(c.id)
        if old and abs(old["at"] - at) < 250:       # only the internet was a bit slower
            at = old["at"]
        cues.append({"id": c.id, "kind": a["kind"], "url": a["url"], "at": at, "until": now + round(c.ends * 1000), "loop": c.loop, "under": c.under, "customer": homes.get(c.asset), **({"empty": True} if docs.get(c.asset, {}).get("empty") else {})})
    CLARA_SEEN[place["id"]] = {"user_id": place["user_id"], "cues": cues}
    if not cues:
        del CLARA_SEEN[place["id"]]
    return {"ok": True}

async def _clara_seen(scene: dict) -> list:
    """For one scene. A customer never sees what belongs to another one."""
    now = _now_ms()
    found = [c for s in list(CLARA_SEEN.values()) if s["user_id"] == scene.get("user_id") for c in s["cues"] if c["until"] > now]
    if not found:
        return []
    customer = await _customer_of(scene.get("user_id"), scene.get("workspace_id"))
    return [{k: v for k, v in c.items() if k != "customer"} for c in found if c["customer"] == customer]

@api_router.get("/clara-studio/programs")
async def list_clara_programs(user: dict = Depends(allow("studio"))):
    docs = await db.clara_programs.find({"user_id": user["id"]}).sort("name", 1).to_list(100)
    return [{"id": d["id"], "name": d["name"], "here": clara_remote.desk(d["id"]).here} for d in docs]

async def _clara_desk(id: str, user: dict) -> clara_remote.Desk:
    if not await db.clara_programs.find_one({"id": id, "user_id": user["id"]}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="This Clara Studio is no longer connected")
    return clara_remote.desk(id)

_AWAY = HTTPException(status_code=409, detail="Clara Studio is not running there, or it has no internet")

async def _clara_person(user: dict) -> dict:
    return clara_who(await _clara_user({**user, "id": user["self_id"]}))

# The same Clara Studio on a second computer, to monitor and to record: see watch.py of the program. It asks this with the key of
# the person who signed in there. The key for the sync itself goes from program to program, locked for the one that asked.
@api_router.get("/clara-studio/computers")
async def clara_computers(user: dict = Depends(get_clara_user)):
    docs = await db.clara_programs.find({"user_id": user["account_id"]}).sort("name", 1).to_list(100)
    return [{"id": d["id"], "name": d["name"], "here": clara_remote.desk(d["id"]).here} for d in docs]

class ClaraWatch(BaseModel):
    lock: str = Field(pattern=r"^[A-Za-z0-9+/=]{44}$")

@api_router.post("/clara-studio/computers/{program_id}/watch")
async def watch_clara(program_id: str, body: ClaraWatch, user: dict = Depends(get_clara_user)):
    desk = await _clara_desk(program_id, {"id": user["account_id"]})
    try:
        return await desk.order(clara_who(user), "let_watch", {"lock": body.lock})
    except clara_remote.Away:
        raise _AWAY

@api_router.post("/clara-studio/computers/key")
async def add_watch_key(body: NewSync, user: dict = Depends(get_clara_user)):
    _clara_admin(user)
    return await add_sync(body, {"self_id": user["id"]})

@api_router.delete("/clara-studio/computers/key/{sync_id}")
async def remove_watch_key(sync_id: str, user: dict = Depends(get_clara_user)):
    _clara_admin(user)
    return await remove_sync(sync_id, {"self_id": user["id"]})

@api_router.get("/clara-studio/programs/{program_id}")
async def look_at_clara(program_id: str, have: int = 0, wait: float = Query(0, ge=0, le=30), user: dict = Depends(allow("studio"))):
    desk, who = await _clara_desk(program_id, user), await _clara_person(user)
    try:
        found = await desk.look(have, wait)
    except clara_remote.Away:
        raise _AWAY
    if "parts" in found:
        found = {**found, "parts": {k: v for k, v in found["parts"].items() if k == "state" or {"ads": "commercials"}.get(k, k) in who["rights"]}}
    return {**found, "me": who}

@api_router.post("/clara-studio/programs/{program_id}")
async def order_clara(program_id: str, body: ClaraOrder, user: dict = Depends(allow("studio"))):
    desk, who = await _clara_desk(program_id, user), await _clara_person(user)
    if body.cmd == "assets":        # here it is known which projects this person may see
        return {"ok": True, "result": await _clara_assets(user["id"])}
    try:
        return await desk.order(who, body.cmd, body.args)
    except clara_remote.Away:
        raise _AWAY

# ---- Clara Studio at two places, see clara_sync.py ----
# The key is made in the browser and stays with the two programs: this server only gets a part that lets them in.
# The music is encrypted with the rest of the key before it goes to the storage.
MAX_SYNCS = 10
SYNC_ROOM = int(os.environ.get("CLARA_SYNC_GB", "1000")) * 2**30    # for one key
SYNC_FILE = 5 * 2**30                                               # the storage takes no larger file in one go
SyncName = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]

class SyncLetter(BaseModel):
    to: str = Field(max_length=40)
    data: str = Field(max_length=clara_sync.MAX_MAIL)

class SyncTurn(BaseModel):
    place: str = Field(min_length=1, max_length=40)
    name: str = Field(default="", max_length=60)
    version: str = Field(default="", max_length=20)
    first: bool = False
    ready: bool = False
    leads: bool = False
    take: bool = False
    watch: bool = False     # only monitors and records
    sending: List[Annotated[str, Field(max_length=64)]] = Field([], max_length=20)
    docs: dict[Annotated[str, Field(max_length=20)], str] = Field({}, max_length=clara_sync.MAX_DOCS)
    mail: List[SyncLetter] = Field([], max_length=clara_sync.MAX_LETTERS)
    have: int = 0
    boot: str = Field(default="", max_length=40)
    leader: str = Field(default="", max_length=40)
    wait: float = Field(default=0, ge=0, le=30)

class SyncFiles(BaseModel):
    names: List[SyncName] = Field(max_length=200000)

class SyncFile(BaseModel):
    name: SyncName
    size: int = Field(default=0, ge=0, le=SYNC_FILE)

def _sync_view(doc: dict) -> dict:
    room = clara_sync.ROOMS.of(doc["id"])
    return {"id": doc["id"], "name": doc["name"], "created_at": doc["created_at"], "places": [p.name for p in room.places.values() if p.here]}

@api_router.get("/clara-studio/syncs")
async def list_syncs(user: dict = Depends(allow("studio"))):
    return [_sync_view(d) for d in await db.clara_sync.find({"user_id": user["self_id"]}).sort("created_at", 1).to_list(100)]

@api_router.post("/clara-studio/syncs")
async def add_sync(body: NewSync, user: dict = Depends(allow("studio"))):
    mine = {"user_id": user["self_id"]}
    if await db.clara_sync.count_documents(mine) >= MAX_SYNCS:
        raise HTTPException(status_code=400, detail="Remove an old key first")
    doc = {"id": str(uuid.uuid4()), **mine, "name": body.name.strip(), "hash": body.hash, "tv": await _token_version(user["self_id"]),
           "created_at": datetime.now(timezone.utc).isoformat()}
    await db.clara_sync.insert_one(doc)
    return _sync_view(doc)

@api_router.delete("/clara-studio/syncs/{sync_id}")
async def remove_sync(sync_id: str, user: dict = Depends(allow("studio"))):
    """The locations stop working together. Each keeps the music on its own computer, the copies here go."""
    doc = await db.clara_sync.find_one({"id": sync_id, "user_id": user["self_id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="This key no longer exists")
    await _end_sync(doc)
    return {"ok": True}

_ending = set()     # Python forgets a task that nobody holds

async def _end_sync(doc: dict):
    await db.clara_sync.delete_one({"id": doc["id"]})
    clara_sync.ROOMS.close(doc["id"])
    task = asyncio.create_task(_drop_sync_files(doc["id"], {}))
    _ending.add(task)
    task.add_done_callback(_ending.discard)

async def _drop_sync_files(group: str, which: dict):
    """A file whose removal fails keeps its line, so it is tried again."""
    async for f in db.clara_sync_files.find({"group": group, **which}):
        try:
            await asyncio.to_thread(get_s3().delete_object, Bucket=S3_BUCKET, Key=_sync_key(group, f["name"]))
            await db.clara_sync_files.delete_one({"_id": f["_id"]})
        except Exception as e:  # noqa: BLE001
            logger.error(f"A synced file stays in the storage: {e}")

def _sync_key(group: str, name: str) -> str:
    return f"clara-sync/{group}/{name}"

async def get_sync(request: Request) -> str:
    key = request.headers.get("Authorization", "").removeprefix("Bearer ")
    doc = await db.clara_sync.find_one({"hash": sha256_hex(key)}) if key else None
    user = doc and await db.users.find_one({"_id": ObjectId(doc["user_id"])})
    if not user or user.get("disabled") or doc["tv"] != user.get("token_version", 0):
        raise HTTPException(status_code=401, detail="This key is no longer valid. Make a new one in Clara Frames")
    return doc["id"]

@api_router.post("/clara-sync/turn")
async def sync_turn(body: SyncTurn, group: str = Depends(get_sync)):
    """What a location tells and what it hears from the others. The answer waits until there is something new."""
    room = clara_sync.ROOMS.of(group)
    try:
        room.tell(body.place, body.name, body.version, body.first, body.ready, body.leads, body.take, body.sending, body.docs,
                  [m.model_dump() for m in body.mail], body.watch)
    except clara_sync.Refused as e:
        raise HTTPException(status_code=409, detail=str(e))
    return await room.wait(body.place, body.have, body.boot, body.leader, body.wait)

@api_router.post("/clara-sync/leave")
async def sync_leave(body: SyncTurn, group: str = Depends(get_sync)):
    clara_sync.ROOMS.of(group).leave(body.place)
    return {"ok": True}

@api_router.post("/clara-sync/files/have")
async def sync_have(body: SyncFiles, group: str = Depends(get_sync)):
    """Which of these are in the storage."""
    found = await db.clara_sync_files.find({"group": group, "done": True}, {"_id": 0, "name": 1}).to_list(None)
    return {"have": sorted({f["name"] for f in found} & set(body.names))}

@api_router.post("/clara-sync/files/put")
async def sync_put(body: SyncFile, group: str = Depends(get_sync)):
    mine = {"group": group, "name": body.name}
    used = sum(f["size"] for f in await db.clara_sync_files.find({"group": group}, {"size": 1, "name": 1}).to_list(None) if f["name"] != body.name)
    if used + body.size > SYNC_ROOM:
        raise HTTPException(status_code=413, detail="The storage for this key is full")
    await db.clara_sync_files.update_one(mine, {"$set": {**mine, "size": body.size, "done": False, "at": datetime.now(timezone.utc)}}, upsert=True)
    url = await asyncio.to_thread(get_s3().generate_presigned_url, "put_object", ExpiresIn=6 * 3600,
                                  Params={"Bucket": S3_BUCKET, "Key": _sync_key(group, body.name), "ContentLength": body.size})
    return {"url": url}

@api_router.post("/clara-sync/files/done")
async def sync_done(body: SyncFile, group: str = Depends(get_sync)):
    mine = {"group": group, "name": body.name}
    known = await db.clara_sync_files.find_one(mine)
    try:
        head = known and await asyncio.to_thread(get_s3().head_object, Bucket=S3_BUCKET, Key=_sync_key(group, body.name))
    except Exception:  # noqa: BLE001 - it did not arrive
        head = None
    if not head or head["ContentLength"] != known["size"]:
        raise HTTPException(status_code=409, detail="The file did not arrive completely")
    await db.clara_sync_files.update_one(mine, {"$set": {"done": True}})
    return {"ok": True}

@api_router.post("/clara-sync/files/get")
async def sync_get(body: SyncFile, group: str = Depends(get_sync)):
    if not await db.clara_sync_files.find_one({"group": group, "name": body.name, "done": True}):
        raise HTTPException(status_code=404, detail="This file is not in the storage yet")
    url = await asyncio.to_thread(get_s3().generate_presigned_url, "get_object", ExpiresIn=6 * 3600,
                                  Params={"Bucket": S3_BUCKET, "Key": _sync_key(group, body.name)})
    return {"url": url}

@api_router.post("/clara-sync/files/tidy")
async def sync_tidy(body: SyncFiles, group: str = Depends(get_sync)):
    """Everything that is in use. What was not in use for days goes out of the storage: it is still at the locations that want it."""
    if not body.names:
        return {"gone": 0}
    keep, now = set(body.names), datetime.now(timezone.utc)
    rows = await db.clara_sync_files.find({"group": group}, {"_id": 0, "name": 1, "unused": 1}).to_list(None)
    back = [r["name"] for r in rows if r["name"] in keep and r.get("unused")]
    fresh = [r["name"] for r in rows if r["name"] not in keep and not r.get("unused")]
    if back:
        await db.clara_sync_files.update_many({"group": group, "name": {"$in": back}}, {"$unset": {"unused": 1}})
    if fresh:
        await db.clara_sync_files.update_many({"group": group, "name": {"$in": fresh}}, {"$set": {"unused": now}})
    old = [r["name"] for r in rows if r["name"] not in keep and r.get("unused") and r["unused"].replace(tzinfo=timezone.utc) < now - timedelta(days=7)]
    if old:
        await _drop_sync_files(group, {"name": {"$in": old}})
    return {"gone": len(old)}

# ---- Clara Studio with only a browser, see clara_browser.py ----
# One for each account, and one for each customer of it: somebody who works for a customer never gets the one of the account.
CLARA_ROOM = int(os.environ.get("CLARA_BROWSER_GB", "200")) * 2**30     # music of one account
CLARA_PIECE = 8 * 2**20
CLARA_LOOK = 60         # seconds between two times that an open page has to show again who it is

async def _my_clara(user: dict) -> Optional[dict]:
    return await everything.clara_browser.find_one({"user_id": user["id"], "customer_id": scope.here().customer})

def _clara_running(doc: Optional[dict]) -> clara_browser.Studio:
    running = doc and clara_browser.STUDIOS.get(doc["id"])
    if not running or running.state != "running":
        raise HTTPException(status_code=409, detail="Clara Studio is not ready yet")
    return running

@api_router.get("/clara-studio/browser")
async def clara_in_browser(user: dict = Depends(allow("studio"))):
    """Is there one, and does it run? It is `off` when nobody used it for a while."""
    doc = await _my_clara(user)
    running = doc and clara_browser.STUDIOS.get(doc["id"])
    state = "none" if not doc else running.state if running else "starting" if doc["on"] else "off"
    return {"state": "installing" if state == "starting" and clara_browser.TOOLS.state != "ready" else state, "error": running.error if running else (doc or {}).get("error", ""),
            "may": bool(doc) or may(user, "manage")}

@api_router.post("/clara-studio/browser")
async def start_clara_in_browser(user: dict = Depends(allow("studio"))):
    mine, doc = {"user_id": user["id"], "customer_id": scope.here().customer}, await _my_clara(user)
    if not doc and not may(user, "manage"):
        raise HTTPException(status_code=403, detail="An administrator has to open Clara Studio in the browser first")
    if not (doc and doc["on"]):
        if await everything.clara_browser.count_documents({"on": True}) >= clara_browser.MOST:
            raise HTTPException(status_code=409, detail="The server is full now. Try it later, or use the program for Windows")
        await everything.clara_browser.update_one(mine, {"$set": {"on": True, "machine": cloud.this_machine(), "error": ""}, "$setOnInsert": {"id": str(uuid.uuid4()), "created_at": datetime.now(timezone.utc).isoformat()}}, upsert=True)
    return {"ok": True}

@api_router.post("/clara-studio/browser/import")
async def import_in_browser(request: Request, user: dict = Depends(allow("studio"))):
    """A piece of a file for the database: the proxy in front of this server takes no large ones."""
    running = _clara_running(await _my_clara(user))
    query = {k: v[:300] for k, v in request.query_params.items() if k in ("part", "at", "more", "name", "kind", "category", "title", "artist")}
    body = await request.body()
    if len(body) > CLARA_PIECE:
        raise HTTPException(status_code=413, detail="The request is too large")
    try:
        status, answer = await asyncio.to_thread(running.take, query, body)
    except requests.RequestException:
        raise HTTPException(status_code=502, detail="Clara Studio does not answer. Try it again")
    return JSONResponse(answer, status_code=status)

async def _clara_visitor(ws: WebSocket) -> dict:
    """The same checks as for every other request. A page of another website can open a WebSocket too, so where it comes from counts."""
    if ws.headers.get("origin") not in ALLOWED_ORIGINS:
        raise HTTPException(status_code=403, detail="Requests from other websites are not allowed")
    request = Request({**ws.scope, "type": "http", "method": "GET"})
    return as_account(await get_current_user(await get_session_user(request)), "studio")

@api_router.websocket("/clara-studio/browser/{what}")
async def clara_browser_line(ws: WebSocket, what: str, page: str = ""):
    """What the page and the engine tell each other (ws), and what is on air (sound)."""
    try:
        if what not in ("ws", "sound"):
            raise HTTPException(status_code=404)
        user = await _clara_visitor(ws)
        doc = await _my_clara(user)
        running = _clara_running(doc)
        engine = await websockets.connect(running.address(f"{what}?page={quote(page[:40], safe='')}", "ws"), origin=running.headers["Origin"], additional_headers={"X-Clara-Key": running.key},
                                          proxy=None, max_size=None, max_queue=64, compression=None, open_timeout=5)
    except (HTTPException, OSError, websockets.WebSocketException, TimeoutError):
        return await ws.close(1008)     # before it is accepted: the browser gets a 403
    await ws.accept()

    async def there():
        async for message in engine:
            await (ws.send_text(message) if isinstance(message, str) else ws.send_bytes(message))

    async def back():
        while True:
            message = await ws.receive_text()
            if len(message) > 2**20:
                return
            await engine.send(message)

    async def look():
        while True:
            await asyncio.sleep(CLARA_LOOK)
            if (await _my_clara(await _clara_visitor(ws)) or {}).get("id") != doc["id"]:
                return
    tasks = [asyncio.create_task(t()) for t in (there, back, look)]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)    # whoever hung up: that is how this ends
        await engine.close()
        try:
            await ws.close()
        except (RuntimeError, WebSocketDisconnect):
            pass

class ClaraFile(BaseModel):
    name: SyncName
    size: int = Field(default=0, ge=0, le=SYNC_FILE)

class ClaraFiles(BaseModel):
    names: List[SyncName] = Field(max_length=1000)

def get_clara_browser(request: Request) -> str:
    """An engine that this server started itself."""
    found = clara_browser.by_key(request.headers.get("Authorization", "").removeprefix("Bearer "))
    if not found:
        raise HTTPException(status_code=401, detail="Unknown key")
    return found.id

def _clara_file(group: str, name: str) -> str:
    return f"clara-browser/{group}/{name}"

@api_router.post("/clara-browser/files/have")
async def clara_files_there(body: ClaraFiles, group: str = Depends(get_clara_browser)):
    found = await everything.clara_browser_files.find({"group": group, "name": {"$in": body.names}, "done": True}, {"_id": 0, "name": 1}).to_list(None)
    return {"have": [f["name"] for f in found]}

@api_router.post("/clara-browser/files/put")
async def clara_file_put(body: ClaraFile, group: str = Depends(get_clara_browser)):
    """Until it arrived completely, the one from before counts."""
    used = await everything.clara_browser_files.aggregate([{"$match": {"group": group, "name": {"$ne": body.name}}}, {"$group": {"_id": None, "size": {"$sum": "$size"}}}]).to_list(1)
    if (used[0]["size"] if used else 0) + body.size > CLARA_ROOM:
        raise HTTPException(status_code=413, detail="The storage for Clara Studio in the browser is full")
    await everything.clara_browser_files.update_one({"group": group, "name": body.name}, {"$setOnInsert": {"size": body.size, "done": False}}, upsert=True)
    return {"url": await asyncio.to_thread(get_s3().generate_presigned_url, "put_object", ExpiresIn=3600,
                                           Params={"Bucket": S3_BUCKET, "Key": _clara_file(group, body.name), "ContentLength": body.size})}

@api_router.post("/clara-browser/files/done")
async def clara_file_done(body: ClaraFile, group: str = Depends(get_clara_browser)):
    try:
        head = await asyncio.to_thread(get_s3().head_object, Bucket=S3_BUCKET, Key=_clara_file(group, body.name))
    except Exception:  # noqa: BLE001 - it did not arrive
        raise HTTPException(status_code=409, detail="The file did not arrive")
    await everything.clara_browser_files.update_one({"group": group, "name": body.name}, {"$set": {"size": head["ContentLength"], "done": True}})
    return {"ok": True}

@api_router.post("/clara-browser/files/get")
async def clara_file_get(body: ClaraFile, group: str = Depends(get_clara_browser)):
    if not await everything.clara_browser_files.find_one({"group": group, "name": body.name, "done": True}):
        raise HTTPException(status_code=404, detail="This file is not in the storage")
    return {"url": await asyncio.to_thread(get_s3().generate_presigned_url, "get_object", ExpiresIn=3600, Params={"Bucket": S3_BUCKET, "Key": _clara_file(group, body.name)})}

@api_router.post("/clara-browser/files/drop")
async def clara_file_drop(body: ClaraFiles, group: str = Depends(get_clara_browser)):
    for name in body.names:
        await asyncio.to_thread(get_s3().delete_object, Bucket=S3_BUCKET, Key=_clara_file(group, name))
        await everything.clara_browser_files.delete_one({"group": group, "name": name})
    return {"ok": True}

async def clara_browser_tick():
    on = {d["id"]: d for d in await everything.clara_browser.find({"on": True}).to_list(100)}
    for id, doc in list(on.items()):
        owner = await everything.users.find_one({"_id": ObjectId(doc["user_id"])}, {"disabled": 1})
        running, why = clara_browser.STUDIOS.get(id), None
        if doc["machine"] != cloud.this_machine():
            why = "The server was restarted"    # or this is the backup server, with a copy of the database
        elif not owner or owner.get("disabled") or (running and running.idle):
            why = ""
        if why is not None:
            del on[id]
            await everything.clara_browser.update_one({"id": id, "machine": doc["machine"]}, {"$set": {"on": False, "error": why}})
        elif not running:
            clara_browser.STUDIOS[id] = clara_browser.Studio(id, JWT_SECRET, os.environ.get("CLARA_BROWSER_SERVER", "http://127.0.0.1:8001"))
            clara_browser.STUDIOS[id].start()
    for id in [i for i in clara_browser.STUDIOS if i not in on]:
        # Not out of the list before it is over: it still saves with its key, and a new one may not start next to it.
        running = clara_browser.STUDIOS[id]
        if not running.ending:
            running.ending = True
            asyncio.get_running_loop().run_in_executor(None, running.stop)
        elif not running.thread.is_alive():
            del clara_browser.STUDIOS[id]

def _prepare_clara():
    """Also when nobody uses it yet, so a problem shows after an update and not when somebody wants to go on air."""
    if not clara_browser.STUDIOS:   # else they do it themselves, and before anything else
        time.sleep(20)
    clara_browser.TOOLS.install()

async def run_clara_browser():
    if os.environ.get("CLOUD_INSTALL", "1") == "1":
        asyncio.get_running_loop().run_in_executor(None, _prepare_clara)
    try:
        while True:
            try:
                await clara_browser_tick()
            except Exception:
                logger.exception("Clara Studio in the browser")
            await asyncio.sleep(1)
    finally:
        # An update of the website. They stay "on" in the database, so the new server goes on with them.
        await asyncio.gather(*(asyncio.to_thread(s.stop, 8) for s in clara_browser.STUDIOS.values()), return_exceptions=True)
        clara_browser.STUDIOS.clear()

# ---- Which camera is live, for presenters on another device ----
# The Studio tells it with a key of its own, that can do nothing else.
STUDIO_KEY_PREFIX = "cfst_"
MAX_STUDIO_KEYS = 20
STUDIO_SILENT = 15  # seconds without news before a studio counts as off

Computer = Annotated[str, Query(max_length=200)]

class StudioItem(BaseModel):
    id: str = Field(max_length=200)
    name: str = Field(default="", max_length=300)
    picture: bool = False
    sound: bool = False

class StudioCan(BaseModel):
    inputs: List[StudioItem] = Field([], max_length=1000)
    outputs: List[StudioItem] = Field([], max_length=100)
    vmix: Optional[List[StudioItem]] = Field(None, max_length=1000)  # None: not connected with vMix

class StudioSource(BaseModel):
    """A camera, SDI input, NDI source, stream or microphone that another Studio of the account may use."""
    id: str = Field(min_length=1, max_length=500)
    name: str = Field(default="", max_length=300)
    kind: Literal["camera", "sdi", "ndi", "url", "test", "audio", "clara"]

class StudioLive(BaseModel):
    computer: str = Field(default="", max_length=200)
    studio: str = Field(default="", max_length=64)  # tells two computers with the same name apart
    sources: Optional[List[StudioSource]] = Field(None, max_length=200)  # None: a Studio that can't share them
    camera: Optional[str] = Field(default=None, max_length=200)  # None: black
    next: Optional[str] = Field(default=None, max_length=200)
    on_air: bool = False
    talking: Optional[bool] = None  # None: this Studio does not listen to microphones
    hands_on: bool = False  # somebody cut by hand not long ago
    can: Optional[StudioCan] = None  # what a show can use there. None: a Studio from before shows

@api_router.post("/studio/link")
async def link_studio(user: dict = Depends(allow("studio"))):
    """The Studio page asks this key for the Studio on its computer. It ends with a new password or two-step check."""
    mine = {"user_id": user["self_id"]}
    old = await db.studio_keys.find(mine, {"id": 1}).sort("created_at", -1).to_list(1000)
    await db.studio_keys.delete_many({**mine, "id": {"$in": [k["id"] for k in old[MAX_STUDIO_KEYS - 1:]]}})
    key = STUDIO_KEY_PREFIX + secrets.token_urlsafe(32)
    await db.studio_keys.insert_one({
        "id": str(uuid.uuid4()), **mine, "tv": await _token_version(user["self_id"]), "hash": sha256_hex(key),
        "created_at": datetime.now(timezone.utc).isoformat()})
    return {"key": key, "account": f"{user['id']}:{user['customer_id']}" if user["customer_id"] else user["id"]}

async def get_studio_user(request: Request) -> dict:
    refused = HTTPException(status_code=401, detail="This Studio is not connected with Clara Frames")
    key = request.headers.get("Authorization", "").removeprefix("Bearer ")
    doc = await db.studio_keys.find_one({"hash": sha256_hex(key)}) if key.startswith(STUDIO_KEY_PREFIX) else None
    user = doc and await db.users.find_one({"_id": ObjectId(doc["user_id"])})
    if not user or user.get("disabled") or doc["tv"] != user.get("token_version", 0):
        raise refused
    return await equipment_user(user)

def _seconds_ago(seconds: float) -> datetime:
    return datetime.now(timezone.utc) - timedelta(seconds=seconds)

async def _is_watched(user: dict, computer: str) -> bool:
    return bool(await db.studio_live.find_one({"user_id": user["id"], "computer": computer, "watched_at": {"$gt": _seconds_ago(10)}}))

@api_router.post("/studio/live")
async def studio_live(body: StudioLive, user: dict = Depends(get_studio_user)):
    """The answer tells if someone looks, so the Studio only sends pictures when it has a use."""
    mine = {"user_id": user["id"], "seen_at": {"$gt": _seconds_ago(STUDIO_SILENT)}}
    if body.studio and await db.studio_live.find_one({**mine, "computer": body.computer, "studio": {"$nin": [None, "", body.studio]}}, {"_id": 1}):
        return {"watched": False, "name_taken": True}
    await db.studio_live.update_one({"user_id": user["id"], "computer": body.computer}, {"$set": {
        "studio": body.studio, "sources": body.sources and [s.model_dump() for s in body.sources],
        "camera": body.camera, "next": body.next, "on_air": body.on_air, "talking": body.talking, "hands_on": body.hands_on, "shows": body.can is not None, "seen_at": datetime.now(timezone.utc)}}, upsert=True)
    if body.can:
        await _remember_studio(user["id"], body.computer, body.can.model_dump())
    answer = {"watched": await _is_watched(user, body.computer)}
    if body.sources is not None:
        others = await db.studio_live.find({**mine, "computer": {"$ne": body.computer}, "sources": {"$ne": None}},
                                           {"_id": 0, "computer": 1, "sources": 1}).sort("computer", 1).to_list(20)
        answer.update(studios=others, wanted=feeds.FEEDS.wanted(*_feed_place(user, body.computer)))
    return answer

def _feed_place(user: dict, computer: str) -> tuple:
    return user["id"], scope.here().customer, computer

FeedSource = Annotated[str, Query(max_length=500)]

@api_router.post("/studio/feed")
async def send_studio_feed(request: Request, computer: Computer, source: FeedSource, start: bool = False,
                           error: str = Query("", max_length=300), user: dict = Depends(get_studio_user)):
    """A piece of a camera or microphone on this computer, for the Studio on another computer (feeds.py)."""
    data = await request.body()
    if len(data) > feeds.MAX_PIECE:
        raise HTTPException(status_code=413, detail="This piece is too large")
    return {"wanted": feeds.FEEDS.add((*_feed_place(user, computer), source), data, start, error)}

@api_router.get("/studio/feed")
async def get_studio_feed(computer: Computer, source: FeedSource, after: int = 0, user: dict = Depends(get_studio_user)):
    """The next pieces of a camera or microphone on another computer of this account. Asking makes that computer send it."""
    on = await db.studio_live.find_one({"user_id": user["id"], "computer": computer, "seen_at": {"$gt": _seconds_ago(STUDIO_SILENT)}}, {"sources.id": 1})
    if not on:
        raise HTTPException(status_code=404, detail=f"Clara Frames Studio is not running on {computer}, or it has no internet")
    if source not in [s["id"] for s in on.get("sources") or []]:
        raise HTTPException(status_code=404, detail=f"This is no longer connected to {computer}")
    try:
        pieces, error = await feeds.FEEDS.ask((*_feed_place(user, computer), source), after)
    except feeds.TooMany:
        raise HTTPException(status_code=429, detail="Too many sources of other computers at the same time")
    if error:
        raise HTTPException(status_code=409, detail=error)
    if not pieces:
        return Response(status_code=204)
    return Response(b"".join(p.data for p in pieces), media_type="application/octet-stream",
                    headers={"X-Piece": str(pieces[-1].number), "X-First": str(pieces[0].number)})

async def _remember_studio(owner: str, computer: str, can: dict):
    """Kept when the Studio is off, so a show can be drawn at home."""
    mine = {"user_id": owner, "computer": computer}
    old = await db.studio_inputs.find_one(mine) or {}
    if can["vmix"] is None:
        can["vmix"] = old.get("vmix")
    if any(old.get(k) != v for k, v in can.items()):
        await db.studio_inputs.update_one(mine, {"$set": can}, upsert=True)

@api_router.get("/studio/live")
async def get_studio_live(user: dict = Depends(allow("messages"))):
    return await db.studio_live.find({"user_id": user["id"], "seen_at": {"$gt": _seconds_ago(STUDIO_SILENT)}},
                                     {"_id": 0, "user_id": 0, "customer_id": 0, "seen_at": 0, "watched_at": 0, "talking": 0, "hands_on": 0, "shows": 0, "studio": 0, "sources": 0}).sort("computer", 1).to_list(20)

MAX_LIVE_PICTURE = 200 * 1024

@api_router.post("/studio/picture")
async def studio_picture(request: Request, computer: Computer = "", user: dict = Depends(get_studio_user)):
    """The newest small picture of the broadcast. It takes the place of the one before."""
    jpeg = await request.body()
    if len(jpeg) > MAX_LIVE_PICTURE or not jpeg.startswith(b"\xff\xd8\xff"):
        raise HTTPException(status_code=400, detail="This is not a small JPEG picture")
    await db.studio_pictures.update_one({"user_id": user["id"], "computer": computer}, {"$set": {
        "jpeg": jpeg, "number": time.time_ns() // 1000, "at": datetime.now(timezone.utc)}}, upsert=True)
    return {"watched": await _is_watched(user, computer)}

@api_router.get("/studio/picture")
async def get_studio_picture(computer: Computer = "", after: int = 0, user: dict = Depends(allow("messages"))):
    """The newest picture, or nothing when it is still the one with number `after`."""
    mine = {"user_id": user["id"], "computer": computer}
    await db.studio_live.update_one({**mine, "$or": [{"watched_at": None}, {"watched_at": {"$lt": _seconds_ago(3)}}]},
                                    {"$set": {"watched_at": datetime.now(timezone.utc)}})
    doc = await db.studio_pictures.find_one({**mine, "number": {"$ne": after}, "at": {"$gt": _seconds_ago(STUDIO_SILENT)}})
    if not doc:
        return Response(status_code=204)
    return Response(bytes(doc["jpeg"]), media_type="image/jpeg", headers={"X-Picture": str(doc["number"])})

# ---------------------------------------------------------------------------
# Stream Deck: the plugin and what its keys may do here
# ---------------------------------------------------------------------------
# The plugin controls the Studio directly on the studio computer. Only flows go through this server,
# with a key of its own that can do nothing but look at the flows of one account and play them.
DECK_DIR = ROOT_DIR / "streamdeck" / "com.koodh.clara-frames.sdPlugin"
DECK_KEY_PREFIX = "cfsd_"
MAX_DECK_KEYS = 20

class DeckFlowInput(BaseModel):
    action: Literal["next", "previous", "go", "trigger", "auto", "end", "stop", "resume"]
    pos: int = Field(default=0, ge=0)

DECK_KINDS = {
    "input": {"cut", "fade", "preview"}, "mix": {"cut", "fade", "black", "auto"}, "overlay": {"toggle", "show", "hide"},
    "output": {"toggle", "start", "stop"}, "sound": {"toggle", "mute", "unmute"},
    "flow": {"next", "previous", "go", "trigger", "auto", "end", "stop"},
}
ShortText = Annotated[str, Field(max_length=200)]
DeckPlace = Annotated[str, Field(pattern=r"^(\d{1,2},\d{1,2}|dial:\d{1,2})$")]  # column,row or the number of a dial

class DeckKey(BaseModel):
    """What one key does. `id` is an input, overlay or output of the Studio, or a flow."""
    kind: Literal["input", "mix", "overlay", "output", "sound", "flow"]
    do: str = Field(max_length=20)
    id: str = Field(default="", max_length=64)
    pos: int = Field(default=0, ge=0, le=999)
    title: str = Field(default="", max_length=40)

class DeckKeysInput(BaseModel):
    keys: Dict[DeckPlace, DeckKey] = Field(max_length=100)

class DeckNameInput(BaseModel):
    label: str = Field(max_length=60)

class DeckDevice(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    name: ShortText = ""
    type: int = Field(ge=0, le=99)
    columns: int = Field(ge=0, le=20)
    rows: int = Field(ge=0, le=20)
    dials: int = Field(default=0, ge=0, le=20)
    shown: List[DeckPlace] = Field(default=[], max_length=100)  # the keys that show the layout right now

class DeckChoice(BaseModel):
    id: str = Field(max_length=64)
    name: ShortText
    kind: str = Field(default="", max_length=20)

class DeckStudio(BaseModel):
    inputs: List[DeckChoice] = Field(max_length=50)
    overlays: List[DeckChoice] = Field(max_length=50)
    outputs: List[DeckChoice] = Field(max_length=50)

class DeckSyncInput(BaseModel):
    devices: List[DeckDevice] = Field(max_length=10)
    studio: Optional[DeckStudio] = None  # None: the Studio is not running

def _deck_version() -> str:
    return json.loads((DECK_DIR / "manifest.json").read_text("utf-8"))["Version"]

def _deck_plugin() -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(p for p in DECK_DIR.rglob("*") if p.is_file()):
            name = path.relative_to(DECK_DIR)
            if name.parts[0] in ("manifest.json", "bin", "imgs", "profiles", "ui"):  # no logs of a test run
                z.write(path, f"{DECK_DIR.name}/{name.as_posix()}")
    return out.getvalue()

@api_router.get("/streamdeck/version")
async def deck_version(user: dict = Depends(allow("studio"))):
    return {"version": _deck_version()}

@api_router.get("/streamdeck/download")
async def deck_download(user: dict = Depends(allow("studio"))):
    return Response(_deck_plugin(), media_type="application/octet-stream",
                    headers={"Content-Disposition": 'attachment; filename="Clara Frames.streamDeckPlugin"'})

async def _token_version(user_id: str) -> int:
    return (await db.users.find_one({"_id": ObjectId(user_id)}) or {}).get("token_version", 0)

@api_router.get("/streamdeck/keys")
async def list_deck_keys(user: dict = Depends(allow("studio"))):
    q = {"user_id": user["self_id"], "tv": await _token_version(user["self_id"])}
    return await db.streamdeck_keys.find(q, {"_id": 0, "user_id": 0, "hash": 0, "tv": 0}).sort("created_at", -1).to_list(MAX_DECK_KEYS)

@api_router.post("/streamdeck/keys")
async def create_deck_key(user: dict = Depends(allow("studio"))):
    """Like the sessions, keys end when the password or the two-step check is renewed."""
    tv = await _token_version(user["self_id"])
    # Keys that never reached a Stream Deck go too: nobody can see them.
    await db.streamdeck_keys.delete_many({"user_id": user["self_id"], "$or": [{"tv": {"$ne": tv}}, {"last_used_at": None}]})
    if await db.streamdeck_keys.count_documents({"user_id": user["self_id"]}) >= MAX_DECK_KEYS:
        raise HTTPException(status_code=400, detail="Disconnect a Stream Deck that you no longer use first")
    key = DECK_KEY_PREFIX + secrets.token_urlsafe(32)
    doc = {"id": str(uuid.uuid4()), "user_id": user["self_id"], "tv": tv, "hash": sha256_hex(key),
           "created_at": datetime.now(timezone.utc).isoformat(), "last_used_at": None, "version": None}
    await db.streamdeck_keys.insert_one(doc)
    return {"id": doc["id"], "key": key}

@api_router.delete("/streamdeck/keys/{key_id}")
async def delete_deck_key(key_id: str, user: dict = Depends(allow("studio"))):
    await db.streamdeck_keys.delete_one({"id": key_id, "user_id": user["self_id"]})
    return {"ok": True}

async def get_deck_user(request: Request) -> dict:
    refused = HTTPException(status_code=401, detail="This Stream Deck is not connected with Clara Frames")
    key = request.headers.get("Authorization", "").removeprefix("Bearer ")
    if not key.startswith(DECK_KEY_PREFIX):
        raise refused
    doc = await db.streamdeck_keys.find_one({"hash": sha256_hex(key)})
    user = doc and await db.users.find_one({"_id": ObjectId(doc["user_id"])})
    if not user or user.get("disabled") or doc["tv"] != user.get("token_version", 0):
        raise refused
    now = datetime.now(timezone.utc)
    version = request.headers.get("X-Plugin-Version", "")
    version = version if re.fullmatch(r"[0-9.]{1,20}", version) else None
    if (doc.get("last_used_at") or "") < (now - timedelta(minutes=1)).isoformat() or version != doc.get("version"):
        await db.streamdeck_keys.update_one({"id": doc["id"]}, {"$set": {"last_used_at": now.isoformat(), "version": version}})
    return {**await equipment_user(user), "deck_key_id": doc["id"]}

def flow_loops(flow: dict) -> bool:
    """The same as flowAfter(flow) === "loop" in frontend/src/lib/flow.js."""
    return (flow.get("after") or flow.get("repeat") or ("once" if flow.get("loop") is False else "loop")) == "loop"

@api_router.get("/streamdeck/flows")
async def deck_flows(user: dict = Depends(get_deck_user)):
    mine = {"user_id": user["id"]}
    names = {p["id"]: p.get("name") or "Overlay" for p in await db.pancartes.find(mine, {"id": 1, "name": 1}).to_list(2000)}
    projects = {w["id"]: w["name"] for w in await db.workspaces.find(mine, {"id": 1, "name": 1}).to_list(200)}
    placed = {pl.get("flow_id") for s in await db.scenes.find(mine, {"flows": 1}).to_list(500)
              for pl in s.get("flows") or [] if pl.get("enabled", True) is not False}
    out = []
    for f in await db.flows.find(mine).sort("name", 1).to_list(500):
        count = len(f.get("pancarte_ids") or [])
        live = f.get("live") or {}
        out.append({
            "id": f["id"], "name": f.get("name") or "Flow", "project": projects.get(f.get("workspace_id"), ""),
            "items": ["Random" if len(slot_ids(f, pos)) > 1 else names.get(f["pancarte_ids"][pos], "Deleted overlay")
                      for pos in range(count)],
            "live": live["pos"] if live.get("state") == "live" else None,
            "paused": bool(f.get("paused")), "placed": f["id"] in placed})
    return out

MAX_DECK_DEVICES = 20

@api_router.post("/streamdeck/sync")
async def deck_sync(body: DeckSyncInput, user: dict = Depends(get_deck_user)):
    """The plugin tells which Stream Decks it sees and gets what is on their keys."""
    now = datetime.now(timezone.utc)
    mine = {"user_id": user["id"]}
    layouts, show = {}, []
    for d in body.devices:
        seen = {**d.model_dump(exclude={"id"}), "seen_at": now.isoformat(), "studio_on": body.studio is not None,
                "key_id": user["deck_key_id"]}
        if body.studio:
            seen["studio"] = body.studio.model_dump()
        q = {**mine, "device_id": d.id}
        # In one step, so a "show" that arrives at the same moment is not lost.
        old = await db.streamdeck_devices.find_one_and_update(q, {"$set": {**seen, "show": False}})
        if not old:
            if await db.streamdeck_devices.count_documents(mine) >= MAX_DECK_DEVICES:
                continue
            await db.streamdeck_devices.update_one(q, {"$set": {**seen, "show": False}, "$setOnInsert": {
                "id": str(uuid.uuid4()), "keys": {}, "created_at": now.isoformat()}}, upsert=True)
        layouts[d.id] = (old or {}).get("keys", {})
        if (old or {}).get("show"):
            show.append(d.id)
    watched = await db.users.find_one({"_id": ObjectId(user["id"])}, {"deck_page_at": 1})
    return {"layouts": layouts, "show": show,
            "watched": (watched.get("deck_page_at") or "") > (now - timedelta(seconds=20)).isoformat()}

@api_router.get("/streamdeck/devices")
async def list_deck_devices(user: dict = Depends(allow("studio"))):
    """For the Stream Deck page. While someone looks at it, the plugin looks for changes more often."""
    now = datetime.now(timezone.utc)
    await db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": {"deck_page_at": now.isoformat()}})
    docs = await db.streamdeck_devices.find({"user_id": user["id"]}, {"_id": 0, "user_id": 0, "customer_id": 0}).sort("created_at", 1).to_list(MAX_DECK_DEVICES)
    for d in docs:
        d["online"] = d["seen_at"] > (now - timedelta(seconds=20)).isoformat()
    return {"devices": docs, "flows": await deck_flows(user)}

def check_deck_keys(device: dict, keys: Dict[str, DeckKey]):
    for place, key in keys.items():
        if place.startswith("dial:"):
            ok = int(place[5:]) < device["dials"] and key.kind == "sound"
        else:
            column, row = map(int, place.split(","))
            ok = column < device["columns"] and row < device["rows"]
        if not ok or key.do not in DECK_KINDS[key.kind]:
            raise HTTPException(status_code=400, detail="This key does not fit on this Stream Deck")

async def _own_device(device_id: str, user: dict) -> dict:
    device = await db.streamdeck_devices.find_one({"user_id": user["id"], "id": device_id})
    if not device:
        raise HTTPException(status_code=404, detail="Stream Deck not found")
    return device

@api_router.put("/streamdeck/devices/{device_id}/keys")
async def save_deck_keys(device_id: str, body: DeckKeysInput, user: dict = Depends(allow("studio"))):
    device = await _own_device(device_id, user)
    check_deck_keys(device, body.keys)
    keys = {place: key.model_dump() for place, key in body.keys.items()}
    await db.streamdeck_devices.update_one({"_id": device["_id"]}, {"$set": {"keys": keys}})
    return {"keys": keys}

@api_router.put("/streamdeck/devices/{device_id}/name")
async def name_deck_device(device_id: str, body: DeckNameInput, user: dict = Depends(allow("studio"))):
    """A name of their own, to tell two Stream Decks of the same model apart. Empty: the name in the Stream Deck app."""
    device = await _own_device(device_id, user)
    await db.streamdeck_devices.update_one({"_id": device["_id"]}, {"$set": {"label": body.label.strip()}})
    return {"label": body.label.strip()}

@api_router.post("/streamdeck/devices/{device_id}/show")
async def show_deck_keys(device_id: str, user: dict = Depends(allow("studio"))):
    """Ask the plugin to put the layout on this Stream Deck. It hears this at its next sync."""
    device = await _own_device(device_id, user)
    await db.streamdeck_devices.update_one({"_id": device["_id"]}, {"$set": {"show": True}})
    return {"ok": True}

@api_router.delete("/streamdeck/devices/{device_id}")
async def delete_deck_device(device_id: str, user: dict = Depends(allow("studio"))):
    await db.streamdeck_devices.delete_one({"user_id": user["id"], "id": device_id})
    return {"ok": True}

@api_router.post("/streamdeck/flows/{fid}")
async def deck_play(fid: str, body: DeckFlowInput, user: dict = Depends(get_deck_user)):
    """One press of a key. "next" also starts the flow, so one key is enough to play it."""
    action, pos = body.action, body.pos
    if action in ("trigger", "stop", "resume"):
        done = await {"trigger": trigger_flow, "stop": stop_flow, "resume": resume_flow}[action](fid, user)
        return {"live": None, "paused": bool(done.get("paused"))}
    flow = await get_flow(fid, user)
    count, live = len(flow.get("pancarte_ids") or []), flow.get("live") or {}
    now = live["pos"] if live.get("state") == "live" else None
    if action == "next":
        pos = 0 if now is None else now + 1
        if now is not None and pos >= count and flow.get("button"):
            action = "end"  # one key to show it and to take it off
        elif now is not None and pos >= count:
            if not flow_loops(flow) or count < 2:
                raise HTTPException(status_code=409, detail="This is the last overlay")
            pos = 0
    elif action == "previous":
        if not now:
            raise HTTPException(status_code=409, detail="There is no overlay before this one")
        pos = now - 1
    if action in ("next", "previous", "go"):
        action = "start" if now is None else "go"
    done = await live_flow(fid, FlowLiveInput(action=action, pos=pos), user)
    return {"live": done["live"]["pos"] if done["live"]["state"] == "live" else None, "paused": False}

@api_router.get("/")
async def root():
    return {"message": "Clara Frames API", "cloud": cloud.TOOLS.state, "cloud_check": cloud.TOOLS.check, "clara_browser": clara_browser.TOOLS.state}

# ---------------------------------------------------------------------------
# Screens: TVs with content of their own, or one picture that runs over all of them
# ---------------------------------------------------------------------------
# A TV opens /tv, gets a key of its own and shows a code. Who types that code on the Screens page
# connects the TV to a screen. A display on a computer can also open the address of its screen.
SCREENS_VERSION = "4"  # the same as VERSION in frontend/public/engine/screens.js
TV_SILENT = 20  # seconds without a question before a TV counts as off
TV_CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # none that look alike
IDENTIFY_SECONDS = 10

async def _own_wall(wall_id: str, user: dict) -> dict:
    doc = await find_owned("screens", user["id"], wall_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Screens not found")
    return doc

@api_router.get("/screens")
async def list_screens(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"]}
    if workspace_id:
        q["workspace_id"] = workspace_id
    return await db.screens.find(q, {"_id": 0}).to_list(200)

@api_router.post("/screens")
async def create_screens(body: ScreensInput, user: dict = Depends(allow("air"))):
    now = datetime.now(timezone.utc).isoformat()
    doc = {"id": str(uuid.uuid4()), "user_id": user["id"], **body.model_dump(), "off": False,
           "public_token": uuid.uuid4().hex, "created_at": now, "updated_at": now}
    await db.screens.insert_one(doc)
    doc.pop("_id", None)
    return doc

@api_router.get("/screen-templates")
async def list_screen_templates(workspace_id: str, user: dict = Depends(allow("view"))):
    return await db.screen_templates.find({"user_id": user["id"], "workspace_id": workspace_id}, {"_id": 0, "user_id": 0}).sort("name", 1).to_list(200)

@api_router.post("/screen-templates")
async def create_screen_template(body: ScreenTemplateInput, user: dict = Depends(allow("air"))):
    doc = {"id": str(uuid.uuid4()), **body.model_dump(), "created_at": datetime.now(timezone.utc).isoformat()}
    await db.screen_templates.insert_one({**doc, "user_id": user["id"]})
    return doc

@api_router.delete("/screen-templates/{tid}")
async def delete_screen_template(tid: str, user: dict = Depends(allow("air"))):
    """Screens that started from it keep what they have."""
    await db.screen_templates.delete_one({"id": tid, "user_id": user["id"]})
    return {"ok": True}

@api_router.get("/screens/{wall_id}")
async def get_screens(wall_id: str, user: dict = Depends(allow("view"))):
    return await _own_wall(wall_id, user)

@api_router.put("/screens/{wall_id}")
async def update_screens(wall_id: str, body: ScreensInput, user: dict = Depends(allow("air"))):
    await _own_wall(wall_id, user)
    await db.screens.update_one({"id": wall_id, "user_id": user["id"]}, {"$set": {
        **body.model_dump(exclude={"workspace_id"}), "updated_at": datetime.now(timezone.utc).isoformat()}})
    return await _own_wall(wall_id, user)

@api_router.delete("/screens/{wall_id}")
async def delete_screens(wall_id: str, user: dict = Depends(allow("air"))):
    """Its TVs notice at their next question, and show a code again."""
    await db.screens.delete_one({"id": wall_id, "user_id": user["id"]})
    return {"ok": True}

@api_router.post("/screens/{wall_id}/off")
async def black_screens(wall_id: str, body: ScreensOffInput, user: dict = Depends(allow("air"))):
    await _own_wall(wall_id, user)
    await db.screens.update_one({"id": wall_id, "user_id": user["id"]}, {"$set": {"off": body.off}})
    return {"off": body.off}

@api_router.post("/screens/{wall_id}/identify")
async def identify_screens(wall_id: str, user: dict = Depends(allow("air"))):
    """Every TV shows its number for a moment."""
    await _own_wall(wall_id, user)
    until = datetime.now(timezone.utc) + timedelta(seconds=IDENTIFY_SECONDS)
    await db.screens.update_one({"id": wall_id, "user_id": user["id"]}, {"$set": {"identify_until": until.isoformat()}})
    return {"seconds": IDENTIFY_SECONDS}

@api_router.get("/screens/{wall_id}/tvs")
async def list_tvs(wall_id: str, user: dict = Depends(allow("view"))):
    await _own_wall(wall_id, user)
    seen = _seconds_ago(TV_SILENT).isoformat()
    return [{"id": tv["id"], "screen_id": tv["screen_id"], "online": tv.get("seen_at", "") > seen}
            for tv in await db.tvs.find({"wall_id": wall_id, "user_id": user["id"]}).to_list(200)]

@api_router.post("/screens/{wall_id}/tvs")
async def pair_tv(wall_id: str, body: TvPairInput, user: dict = Depends(allow("air"))):
    wall = await _own_wall(wall_id, user)
    if not any(s["id"] == body.screen_id for s in wall["screens"]):
        raise HTTPException(status_code=404, detail="This screen does not exist any more")
    await rate_limit(f"tv-pair:{user['self_id']}", 20, 600)
    code = re.sub(r"[^A-Z0-9]", "", body.code.upper())
    tv = code and await db.tvs.find_one_and_update({"code": code, "wall_id": None}, {
        "$set": {"user_id": user["id"], "wall_id": wall_id, "screen_id": body.screen_id, "code": None, "expires_at": None}})
    if not tv:
        raise HTTPException(status_code=404, detail="No TV shows this code. Check the code on the TV.")
    return {"id": tv["id"], "screen_id": body.screen_id, "online": True}

@api_router.delete("/screens/{wall_id}/tvs/{tv_id}")
async def unpair_tv(wall_id: str, tv_id: str, user: dict = Depends(allow("air"))):
    await _own_wall(wall_id, user)
    await db.tvs.update_one({"id": tv_id, "wall_id": wall_id, "user_id": user["id"]}, {"$set": _loose_tv()})
    return {"ok": True}

def _loose_tv() -> dict:
    return {"user_id": None, "wall_id": None, "screen_id": None, "code": "".join(secrets.choice(TV_CODE_LETTERS) for _ in range(6)),
            "expires_at": datetime.now(timezone.utc) + timedelta(days=1)}

def _with_takeover(wall: dict, screen: dict) -> tuple:
    """What a show put on this screen, or on all of them, goes before what the screens normally show."""
    now = _now_ms()
    on = {k: t for k, t in (wall.get("takeover") or {}).items() if t["until"] is None or t["until"] > now}
    if screen["id"] in on:
        screen = {**screen, "use": "own", "items": [on[screen["id"]]["item"]]}
        return {**wall, "screens": [screen if s["id"] == screen["id"] else s for s in wall["screens"]]}, screen
    if "all" in on:
        return {**wall, "items": [on["all"]["item"]], "screens": [{**s, "use": "wall"} for s in wall["screens"]]}, {**screen, "use": "wall"}
    return wall, screen

async def _screen_state(wall: dict, screen: dict, known: str) -> dict:
    """What a TV has to show, and the values of the song. The content only when it is not `known`."""
    wall, screen = _with_takeover(wall, screen)
    owner, refs, songs = wall["user_id"], {}, [wall]
    backend = os.environ.get("FRONTEND_URL", "")

    async def resolved(item: dict) -> dict:
        kind = item["kind"]
        if kind == "free":
            return {**item, "parts": [await resolved(p) for p in item["parts"] if not p["hidden"]]}
        coll = {"now_playing": "now_playing", "scene": "scenes", "overlay": "pancartes"}.get(kind)
        if not coll:
            return item
        if (coll, item["ref"]) not in refs:
            refs[coll, item["ref"]] = await find_owned(coll, owner, item["ref"])
        doc = refs[coll, item["ref"]]
        if not doc:
            return item
        if kind == "now_playing":
            songs.append(doc)
            return {**item, "_design": {k: doc.get(k) for k in DESIGN_PARTS}}
        return {**item, "_frame": {"url": f"{backend}/api/public/{kind}/{doc['public_token']}/overlay",
                                   "width": doc.get("width") or 1920, "height": doc.get("height") or 1080}}

    used = screen["use"]
    fonts = await db.fonts.find({"user_id": owner, "workspace_id": wall.get("workspace_id")}, {"_id": 0}).to_list(200)
    content = {
        # The other screens only for where they hang: what they show is their own business.
        "screens": [{**s, "items": [await resolved(i) for i in s["items"]] if s["id"] == screen["id"] and used == "own" else []} for s in wall["screens"]],
        "items": [await resolved(i) for i in wall["items"]] if used == "wall" else [],
        "source_id": wall["source_id"], "fields": wall["fields"], "show_source_id": wall.get("show_source_id", ""), "off": bool(wall.get("off")),
        "identify": wall.get("identify_until", "") > datetime.now(timezone.utc).isoformat(),
    }
    config = {"wall": content, "screen_id": screen["id"], "fonts": _font_faces_css(fonts, backend)}
    v = hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()[:20]

    # Who is live and the programme are only for the screens that show them.
    on = content["items"] + [i for s in content["screens"] for i in s["items"]]
    on += [p for i in on for p in i.get("parts", [])]
    keys = [key for design in songs for key in design_keys(design)]
    if any(i["kind"] in ("photo", "bar", "text") or i.get("when") in ("live", "not_live", "next") for i in on):
        keys += [(wall.get("show_source_id"), part) for part in SHOW_PARTS + NEXT_PARTS]
    if any(i["kind"] == "programme" for i in on):
        keys.append((wall.get("show_source_id"), "programme"))

    values, sources = {SNOW_KEY: await _snow(owner, songs[0].get("workspace_id"))} if songs else {}, {}
    for sid, field in keys:
        if not sid:
            continue
        if sid not in sources:
            source = await find_owned("sources", owner, sid)
            sources[sid] = await resolve_source_values(source) if source else {}
        values[f"{sid}:{field}"] = sources[sid].get(field) or ""
    return {"v": v, "values": values, **({} if v == known else {"config": config})}

def _tv_answer(state: dict) -> JSONResponse:
    return JSONResponse({"now": time.time_ns() // 1_000_000, "page": SCREENS_VERSION, **state}, headers={"Cache-Control": "no-store"})

@api_router.post("/public/tv/state")
async def tv_state(body: TvHello, request: Request):
    """A TV asks this every two seconds. Without a known key it gets a new one."""
    tv = await db.tvs.find_one({"hash": sha256_hex(body.key)}) if body.key else None
    now = datetime.now(timezone.utc)
    if not tv:
        await rate_limit(f"tv-new:{client_ip(request)}", 60, 3600)
        key = secrets.token_urlsafe(32)
        tv = {"id": str(uuid.uuid4()), "hash": sha256_hex(key), "seen_at": now.isoformat(), **_loose_tv()}
        await db.tvs.insert_one(tv)
        return _tv_answer({"key": key, "code": tv["code"]})
    wall = await find_owned("screens", tv.get("user_id"), tv.get("wall_id"))
    screen = next((s for s in (wall or {}).get("screens", []) if s["id"] == tv.get("screen_id")), None)
    change = {}
    if tv.get("wall_id") and not screen:  # the screen it belonged to was deleted
        change = _loose_tv()
    elif tv.get("seen_at", "") < _seconds_ago(TV_SILENT / 4).isoformat():
        change = {"seen_at": now.isoformat(), **({} if screen else {"expires_at": now + timedelta(days=1)})}
    if change:
        # Not when somebody connected it in the meantime.
        await db.tvs.update_one({"id": tv["id"], "wall_id": tv.get("wall_id")}, {"$set": change})
    if not screen:
        return _tv_answer({"code": change.get("code") or tv["code"]})
    return _tv_answer(await _screen_state(wall, screen, body.v))

@api_router.post("/public/screens/{token}/{screen_id}/state")
async def fixed_screen_state(token: str, screen_id: str, body: TvHello):
    wall = await db.screens.find_one({"public_token": token}, {"_id": 0})
    screen = next((s for s in (wall or {}).get("screens", []) if s["id"] == screen_id), None)
    if not screen:
        raise HTTPException(status_code=404, detail="Screen not found")
    return _tv_answer(await _screen_state(wall, screen, body.v))

def _tv_page(state_url: str) -> HTMLResponse:
    address = urlsplit(os.environ.get("FRONTEND_URL", "")).netloc
    return HTMLResponse(TV_HTML.replace("__VERSION__", SCREENS_VERSION).replace("__ADDRESS__", address)
                        .replace("__STATE__", state_url), headers=OVERLAY_HEADERS)

@api_router.get("/public/tv", response_class=HTMLResponse)
async def tv_page():
    return _tv_page("/api/public/tv/state")

@api_router.get("/public/screens/{token}/{screen_id}", response_class=HTMLResponse)
async def fixed_screen_page(token: Annotated[str, PathParam(pattern=_ITEM_ID)], screen_id: Annotated[str, PathParam(pattern=_ITEM_ID)]):
    return _tv_page(f"/api/public/screens/{token}/{screen_id}/state")

# Runs in the browser of a TV, also an old one: no modern syntax.
TV_HTML = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><title>Clara Frames screen</title>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<script src="/engine/now-playing.js?v=16"></script>
<script src="/engine/screens.js?v=__VERSION__"></script>
<style id="fonts"></style>
<style>
  html,body{margin:0;height:100%;background:#000;overflow:hidden;cursor:none;font-family:Outfit,Arial,sans-serif;}
  #screen{position:absolute;overflow:hidden;transform-origin:center;}
  #hello{position:absolute;left:0;top:0;width:100%;height:100%;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:#fff;background:#0b1020;}
  #hello p{margin:0;font-size:3.2vmin;color:#aab4d6;}
  #code{margin:4vmin 0;font-size:20vmin;font-weight:700;letter-spacing:.08em;line-height:1;}
</style></head><body>
<div id="screen"></div>
<div id="hello"><p>Type this code in Clara Frames, under Screens</p><div id="code"></div><p>__ADDRESS__</p></div>
<script>
(function(){
  var STATE='__STATE__', VERSION='__VERSION__', host=document.getElementById('screen'), hello=document.getElementById('hello');
  var key='', v='', config=null, values={}, view=null, clock=Date.now, offset=0, best=1e9, lock=null;
  try{ key=localStorage.getItem('clara-tv')||''; }catch(e){}
  // All screens on the time of the server, so they move together. TVs are often seconds off.
  Date.now=function(){ return Math.round(clock.call(Date)+offset); };

  function layout(){
    if(!config) return;
    var s=config.wall.screens.filter(function(x){ return x.id===config.screen_id; })[0], z=ClaraScreens.sizeOf(s);
    var W=window.innerWidth, H=window.innerHeight, turned=s.portrait && W>H;  // a TV on its side still sends its picture lying down
    var k=turned ? Math.min(H/z.w, W/z.h) : Math.min(W/z.w, H/z.h), w=Math.round(z.w*k), h=Math.round(z.h*k);
    host.style.width=w+'px'; host.style.height=h+'px'; host.style.left=(W-w)/2+'px'; host.style.top=(H-h)/2+'px';
    host.style.transform=turned ? 'rotate('+s.turn+'deg)' : 'none';
  }
  function show(d){
    if(d.key){ key=d.key; try{ localStorage.setItem('clara-tv', key); }catch(e){} }
    if(d.code){
      if(view){ view.destroy(); view=null; }
      config=null; v='';
      document.getElementById('code').textContent=d.code.slice(0,3)+' '+d.code.slice(3); hello.style.display='flex';
      return;
    }
    hello.style.display='none';
    if(d.config){ config=d.config; v=d.v; document.getElementById('fonts').textContent=config.fonts; layout(); }
    values=d.values;
    if(!view) view=ClaraScreens.mount(host);
    view.show(config.wall, config.screen_id, values);
  }
  function ask(){
    var r=new XMLHttpRequest(), sent=clock.call(Date);
    r.open('POST', STATE); r.setRequestHeader('Content-Type','application/json'); r.timeout=15000;
    r.onloadend=function(){  // without an answer the last picture stays
      if(r.status===200){
        var d=JSON.parse(r.responseText), got=clock.call(Date), trip=got-sent, off=d.now-(sent+got)/2;
        best*=1.02;
        if(trip<best || Math.abs(off-offset)>trip+500){ best=trip; offset=off; }  // the quickest answer tells the time best
        if(d.page!==VERSION){ setTimeout(function(){ location.reload(); }, 3000); return; }
        show(d);
      }
      setTimeout(ask, 2000);
    };
    r.send(JSON.stringify({key:key, v:v}));
  }
  function awake(){
    if(navigator.wakeLock && document.visibilityState==='visible') navigator.wakeLock.request('screen').then(function(l){ lock=l; }, function(){});
  }
  window.addEventListener('resize', layout);
  document.addEventListener('visibilitychange', awake); awake();
  document.addEventListener('click', function(){ var e=document.documentElement; if(!document.fullscreenElement && e.requestFullscreen) e.requestFullscreen().catch(function(){}); });
  ask();
})();
</script></body></html>"""

# ---------------------------------------------------------------------------
# Shows: a drawn flow that runs cameras, overlays, the player, screens and sound (rules in shows.py)
# ---------------------------------------------------------------------------
# One server process at a time runs the shows. The others, and the endpoints, only leave orders.
class ShowBlock(shows.Block):
    item: Optional[ScreenItem] = None  # what comes on the screens
    times: List[ClockTime] = Field([], max_length=200)
    days: List[Weekday] = Field([], max_length=7)

class ShowInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    workspace_id: Optional[str] = Field(None, max_length=64)
    zone: str = Field("Europe/Brussels", max_length=64)  # of the clock times
    blocks: List[ShowBlock] = Field([], max_length=shows.MAX_BLOCKS)
    lines: List[shows.Line] = Field([], max_length=shows.MAX_LINES)

class ShowOnInput(BaseModel):
    on: bool

class ShowStartInput(BaseModel):
    rehearsal: bool = False
    block: str = Field("", max_length=64)  # one start; empty: those that start by hand

class ShowNextInput(BaseModel):
    path: str = Field("", max_length=64)

def _show_fields(body: ShowInput) -> dict:
    try:
        ZoneInfo(body.zone)
    except (ValueError, OSError, KeyError):
        raise HTTPException(status_code=400, detail="Unknown time zone")
    blocks = [b.model_dump() for b in body.blocks]
    if len({b["id"] for b in blocks}) < len(blocks):
        raise HTTPException(status_code=400, detail="Two blocks have the same id")
    for b in blocks:
        if b["url"] and urlsplit(b["url"]).scheme not in ("http", "https"):
            raise HTTPException(status_code=400, detail="The address of a file must start with https://")
        if len(b["texts"]) > 50 or any(len(k) > 100 or len(v) > 1000 for k, v in b["texts"].items()):
            raise HTTPException(status_code=400, detail="This text is too long")
    return {"name": body.name, "zone": body.zone, "blocks": blocks,
            "lines": shows.clean_lines(blocks, [x.model_dump(by_alias=True) for x in body.lines])}

async def _own_show(sid: str, user: dict) -> dict:
    show = await find_owned("shows", user["id"], sid)
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    return show

async def _show_problems(show: dict) -> Dict[str, str]:
    """What is not filled in, or no longer exists: { block id: text }."""
    owner, out = show["user_id"], {}
    customer = await _customer_of(owner, show.get("workspace_id"))
    lengths = {}
    for b in show["blocks"]:
        if b["type"] == "flow" and b["flow_id"]:
            lengths[b["flow_id"]] = shows.flow_seconds(await find_owned("flows", owner, b["flow_id"]))
        try:
            await _check_block(b, owner, customer)
        except shows.Problem as e:
            out[b["id"]] = str(e)
    for bid in shows.endless(show, lengths):
        out[bid] = "This loop never waits. Put a Wait block in it"
    into = {x["to"] for x in show["lines"]}
    for b in show["blocks"]:
        if b["type"] != "start" and b["id"] not in into:
            out.setdefault(b["id"], "Nothing leads to this block yet")
    return out

OWN_FIRST = [("customer_id", -1)]  # a studio of the customer goes before one of the account with the same name

async def _check_block(b: dict, owner: str, customer: Optional[str]) -> dict:
    """The things that a block uses. Raises shows.Problem when one is missing."""
    kind, do, got = b["type"], b["do"], {}

    async def need(coll, item_id, choose, gone):
        if not item_id:
            raise shows.Problem(choose)
        doc = await find_owned(coll, owner, item_id)
        if not doc:
            raise shows.Problem(gone)
        return doc

    if do == "data":
        got["source"] = await need("sources", b["source_id"], "Choose a source", "This source no longer exists")
        if not b["field"]:
            raise shows.Problem("Choose a field")
        if b["match"] != "change" and not b["value"].strip():
            raise shows.Problem("Fill in the text to look for")
    if do == "times" and not b["times"]:
        raise shows.Problem("Add a time")
    if kind == "wait" and do == "time" and not b["begin"]:
        raise shows.Problem("Choose a time")
    if kind in shows.STUDIO_TYPES:
        whole = do in ("follow", "black")
        if not b["computer"] or not (whole or b["target"]):
            raise shows.Problem("Choose a studio computer" if whole else {"camera": "Choose a camera", "sound": "Choose a microphone or other sound",
                                                                          "broadcast": "Choose what to start or stop"}[kind])
        if not whole:
            known = await everything.studio_inputs.find_one({"user_id": owner, "computer": b["computer"], **_equipment_for(customer)}, sort=OWN_FIRST) or {}
            here = known.get("vmix" if b["vmix"] else "outputs" if kind == "broadcast" else "inputs") or []
            if not (b["vmix"] and kind == "broadcast") and not any(i["id"] == b["target"] for i in here):
                raise shows.Problem(f"{b['target_name'] or 'This input'} is no longer there")
    if kind in shows.SHOWS_SOMETHING:
        got["scene"] = await need("scenes", b["scene_id"], "Choose a scene to show it in", "This scene no longer exists")
        if do == "show":
            if b["kind"] in ("overlay", "now_playing"):
                coll, name = ("pancartes", "an overlay") if b["kind"] == "overlay" else ("now_playing", "a Now playing design")
                got["doc"] = await need(coll, b["ref"], f"Choose {name}", f"This {name.split(' ', 1)[1]} no longer exists")
            elif not b["url"]:
                raise shows.Problem(f"Choose {'a video' if b['kind'] == 'video' else 'an image'}")
    if kind == "screens":
        got["wall"] = await need("screens", b["wall_id"], "Choose the screens", "These screens no longer exist")
        if b["screen_id"] and not any(s["id"] == b["screen_id"] for s in got["wall"]["screens"]):
            raise shows.Problem("This screen no longer exists")
        if do == "show":
            item = b.get("item")
            if not item:
                raise shows.Problem("Choose what to show")
            coll = {"now_playing": "now_playing", "scene": "scenes", "overlay": "pancartes"}.get(item["kind"])
            if coll:
                await need(coll, item["ref"], "Choose what to show", "What this shows no longer exists")
            if item["kind"] in ("image", "video") and not item["url"]:
                raise shows.Problem(f"Choose {'a video' if item['kind'] == 'video' else 'an image'}")
    if kind == "flow":
        got["flow"] = await need("flows", b["flow_id"], "Choose a flow", "This flow no longer exists")
        if not await db.scenes.find_one({"user_id": owner, "flows": {"$elemMatch": {"flow_id": b["flow_id"], "enabled": {"$ne": False}}}}, {"_id": 1}):
            raise shows.Problem("This flow is not in a scene yet, so it cannot come on screen")
    return got

async def _show_out(show: dict) -> dict:
    return {**{k: v for k, v in show.items() if k not in ("user_id", "run", "fired", "looked_at")},
            "running": bool(show.get("run")), "problems": await _show_problems(show)}

@api_router.get("/shows")
async def list_shows(workspace_id: Optional[str] = None, user: dict = Depends(allow("view"))):
    q = {"user_id": user["id"], **({"workspace_id": workspace_id} if workspace_id else {})}
    return [{**{k: s.get(k) for k in ("id", "name", "workspace_id", "on", "updated_at")}, "running": bool(s.get("run")),
             "rehearsal": bool((s.get("run") or {}).get("rehearsal")), "types": [b["type"] for b in s["blocks"]],
             "starts": [b for b in s["blocks"] if b["type"] == "start"]}
            for s in await db.shows.find(q).sort("name", 1).to_list(200)]

@api_router.post("/shows")
async def create_show(body: ShowInput, user: dict = Depends(allow("edit"))):
    now = datetime.now(timezone.utc).isoformat()
    show = {"id": str(uuid.uuid4()), "user_id": user["id"], "workspace_id": body.workspace_id, **_show_fields(body),
            "on": False, "run": None, "created_at": now, "updated_at": now}
    await _check_studios(show["blocks"], [])
    await db.shows.insert_one(dict(show))
    return await _show_out(show)

@api_router.get("/shows/{sid}")
async def get_show(sid: str, user: dict = Depends(allow("view"))):
    return await _show_out(await _own_show(sid, user))

@api_router.put("/shows/{sid}")
async def update_show(sid: str, body: ShowInput, user: dict = Depends(allow("edit"))):
    """A show that is running goes on as it was. Who may not use the Studio can draw a show for it, but
    not leave one behind that starts by itself."""
    show = await _own_show(sid, user)
    fields = _show_fields(body)
    await _check_studios(fields["blocks"], show["blocks"])
    change = {**fields, "updated_at": datetime.now(timezone.utc).isoformat()}
    if show["on"] and (shows.uses_studio(change) and not may(user, "studio") or await _loops(show, change)):
        change["on"] = False
    await db.shows.update_one({"id": sid, "user_id": user["id"]}, {"$set": change})
    return await _show_out(await _own_show(sid, user))

async def _check_studios(blocks: List[dict], before: List[dict]):
    """Who works for one customer can't draw a block for a studio of the account, only keep one that is there."""
    if not scope.here().limited:
        return
    known = {b["computer"] for b in before} | {s["computer"] for s in await db.studio_inputs.find({}, {"computer": 1}).to_list(100)}
    if any(b["type"] in shows.STUDIO_TYPES and b["computer"] and b["computer"] not in known for b in blocks):
        raise HTTPException(status_code=403, detail="You have no access to this studio computer")

async def _loops(show: dict, change: dict) -> List[str]:
    lengths = {b["flow_id"]: shows.flow_seconds(await find_owned("flows", show["user_id"], b["flow_id"]))
               for b in change["blocks"] if b["type"] == "flow"}
    return shows.endless({**show, **change}, lengths)

@api_router.post("/shows/{sid}/duplicate")
async def duplicate_show(sid: str, user: dict = Depends(allow("edit"))):
    show, now = await _own_show(sid, user), datetime.now(timezone.utc).isoformat()
    copy = {k: show[k] for k in ("user_id", "workspace_id", "zone", "blocks", "lines")}
    copy.update(id=str(uuid.uuid4()), name=f"{show['name'][:190]} (copy)", on=False, run=None, created_at=now, updated_at=now)
    await db.shows.insert_one(dict(copy))
    return await _show_out(copy)

@api_router.delete("/shows/{sid}")
async def delete_show(sid: str, user: dict = Depends(allow("edit"))):
    await _own_show(sid, user)
    await db.shows.delete_one({"id": sid, "user_id": user["id"]})
    await _take_off({"id": sid, "user_id": user["id"]})
    return {"ok": True}

async def _check_start(show: dict, user: dict):
    if shows.uses_studio(show) and not may(user, "studio"):
        raise HTTPException(status_code=403, detail="This show uses the Studio, so an operator has to start it")
    if await _loops(show, show):
        raise HTTPException(status_code=400, detail="This show has a loop that never waits. Put a Wait block in it")

@api_router.post("/shows/{sid}/on")
async def turn_show_on(sid: str, body: ShowOnInput, user: dict = Depends(allow("air"))):
    """On: the clock and the data start it. Off: it only starts by hand."""
    show = await _own_show(sid, user)
    if body.on:
        await _check_start(show, user)
    await db.shows.update_one({"id": sid, "user_id": user["id"]}, {"$set": {"on": body.on, "looked_at": _now_ms(), "fired": {}}})
    return {"on": body.on}

async def _order(show: dict, do: str, **more):
    await db.show_orders.insert_one({"show_id": show["id"], "do": do, "at": time.time_ns(), **more})
    return {"ok": True}

@api_router.post("/shows/{sid}/start")
async def start_show(sid: str, body: ShowStartInput, user: dict = Depends(allow("air"))):
    show = await _own_show(sid, user)
    starts = [b for b in show["blocks"] if b["type"] == "start"]
    chosen = [b for b in starts if b["id"] == body.block] if body.block else [b for b in starts if b["do"] == "hand"] or starts[:1]
    if not any(x["from"] == b["id"] for b in chosen for x in show["lines"]):
        raise HTTPException(status_code=400, detail="Draw a line from the start to another block first")
    if not body.rehearsal:
        await _check_start(show, user)
    elif await _loops(show, show):
        raise HTTPException(status_code=400, detail="This show has a loop that never waits. Put a Wait block in it")
    return await _order(show, "start", blocks=[b["id"] for b in chosen], rehearsal=body.rehearsal)

@api_router.post("/shows/{sid}/stop")
async def stop_show(sid: str, user: dict = Depends(allow("air"))):
    """Stops it and takes away what it put on screen. The camera and the sound stay as they are."""
    return await _order(await _own_show(sid, user), "stop")

@api_router.post("/shows/{sid}/next")
async def next_in_show(sid: str, body: ShowNextInput, user: dict = Depends(allow("air"))):
    """Do not wait any longer, for one path or for all."""
    return await _order(await _own_show(sid, user), "next", path=body.path)

@api_router.get("/shows/{sid}/run")
async def show_run(sid: str, user: dict = Depends(allow("view"))):
    show = await _own_show(sid, user)
    run = show.get("run")
    return {"now": _now_ms(), "on": show["on"], "last": show.get("last"),
            "run": run and {k: run[k] for k in ("id", "started_at", "rehearsal", "paths", "log")}}

@api_router.get("/studio/inputs")
async def list_studio_inputs(user: dict = Depends(allow("view"))):
    """The cameras, sound and outputs of every studio computer, also when it is off."""
    online = {s["computer"]: s for s in await db.studio_live.find({"user_id": user["id"], "seen_at": {"$gt": _seconds_ago(STUDIO_SILENT)}}).to_list(20)}
    known = await db.studio_inputs.find({"user_id": user["id"]}, {"_id": 0, "user_id": 0, "customer_id": 0}).sort("computer", 1).to_list(20)
    return {"studios": [{**k, "online": bool(online.get(k["computer"], {}).get("shows"))} for k in known],
            "old": [c for c, s in online.items() if not s.get("shows")]}  # these need an update

# ---- What a show puts on a scene ----
def _on_now() -> dict:
    return {"$or": [{"until": None}, {"until": {"$gt": _now_ms()}}]}

CUE_HTML = r"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}video,img{width:100%;height:100%;display:block}</style></head><body><script>
var CUE=__CUE__, el=document.createElement(CUE.kind==='video'?'video':'img');
el.style.objectFit=CUE.fit;
if(CUE.kind==='video'){
  el.autoplay=true; el.setAttribute('playsinline',''); el.muted=!CUE.sound;
}
el.src=CUE.url; document.body.appendChild(el);
// A browser may refuse sound that nobody asked for. Then the picture still plays.
if(CUE.kind==='video') el.play().catch(function(){ el.muted=true; el.play().catch(function(){}); });
</script></body></html>"""

@api_router.get("/public/scene/{token}/cue/{cue_id}", response_class=HTMLResponse)
async def public_cue(token: str, cue_id: str):
    scene = await _get_public_scene(token)
    cue = await db.show_cues.find_one({"id": cue_id, "scene_id": scene["id"], "user_id": scene.get("user_id")}, {"_id": 0})
    if not cue:
        raise HTTPException(status_code=404, detail="This is no longer on screen")
    owner, kind = scene.get("user_id"), cue["kind"]
    if kind in ("video", "image"):
        data = json.dumps({k: cue[k] for k in ("kind", "url", "fit", "sound")}).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
        return HTMLResponse(CUE_HTML.replace("__CUE__", data), headers=OVERLAY_HEADERS)
    doc = await find_owned("pancartes" if kind == "overlay" else "now_playing", owner, cue["ref"])
    if not doc:
        raise HTTPException(status_code=404, detail="This design no longer exists")
    if kind == "now_playing":
        return HTMLResponse(await _render_overlay_html(await _get_public_now_playing(doc["public_token"]), doc["public_token"], "now-playing"), headers=OVERLAY_HEADERS)
    for el in doc.get("elements", []):
        said = cue["texts"].get(str(el.get("id")))
        if el.get("type") == "text" and said:
            el["props"] = {**(el.get("props") or {}), "text": said}
    return HTMLResponse(await _render_overlay_html(_pancarte_as_scene(doc), doc["public_token"], "overlay"), headers=OVERLAY_HEADERS)

# ---- Orders for a Studio ----
CUE_FRESH = 5  # seconds. A cut that comes later than this would only surprise people
CUE_LISTEN = 15

@api_router.get("/studio/cues")
async def studio_cues(computer: Computer = "", user: dict = Depends(get_studio_user)):
    """The Studio waits here, so an order arrives within a few tenths of a second."""
    mine = {"user_id": user["id"], "computer": computer, "state": "new"}
    end = time.monotonic() + CUE_LISTEN
    while True:
        cues = []
        while cue := await db.studio_cues.find_one_and_update({**mine, "at": {"$gt": _seconds_ago(CUE_FRESH)}}, {"$set": {"state": "sent"}}, sort=[("order", 1)]):
            cues.append({"id": cue["id"], **cue["cue"]})
        if cues or time.monotonic() > end:
            return cues
        await asyncio.sleep(0.15)

class StudioAnswer(BaseModel):
    busy: bool = False  # somebody just cut by hand
    error: str = Field("", max_length=500)

@api_router.post("/studio/cues/{cue_id}")
async def studio_cue_done(cue_id: str, body: StudioAnswer, user: dict = Depends(get_studio_user)):
    await db.studio_cues.update_one({"id": cue_id, "user_id": user["id"], "state": "sent"}, {"$set": {"state": "done", "answer": body.model_dump()}})
    return {"ok": True}

# ---- Running them ----
class ShowIO:
    """Carries out the blocks of one show. shows.step decides when."""
    def __init__(self, show: dict, rehearsal: bool):
        self.show, self.owner, self.rehearsal, self._hold = show, show["user_id"], rehearsal, None

    async def hold(self) -> dict:
        if self._hold is None:
            self._hold = await _auto_hold(self.owner, self.show.get("workspace_id"))
        return self._hold

    async def blocked(self, b: dict) -> str:
        """Nothing comes on screen by itself while somebody speaks, and nothing touches the picture
        in the minutes after a cut by hand. The same rules as for flows and automatic cuts."""
        if self.rehearsal:
            return ""
        if b["type"] == "camera":
            return "cutting" if (await self.hold())["cutting"] else ""
        shows_something = b["type"] in shows.SHOWS_SOMETHING and b["do"] == "show" or b["type"] == "flow" and b["do"] == "play"
        if not shows_something or b["over_talk"]:
            return ""
        if b["type"] == "flow" and ((await find_owned("flows", self.owner, b["flow_id"])) or {}).get("overTalk"):
            return ""
        hold = await self.hold()
        return next((why for why in ("held", "talking", "cutting") if hold[why]), "")

    async def perform(self, b: dict, path: dict, now: int, forced: bool) -> dict:
        kind, do, got = b["type"], b["do"], await _check_block(b, self.owner, await self.customer())
        until = now + round(b["seconds"] * 1000) if b["seconds"] else None
        stay = {"until": until} if until and not b["go_on"] else {}
        if kind == "start":
            return {}
        if kind == "wait":
            if do == "seconds":
                return {"until": until or now}
            if do == "time":
                return {"until": shows.next_clock(b["begin"], self.show["zone"], now)}
            if do == "data":
                path["before"] = await source_value(self.owner, b)
            return {"for": do}
        if kind == "check":
            if do == "talking":
                yes = (await self.hold())["talking"]
            elif do == "time":
                local = datetime.now(ZoneInfo(self.show["zone"]))
                yes = shows.between(local.hour * 60 + local.minute, b["begin"], b["end"])
            else:
                yes = shows.data_is(b, (await resolve_source_values(got["source"])).get(b["field"]))
            return {"port": "yes" if yes else "no"}
        if kind == "flow":
            seconds = shows.flow_seconds(got["flow"]) if do == "play" else None
            if not self.rehearsal:
                await (trigger_flow if do == "play" else stop_flow)(b["flow_id"], {"id": self.owner})
            return {"until": now + round(seconds * 1000)} if seconds and not b["go_on"] else {}
        if self.rehearsal:
            return stay if do == "show" else {}
        if kind in shows.STUDIO_TYPES:
            return {"ask": await self.ask_studio(b, forced)}
        if kind == "screens":
            return await self.on_screens(b, got["wall"], until, stay)
        if do == "hide":
            await db.show_cues.delete_many({"show_id": self.show["id"], "user_id": self.owner, "scene_id": b["scene_id"], **({"ref": b["ref"]} if b["ref"] else {})})
            return {}
        size = got.get("doc") or got["scene"]
        cue = {"id": uuid.uuid4().hex, "user_id": self.owner, "show_id": self.show["id"], "scene_id": b["scene_id"], "at": now, "until": until,
               "width": size.get("width") or 1920, "height": size.get("height") or 1080, **{k: b[k] for k in ("kind", "ref", "url", "texts", "fit", "sound")}}
        await db.show_cues.delete_many({"user_id": self.owner, "until": {"$ne": None, "$lt": now - 60_000}})
        await db.show_cues.insert_one(dict(cue))
        path["cue"] = cue["id"]
        return stay

    async def on_screens(self, b: dict, wall: dict, until: Optional[int], stay: dict) -> dict:
        place = {"id": wall["id"], "user_id": self.owner}
        key = b["screen_id"] or "all"
        if b["do"] == "back":
            await db.screens.update_one(place, {"$unset": {f"takeover.{key}" if b["screen_id"] else "takeover": ""}})
            return {}
        new = {"show_id": self.show["id"], "item": b["item"], "until": until}
        await db.screens.update_one(place, {"$set": {f"takeover.{key}": new} if b["screen_id"] else {"takeover": {"all": new}}})
        return stay

    async def customer(self) -> Optional[str]:
        return await _customer_of(self.owner, self.show.get("workspace_id"))

    async def ask_studio(self, b: dict, forced: bool) -> str:
        studio = await everything.studio_live.find_one({"user_id": self.owner, "computer": b["computer"], **_equipment_for(await self.customer()),
                                                        "seen_at": {"$gt": _seconds_ago(STUDIO_SILENT)}}, sort=OWN_FIRST)
        if not studio:
            raise shows.Problem(f"Clara Frames Studio is not running on {b['computer']}")
        if not studio.get("shows"):
            raise shows.Problem(f"Clara Frames Studio on {b['computer']} needs an update")
        cue = {"id": uuid.uuid4().hex, "user_id": self.owner, "customer_id": studio.get("customer_id"), "computer": b["computer"], "state": "new", "at": datetime.now(timezone.utc),
               "order": time.time_ns(), "cue": {"type": b["type"], "forced": forced, **{k: b[k] for k in ("do", "target", "vmix", "fade", "volume")}}}
        await db.studio_cues.insert_one(dict(cue))
        return cue["id"]

    async def answer(self, cue_id: str) -> Optional[dict]:
        cue = await db.studio_cues.find_one({"id": cue_id, "user_id": self.owner})
        return cue.get("answer") if cue else {"error": "The Studio did not answer"}

    async def happened(self, b: dict, path: dict) -> bool:
        if path["wait_for"] == "quiet":
            return not (await self.hold())["talking"]
        if path["wait_for"] == "data":
            value = await source_value(self.owner, b)
            if value is None:
                return False
            if path.get("before") is None:
                path["before"] = value
            return shows.data_is(b, value) if b["match"] != "change" else shows.data_fires(b, path["before"], value)
        return False  # by hand: only Next

    async def leave(self, b: dict, path: dict):
        """Somebody pressed Next before the time was over, so what this block shows goes away too."""
        if path.get("cue"):
            await db.show_cues.delete_one({"id": path["cue"]})
        if b["type"] == "screens" and not self.rehearsal:
            await self.on_screens({**b, "do": "back"}, {"id": b["wall_id"]}, None, {})

async def _take_off(show: dict):
    """Takes away what a show put on the scenes and the screens."""
    mine = {"user_id": show["user_id"]}
    await db.show_cues.delete_many({**mine, "show_id": show["id"]})
    async for wall in db.screens.find({**mine, "takeover": {"$exists": True}}, {"id": 1, "takeover": 1}):
        gone = {f"takeover.{k}": "" for k, t in wall["takeover"].items() if t["show_id"] == show["id"]}
        if gone:
            await db.screens.update_one({**mine, "id": wall["id"]}, {"$unset": gone})

_source_looks: Dict[tuple, dict] = {}  # (owner, source) -> its last values, fetched next to the shows so nothing has to wait

async def source_value(owner: str, b: dict) -> Optional[str]:
    """The newest value of a field, or None when it is not known yet."""
    look = _source_looks.setdefault((owner, b["source_id"]), {"at": 0, "values": None, "task": None})

    async def fetch():
        source = await find_owned("sources", owner, b["source_id"])
        look["values"] = await resolve_source_values(source) if source else {}

    if time.monotonic() - look["at"] > 2 and (look["task"] is None or look["task"].done()):
        look["at"] = time.monotonic()
        look["task"] = asyncio.create_task(fetch())
        look["task"].add_done_callback(lambda t: t.cancelled() or t.exception() and logger.warning("Source for a show: %s", t.exception()))
    value = (look["values"] or {}).get(b["field"])
    return None if look["values"] is None else str("" if value is None else value)

_show_values: Dict[tuple, str] = {}  # (show, start block) -> the value at the last look

async def _starts_now(show: dict, now: int) -> List[str]:
    """The starts of this show that the clock or the data sets off. Changes show["fired"]."""
    out = []
    fired = show["fired"] = show.get("fired") or {}
    for b in show["blocks"]:
        if b["type"] != "start":
            continue
        if b["do"] in ("times", "every"):
            at = shows.clock_due(b, show["zone"], max(show.get("looked_at") or now, fired.get(b["id"], 0)), now)
            if at:
                fired[b["id"]] = at
                out.append(b["id"])
        elif b["do"] == "data" and b["source_id"] and b["field"]:
            value, key = await source_value(show["user_id"], b), (show["id"], b["id"])
            if value is None:
                continue
            if shows.data_fires(b, _show_values.get(key), value):
                out.append(b["id"])
            # An empty value is a gap in the source, not something to compare the next value with.
            if value.strip() or b["match"] != "change" or key not in _show_values:
                _show_values[key] = value
    return out

async def _tick_show(show: dict, orders: List[dict], now: int):
    before = json.dumps([show.get("run"), show.get("fired")])
    run, last = show.get("run"), None
    if show["on"]:
        begun = await _starts_now(show, now)
        if begun and not (run and run["rehearsal"]):  # somebody is trying it: nothing real starts now
            orders = [*orders, {"do": "start", "blocks": begun, "rehearsal": False}]
    else:
        for b in show["blocks"]:
            _show_values.pop((show["id"], b["id"]), None)
    for order in orders:
        if order["do"] == "stop":
            last, run = run, None
            await _take_off(show)
        elif order["do"] == "next" and run:
            shows.go(run, order["path"])
        elif order["do"] == "start":
            if run and run["rehearsal"] != order["rehearsal"]:
                last, run = run, None
            run = run or shows.new_run(show, now, order["rehearsal"])
            for block_id in order["blocks"]:
                if any(b["id"] == block_id for b in run["blocks"]):
                    shows.begin(run, block_id, now)
    if run:
        await shows.step(run, now, ShowIO({**show, "zone": run["zone"]}, run["rehearsal"]))
        if not run["paths"]:
            last, run = run, None
    change = {}
    if json.dumps([run, show.get("fired")]) != before:
        change.update(run=run, fired=show.get("fired"))
    if last:
        change["last"] = {"ended_at": now, "rehearsal": last["rehearsal"], "log": last["log"]}
    if show["on"] and now - (show.get("looked_at") or 0) > 10_000:
        change["looked_at"] = now
    if change:
        await db.shows.update_one({"id": show["id"], "user_id": show["user_id"]}, {"$set": change})

async def shows_tick() -> bool:
    """One look at every show that runs or can start. True when there is something to do."""
    orders: Dict[str, list] = {}
    for order in await db.show_orders.find({}).sort("at", 1).to_list(500):
        await db.show_orders.delete_one({"_id": order["_id"]})
        if time.time_ns() - order["at"] < 10e9:  # nobody expects an old order to be carried out
            orders.setdefault(order["show_id"], []).append(order)
    found = await db.shows.find({"$or": [{"on": True}, {"run": {"$ne": None}}, {"id": {"$in": list(orders)}}]}, {"_id": 0}).to_list(1000)
    for show in found:
        try:
            await _tick_show(show, orders.get(show["id"], []), _now_ms())
        except Exception:
            logger.exception("Show %s", show["id"])
    return any(s.get("run") for s in found) or bool(orders)

LEAD_SECONDS = 6

async def _leads(me: str) -> bool:
    """Whether this process runs the shows. Another one takes over when it stops."""
    now = datetime.now(timezone.utc)
    until = {"$set": {"by": me, "until": now + timedelta(seconds=LEAD_SECONDS)}}
    if await db.locks.find_one_and_update({"_id": "shows", "$or": [{"by": me}, {"until": {"$lt": now}}]}, until):
        return True
    if await db.locks.find_one({"_id": "shows"}):
        return False
    try:
        await db.locks.insert_one({"_id": "shows", **until["$set"]})
        return True
    except DuplicateKeyError:
        return False

async def run_shows():
    me = uuid.uuid4().hex
    try:
        while True:
            busy = False
            try:
                if await _leads(me):
                    busy = await shows_tick()
            except Exception:
                logger.exception("Shows")
            await asyncio.sleep(0.2 if busy else 0.5)
    finally:
        await db.locks.delete_one({"_id": "shows", "by": me})

# ---------------------------------------------------------------------------
# Cloud: broadcasts from this server, without a computer in the studio (see cloud.py)
# ---------------------------------------------------------------------------
CLOUD_SOURCES = {"scene": "scenes", "overlay": "pancartes", "now_playing": "now_playing", "video": "media"}
MAX_CLOUD_STREAMS = 50
BROADCASTS: Dict[str, cloud.Broadcast] = {}

class CloudSource(BaseModel):
    kind: Literal["scene", "overlay", "now_playing", "video"]
    id: str = Field(max_length=100)

class CloudDest(BaseModel):
    kind: Literal["rtmp", "clara"]
    url: str = Field("", max_length=500)
    site: str = Field("", max_length=100)       # of Clara
    endpoint: str = Field("", max_length=100)
    endpoint_name: str = Field("", max_length=200)

class CloudInput(BaseModel):
    workspace_id: str = Field(max_length=100)
    name: str = Field(min_length=1, max_length=100)
    source: CloudSource
    background: str = Field("#000000", pattern=r"^#[0-9a-fA-F]{6}$")
    sound_url: str = Field("", max_length=1000)
    format: Literal["720p25", "1080p25"] = "720p25"
    timezone: str = Field("Europe/Brussels", max_length=60)
    dest: CloudDest
    key: Optional[str] = Field(None, max_length=500)    # None: keep the saved one

def _cloud_problem(e: Exception, status: int = 400) -> HTTPException:
    return HTTPException(status_code=status, detail=str(e))

def _cloud_view(doc: dict) -> dict:
    """What the page may know. The stream key never leaves the server."""
    running = BROADCASTS.get(doc["id"])
    out = {k: doc.get(k) for k in ("id", "workspace_id", "name", "source", "background", "sound_url", "format", "dest", "on", "notes")}
    out.update(volume=doc.get("volume", 1.0), muted=doc.get("muted", False), processing=sound_processing.clean({}, doc.get("processing")))
    out.update(has_key=bool(doc.get("key")), state="stopped", error=doc.get("error", ""), since=None, cpu=0, fps=None, light=False, plain=False)
    if doc.get("on"):
        out.update(state="starting", error="")
        if running:
            out.update(state=running.state, error=running.error if running.state != "running" else "", since=running.live_since, cpu=running.cpu, fps=running.fps, light=running.light, drawn=running.drawn, plain=running.plain)
    return out

async def _my_broadcast(sid: str, user: dict) -> dict:
    doc = await find_owned("cloud_streams", user["id"], sid)
    if not doc:
        raise HTTPException(status_code=404, detail="Broadcast not found")
    return doc

async def _cloud_note(sid: str, text: str):
    note = {"at": datetime.now(timezone.utc).isoformat(), "text": text}
    await db.cloud_streams.update_one({"id": sid}, {"$push": {"notes": {"$each": [note], "$slice": -10}}})

async def _cloud_fields(body: CloudInput, user: dict) -> dict:
    item = await find_owned(CLOUD_SOURCES[body.source.kind], user["id"], body.source.id)
    if not item or (body.source.kind == "video" and not item.get("is_video")):
        raise HTTPException(status_code=400, detail="Choose what to show")
    if body.sound_url and (urlsplit(body.sound_url).scheme != "https" or not urlsplit(body.sound_url).hostname):
        raise HTTPException(status_code=400, detail="The address of the sound must start with https://")
    try:
        ZoneInfo(body.timezone)
    except (ValueError, KeyError, OSError):
        raise HTTPException(status_code=400, detail="Unknown time zone")
    fields = body.model_dump(exclude={"key"})
    if body.dest.kind == "clara":
        if not body.dest.endpoint or not await db.cloud_clara.find_one({"user_id": user["id"], "id": body.dest.site}):
            raise HTTPException(status_code=400, detail="Choose a video endpoint of Clara")
        fields["dest"]["url"] = ""
    else:
        try:
            fields["dest"]["url"] = cloud.check_server(body.dest.url)
        except cloud.Problem as e:
            raise _cloud_problem(e)
    if body.key is not None:
        key = body.key.strip()
        if re.search(r"\s", key) or not key.isprintable():
            raise HTTPException(status_code=400, detail="This is not a stream key")
        fields["key"] = cloud.seal(key, JWT_SECRET) if key else ""
    return fields

@api_router.get("/cloud")
async def list_cloud(workspace_id: Optional[str] = None, user: dict = Depends(allow("studio"))):
    mine = {"user_id": user["id"], **({"workspace_id": workspace_id} if workspace_id else {})}
    docs = await db.cloud_streams.find(mine).sort("created_at", 1).to_list(MAX_CLOUD_STREAMS)
    return {"streams": [_cloud_view(d) for d in docs], "server": cloud.TOOLS.state if cloud.TOOLS.check.get("works", True) else "failed",
            "capacity": cloud.CAPACITY, "used": await _cloud_used(),
            "clara": list({c["id"]: c for c in await db.cloud_clara.find({"user_id": user["id"]}, {"_id": 0, "id": 1, "name": 1}).to_list(100)}.values())}

async def _cloud_used(but: str = "") -> int:
    on = await everything.cloud_streams.find({"on": True, "id": {"$ne": but}}, {"format": 1}).to_list(100)
    return sum(cloud.FORMATS[d["format"]][4] for d in on)

@api_router.get("/cloud/sound")
async def cloud_sound(processing: str = Query("", max_length=100), user: dict = Depends(allow("studio"))):
    """The sound of my broadcasts for the meters, and the sound processing of one of them. Asked every second, so it doesn't touch the broadcasts in the database."""
    projects = scope.here().projects
    return {sid: {"levels": b.sound(), "processing": list(b.processed) if sid == processing else []} for sid, b in list(BROADCASTS.items())
            if b.spec["user_id"] == user["id"] and (projects is None or b.spec.get("workspace_id") in projects)}

@api_router.post("/cloud/streams")
async def create_cloud_stream(body: CloudInput, user: dict = Depends(allow("studio"))):
    if await db.cloud_streams.count_documents({"user_id": user["id"]}) >= MAX_CLOUD_STREAMS:
        raise HTTPException(status_code=400, detail="Remove a broadcast first")
    doc = {"id": str(uuid.uuid4()), "user_id": user["id"], "key": "", **await _cloud_fields(body, user), "on": False, "notes": [],
           "page_token": secrets.token_urlsafe(32), "created_at": datetime.now(timezone.utc).isoformat()}
    await db.cloud_streams.insert_one(dict(doc))
    return _cloud_view(doc)

@api_router.put("/cloud/streams/{sid}")
async def update_cloud_stream(sid: str, body: CloudInput, user: dict = Depends(allow("studio"))):
    """What is on screen can change during the broadcast. Where it goes and the format can't."""
    old = await _my_broadcast(sid, user)
    fields = await _cloud_fields(body, user)
    if old["on"] and (body.key or body.format != old["format"] or fields["dest"] != old["dest"]):
        raise HTTPException(status_code=409, detail="Stop the broadcast before you change where it goes or its quality")
    if urlsplit(fields["dest"]["url"]).hostname != urlsplit(old["dest"]["url"]).hostname:
        fields.setdefault("key", "")  # a saved key never goes to another server
    await db.cloud_streams.update_one({"id": sid}, {"$set": fields})
    return _cloud_view({**old, **fields})

class CloudVolume(BaseModel):
    volume: Optional[float] = Field(None, ge=0, le=1.5)
    muted: Optional[bool] = None

@api_router.put("/cloud/streams/{sid}/volume")
async def set_cloud_volume(sid: str, body: CloudVolume, user: dict = Depends(allow("studio"))):
    """How loud it goes out. Also while it is on air."""
    doc = {**await _my_broadcast(sid, user), **body.model_dump(exclude_none=True)}
    await db.cloud_streams.update_one({"id": sid}, {"$set": {k: doc[k] for k in ("volume", "muted") if k in doc}})
    if running := BROADCASTS.get(sid):
        await asyncio.to_thread(running.set_sound, volume=0.0 if doc.get("muted") else doc.get("volume", 1.0))
    return _cloud_view(doc)

class CloudBand(BaseModel):
    amount: float
    gain: float
    limit: float = 0    # dB. 0: no limiter

class CloudProcessing(BaseModel):
    on: Optional[bool] = None
    preset: Optional[str] = Field(None, max_length=30)
    level: Optional[bool] = None
    rumble: Optional[bool] = None
    width: Optional[float] = None
    loudness: Optional[int] = None      # left out: keep it. null: no fixed loudness
    bands: Optional[List[CloudBand]] = Field(None, max_length=sound_processing.BANDS)

class SoundPreset(CloudProcessing):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    workspace_id: str = Field(max_length=100)

@api_router.get("/sound-presets")
async def list_sound_presets(workspace_id: str, user: dict = Depends(allow("studio"))):
    return await db.sound_presets.find({"user_id": user["id"], "workspace_id": workspace_id}, {"_id": 0, "user_id": 0, "workspace_id": 0}).sort("name", 1).to_list(200)

@api_router.post("/sound-presets")
async def save_sound_preset(body: SoundPreset, user: dict = Depends(allow("studio"))):
    """Settings of the sound processing under a name. The same name again replaces it."""
    try:
        settings = sound_processing.clean(body.model_dump(exclude_unset=True))
    except ValueError:
        raise HTTPException(status_code=400, detail="These settings for the sound do not exist")
    settings = {k: settings[k] for k in ("level", "rumble", "width", "loudness", "bands")}
    mine = {"user_id": user["id"], "workspace_id": body.workspace_id, "name": body.name}
    old = await db.sound_presets.find_one(mine, {"id": 1})
    if old:
        await db.sound_presets.update_one({"id": old["id"], "user_id": user["id"]}, {"$set": settings})
    elif await db.sound_presets.count_documents({"user_id": user["id"], "workspace_id": body.workspace_id}) >= 100:
        raise HTTPException(status_code=400, detail="There are 100 presets already. Delete one first")
    pid = old["id"] if old else secrets.token_hex(8)
    if not old:
        await db.sound_presets.insert_one({"id": pid, **mine, **settings})
    return {"id": pid, "name": body.name, **settings}

@api_router.delete("/sound-presets/{pid}")
async def delete_sound_preset(pid: str, user: dict = Depends(allow("studio"))):
    """Broadcasts that use it keep their sound."""
    await db.sound_presets.delete_one({"id": pid, "user_id": user["id"]})
    return {"ok": True}

@api_router.put("/cloud/streams/{sid}/processing")
async def set_cloud_processing(sid: str, body: CloudProcessing, user: dict = Depends(allow("studio"))):
    """The sound processing of a broadcast (studio/clara_studio/processing.py). Also while it is on air."""
    doc = await _my_broadcast(sid, user)
    try:
        settings = sound_processing.clean(body.model_dump(exclude_unset=True), doc.get("processing"))
    except ValueError:
        raise HTTPException(status_code=400, detail="These settings for the sound do not exist")
    await db.cloud_streams.update_one({"id": sid}, {"$set": {"processing": settings}})
    if running := BROADCASTS.get(sid):
        await asyncio.to_thread(running.set_sound, settings)
    return _cloud_view({**doc, "processing": settings})

@api_router.delete("/cloud/streams/{sid}")
async def delete_cloud_stream(sid: str, user: dict = Depends(allow("studio"))):
    if (await _my_broadcast(sid, user))["on"]:
        raise HTTPException(status_code=409, detail="Stop the broadcast first")
    await db.cloud_streams.delete_one({"id": sid})
    return {"ok": True}

@api_router.post("/cloud/streams/{sid}/start")
async def start_cloud_stream(sid: str, user: dict = Depends(allow("studio"))):
    doc = await _my_broadcast(sid, user)
    if doc["on"]:
        return _cloud_view(doc)
    if await _cloud_used() + cloud.FORMATS[doc["format"]][4] > cloud.CAPACITY:
        raise HTTPException(status_code=409, detail="The server is already sending as much as it may. Stop another broadcast, or choose 720p")
    if cloud.too_busy():
        raise HTTPException(status_code=503, detail="The server is too busy for a broadcast now. Try again later")
    if doc["dest"]["kind"] == "rtmp":
        try:
            await asyncio.to_thread(cloud.check_public, doc["dest"]["url"])
        except cloud.Problem as e:
            raise _cloud_problem(e)
        if not doc["key"] and urlsplit(doc["dest"]["url"]).path.strip("/").count("/") < 1:
            raise HTTPException(status_code=400, detail="Fill in the stream key first")
    now = datetime.now(timezone.utc)
    start = {"on": True, "machine": cloud.this_machine(), "started_at": now.isoformat(), "alive_at": None, "error": "", "notes": []}
    won = await db.cloud_streams.update_one({"id": sid, "on": False}, {"$set": start})
    # Two at the same moment both see room. The last one to look steps back.
    if won.modified_count and await _cloud_used() > cloud.CAPACITY:
        await db.cloud_streams.update_one({"id": sid}, {"$set": {"on": False}})
        raise HTTPException(status_code=409, detail="The server is already sending as much as it may")
    return _cloud_view({**doc, **start})

@api_router.post("/cloud/streams/{sid}/stop")
async def stop_cloud_stream(sid: str, user: dict = Depends(allow("studio"))):
    doc = await _my_broadcast(sid, user)
    await db.cloud_streams.update_one({"id": sid}, {"$set": {"on": False, "error": ""}})
    return _cloud_view({**doc, "on": False, "error": ""})

@api_router.get("/cloud/streams/{sid}/picture")
async def cloud_picture(sid: str, user: dict = Depends(allow("studio"))):
    await _my_broadcast(sid, user)
    running = BROADCASTS.get(sid)
    jpeg = running and await asyncio.to_thread(running.picture)
    return Response(jpeg, media_type="image/jpeg") if jpeg else Response(status_code=204)

# ---- The sites of Clara that a broadcast from the server can go to ----
class CloudClaraInput(BaseModel):
    key: str = Field("", max_length=200)
    site: str = Field("", max_length=100)
    name: str = Field("", max_length=100)

async def _ask_clara(user: dict, body: CloudClaraInput, method: str = "GET", path: str = "", data=None):
    try:
        key = body.key.strip() or await _clara_key(user["id"], body.site)
        return await asyncio.to_thread(call_clara, key, method, path, data)
    except cloud.Problem as e:
        raise _cloud_problem(e)
    except ClaraError as e:
        raise HTTPException(status_code=400, detail=f"{e}. Make a new one in Clara" if e.code == 401 else str(e))

async def _clara_key(owner: str, site: str) -> str:
    doc = await db.cloud_clara.find_one({"user_id": owner, "id": site})
    if not doc:
        raise cloud.Problem("This site of Clara is not connected any more")
    return cloud.unseal(doc["key"], JWT_SECRET)

@api_router.post("/cloud/clara/connect_clara")
async def cloud_connect_clara(body: CloudClaraInput, user: dict = Depends(allow("studio"))):
    if not body.key.strip():
        raise HTTPException(status_code=400, detail="Fill in the connection key")
    site = (await _ask_clara(user, body))["site"]
    await db.cloud_clara.update_one({"user_id": user["id"], "customer_id": user["customer_id"], "id": str(site["id"])}, {"$set": {
        "name": str(site["name"]), "key": cloud.seal(body.key.strip(), JWT_SECRET)}}, upsert=True)
    return str(site["id"])

@api_router.post("/cloud/clara/disconnect_clara")
async def cloud_disconnect_clara(body: CloudClaraInput, user: dict = Depends(allow("studio"))):
    if await db.cloud_streams.find_one({"user_id": user["id"], "dest.kind": "clara", "dest.site": body.site}):
        raise HTTPException(status_code=409, detail="Remove the broadcasts to this site first")
    await db.cloud_clara.delete_many({"user_id": user["id"], "id": body.site})
    return None

@api_router.post("/cloud/clara/clara_endpoints")
async def cloud_clara_endpoints(body: CloudClaraInput, user: dict = Depends(allow("studio"))):
    return (await _ask_clara(user, CloudClaraInput(site=body.site)))["endpoints"]

@api_router.post("/cloud/clara/add_clara_endpoint")
async def cloud_add_clara_endpoint(body: CloudClaraInput, user: dict = Depends(allow("studio"))):
    return await _ask_clara(user, CloudClaraInput(site=body.site), "POST", "/endpoints", {"name": body.name.strip() or "Live"})

# ---- The page that the browser on the server shows ----
CLOUD_HTML = """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:#000;cursor:none}
iframe{position:absolute;border:0;transform-origin:0 0;background:transparent}
</style></head><body><script>
var frame=null, shown='', sound=null, playing='', last=null;
// How large the page draws itself. When it stays under 25 pictures a second it draws smaller, and the browser enlarges that:
// drawn pictures get a little softer, texts stay sharp, and the broadcast goes on. It comes back when there is enough room.
var SIZES=[1,0.75,0.5], size=0, slow=0, roomy=0, patience=60, raised=-1e9, calm=performance.now()+20000;
function judge(rate, t){
  if(t<calm) return;
  slow=rate<27?slow+1:0; roomy=rate>=45?roomy+1:0;
  if(slow>=2 && size<SIZES.length-1){
    if(t-raised<120000) patience=Math.min(patience*2,1800);  // it was too early to go back up
    resize(size+1, t);
  } else if(size && roomy*4>=patience){ raised=t; resize(size-1, t); }
}
function resize(to, t){ size=to; slow=roomy=0; calm=t+5000; if(last) place(last); }
function place(now){
  last=now;
  if(!frame) return;
  var s=Math.min(innerWidth/now.width, innerHeight/now.height);
  frame.style.width=now.width+'px'; frame.style.height=now.height+'px';
  var q=SIZES[size]; s*=q;
  frame.style.left=(innerWidth/s-now.width/q)/2+'px'; frame.style.top=(innerHeight/s-now.height/q)/2+'px';
  frame.style.transform=q<1?'scale('+1/q+')':'';
  // Not transform: then the page draws itself in its full size first, and that is most of the work without a graphics card.
  frame.style.zoom=s;
}
function show(now){
  document.body.style.background=now.background;
  if(shown!==now.src){
    // The old one stays until the new one is there.
    shown=now.src; calm=performance.now()+20000; slow=0;
    var old=frame, next=document.createElement('iframe');
    next.allow='autoplay; encrypted-media';
    next.onload=function(){
      var there=false;
      try{ there=!!next.contentDocument.getElementById('stage'); }catch(e){}
      if(there){ if(old&&old!==next) old.remove(); old=null; return; }
      if(frame===next) setTimeout(function(){ if(frame===next){ next.remove(); frame=old; shown=''; } }, 2000);
    };
    frame=next; next.src=now.src; document.body.appendChild(next);
  }
  place(now);
  if(playing!==now.sound){
    playing=now.sound; if(sound){ sound.pause(); sound.removeAttribute('src'); sound=null; }
    if(playing) listen();
  }
}
function listen(){
  var a=sound=new Audio(playing), again=function(){ if(sound===a){ sound=null; setTimeout(function(){ if(!sound&&playing) listen(); }, 3000); } };
  a.onerror=again; a.onended=again; a.play().catch(again);
  // A live stream that runs dry for a moment goes on where it was, so from then on it is later than the picture.
  // What came in meanwhile is still waiting: play a little faster until it is as late as at the start.
  var began=null, usual=0, steady=0;
  // A server can keep the line open without sending anything, as when the radio itself starts again. That gives no error, so it would stay silent for good.
  var at=-1, moved=performance.now();
  var watch=setInterval(function(){
    if(sound!==a){ clearInterval(watch); return; }
    if(a.currentTime!==at){ at=a.currentTime; moved=performance.now(); }
    else if(performance.now()-moved>10000){ a.onerror=a.onended=null; a.pause(); a.removeAttribute('src'); a.load(); again(); return; }
    if(isFinite(a.duration) || a.paused || a.readyState<3 || !a.buffered.length){ steady=0; a.playbackRate=1; return; }
    steady+=1; if(steady<5) return;
    var behind=performance.now()/1000-a.currentTime, ahead=a.buffered.end(a.buffered.length-1)-a.currentTime;
    if(began===null){ began=behind; usual=ahead; return; }
    if(a.playbackRate>1 && ahead<usual*0.6){ began=behind; a.playbackRate=1; return; }  // nothing more is waiting
    a.playbackRate=behind-began>(a.playbackRate>1?0.05:0.5)?1.02:1;
  }, 1000);
}
// Counts how often the page is really drawn. A page that is too heavy can't keep up.
var drawn=0, counted=performance.now(), fps='';
(function draw(){ drawn++; requestAnimationFrame(draw); })();
function ask(){
  var t=performance.now(); if(t-counted>4000){ var rate=drawn*1000/(t-counted); drawn=0; counted=t; judge(rate,t); fps='?fps='+rate.toFixed(1)+'&size='+SIZES[size]; }
  fetch(location.pathname+'/now'+fps,{cache:'no-store'}).then(function(r){ return r.ok?r.json():null; }).then(function(now){ if(now) show(now); })
    .catch(function(){}).then(function(){ setTimeout(ask,1000); });
}
ask();
</script></body></html>"""

TRIAL_TOKEN = secrets.token_urlsafe(32)
# Moving, so the trial costs about what a real broadcast costs.
TRIAL_HTML = """<!DOCTYPE html><html><body style="margin:0;overflow:hidden;background:#7380b6"><style>@keyframes go{to{transform:translateX(-50%)}}</style>
<div id="stage" style="font:120px sans-serif;color:#fff;white-space:nowrap;width:max-content;animation:go 20s linear infinite">Clara Frames Clara Frames Clara Frames Clara Frames</div></body></html>"""

async def _cloud_by_token(token: str) -> dict:
    if cloud.TRIAL and secrets.compare_digest(token.encode(), TRIAL_TOKEN.encode()):
        return {"id": "trial"}
    doc = await db.cloud_streams.find_one({"page_token": token, "on": True}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Not found")
    return doc

@api_router.get("/public/cloud/{token}", response_class=HTMLResponse)
async def public_cloud_page(token: str):
    await _cloud_by_token(token)
    return HTMLResponse(CLOUD_HTML, headers=OVERLAY_HEADERS)

@api_router.get("/public/cloud/{token}/now")
async def public_cloud_now(token: str, fps: Optional[float] = Query(None, ge=0, le=1000), size: float = Query(1, ge=0.1, le=1)):
    doc = await _cloud_by_token(token)
    if running := cloud.TRIAL if doc["id"] == "trial" else BROADCASTS.get(doc["id"]):
        running.seen, running.fps, running.drawn = time.monotonic(), fps, size
    if doc["id"] == "trial":
        return {"src": f"/api/public/cloud/{token}/video", "width": 1920, "height": 1080, "background": "#000000", "sound": ""}
    kind = doc["source"]["kind"]
    item = await find_owned(CLOUD_SOURCES[kind], doc["user_id"], doc["source"]["id"]) or {}
    if not item:
        src = "about:blank"
    elif kind == "video":
        src = f"/api/public/cloud/{token}/video?{item['id']}"
    else:
        path = {"scene": "scene", "overlay": "overlay", "now_playing": "now-playing"}[kind]
        src = f"/api/public/{path}/{item['public_token']}/overlay"
    return JSONResponse({"src": src,
                         "width": item.get("width") or 1920, "height": item.get("height") or 1080,
                         "background": doc["background"], "sound": doc["sound_url"]}, headers={"Cache-Control": "no-store"})

@api_router.get("/public/cloud/{token}/video", response_class=HTMLResponse)
async def public_cloud_video(token: str):
    """A video of the library on its own, again and again and with its sound."""
    doc = await _cloud_by_token(token)
    if doc["id"] == "trial":
        return HTMLResponse(TRIAL_HTML, headers=OVERLAY_HEADERS)
    item = await find_owned("media", doc["user_id"], doc["source"]["id"]) if doc["source"]["kind"] == "video" else None
    if not item:
        raise HTTPException(status_code=404, detail="Not found")
    return HTMLResponse('<!DOCTYPE html><html><body style="margin:0;overflow:hidden"><video id="stage" autoplay loop playsinline '
                        f'style="width:100vw;height:100vh;object-fit:contain" src="{html.escape(item["url"])}"></video></body></html>', headers=OVERLAY_HEADERS)

# ---- Start, continue and stop ----
async def _start_broadcast(doc: dict):
    if doc.get("machine") != cloud.this_machine():
        # A copy of the database on the backup server, or the machine itself started again.
        await db.cloud_streams.update_one({"id": doc["id"]}, {"$set": {"on": False, "error": "The server was restarted. Start the broadcast again"}})
        return
    try:
        clara = doc["dest"]["kind"] == "clara"
        key = await _clara_key(doc["user_id"], doc["dest"]["site"]) if clara else cloud.unseal(doc["key"], JWT_SECRET) if doc["key"] else ""
    except cloud.Problem as e:
        await db.cloud_streams.update_one({"id": doc["id"]}, {"$set": {"on": False, "error": str(e)}})
        return
    spec = {"id": doc["id"], "user_id": doc["user_id"], "workspace_id": doc.get("workspace_id"), "name": doc["name"], "format": doc["format"], "timezone": doc["timezone"],
            "volume": doc.get("volume", 1.0), "muted": doc.get("muted", False), "processing": doc.get("processing"),
            "dest": doc["dest"], "endpoint": doc["dest"]["endpoint"]}
    broadcast = BROADCASTS[doc["id"]] = cloud.Broadcast(spec, _cloud_page(doc["page_token"]), key)
    broadcast.start()

async def _follow_broadcast(doc: dict, told: dict):
    """Remembers when it was last on air, so a gap is never silent."""
    running = BROADCASTS[doc["id"]]
    now, live = datetime.now(timezone.utc), running.state == "running"
    before = told.get(doc["id"], "first")
    told[doc["id"]] = running.state
    if live and before != "running" and doc.get("alive_at"):
        gap = round((now - datetime.fromisoformat(doc["alive_at"])).total_seconds())
        why = "Clara Frames was updated" if before in ("first", "starting") else "the connection was lost"
        await _cloud_note(doc["id"], f"Off air for {gap} seconds, because {why}. It continued by itself.")
    if live and (before != "running" or not doc.get("alive_at") or (now - datetime.fromisoformat(doc["alive_at"])).total_seconds() > 5):
        await db.cloud_streams.update_one({"id": doc["id"]}, {"$set": {"alive_at": now.isoformat()}})

async def cloud_tick(told: dict):
    on = {d["id"]: d for d in await db.cloud_streams.find({"on": True}, {"_id": 0}).to_list(100)}
    for sid in [s for s in BROADCASTS if s not in on]:
        broadcast = BROADCASTS.pop(sid)
        told.pop(sid, None)
        asyncio.get_running_loop().run_in_executor(None, broadcast.stop)
    for sid, doc in on.items():
        if sid not in BROADCASTS:
            await _start_broadcast(doc)
        else:
            await _follow_broadcast(doc, told)

def _cloud_page(token: str) -> str:
    return f"{os.environ.get('FRONTEND_URL', '').rstrip('/')}/api/public/cloud/{token}"

def _prepare_cloud():
    cloud.TOOLS.install()
    if cloud.TOOLS.ready() and not BROADCASTS:  # a broadcast that continues is a trial by itself
        cloud.TOOLS.try_out(_cloud_page(TRIAL_TOKEN))

async def run_cloud():
    told = {}
    if os.environ.get("CLOUD_INSTALL", "1") == "1":
        asyncio.get_running_loop().run_in_executor(None, _prepare_cloud)
    try:
        while True:
            try:
                await cloud_tick(told)
            except Exception:
                logger.exception("Cloud")
            await asyncio.sleep(1)
    finally:
        # An update of the website. They stay "on" in the database, so the new server continues them.
        await asyncio.gather(*(asyncio.to_thread(b.stop, 6, False) for b in BROADCASTS.values()), return_exceptions=True)
        BROADCASTS.clear()

# ---------------------------------------------------------------------------
# Startup
# ---------------------------------------------------------------------------
async def seed_admin():
    """First start only: make the admin from ADMIN_EMAIL and ADMIN_PASSWORD. Existing accounts are
    never touched, so a password or authenticator changed in the app stays changed."""
    admins = {"role": "admin", "disabled": {"$ne": True}}
    email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("ADMIN_PASSWORD", "")
    if not await db.users.count_documents(admins):
        if not email or len(password) < MIN_PASSWORD_LENGTH or is_leaked(password):
            logger.warning("There is no admin yet: set ADMIN_EMAIL and a strong ADMIN_PASSWORD (min. %s characters)",
                           MIN_PASSWORD_LENGTH)
        elif not await db.users.find_one({"email": email}):
            await db.users.insert_one({
                "email": email, "password_hash": hash_password(password), "name": "Admin", "role": "admin",
                # The first login asks to scan a QR code with an authenticator app.
                "totp_secret": pyotp.random_base32(), "mfa_enabled": False,
                "created_at": datetime.now(timezone.utc).isoformat()})
    # Older versions always made this admin with a password that is in the source code.
    if await db.users.count_documents({**admins, "email": {"$ne": "admin@example.com"}}):
        await db.users.update_one({"email": "admin@example.com"}, {"$set": {"disabled": True, "role": "user"}})

# The first overlays of one show: what the photo was, and its place in the circle. (photoShape, size, x, y)
FIRST_SHOW_PHOTOS = {("free", 78, 72.5, 50): (64, 74, 52), ("free", 96, 12, 52): (72, 12, 54), ("circle", 46, 50, 31): (46, 50, 31)}

async def round_show_photos():
    """Once, for the overlays of one show made on 29 December 2026: the photo in the GRK circle and no "Binnenkort".
    What somebody already changed stays."""
    first = {"style.content": "presenter", "style.ofShow": {"$gt": ""}, "created_at": {"$lt": "2026-12-29T04:00:00"}, "rounded": {"$exists": False}}
    async for d in db.now_playing.find(first, {"_id": 0, "id": 1, "style": 1}):
        style, change = d["style"], {"rounded": True, "updated_at": datetime.now(timezone.utc).isoformat()}
        place = FIRST_SHOW_PHOTOS.get(tuple(style.get(k) for k in ("photoShape", "photoSize", "photoX", "photoY")))
        if place:
            size, x, y = place
            change.update({"style.photoShape": "rings", "style.photoSize": size, "style.photoX": x, "style.photoY": y,
                           "style.ringCount": 10, "style.ringLine": 0.22, "style.pulse": 4})
        if str((style.get("nLabel") or {}).get("text", "")).startswith("Binnenkort"):
            change["style.nLabel.show"] = False
        await db.now_playing.update_one({"id": d["id"]}, {"$set": change})

async def startup():
    if len(JWT_SECRET) < 32:
        logger.warning("JWT_SECRET is short: use at least 32 random characters")
    await db.users.create_index("email", unique=True)
    await db.sources.create_index("user_id")
    await db.scenes.create_index("public_token", unique=True)
    await db.now_playing.create_index("public_token", unique=True)
    await db.screens.create_index("public_token", unique=True)
    await db.tvs.create_index("hash", unique=True)
    await db.tvs.create_index("wall_id")
    await db.tvs.create_index("expires_at", expireAfterSeconds=0)
    await db.workspaces.create_index("user_id")
    await db.forms.create_index("public_token")
    await db.submissions.create_index([("user_id", 1), ("workspace_id", 1), ("read", 1)])
    await db.rate_limits.create_index("key")
    await db.rate_limits.create_index("expires_at", expireAfterSeconds=0)
    await db.streamdeck_keys.create_index("hash")
    await db.studio_keys.create_index("hash")
    await db.clara_sync.create_index("hash")
    await db.clara_keys.create_index("hash")
    await db.clara_keys.create_index("expires_at", expireAfterSeconds=0)
    await db.clara_programs.create_index("hash")
    await db.clara_sync_files.create_index([("group", 1), ("name", 1)])
    await everything.clara_browser.create_index([("user_id", 1), ("customer_id", 1)], unique=True)
    await everything.clara_browser_files.create_index([("group", 1), ("name", 1)], unique=True)
    await db.studio_live.create_index("seen_at", expireAfterSeconds=86400)
    await db.studio_pictures.create_index("at", expireAfterSeconds=60)
    await db.studio_cues.create_index([("user_id", 1), ("computer", 1), ("state", 1)])
    await db.studio_cues.create_index("at", expireAfterSeconds=3600)
    for name, field in (("streamdeck_devices", "device_id"), ("studio_live", "computer"), ("studio_pictures", "computer"),
                        ("studio_inputs", "computer"), ("cloud_clara", "id")):
        # Two customers can have a computer with the same name. Before there were customers that was refused.
        await db[name].create_index([("user_id", 1), ("customer_id", 1), (field, 1)], unique=True)
        if f"user_id_1_{field}_1" in await db[name].index_information():
            await db[name].drop_index(f"user_id_1_{field}_1")
    await round_show_photos()
    await db.customers.create_index("user_id")
    await db.shows.create_index("user_id")
    await db.cloud_streams.create_index("user_id")
    await db.cloud_streams.create_index("page_token", unique=True)
    await db.show_cues.create_index("scene_id")
    await db.revoked_tokens.create_index("jti")
    await db.revoked_tokens.create_index("expires_at", expireAfterSeconds=0)
    await everything.noxdock_logins.create_index("expires_at", expireAfterSeconds=0)
    await seed_admin()

import mcp_server  # noqa: E402  the agents of Noxdock
api_router.include_router(mcp_server.router)
app.include_router(api_router)

ALLOWED_ORIGINS = [os.environ.get("FRONTEND_URL", "http://localhost:3000").rstrip("/")]
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

PUBLIC_PREFIX = "/api/public/"
MAX_BODY = 10 * 1024 * 1024
MAX_PUBLIC_BODY = 256 * 1024
MAX_UPLOAD_BODY = 55 * 1024 * 1024

def _max_body(path: str) -> int:
    if path.startswith(PUBLIC_PREFIX):
        return MAX_PUBLIC_BODY
    return MAX_UPLOAD_BODY if path in ("/api/uploads", "/api/overlays/upload", "/api/fonts/upload") else MAX_BODY

class GuardMiddleware:
    """Everything that holds for all requests: size limits, no writes from other websites,
    open CORS (without cookies) for the public endpoints, and security headers."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path, headers = scope["path"], Headers(scope=scope)
        public = path.startswith(PUBLIC_PREFIX)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                h = MutableHeaders(scope=message)
                h.setdefault("X-Content-Type-Options", "nosniff")
                h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
                h.setdefault("Strict-Transport-Security", "max-age=31536000")
                if public:
                    h["Access-Control-Allow-Origin"] = "*"
                    del h["Access-Control-Allow-Credentials"]
                else:
                    h.setdefault("Cache-Control", "no-store")
                    h.setdefault("X-Frame-Options", "DENY")
            await send(message)

        async def refuse(status: int, detail: str):
            await JSONResponse({"detail": detail}, status_code=status)(scope, receive, send_with_headers)

        if public and scope["method"] == "OPTIONS":
            return await Response(status_code=200, headers={
                "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                "Access-Control-Allow-Headers": "*",
                "Access-Control-Max-Age": "86400",
            })(scope, receive, send_with_headers)
        if (not public and scope["method"] not in ("GET", "HEAD", "OPTIONS")
                and headers.get("sec-fetch-site") == "cross-site" and headers.get("origin") not in ALLOWED_ORIGINS):
            return await refuse(403, "Requests from other websites are not allowed")

        limit = _max_body(path)
        if headers.get("content-length", "").isdigit() and int(headers["content-length"]) > limit:
            return await refuse(413, "The request is too large")
        size = 0

        async def limited_receive():
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > limit:  # sent without (or with a wrong) Content-Length
                raise HTTPException(status_code=413, detail="The request is too large")
            return message

        await self.app(scope, limited_receive, send_with_headers)

app.add_middleware(GuardMiddleware)
