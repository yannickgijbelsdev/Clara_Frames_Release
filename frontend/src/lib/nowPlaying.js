import { useEffect, useState } from "react";
import api from "@/lib/api";

// The same number as VERSION in public/engine/now-playing.js and in the overlay page in server.py.
export const ENGINE_VERSION = "3";

let engine = null;
/** The code that draws a design. The vMix page loads the same file. */
export function loadEngine() {
  if (window.ClaraNowPlaying) return Promise.resolve(window.ClaraNowPlaying);
  if (!engine) {
    engine = new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = `/engine/now-playing.js?v=${ENGINE_VERSION}`;
      tag.onload = () => resolve(window.ClaraNowPlaying);
      tag.onerror = () => { engine = null; tag.remove(); reject(new Error("The now playing engine did not load")); };
      document.head.appendChild(tag);
    });
  }
  return engine;
}

export function useEngine() {
  const [ready, setReady] = useState(window.ClaraNowPlaying || null);
  useEffect(() => {
    let alive = true;
    loadEngine().then((e) => { if (alive) setReady(e); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return ready;
}

// Designs that are used as an element: fetched once for all canvases on the page.
const designs = new Map();
export function useDesign(id) {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!id) return undefined;
    let item = designs.get(id);
    if (!item) { item = { data: undefined, at: 0, users: new Set() }; designs.set(id, item); }
    const user = () => redraw((n) => n + 1);
    item.users.add(user);
    if (Date.now() - item.at > 3000) {
      item.at = Date.now();
      api.get(`/now-playing/${id}`).then(({ data }) => { item.data = data; }).catch((e) => { if (e.response?.status === 404) item.data = null; })
        .then(() => item.users.forEach((u) => u()));
    }
    return () => { item.users.delete(user); };
  }, [id]);
  return id ? designs.get(id)?.data : null;
}

// Sources that already have the fields title, artist and artwork.
export const SONG_SOURCES = ["builtin_nowplaying", "builtin_live"];
export const firstSongSource = (sources) => SONG_SOURCES.map((t) => sources.find((s) => s.type === t)).find(Boolean);

const line = (size, extra) => ({ show: true, size, ...extra });

export const PRESETS = [
  { id: "rings", name: "GRK rings", hint: "The cover in the heart of the rings of grk.fm", width: 1920, height: 1080,
    style: { shape: "rings", fill: "inside", coverSize: 46, coverX: 50, coverY: 50, showText: false } },
  { id: "rings-text", name: "GRK rings with title", hint: "Cover left, title and artist right, on GRK blue with snow", width: 1920, height: 1080,
    style: { shape: "rings", fill: "inside", coverSize: 54, coverX: 28, coverY: 50, ringLine: 0.22, glow: 0.35, snow: 55, background: "color", bgColor: "#0a3a6b",
      textX: 51, textY: 50, textW: 43, label: line(34, { show: true, text: "Nu speelt" }), title: line(100), artist: line(58) } },
  { id: "waves", name: "Cover in every ring", hint: "One cover over all rings, each ring moves its own part", width: 1920, height: 1080,
    style: { shape: "rings", fill: "bands", coverSize: 34, coverX: 50, coverY: 50, ringCount: 7, ringSpread: 0.9, bandFade: 0.75, twist: 16, pulse: 6, ringLine: 0.3, showText: false } },
  { id: "lines", name: "Cover in the lines", hint: "The cover shines through thick rings", width: 1920, height: 1080,
    style: { shape: "rings", fill: "lines", coverSize: 24, coverX: 50, coverY: 50, ringCount: 9, ringSpread: 1.1, ringWidth: 22, bandFade: 0.5, pulse: 7, showText: false } },
  { id: "vinyl", name: "Vinyl", hint: "A turning record with the cover on the label", width: 1600, height: 600,
    style: { shape: "vinyl", coverSize: 86, coverX: 19, coverY: 50, ringCount: 1, ringLine: 0, spin: 8, pulse: 0, shadow: true, transition: "flip",
      textX: 39, textY: 50, textW: 58, textShadow: true, label: line(30, { show: true, text: "Nu speelt" }), title: line(88), artist: line(52) } },
  { id: "bar", name: "Lower third", hint: "A bar with a blurred cover behind it", width: 1200, height: 240,
    style: { shape: "square", coverSize: 74, coverX: 10.5, coverY: 50, ringCount: 1, ringLine: 0, pulse: 1.5, shadow: true, background: "cover", bgColor: "#0b1020", radius: 28, transition: "fade",
      textX: 21, textY: 50, textW: 75, gap: 4, textAnim: "slide-left", title: line(60), artist: line(38) } },
];

// Songs to try a design with, so a change of song can be seen without waiting for the radio.
const SAMPLES = [
  { title: "Midnight Drive", artist: "The Neon Hearts", colors: ["#ff3d81", "#3a1c9c", "#ffc24b"] },
  { title: "Zomer in de stad", artist: "Lena & De Buren", colors: ["#ff9d2e", "#e2432a", "#ffe9a8"] },
  { title: "A Song With a Much Longer Title Than Most", artist: "Orchestra of the Northern Lights feat. Mira", colors: ["#15c8b0", "#0b3f6b", "#c8fff1"] },
];
const covers = {};
export function sampleSong(i) {
  const n = ((i % SAMPLES.length) + SAMPLES.length) % SAMPLES.length;
  const { colors: [a, b, c], title, artist } = SAMPLES[n];
  covers[n] = covers[n] || `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="600" height="600" fill="url(#g)"/><circle cx="410" cy="200" r="120" fill="${c}"/><path d="M0 430 150 300 290 420 430 330 600 470V600H0Z" fill="${b}"/><path d="M0 520 210 420 380 530 600 440V600H0Z" fill="${a}" opacity=".7"/></svg>`)}`;
  return { title, artist, artwork: covers[n] };
}
