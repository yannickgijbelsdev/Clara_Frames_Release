"""Clara Frames for the agents of Noxdock (MCP, Streamable HTTP, JSON answers only), at POST /api/mcp.

An agent comes with a pass of two minutes that Noxdock signs for every call (noxdock.read_agent), on the name of the colleague it
works for. It acts as that colleague's own account here: the tools call the same functions as the web app, so the roles (operator,
editor, presenter), customers and every other check hold in one place. There are no personal tokens.

Names that start with list_ or get_ only look. Noxdock asks somebody for an OK before it uses any other tool.
"""
import json
import logging
from typing import Any, Optional

from bson import ObjectId
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError

import noxdock
import scope

log = logging.getLogger("frames.mcp")
router = APIRouter(prefix="/mcp")
VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = ("Clara Frames makes what is on screen during a broadcast: scenes, overlays, flows, shows, messages and broadcasts from the "
                "server. Call list_projects first. Everything that starts, stops or shows something is live at once and the audience sees "
                "it: only do it when the user asks for it, and prefer a rehearsal when they want to try a show.")
CALLS, WINDOW = 300, 600
TOOLS = {}


class ToolError(Exception):
    pass


def tool(name: str, right: str, description: str, destructive: bool = False, **fields):
    """right: what the account needs here (server.MEMBER_RIGHTS). fields: name=(description, type, required)."""
    def keep(fn):
        props = {k: {"type": t, "description": d} for k, (d, t, _) in fields.items()}
        TOOLS[name] = {"fn": fn, "right": right, "description": description, "destructive": destructive, "reads": name.startswith(("list_", "get_")),
                       "schema": {"type": "object", "properties": props, "required": [k for k, (_, _, r) in fields.items() if r]}}
        return fn
    return keep


PROJECT = ("Id or name of a project, from list_projects. Empty: all projects", "string", False)


def _one(rows: list, ref: Any, what: str) -> dict:
    """The item with this id, or else the only one with this name."""
    ref = str(ref or "").strip()
    if not ref:
        raise ToolError(f"Say which {what}: its id or its name")
    for r in rows:
        if r["id"] == ref:
            return r
    named = [r for r in rows if (r.get("name") or "").strip().lower() == ref.lower()]
    if len(named) == 1:
        return named[0]
    raise ToolError(f"More than one {what} is called '{ref}'. Use the id" if named else f"No {what} '{ref}' that this account can reach")


async def _project(user: dict, ref: Any) -> Optional[str]:
    import server as S
    return _one(await S.list_workspaces(user=user), ref, "project")["id"] if str(ref or "").strip() else None


@tool("list_projects", "messages", "The projects this account can reach.")
async def _projects(user, a):
    import server as S
    return [{"id": w["id"], "name": w.get("name")} for w in await S.list_workspaces(user=user)]


@tool("list_scenes", "view", "The scenes of a project: what a broadcast program shows as a layer.", project=PROJECT)
async def _scenes(user, a):
    import server as S
    return [{"id": s["id"], "name": s.get("name"), "project": s.get("workspace_id"), "size": f"{s.get('width')}x{s.get('height')}", "elements": len(s.get("elements") or []),
             "flows": len(s.get("flows") or []), "updated_at": s.get("updated_at")} for s in await S.list_scenes(await _project(user, a.get("project")), user=user)]


@tool("list_flows", "view", "The flows: overlays that play one after another, by the clock or by hand.", project=PROJECT)
async def _flows(user, a):
    import server as S
    return [{"id": f["id"], "name": f.get("name"), "project": f.get("workspace_id"), "overlays": len(f.get("pancarte_ids") or []), "paused": bool(f.get("paused")),
             "played_by_hand": (f.get("live") or {}).get("state") == "live", "schedule": f.get("scheduleMode") if f.get("repeat") == "schedule" else f.get("repeat"),
             "times": f.get("scheduleTimes") or []} for f in await S.list_flows(await _project(user, a.get("project")), user=user)]


