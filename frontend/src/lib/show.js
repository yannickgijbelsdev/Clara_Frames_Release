import { Cast, CirclePlay, GitFork, Hand, Hourglass, PanelBottom, Disc3, Tv, Video, Volume2, Workflow } from "lucide-react";
import { uid } from "@/lib/elementDefs";
import { KIND_LABEL as ITEM_LABEL, newItem } from "@/lib/screens";
import { fmtLength } from "@/lib/schedule";

/**
 * A show: blocks with lines between them, that the server runs from start to end.
 * The rules are in backend/shows.py; here is only how the blocks look and read.
 */
export const BLOCKS = {
  start: { label: "Start", hint: "By hand, on the clock or on a new song", icon: CirclePlay, tint: "bg-emerald-50 text-emerald-600" },
  camera: { label: "Camera", hint: "Cut to a camera, or follow who speaks", icon: Video, tint: "bg-rose-50 text-rose-600" },
  overlay: { label: "Overlay", hint: "A lower third or another overlay", icon: PanelBottom, tint: "bg-sky-50 text-sky-600" },
  player: { label: "Player", hint: "Now playing, a video or an image", icon: Disc3, tint: "bg-violet-50 text-violet-600" },
  screens: { label: "Screens", hint: "What the TVs show", icon: Tv, tint: "bg-amber-50 text-amber-700" },
  flow: { label: "Overlay flow", hint: "Play or stop one of your flows", icon: Workflow, tint: "bg-sky-50 text-sky-600" },
  sound: { label: "Sound", hint: "Microphones on, off or softer", icon: Volume2, tint: "bg-emerald-50 text-emerald-600" },
  broadcast: { label: "Broadcast", hint: "Start or stop a stream or recording", icon: Cast, tint: "bg-rose-50 text-rose-600" },
  wait: { label: "Wait", hint: "Some seconds, for you, or for a song", icon: Hourglass, tint: "bg-zinc-100 text-zinc-600" },
  check: { label: "Choice", hint: "Go one way or the other", icon: GitFork, tint: "bg-zinc-100 text-zinc-600" },
};
export const HAND = Hand;

const FIRST = { start: "hand", camera: "cut", overlay: "show", player: "show", screens: "show", flow: "play", sound: "on", broadcast: "on", wait: "seconds", check: "data" };

// The same defaults as Block in backend/shows.py, so a block looks the same before and after saving.
export const newBlock = (type, extra) => ({
  id: uid(), type, x: 0, y: 0, name: "", do: FIRST[type],
  times: [], minutes: 15, begin: "", end: "", days: [], source_id: "", field: "", match: type === "check" ? "contains" : "change", value: "",
  computer: "", target: "", target_name: "", vmix: false, fade: false, volume: 100,
  kind: type === "player" ? "now_playing" : "overlay", scene_id: "", ref: "", url: "", texts: {}, fit: "contain", sound: false, over_talk: false,
  wall_id: "", screen_id: "", item: type === "screens" ? newItem("now_playing") : null, flow_id: "",
  seconds: { wait: 5, overlay: 8, player: 10 }[type] || 0, go_on: false, ...extra,
});

export const portsOf = (block) => (block.type === "check" ? ["yes", "no"] : ["out"]);

export const WIDTH = 220, HEIGHT = 62; // of a block
export const STEP_X = 280;
const STEP_Y = 120;

