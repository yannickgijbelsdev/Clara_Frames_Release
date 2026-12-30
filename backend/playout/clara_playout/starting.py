"""What Clara Studio is loading while it starts. The engine notes each step when it really begins and ends, in a small file, and the window
shows that. The engine never waits for the window, and a step that cannot be noted is no problem."""
import base64
import html
import json
import logging
import threading
import time
from pathlib import Path

from . import __version__
from .config import home

log = logging.getLogger("playout")

FILE = "starting.jsonl"
PROGRAM = "Clara Studio"     # also the name of the first edition, until it gets another one
STEPS = [("engine", "Sound engine"), ("database", "Database"), ("playlist", "Playlist"), ("music", "Next songs and carts"), ("outputs", "Outputs"), ("clock", "Internet time")]
LONGEST = 10    # seconds that the window waits for the last steps, once Clara Studio works
WEB = Path(__file__).parent / "web"


def clear():
    try:
        (home() / FILE).unlink(missing_ok=True)
    except OSError:
        pass


def step(id: str, text: str = "", state: str = "busy"):
    """`state`: busy, ok, or bad when it goes on without."""
    try:
        with open(home() / FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps({"id": id, "text": text, "state": state}) + "\n")
    except OSError:
        pass


def steps() -> list:
    """How far it is: every step with its name, its text and its state."""
    found = {}
    try:
        for line in (home() / FILE).read_text("utf-8").splitlines():
            try:
                row = json.loads(line)
                found[row["id"]] = row
            except (ValueError, KeyError):      # half a line: it is being written
                pass
    except OSError:
        pass
    return [{"id": id, "name": name, "text": "", "state": "", **found.get(id, {})} for id, name in STEPS]


def ready(rows: list) -> bool:
    return all(r["state"] in ("ok", "bad") for r in rows)


def count(n: int, one: str, more: str) -> str:
    return f"{n:,} {one if n == 1 else more}"


def follow(engine):
    """Notes the steps that go on after the engine works: they happen by themselves, this only looks."""
    def look():
        said, end = {}, time.monotonic() + 60

        def say(id, text, state):
            if said.get(id) != (text, state):
                said[id] = text, state
                step(id, text, state)
        while time.monotonic() < end and not engine._stop.is_set():
            wanted = [i["media"] for i in list(engine.items)[:6] if i.get("media")] + [s["media"] for b in engine.conf["carts"] for s in b["slots"] if s]
            wanted = [m for m in dict.fromkeys(wanted) if engine._state({"media": m}) not in ("error", "gone")]
            done = sum(engine.library.ready(m) for m in wanted)
            say("music", f"{done} of {len(wanted)}" if wanted else "Nothing planned yet", "ok" if done == len(wanted) else "busy")
            on = [o for o in list(engine.outputs.values()) if o.state != "stopped"]
            busy = [o for o in on if o.state == "starting"]
            bad = [o for o in on if o.state not in ("starting", "running")]
            names = ", ".join(o.spec["name"] for o in busy or bad or on)
            say("outputs", f"{names}: no connection yet" if bad and not busy else names or "None yet", "busy" if busy else "bad" if bad else "ok")
            clock = engine.clock.state()
            late = time.monotonic() > end - 57
            say("clock", f"Exact to {max(1, round(clock['error_ms']))} ms" if clock["synced"] else "Not reached, the clock of this computer is used" if late else "",
                "ok" if clock["synced"] else "bad" if late else "busy")
            if len(said) == 3 and all(s in ("ok", "bad") for _, s in said.values()):
                return
            time.sleep(0.1)
    threading.Thread(target=look, name="starting", daemon=True).start()


def _data(name: str, kind: str) -> str:
    try:
        return f"data:{kind};base64," + base64.b64encode((WEB / name).read_bytes()).decode()
    except OSError:
        return ""


def page(edition: str) -> str:
    """The page that is in the window until the real one can be shown. It works without the engine."""
    return PAGE.replace("%FONT%", _data("geist.woff2", "font/woff2")).replace("%MARK%", _data("mark.png", "image/png")).replace("%EDITION%", "" if edition == PROGRAM else f"Edition {html.escape(edition)}").replace("%VERSION%", __version__)


PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
@font-face{font-family:G;src:url("%FONT%") format("woff2");font-weight:100 900}
*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;place-items:center;background:#141516;color:#f2f2f3;font:400 16px/1.35 G,"Segoe UI",sans-serif;user-select:none;cursor:default}
main{width:460px;max-width:90vw}header{display:flex;align-items:flex-start;gap:16px;margin:0 0 30px 20px;font-size:28px;font-weight:600;letter-spacing:-.02em}header img{height:32px;margin-top:3px}.ed{font-size:17px;font-weight:400;letter-spacing:0;color:#a3a5aa;margin-top:3px}small{align-self:flex-start;line-height:38px;margin:0 20px 0 auto;font-size:15px;font-weight:400;letter-spacing:0;color:#a3a5aa}
ul{list-style:none;margin:0;padding:12px;background:#1f2022;border-radius:28px}li{display:grid;grid-template-columns:22px auto minmax(0,1fr);gap:14px;align-items:center;height:46px;padding:0 14px;color:#6c6e74}
li.busy,li.ok,li.bad{color:#f2f2f3}li span{color:#a3a5aa;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
i{width:20px;height:20px;border-radius:50%;border:2px solid #3a3c40}.busy i{border-top-color:#f2f2f3;animation:t .8s linear infinite}@keyframes t{to{transform:rotate(1turn)}}
.ok i{background:#f2f2f3;border-color:#f2f2f3;position:relative}.ok i:after{content:"";position:absolute;left:5px;top:1.5px;width:4px;height:8px;border:solid #17181a;border-width:0 2px 2px 0;transform:rotate(45deg)}
.bad i{border-color:#a3a5aa;position:relative}.bad i:after{content:"!";position:absolute;inset:0;font:700 12px/16px G,sans-serif;text-align:center;color:#f2f2f3}
p{color:#a3a5aa;margin:22px 20px 0;min-height:44px}
</style></head><body><main><header><img src="%MARK%" alt=""><div>Clara Studio<div class="ed">%EDITION%</div></div><small>Version %VERSION%</small></header><ul role="status"></ul><p></p></main><script>
function show(rows, note){const ul=document.querySelector("ul");
while(ul.children.length<rows.length){const li=document.createElement("li");li.append(document.createElement("i"),document.createElement("b"),document.createElement("span"));li.children[1].style.fontWeight=500;ul.append(li)}
rows.forEach((r,n)=>{const li=ul.children[n];if(li.className!==r.state)li.className=r.state;li.children[1].textContent=r.name;li.children[2].textContent=r.text});
document.querySelector("p").textContent=note||""}
</script></body></html>"""