@tool("list_shows", "view", "The drawn shows, whether the clock may start them (on) and whether they run now.", project=PROJECT)
async def _shows(user, a):
    import server as S
    return [{"id": s["id"], "name": s["name"], "project": s["workspace_id"], "on": bool(s.get("on")), "running": s["running"], "rehearsal": s["rehearsal"]}
            for s in await S.list_shows(await _project(user, a.get("project")), user=user)]


async def _show(user, ref) -> dict:
    import server as S
    return _one(await S.list_shows(None, user=user), ref, "show")


SHOW = ("Id or name of the show, from list_shows", "string", True)


@tool("get_show", "view", "One show: its blocks, what is wrong with it, and what it did in its last run.", show=SHOW)
async def _get_show(user, a):
    import server as S
    sid = (await _show(user, a.get("show")))["id"]
    full, run = await S.get_show(sid, user=user), await S.show_run(sid, user=user)
    return {"id": sid, "name": full["name"], "on": full["on"], "running": full["running"], "blocks": [b["type"] for b in full["blocks"]],
            "problems": list(full["problems"].values()), "log": ((run["run"] or {}).get("log") or [])[-20:], "last": run.get("last")}


@tool("list_messages", "messages", "Messages that people sent through a form, newest first.", project=PROJECT, form=("Id or name of a form. Empty: all", "string", False),
      limit=("How many, 1 to 100. Normally 25", "integer", False))
async def _messages(user, a):
    import server as S
    ws = await _project(user, a.get("project"))
    forms = {f["id"]: f for f in await S.list_forms(ws, user=user)}
    fid = _one(list(forms.values()), a["form"], "form")["id"] if a.get("form") else None
    rows = await S.list_submissions(ws, fid, max(1, min(int(a.get("limit") or 25), 100)), user=user)
    return [{"id": m["id"], "form": (forms.get(m.get("form_id")) or {}).get("name"), "at": m.get("created_at"), "read": bool(m.get("read")), "on_screen": bool(m.get("bubble_at")),
             "in_ticker": bool(m.get("ticker")), "answers": m.get("data")} for m in rows]


@tool("list_screens", "view", "The groups of TVs, and whether they are black.", project=PROJECT)
async def _screens(user, a):
    import server as S
    return [{"id": w["id"], "name": w.get("name"), "project": w.get("workspace_id"), "black": bool(w.get("off"))} for w in await S.list_screens(await _project(user, a.get("project")), user=user)]


@tool("list_broadcasts", "studio", "The broadcasts that the server itself sends (to YouTube, Clara, ...), and how they are doing.", project=PROJECT)
async def _broadcasts(user, a):
    import server as S
    return [{"id": b["id"], "name": b.get("name"), "project": b.get("workspace_id"), "state": b["state"], "error": b.get("error") or None, "since": b.get("since"), "format": b.get("format"),
             "notes": [n.get("text") for n in b.get("notes") or []][-3:]} for b in (await S.list_cloud(await _project(user, a.get("project")), user=user))["streams"]]


# ── from here on it changes something ───────────────────────────────
@tool("start_show", "air", "Starts a show. Live at once, unless it is a rehearsal: then nothing comes on screen.", show=SHOW, rehearsal=("true: only rehearse it", "boolean", False))
async def _start_show(user, a):
    import server as S
    s = await _show(user, a.get("show"))
    await S.start_show(s["id"], S.ShowStartInput(rehearsal=a.get("rehearsal") is True), user=user)
    return {"started": s["name"], "rehearsal": a.get("rehearsal") is True}


@tool("stop_show", "air", "Stops a show and takes what it put there off the screen.", destructive=True, show=SHOW)
async def _stop_show(user, a):
    import server as S
    s = await _show(user, a.get("show"))
    await S.stop_show(s["id"], user=user)
    return {"stopped": s["name"]}


