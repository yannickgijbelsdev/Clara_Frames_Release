import { Blend, CircleDot, Image, Layers, LogOut, Mic, Moon, Play, RadioTower, Scissors, SkipBack, SkipForward, Square, Timer, Video, Volume2, Workflow } from "lucide-react";

// What a key can do. The same choices as in backend/streamdeck (ui/settings.js) and DECK_KINDS in the server.
export const KINDS = {
  input: {
    name: "Input", icon: Video, from: "inputs", label: "Which input", choose: "Choose input", only: (i) => i.kind !== "audio",
    does: { cut: "Go live at once", fade: "Go live with a fade", preview: "Put in preview" },
  },
  mix: { name: "Cut or fade", icon: Scissors, does: { cut: "Cut to the preview", fade: "Fade to the preview", black: "Fade to black", auto: "Automatic cut on or off" } },
  overlay: { name: "Overlay", icon: Layers, from: "overlays", label: "Which overlay", choose: "Choose overlay", does: { toggle: "Show or hide", show: "Show", hide: "Hide" } },
  output: {
    name: "Broadcast", icon: RadioTower, from: "outputs", label: "Which stream or recording", choose: "Choose output",
    does: { toggle: "Start or stop", start: "Only start", stop: "Only stop" }, hint: { toggle: "To stop, hold the key for one second.", stop: "Hold the key for one second." },
  },
  sound: { name: "Sound", icon: Volume2, from: "inputs", label: "Which input", choose: "Choose input", does: { toggle: "Mute or unmute", mute: "Mute", unmute: "Unmute" } },
  flow: {
    name: "Flow", icon: Workflow, from: "flows", label: "Which flow", choose: "Choose flow",
    does: { next: "Start, then next", previous: "Previous overlay", go: "One overlay", trigger: "Play on time", auto: "Continue on time", end: "End, with the outro", stop: "Stop or resume" },
    hint: { stop: "Stop also keeps the triggers of the flow off, until you resume it." },
  },
};
const ICONS = {
  mix: { fade: Blend, black: Moon, auto: Mic },
  flow: { next: SkipForward, previous: SkipBack, go: Image, trigger: Play, auto: Timer, end: LogOut, stop: Square },
};
const WORDS = { cut: "Cut", fade: "Fade", black: "To black", auto: "Auto cut" };
const FLOW_WORDS = { next: "Start", previous: "Previous", trigger: "On time", auto: "Continue", end: "End", stop: "Stop" };

/** What there is to choose from for this kind of key, on this Stream Deck. */
export function choicesFor(kind, device, flows) {
  const { from, only } = KINDS[kind];
  const list = from === "flows" ? flows : device.studio?.[from] || [];
  return only ? list.filter(only) : list;
}

/** A new key of this kind. With only one thing to choose, that is chosen already. */
export function newKey(kind, device, flows) {
  const list = KINDS[kind].from ? choicesFor(kind, device, flows) : [];
  return { kind, do: Object.keys(KINDS[kind].does)[0], id: list.length === 1 ? list[0].id : "", pos: 0, title: "" };
}

/** The icon and the words on a key, like the plugin draws it when nothing is live. */
export function face(key, device, flows) {
  const kind = KINDS[key.kind];
  const item = kind.from && choicesFor(key.kind, device, flows).find((i) => i.id === key.id);
  let icon = ICONS[key.kind]?.[key.do] || kind.icon;
  if (key.kind === "output" && item?.kind === "record") icon = CircleDot;
  if (kind.from && !key.id) return { icon, words: kind.choose, todo: true };
  if (kind.from && !item) return { icon, words: "Not there now", todo: true };
  if (key.title) return { icon, words: key.title };
  if (key.kind === "mix") return { icon, words: WORDS[key.do] };
  if (key.kind !== "flow") return { icon, words: item.name };
  if (key.do === "go") return key.pos < item.items.length ? { icon, words: item.items[key.pos] } : { icon, words: "Not there now", todo: true };
  return { icon, words: `${item.name}: ${FLOW_WORDS[key.do]}` };
}

/** Dials turn the volume, so they only take a sound key. */
export const fits = (place, key) => !key || !place.startsWith("dial:") || key.kind === "sound";

/** The layout after dragging one key to another place: the two change places. */
export function swap(keys, from, to) {
  if (from === to || !fits(to, keys[from]) || !fits(from, keys[to])) return keys;
  const next = { ...keys, [to]: keys[from], [from]: keys[to] };
  for (const place of [from, to]) if (!next[place]) delete next[place];
  return next;
}

/** The keys of one Stream Deck that also have a place on another one. */
export function copyKeys(from, to) {
  const all = places(to), there = new Set([...all.keys, ...all.dials]);
  return Object.fromEntries(Object.entries(from.keys).filter(([place]) => there.has(place)));
}

/** A name for every Stream Deck by id. The same name twice gets a number. */
export function deckNames(devices) {
  const names = devices.map((d) => d.label || d.name || modelName(d)), seen = {};
  return Object.fromEntries(devices.map((d, i) => {
    const n = (seen[names[i]] = (seen[names[i]] || 0) + 1);
    return [d.id, n > 1 ? `${names[i]} (${n})` : names[i]];
  }));
}

/** All places of a Stream Deck, row by row, and then its dials. */
export function places({ columns, rows, dials }) {
  const keys = Array.from({ length: columns * rows }, (_, i) => `${i % columns},${Math.floor(i / columns)}`);
  return { keys, dials: Array.from({ length: dials }, (_, i) => `dial:${i}`) };
}

// The types for which the plugin has a profile (backend/streamdeck/build.mjs). On the others people place the keys once.
const PROFILES = [0, 1, 2, 3, 7, 9];
export const hasProfile = (device) => PROFILES.includes(device.type);
const MODELS = { 0: "Stream Deck", 1: "Stream Deck Mini", 2: "Stream Deck XL", 3: "Stream Deck Mobile", 5: "Stream Deck Pedal", 7: "Stream Deck +", 9: "Stream Deck Neo", 10: "Stream Deck Studio", 11: "Virtual Stream Deck", 13: "Stream Deck + XL" };
export const modelName = (device) => MODELS[device.type] || "Stream Deck";
export const NEO = 9;
