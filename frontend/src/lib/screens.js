import { useEffect, useState } from "react";
import api, { BACKEND } from "@/lib/api";
import { uid } from "@/lib/elementDefs";
import { loadEngine, sampleGuide, sampleShow, sampleSong } from "@/lib/nowPlaying";

// The same number as VERSION in public/engine/screens.js and SCREENS_VERSION in server.py.
export const SCREENS_VERSION = "4";

let engine = null;
/** The code that draws a screen. The TVs load the same file. */
export function loadScreens() {
  if (!engine) {
    engine = loadEngine().then(() => new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = `/engine/screens.js?v=${SCREENS_VERSION}`;
      tag.onload = () => resolve(window.ClaraScreens);
      tag.onerror = () => { tag.remove(); reject(new Error("The screens engine did not load")); };
      document.head.appendChild(tag);
    }));
    engine.catch(() => { engine = null; });
  }
  return engine;
}

export function useScreensEngine() {
  const [ready, setReady] = useState(window.ClaraScreens || null);
  useEffect(() => {
    let alive = true;
    loadScreens().then((e) => { if (alive) setReady(e); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return ready;
}

// What a whole screen can show, and what the parts of a free layout can be.
export const KINDS = [
  ["free", "Free layout"], ["cover", "Cover of the song"], ["title", "Title of the song"], ["artist", "Artist"], ["song", "Title and artist"],
  ["programme", "Programme"], ["now_playing", "Now playing design"], ["overlay", "Overlay"], ["scene", "Scene"],
  ["image", "Image"], ["video", "Video"], ["text", "Own text"], ["clock", "Clock"], ["black", "Black"],
];
export const PART_KINDS = [
  ["text", "Text"], ["cover", "Cover of the song"], ["title", "Title of the song"], ["artist", "Artist"], ["song", "Title and artist"], ["clock", "Clock"],
  ["photo", "Photo of the presenter"], ["bar", "How far the show is"], ["programme", "Programme"],
  ["image", "Image"], ["video", "Video"], ["box", "Box"], ["now_playing", "Now playing design"], ["overlay", "Overlay"], ["scene", "Scene"],
];
export const KIND_LABEL = Object.fromEntries([...PART_KINDS, ...KINDS]);
export const isText = (kind) => ["title", "artist", "song", "text", "clock"].includes(kind);
/** The words that a text fills in by itself. wordsOf in public/engine/screens.js knows them. */
export const WORDS = ["title", "artist", "presenter", "show", "start", "end", "next presenter", "next show", "next start", "next end", "clock", "day", "date"];
/** As many as server.py takes. A template over many screens has parts for each of them. */
export const MOST_PARTS = 400;
export const WHEN = [["always", "Always"], ["song", "While a song plays"], ["no_song", "While no song plays"], ["live", "While a presenter is live"], ["not_live", "While nobody is live"], ["next", "When a next show is known"]];

// All fields of ScreenContent in server.py, so a new item looks the same before and after saving.
const content = (kind) => ({
  id: uid(), kind, ref: "", url: "", text: kind === "text" ? "Your text" : "", look: "full", fit: ["cover", "image", "video"].includes(kind) ? "cover" : "contain",
  size: isText(kind) || ["photo", "programme"].includes(kind) ? 100 : 70, color: "#ffffff", background: "#0b1020", backdrop: "color", accent: "#5fa8ff",
  font: "", weight: 700, align: "center", valign: "middle", upper: false, shadow: false,
  run: false, speed: 25, timezone: "Europe/Brussels", seconds_shown: false, who: "now", times: "ends", span: "today", layout: "list", rows: 5, heading: true, photos: true,
});
export const newItem = (kind, extra) => ({ ...content(kind), seconds: 15, parts: [], ...extra });

/** A part of a free layout. Its place is in % of the picture. */
export const newPart = (kind, extra) => ({
  ...content(kind), backdrop: "none", ...(kind === "box" && { background: "#1d5fa8" }), ...(kind === "photo" && { look: "rings", accent: "#1d5fa8" }), ...(kind === "bar" && { size: 40 }),
  x: 25, y: 25, w: 50, h: 50, turn: 0, opacity: 1, round: 0, border: 0, border_color: "#ffffff", when: "always", hidden: false, ...extra,
});

/** The same picture as a free layout, so every part of it can be moved. */
export function toFree(item) {
  if (item.kind === "free") return item;
  const { kind, seconds, parts, id, ...rest } = item;
  const free = newItem("free", { id, seconds, background: kind === "black" ? "#000000" : item.background, backdrop: kind === "black" ? "color" : item.backdrop });
  if (kind === "black") return free;
  const place = isText(kind) && !item.run ? { x: 5, y: 6, w: 90, h: 88 } : { x: 0, y: 0, w: 100, h: 100 };
  return { ...free, parts: [newPart(kind, { ...rest, backdrop: "none", ...place, ...(kind === "programme" && { x: 5, y: 6, w: 90, h: 88 }) })] };
}

/** Whether something on the screens needs to know who is live. */
export const usesShows = (items) => items.some((i) => ["photo", "bar", "programme"].includes(i.kind) || ["live", "not_live", "next"].includes(i.when)
  || (i.kind === "text" && /\{(next )?(presenter|show|start|end)\}/i.test(i.text)) || usesShows(i.parts || []));
export const wallUsesShows = (wall) => usesShows([...wall.items, ...wall.screens.flatMap((s) => s.items)]);

let sample = null;
/** What a preview shows while nothing is on air. */
export const sampleOnAir = () => { sample = sample || { ...sampleSong(0), onAir: { ...sampleShow(), ...sampleGuide() } }; return sample; };

export const newScreen = (n, extra) => ({ id: uid(), name: `Screen ${n}`, inch: 55, ratio: "16:9", portrait: false, turn: 90, x: 0, y: 0, use: "wall", items: [], ...extra });

export const SIZES = [24, 32, 43, 50, 55, 65, 75, 85, 98];

export const ARRANGEMENTS = [["row", "Side by side"], ["column", "Above each other"], ["grid", "Grid"]];

/** Hangs the screens in order, with `gap` centimetres in between, lined up through their middle. */
export function arrange(screens, how, gap, sizeOf) {
  const perRow = how === "row" ? screens.length : how === "column" ? 1 : Math.ceil(Math.sqrt(screens.length));
  const round = (v) => Math.round(v * 10) / 10;
  const rows = [];
  screens.forEach((s, i) => { if (i % perRow === 0) rows.push([]); rows[rows.length - 1].push({ s, z: sizeOf(s) }); });
  const widthOf = (row) => row.reduce((n, { z }) => n + z.w, 0) + gap * (row.length - 1);
  const widest = Math.max(0, ...rows.map(widthOf));
  let y = 0;
  return rows.flatMap((row) => {
    const tall = Math.max(...row.map(({ z }) => z.h));
    let x = (widest - widthOf(row)) / 2;
    const placed = row.map(({ s, z }) => { const p = { ...s, x: round(x), y: round(y + (tall - z.h) / 2) }; x += z.w + gap; return p; });
    y += tall + gap;
    return placed;
  });
}

const COLLECTIONS = { now_playing: "/now-playing", overlay: "/pancartes", scene: "/scenes" };

/** The designs, overlays and scenes that a screen can show, and the values of the song sources. */
export function useScreensLibrary(workspace) {
  const [lib, setLib] = useState({ now_playing: [], overlay: [], scene: [] });
  const [values, setValues] = useState({});
  useEffect(() => {
    if (!workspace) return undefined;
    let alive = true;
    Object.entries(COLLECTIONS).forEach(([kind, url]) => api.get(`${url}?workspace_id=${workspace}`).then(({ data }) => { if (alive) setLib((l) => ({ ...l, [kind]: data })); }).catch(() => {}));
    const pull = () => api.get(`/sources/values?workspace_id=${workspace}`).then(({ data }) => { if (alive) setValues(data); }).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [workspace]);
  return { lib, values };
}

/** Adds what an item refers to, as _screen_state in server.py does for the TVs. */
export function resolveItem(item, lib) {
  if (item.kind === "free") return { ...item, parts: item.parts.filter((p) => !p.hidden).map((p) => resolveItem(p, lib)) };
  const doc = lib[item.kind]?.find((d) => d.id === item.ref);
  if (!doc) return item;
  if (item.kind === "now_playing") return { ...item, _sample: true, _design: { width: doc.width, height: doc.height, source_id: doc.source_id, fields: doc.fields, show_source_id: doc.show_source_id, style: doc.style } };
  return { ...item, _frame: { url: `${BACKEND}/api/public/${item.kind}/${doc.public_token}/overlay`, width: doc.width || 1920, height: doc.height || 1080 } };
}

export const resolveWall = (wall, lib) => ({
  ...wall, items: wall.items.map((i) => resolveItem(i, lib)),
  screens: wall.screens.map((s) => ({ ...s, items: s.items.map((i) => resolveItem(i, lib)) })),
});

export const screenLink = (wall, screen) => `${BACKEND}/api/public/screens/${wall.public_token}/${screen.id}`;