@tool("continue_show", "air", "A running show stops waiting and goes on with the next block.", show=SHOW)
async def _next(user, a):
    import server as S
    s = await _show(user, a.get("show"))
    await S.next_in_show(s["id"], S.ShowNextInput(), user=user)
    return {"went_on": s["name"]}


@tool("turn_show_on", "air", "On: the clock and the data may start the show. Off: it only starts by hand.", show=SHOW, on=("true or false", "boolean", True))
async def _show_on(user, a):
    import server as S
    s = await _show(user, a.get("show"))
    return {"show": s["name"], **await S.turn_show_on(s["id"], S.ShowOnInput(on=a.get("on") is True), user=user)}


@tool("duplicate_show", "edit", "Makes a copy of a show to work on. The copy is off.", show=SHOW)
async def _copy_show(user, a):
    import server as S
    out = await S.duplicate_show((await _show(user, a.get("show")))["id"], user=user)
    return {"id": out["id"], "name": out["name"]}


FLOW = ("Id or name of the flow, from list_flows", "string", True)


async def _flow(user, ref) -> dict:
    import server as S
    return _one(await S.list_flows(None, user=user), ref, "flow")


@tool("start_flow", "air", "Plays a flow now. Live at once.", flow=FLOW)
async def _start_flow(user, a):
    import server as S
    f = await _flow(user, a.get("flow"))
    await S.trigger_flow(f["id"], user=user)
    return {"started": f["name"]}


@tool("stop_flow", "air", "Breaks off a flow. It stays paused until resume_flow.", destructive=True, flow=FLOW)
async def _stop_flow(user, a):
    import server as S
    f = await _flow(user, a.get("flow"))
    await S.stop_flow(f["id"], user=user)
    return {"stopped": f["name"]}


@tool("resume_flow", "air", "A paused flow follows its schedule again.", flow=FLOW)
async def _resume_flow(user, a):
    import server as S
    f = await _flow(user, a.get("flow"))
    await S.resume_flow(f["id"], user=user)
    return {"resumed": f["name"]}


@tool("show_message", "air", "Puts a message of list_messages on screen, or takes it off: as a speech bubble or in the ticker. Live at once.", message=("Id of the message", "string", True),
      place=("bubble (normal) or ticker", "string", False), on=("false: take it off", "boolean", False))
async def _show_message(user, a):
    import server as S
    on, mid = a.get("on") is not False, str(a.get("message") or "")
    if not await S.db.submissions.find_one({"id": mid, "user_id": user["id"]}, {"_id": 1}):
        raise ToolError("No message with this id that this account can reach")
    place = a.get("place") or "bubble"
    if place not in ("bubble", "ticker"):
        raise ToolError("place is bubble or ticker")
    await (S.toggle_submission_ticker if place == "ticker" else S.approve_submission_bubble)(mid, {"on": on}, user=user)
    return {"message": mid, "place": place, "on_screen": on}


@tool("black_screens", "air", "Makes a group of TVs black, or shows the picture again.", destructive=True, screens=("Id or name, from list_screens", "string", True), black=("true or false", "boolean", True))
async def _black(user, a):
    import server as S
    w = _one(await S.list_screens(None, user=user), a.get("screens"), "group of screens")
    await S.black_screens(w["id"], S.ScreensOffInput(off=a.get("black") is True), user=user)
    return {"screens": w.get("name"), "black": a.get("black") is True}


CAST = ("Id or name of the broadcast, from list_broadcasts", "string", True)


async def _cast(user, ref) -> dict:
    import server as S
    return _one((await S.list_cloud(None, user=user))["streams"], ref, "broadcast")


@tool("start_broadcast", "studio", "Starts a broadcast from the server. The audience sees it at once.", broadcast=CAST)
async def _start_cast(user, a):
    import server as S
    b = await S.start_cloud_stream((await _cast(user, a.get("broadcast")))["id"], user=user)
    return {"broadcast": b["name"], "state": b["state"]}