/** A free place for a new block, to the right of another one. */
export function placeAfter(blocks, from) {
  const x = from ? from.x + STEP_X : 0;
  let y = from ? from.y : 0;
  while (blocks.some((b) => Math.abs(b.x - x) < STEP_X - 40 && Math.abs(b.y - y) < STEP_Y - 10)) y += STEP_Y;
  return { x, y };
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const days = (list) => (list.length && list.length < 7 ? [1, 2, 3, 4, 5, 6, 0].filter((d) => list.includes(d)).map((d) => DAYS[d]).join(", ") : "");
const join = (...x) => x.filter(Boolean).join(" · ");

function dataText(b, ctx) {
  const source = ctx.sources?.[b.source_id];
  const field = source?.fields?.find((f) => f.key === b.field)?.label || b.field || "a field";
  if (b.match === "change") return `new ${field.toLowerCase()}`;
  return `${field.toLowerCase()} ${b.match === "equals" ? "is" : "contains"} “${b.value}”`;
}

const stays = (b, always) => (b.seconds ? join(fmtLength(b.seconds), b.go_on && "goes on meanwhile") : always);

/** { title, detail } of a block, in words. `ctx` has maps by id: flows, scenes, overlays, designs, walls and sources. */
export function describeBlock(b, ctx = {}) {
  const said = describe(b, ctx);
  return b.name ? { title: b.name, detail: join(said.title, said.detail) } : said;
}

function describe(b, ctx) {
  const name = (map, id) => ctx[map]?.[id]?.name;
  if (b.type === "start") {
    if (b.do === "times") return { title: b.times.length ? `At ${[...b.times].sort().slice(0, 3).join(", ")}${b.times.length > 3 ? ` +${b.times.length - 3}` : ""}` : "At a fixed time", detail: days(b.days) || "Every day" };
    if (b.do === "every") return { title: `Every ${b.minutes === 1 ? "minute" : `${b.minutes} min`}`, detail: join(b.begin || b.end ? `${b.begin || "00:00"} to ${b.end || "23:59"}` : "", days(b.days)) || "All day" };
    if (b.do === "data") return { title: `On a ${dataText(b, ctx)}`.replace("On a ", b.match === "change" ? "On a " : "When "), detail: name("sources", b.source_id) || "" };
    return { title: "Start", detail: "When you press Start" };
  }
  if (b.type === "camera") {
    if (b.do === "follow") return { title: "Follow who speaks", detail: "Automatic cuts on" };
    if (b.do === "black") return { title: "Black", detail: b.fade ? "Fades out" : "" };
    return { title: b.target_name || "Camera", detail: join(b.fade ? "Fade" : "Cut", b.vmix && "vMix") };
  }
  if (b.type === "overlay" || b.type === "player") {
    if (b.do === "hide") return { title: "Take off", detail: b.ref ? name("overlays", b.ref) || name("designs", b.ref) || "" : "Everything of this show" };
    const texts = Object.values(b.texts).filter(Boolean).join(", ");
    if (b.kind === "overlay") return { title: texts || name("overlays", b.ref) || "Overlay", detail: join(texts && name("overlays", b.ref), stays(b, "Stays")) };
    if (b.kind === "now_playing") return { title: name("designs", b.ref) || "Now playing", detail: join("Now playing", stays(b, "Stays")) };
    return { title: b.kind === "video" ? "Video" : "Image", detail: stays(b, "Stays") };
  }
  if (b.type === "screens") {
    const wall = ctx.walls?.[b.wall_id], where = b.screen_id ? wall?.screens.find((s) => s.id === b.screen_id)?.name : wall?.name;
    if (b.do === "back") return { title: "Screens back to normal", detail: where || "" };
    const kind = b.item?.kind, map = { overlay: "overlays", now_playing: "designs", scene: "scenes" }[kind];
    return { title: (map && name(map, b.item.ref)) || (kind === "text" && b.item.text) || ITEM_LABEL[kind] || "Screens", detail: join(where || "Screens", stays(b, "Stays")) };
  }
  if (b.type === "flow") return { title: name("flows", b.flow_id) || "Overlay flow", detail: b.do === "stop" ? "Stop" : b.go_on ? "Play, goes on meanwhile" : "Play" };
  if (b.type === "sound") return { title: b.target_name || "Sound", detail: join({ on: "On", off: "Off", volume: `Volume ${b.volume}%` }[b.do], b.vmix && "vMix") };
  if (b.type === "broadcast") return { title: b.target_name || "Broadcast", detail: join(b.do === "off" ? "Stop" : "Start", b.vmix && "vMix") };
  if (b.type === "wait") {
    if (b.do === "hand") return { title: "Wait for me", detail: "Until you press Next" };
    if (b.do === "time") return { title: `Wait until ${b.begin || "…"}`, detail: "" };
    if (b.do === "data") return { title: `Wait for ${b.match === "change" ? "a " : ""}${dataText(b, ctx)}`, detail: name("sources", b.source_id) || "" };
    if (b.do === "quiet") return { title: "Wait for silence", detail: "Until nobody speaks" };
    return { title: `Wait ${fmtLength(b.seconds)}`, detail: "" };
  }
  if (b.do === "talking") return { title: "Is someone speaking?", detail: "" };
  if (b.do === "time") return { title: `Is it ${b.begin || "00:00"} to ${b.end || "23:59"}?`, detail: "" };
  return { title: b.match === "change" ? `Is there ${dataText(b, ctx).replace("new ", "a ")}?` : `${dataText(b, ctx)}?`.replace(/^./, (c) => c.toUpperCase()), detail: name("sources", b.source_id) || "" };
}

/** What a running path is doing, in words. `left` counts down, `press` is what the button does. */
export function describePath(path, block, now) {
  if (path.state === "ready") {
    const why = { talking: "Waits, someone is speaking", cutting: "Waits, someone just cut by hand", held: "Waits, automatic flows are on hold" }[path.why];
    return { text: why || "Starts", press: "Do it now" };
  }
  if (path.state === "new") return { text: path.joins ? "Waits for the other line" : "Comes next", press: path.joins ? "Go on" : "" };
  if (path.state === "asked") return { text: "Asks the Studio", press: "" };
  if (path.wait_for === "hand") return { text: "Waits for you", press: "Next", mine: true };
  if (path.wait_for) return { text: path.wait_for === "quiet" ? "Waits for silence" : "Waits for the data", press: "Next" };
  const total = path.until - path.since;
  return { text: "", left: Math.max(0, path.until - now), part: total > 0 ? Math.min(1, (now - path.since) / total) : 1, press: "Next" };
}

/** A show to start from. What it can't know, like which camera, is still to be chosen. */
export function exampleShow({ scenes = [], walls = [], designs = [], studios = [] } = {}) {
  const scene_id = scenes[0]?.id || "", wall_id = walls[0]?.id || "", ref = designs[0]?.id || "";
  const at = (col, row = 0) => ({ x: col * STEP_X, y: row * STEP_Y });
  const blocks = [
    newBlock("start", at(0)),
    newBlock("screens", { ...at(1, 1), wall_id, item: newItem("cover") }),
    newBlock("camera", { ...at(1), name: "Presenter" }),
    newBlock("overlay", { ...at(2), name: "Name of the presenter", scene_id }),
    newBlock("wait", { ...at(3), do: "hand" }),
    newBlock("camera", { ...at(4), do: "follow", computer: studios.length === 1 ? studios[0].computer : "" }),
    newBlock("player", { ...at(5), scene_id, ref }),
    newBlock("screens", { ...at(6), do: "back", wall_id }),
  ];
  const line = (a, b) => ({ from: blocks[a].id, port: "out", to: blocks[b].id });
  return { blocks, lines: [line(0, 1), line(0, 2), line(2, 3), line(3, 4), line(4, 5), line(5, 6), line(6, 7)] };
}
