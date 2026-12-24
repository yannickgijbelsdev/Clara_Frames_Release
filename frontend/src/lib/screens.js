import { useEffect, useState } from "react";
import api, { BACKEND } from "@/lib/api";
import { uid } from "@/lib/elementDefs";
import { loadEngine } from "@/lib/nowPlaying";

// The same number as VERSION in public/engine/screens.js and SCREENS_VERSION in server.py.
export const SCREENS_VERSION = "2";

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

export const KINDS = [
  ["cover", "Cover of the song"], ["title", "Title of the song"], ["artist", "Artist"], ["song", "Title and artist"],
  ["now_playing", "Now playing design"], ["overlay", "Overlay"], ["scene", "Scene"],
  ["image", "Image"], ["video", "Video"], ["text", "Own text"], ["clock", "Clock"], ["black", "Black"],
];
export const KIND_LABEL = Object.fromEntries(KINDS);
export const isText = (kind) => ["title", "artist", "song", "text", "clock"].includes(kind);

// All fields of ScreenItem in server.py, so a new item looks the same before and after saving.
export const newItem = (kind, extra) => ({
  id: uid(), kind, ref: "", url: "", text: kind === "text" ? "Your text" : "", look: "full", fit: ["cover", "image", "video"].includes(kind) ? "cover" : "contain",
  size: isText(kind) ? 100 : 70, color: "#ffffff", background: "#0b1020", backdrop: "color", font: "", align: "center", upper: false,
  run: false, speed: 25, timezone: "Europe/Brussels", seconds_shown: false, seconds: 15, ...extra,
});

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

// What a new set of screens starts with.
export const STARTS = [
  { id: "split", name: "Cover, title, artist", hint: "Each screen its own part of the song",
    apply: (screens) => ({ items: [newItem("cover")], screens: screens.map((s, i) => ({ ...s, use: "own", items: [i % 3 === 0 ? newItem("cover") : newItem(screens.length === 2 ? "song" : ["", "title", "artist"][i % 3], { backdrop: "cover" })] })) }) },
  { id: "cover", name: "One cover over all screens", hint: "The picture continues from screen to screen",
    apply: (screens) => ({ items: [newItem("cover")], screens }) },
  { id: "rings", name: "GRK rings over all screens", hint: "The cover in the middle, the moving rings run on",
    apply: (screens) => ({ items: [newItem("cover", { look: "rings", background: "#0a3a6b" })], screens }) },
  { id: "run", name: "Running title", hint: "Title and artist run from screen to screen",
    apply: (screens) => ({ items: [newItem("song", { run: true, backdrop: "cover", size: 70 })], screens }) },
];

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