@tool("stop_broadcast", "studio", "Stops a broadcast. The audience loses it at once.", destructive=True, broadcast=CAST)
async def _stop_cast(user, a):
    import server as S
    b = await S.stop_cloud_stream((await _cast(user, a.get("broadcast")))["id"], user=user)
    return {"broadcast": b["name"], "state": b["state"]}


# ── the protocol ────────────────────────────────────────────────────
async def _account(token: str) -> Optional[dict]:
    import server as S
    email = noxdock.read_agent(token)
    user = await S.everything.users.find_one({"email": noxdock.same_address(email), "noxdock_linked": True}) if email else None
    if not user or user.get("disabled") or not ObjectId.is_valid(str(user["_id"])):
        return None
    me = {**S.account_out(user), "security_actions": [], "via": noxdock.VIA}       # password and two-step check are those of Noxdock
    scope.enter(await S.scope_of(me))
    return me


def _error(id_, code: int, text: str) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": text}}


async def _use(me: dict, name: str, args: dict) -> dict:
    import server as S
    t = TOOLS[name]
    try:
        data, bad = await t["fn"](S.as_account(me, t["right"]), args), False
    except ToolError as e:
        data, bad = str(e), True
    except HTTPException as e:
        data, bad = str(e.detail), True
    except (ValidationError, ValueError, TypeError):
        data, bad = "These values can't be used", True
    except Exception:  # noqa: BLE001
        log.exception("Tool %s failed", name)
        data, bad = "Something went wrong in Clara Frames", True
    log.info("Noxdock agent for %s: %s%s", me["id"], name, " (refused)" if bad else "")
    return {"content": [{"type": "text", "text": data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=1, default=str)}], "isError": bad}


@router.post("")
async def serve(request: Request):
    import server as S
    auth = request.headers.get("authorization", "")
    me = await _account(auth[7:].strip() if auth.lower().startswith("bearer ") else "")
    if not me:
        return JSONResponse(_error(None, -32001, "Only for agents of Noxdock, for a colleague whose account is linked"), status_code=401)
    try:
        await S.rate_limit(f"mcp:{me['id']}", CALLS, WINDOW)
    except HTTPException:
        return JSONResponse(_error(None, -32002, "Too many requests. Wait a few minutes"), status_code=429)
    try:
        msg = await request.json()
    except ValueError:
        return JSONResponse(_error(None, -32700, "Parse error"), status_code=400)
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return JSONResponse(_error(None, -32600, "Invalid request"), status_code=400)
    if "id" not in msg:
        return Response(status_code=202)
    method, params = msg["method"], msg.get("params") if isinstance(msg.get("params"), dict) else {}
    if method == "initialize":
        asked = params.get("protocolVersion")
        result = {"protocolVersion": asked if asked in VERSIONS else VERSIONS[0], "capabilities": {"tools": {"listChanged": False}},
                  "serverInfo": {"name": "clara-frames", "title": "Clara Frames", "version": "1.0.0"}, "instructions": INSTRUCTIONS}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": [{"name": n, "description": t["description"], "inputSchema": t["schema"], "annotations": {"readOnlyHint": t["reads"], "destructiveHint": t["destructive"]}}
                            for n, t in TOOLS.items()]}
    elif method == "tools/call":
        args = params.get("arguments") or {}
        if params.get("name") not in TOOLS or not isinstance(args, dict):
            return JSONResponse(_error(msg["id"], -32602, "Unknown tool, or arguments that are not an object"))
        result = await _use(me, params["name"], args)
    else:
        return JSONResponse(_error(msg["id"], -32601, "Method not found"))
    return JSONResponse({"jsonrpc": "2.0", "id": msg["id"], "result": result})


@router.get("")
@router.delete("")
async def no_stream():
    return Response(status_code=405, headers={"Allow": "POST"})
