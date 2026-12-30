import { useEffect, useState } from "react";
import api from "@/lib/api";

// The same number as VERSION in public/engine/now-playing.js and in the overlay page in server.py.
export const ENGINE_VERSION = "14";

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

/** A design that was just saved, for the canvases that show it. */
export function keepDesign(design) {
  const item = designs.get(design.id);
  if (item) { item.data = design; item.at = Date.now(); item.users.forEach((u) => u()); }
}

// Sources that already have the fields title, artist and artwork.
export const SONG_SOURCES = ["builtin_nowplaying", "builtin_live"];
export const firstSongSource = (sources) => SONG_SOURCES.map((t) => sources.find((s) => s.type === t)).find(Boolean);

// Who is live, from the schedule in Clara. The website of GRK reads the same address.
export const CLARA_SCHEDULE = "https://clr.koodh.com/api/public/schedule/grk/grk";
export const showSource = (sources) => sources.find((s) => s.type === "builtin_onair");
/** The source that tells who is live. Made the first time a design needs it. */
export async function ensureShowSource(workspace) {
  const { data } = await api.get(`/sources?workspace_id=${workspace}`);
  if (showSource(data)) return showSource(data);
  return (await api.post("/sources", { name: "Live show (Clara)", type: "builtin_onair", url: CLARA_SCHEDULE, refresh_interval: 60, workspace_id: workspace })).data;
}

const line = (size, extra) => ({ show: true, size, ...extra });

const GRK_BLUE = { shape: "rings", fill: "inside", ringLine: 0.22, glow: 0.35, snow: 55, background: "color", bgColor: "#0a3a6b" };
const GRK_PRESENTER = { photoShape: "rings", photoSize: 54, photoX: 28, photoY: 52, photoBg: "#1d5fa8", pTextX: 51, pTextY: 45, pTextW: 43,
  pLabel: line(34, { show: true, text: "Nu live" }), pName: line(100), pShow: line(58), barX: 51, barY: 65, barW: 41, barH: 16, barTime: line(36) };

const CLEAN = { ringCount: 1, ringLine: 0, pulse: 0, photoShape: "free", transition: "fade", textAnim: "slide-left" };

// The presenter now and the one after. Also the templates in Flows, see lib/nowNext.js.
export const NEXT_PRESETS = [
  { id: "next-rings", name: "Now large, next small", hint: "GRK blue with rings: who is live with the bar, and below it who comes after", width: 1920, height: 1080,
    style: { ...GRK_BLUE, content: "next", photoShape: "rings", photoSize: 62, photoX: 26, photoY: 50, photoBg: "#1d5fa8", pTextX: 49, pTextY: 29, pTextW: 46,
      pLabel: line(34, { show: true, text: "Nu live" }), pName: line(100), pShow: line(56), barX: 49, barY: 48, barW: 45, barH: 16, barTime: line(34),
      nPhotoSize: 25, nPhotoX: 56.5, nPhotoY: 77, nPhotoBg: "#1d5fa8", nTextX: 66, nTextY: 77, nTextW: 29, nLabel: line(28, { text: "Straks" }), nName: line(56), nShow: line(36), nTime: line(32) } },
  { id: "next-side", name: "Side by side", hint: "Two presenters next to each other, equally large", width: 1920, height: 1080,
    style: { ...GRK_BLUE, content: "next", ringCount: 5, photoShape: "rings", photoSize: 50, photoX: 27, photoY: 40, photoBg: "#1d5fa8", pTextX: 6, pTextY: 80, pTextW: 42, pAlign: "center",
      pLabel: line(34, { show: true, text: "Nu live" }), pName: line(68), pShow: line(42), pTime: line(34, { show: true }), showBar: false,
      nPhotoSize: 50, nPhotoX: 73, nPhotoY: 40, nPhotoBg: "#2b7a78", nTextX: 52, nTextY: 80, nTextW: 42, nAlign: "center", nLabel: line(34, { text: "Straks" }), nName: line(68), nShow: line(42), nTime: line(34) } },
  { id: "next-bar", name: "Lower third, now and next", hint: "A bar over the picture with both presenters", width: 1760, height: 260,
    style: { ...CLEAN, content: "next", photoSize: 96, photoX: 7.5, photoY: 52, background: "color", bgColor: "#0a3a6b", bgOpacity: 0.94, radius: 28, gap: 2,
      pTextX: 15.5, pTextY: 38, pTextW: 40, pLabel: line(24, { show: true, text: "Nu live" }), pName: line(58), pShow: line(34), barX: 15.5, barY: 82, barW: 38, barH: 10, barTime: line(24),
      nPhotoSize: 74, nPhotoX: 64, nPhotoY: 63, nTextX: 70.5, nTextY: 50, nTextW: 27.5, nLabel: line(24, { text: "Straks" }), nName: line(42), nShow: line(28), nTime: line(26) } },
  { id: "next-corner", name: "Card in a corner", hint: "A small card that leaves most of the picture free", width: 640, height: 720,
    style: { ...CLEAN, content: "next", photoShape: "circle", photoSize: 36, photoX: 50, photoY: 25, photoBg: "#e8452c", background: "color", bgColor: "#10131c", bgOpacity: 0.95, radius: 36, gap: 2, accent: "#ff8a5c", textAnim: "slide-up",
      pTextX: 6, pTextY: 54, pTextW: 88, pAlign: "center", pLabel: line(24, { show: true, text: "Nu live" }), pName: line(52), pShow: line(32), barX: 8, barY: 69, barW: 84, barH: 10, barTime: line(22),
      nPhotoSize: 17, nPhotoX: 17, nPhotoY: 87, nPhotoBg: "#3a4157", nTextX: 30, nTextY: 86, nTextW: 65, nLabel: line(20, { text: "Straks" }), nName: line(34), nShow: line(24), nTime: line(22) } },
  { id: "next-text", name: "Only text", hint: "Large names without photos", width: 1920, height: 1080,
    style: { ...CLEAN, content: "next", showPhoto: false, nShowPhoto: false, background: "color", bgColor: "#0b1020", gap: 6, accent: "#ffc24b", textAnim: "slide-up",
      pTextX: 9, pTextY: 32, pTextW: 82, pLabel: line(38, { show: true, text: "Nu live" }), pName: line(150), pShow: line(64), barX: 9, barY: 54, barW: 82, barH: 14, barTime: line(36),
      nTextX: 9, nTextY: 78, nTextW: 82, nLabel: line(34, { text: "Straks" }), nName: line(84), nShow: line(46), nTime: line(38) } },
];

const GUIDE = { content: "schedule", showCover: false, showPhoto: false, background: "color", bgColor: "#0a3a6b", textAnim: "slide-up" };
const GUIDE_FULL = { ...GUIDE, gRings: true, coverX: 88, coverY: 12, coverSize: 34, ringLine: 0.18, snow: 40 };

// Shows of several days together, for a pancarte with the shows that somebody chooses.
const SHOWS = { ...GUIDE_FULL, gSpan: "mixed", gDay: { show: false }, gDate: { show: false } };
// The programme, or only some shows of it, in pages that follow each other.
export const GUIDE_PRESETS = [
  { id: "shows-list", name: "Chosen shows, list", hint: "The shows that you choose under each other, each with its own day", width: 1920, height: 1080,
    style: { ...SHOWS, gLook: "list", gRows: 4, gGap: 18, gLabel: line(76, { text: "Binnenkort op GRK", accent: false, weight: 800 }), gTime: line(36, { accent: true, weight: 700 }), gShow: line(56), gWho: line(36) } },
  { id: "shows-cards", name: "Chosen shows, large photos", hint: "The shows that you choose next to each other, up to four on a page", width: 1920, height: 1080,
    style: { ...SHOWS, gLook: "cards", gRows: 4, gGap: 22, gLabel: line(76, { text: "Binnenkort op GRK", accent: false, weight: 800 }), gTime: line(34, { accent: true, weight: 700 }), gShow: line(46), gWho: line(32), gBadge: line(22) } },
  { id: "shows-bar", name: "Chosen shows, lower third", hint: "One chosen show at a time at the bottom of the picture", width: 1300, height: 200,
    style: { ...SHOWS, gRings: false, snow: 0, bgOpacity: 0.94, radius: 28, gLook: "list", gRows: 1, gSec: 6, gX: 0, gY: 0, gW: 100, gH: 100, gRound: 28, gBoxOpacity: 0, gDots: false, textAnim: "slide-left",
      gLabel: { show: false }, gTime: line(34, { accent: true, weight: 700 }), gShow: line(54), gWho: line(32) } },
  { id: "guide-today", name: "Today, list", hint: "What is still to come today, five shows on a page", width: 1920, height: 1080, style: { ...GUIDE_FULL, gSpan: "today", gLook: "list" } },
  { id: "guide-cards", name: "Today, with large photos", hint: "Four presenters next to each other on a page", width: 1920, height: 1080,
    style: { ...GUIDE_FULL, gSpan: "today", gLook: "cards", gRows: 4, gGap: 20, gTime: line(34, { accent: true, weight: 700 }), gShow: line(40), gWho: line(30), gBadge: line(22) } },
  { id: "guide-days", name: "Week, day by day", hint: "Seven days after each other, every day on pages of its own", width: 1920, height: 1080, style: { ...GUIDE_FULL, gSpan: "week", gLook: "list", gRows: 7, gGap: 10 } },
  { id: "guide-week", name: "Week on one page", hint: "All seven days next to each other", width: 1920, height: 1080,
    style: { ...GUIDE, bgColor: "#0b1020", accent: "#ffc24b", gSpan: "week", gLook: "week", gX: 5, gY: 5, gW: 90, gH: 90, gGap: 10, gRound: 12, gSec: 20, gLabel: line(44, { text: "Het programma van deze week", accent: false, weight: 800 }),
      gDay: line(32), gDate: line(22), gTime: line(24, { accent: true, weight: 700 }), gShow: line(27), gWho: line(21) } },
  { id: "guide-side", name: "Panel at the side", hint: "Today's shows beside the picture", width: 620, height: 940,
    style: { ...GUIDE, bgOpacity: 0.94, radius: 32, gSpan: "today", gLook: "list", gRows: 5, gX: 6, gY: 4, gW: 88, gH: 92, gGap: 10, gRound: 16, textAnim: "slide-left", gLabel: line(24, { text: "Programma", accent: true }),
      gDay: line(56), gDate: line(26), gTime: line(24, { accent: true, weight: 700 }), gShow: line(30), gWho: line(22) } },
  { id: "guide-bar", name: "Lower third, one by one", hint: "One show at a time at the bottom of the picture", width: 1300, height: 200,
    style: { ...GUIDE, bgOpacity: 0.94, radius: 28, gSpan: "today", gLook: "list", gRows: 1, gSec: 6, gX: 0, gY: 0, gW: 100, gH: 100, gRound: 28, gBoxOpacity: 0, gDots: false, textAnim: "slide-left",
      gLabel: { show: false }, gDay: { show: false }, gDate: { show: false }, gTime: line(42, { accent: true, weight: 700 }), gShow: line(54), gWho: line(34) } },
];

// One show that somebody chooses, on now or not. The engine puts the day and times under it, and the bar when it is on.
const ONE = { content: "presenter", noPresenter: "show" };
const soon = (text) => ({ nLabel: line(28, { show: false, text }) }); // only when somebody turns it on
export const PHOTO_SHAPES = [["rings", "In the GRK circle, with moving rings"], ["circle", "Circle, without rings"], ["square", "Square"], ["free", "Cut out, without a shape"]];
/** What a design gets with another shape for the photo. Only the GRK circle has rings around it. */
export const photoLook = (photoShape) => (photoShape === "rings" ? { photoShape, ringCount: 10, ringLine: 0.22, pulse: 4 } : { photoShape, ringCount: 1, ringLine: 0, pulse: 0 });
export const withPhoto = (preset, shape) => (shape === "rings" ? preset : { ...preset, style: { ...preset.style, ...photoLook(shape) } });
export const SHOW_PRESETS = [
  { id: "show-rings", name: "Large, like Nu live", hint: "The presenter large in the GRK rings, with the show and when it is on", width: 1920, height: 1080,
    style: { ...GRK_BLUE, ...ONE, ...GRK_PRESENTER, ...soon("Binnenkort op GRK"), pTime: line(48, { show: false, accent: true, weight: 700 }) } },
  { id: "show-bar", name: "Lower third", hint: "A bar at the bottom of the picture with the presenter in the GRK circle", width: 1300, height: 300,
    style: { ...CLEAN, ...photoLook("rings"), ...ONE, ...soon("Binnenkort"), photoSize: 72, photoX: 12, photoY: 54, photoBg: "#1d5fa8", background: "color", bgColor: "#0a3a6b", bgOpacity: 0.92, radius: 28, gap: 2,
      pTextX: 25, pTextY: 42, pTextW: 70, pLabel: line(28, { show: true, text: "Nu live" }), pName: line(66), pShow: line(40), pTime: line(34, { show: false, accent: true, weight: 700 }), barX: 25, barY: 84, barW: 70, barH: 12, barTime: line(28) } },
  { id: "show-card", name: "Card in a corner", hint: "A small card that leaves most of the picture free", width: 640, height: 720,
    style: { ...CLEAN, ...photoLook("rings"), ...ONE, ...soon("Binnenkort"), photoSize: 46, photoX: 50, photoY: 31, photoBg: "#1d5fa8", background: "color", bgColor: "#0a3a6b", bgOpacity: 0.95, radius: 36, gap: 4, textAnim: "slide-up",
      pTextX: 6, pTextY: 74, pTextW: 88, pAlign: "center", pLabel: line(26, { show: true, text: "Nu live" }), pName: line(54), pShow: line(34), pTime: line(32, { show: false, accent: true, weight: 700 }), barX: 8, barY: 93, barW: 84, barH: 10, barTime: line(22) } },
  { id: "show-poster", name: "Name of the show large", hint: "The show in large letters, with the presenter in the GRK circle beside it", width: 1920, height: 1080,
    style: { ...GRK_BLUE, ...ONE, ...soon("Binnenkort op GRK"), photoShape: "rings", photoSize: 64, photoX: 74, photoY: 52, photoBg: "#1d5fa8", pTextX: 6, pTextY: 45, pTextW: 48, pOrder: "show", textAnim: "slide-up",
      pLabel: line(38, { show: true, text: "Nu live" }), pShow: line(120, { color: "#ffffff", weight: 800 }), pName: line(58, { color: "#d5def0", weight: 500 }), pTime: line(50, { show: false, accent: true, weight: 700 }), barX: 6, barY: 74, barW: 46, barH: 16, barTime: line(34) } },
];

export const PRESETS = [
  { id: "song-presenter", name: "Song, then the presenter", hint: "The cover first, then the presenter who is live, with a bar that shows how far the show is", width: 1920, height: 1080,
    style: { ...GRK_BLUE, content: "both", coverSize: 54, coverX: 28, coverY: 50, textX: 51, textY: 50, textW: 43, label: line(34, { show: true, text: "Nu speelt" }), title: line(100), artist: line(58), ...GRK_PRESENTER } },
  { id: "presenter", name: "Presenter", hint: "Only the presenter, the show and the bar", width: 1920, height: 1080, style: { ...GRK_BLUE, content: "presenter", noPresenter: "show", ...GRK_PRESENTER } },
  { id: "presenter-bar", name: "Presenter lower third", hint: "A bar with the presenter standing in it", width: 1300, height: 300,
    style: { content: "presenter", noPresenter: "show", ringCount: 1, ringLine: 0, pulse: 0, photoShape: "free", photoSize: 96, photoX: 12, photoY: 52, background: "color", bgColor: "#0a3a6b", bgOpacity: 0.92, radius: 28, gap: 2, transition: "fade",
      textAnim: "slide-left", pTextX: 25, pTextY: 35, pTextW: 70, pName: line(72), pShow: line(42), barX: 25, barY: 78, barW: 70, barH: 12, barTime: line(30) } },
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
  ...SHOW_PRESETS,
  ...NEXT_PRESETS,
  ...GUIDE_PRESETS,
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

// A week to try the programme with.
const SAMPLE_SHOWS = [["07:00", "10:00", "Wakker Worden", "Sam Peeters"], ["10:00", "12:00", "Koffietijd", "Noor Jacobs"], ["12:00", "14:00", "Middagpauze", "Elias Maes"], ["14:00", "16:00", "De Verzoekjes", "Lotte Claes"], ["16:00", "18:00", "De Namiddagshow", "Sam Peeters"], ["18:00", "20:00", "Avondeditie", "Noor & Elias"], ["20:00", "22:00", "Vinyl op Zolder", "Jef Willems"]];
export function sampleGuide() {
  const now = new Date(), two = (n) => String(n).padStart(2, "0");
  const dayOf = (n) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
  // Today they are all still to come, or the sample would be empty at night.
  const shows = Array.from({ length: 7 }, (_, n) => SAMPLE_SHOWS.map(([start, end, show, presenter], i) => ({ day: dayOf(n), start, end, show, presenter, photos: [i % 2 ? SAMPLE_NEXT.photos[0] : PERSON],
    ...(n ? { start_at: `${dayOf(n)}T${start}:00`, end_at: `${dayOf(n)}T${end}:00` } : { start_at: "2999-01-01T00:00:00", end_at: "2999-01-01T01:00:00" }) }))).flat();
  return { guide: JSON.stringify({ today: dayOf(0), shows }) };
}

/** Whether a design shows nothing about the song, so its preview needs a presenter or a programme. */
export const withoutSong = (design) => ["presenter", "next", "schedule"].includes(design.style?.content);

/** The programme of a source in the values of all sources. */
export const guideIn = (values, sourceId) => values?.[`${sourceId}:programme`] || "";
/** False when somebody turned the snow off for the whole project. */
export const snowIn = (values) => values?.["clara:snow"] !== "off";
/** What is on now, for a template that has no source yet. */
export function onAirFor(preset, values, engine) {
  const key = Object.keys(values || {}).find((k) => k.endsWith(":programme") && values[k]);
  return key && engine ? engine.songOf({ ...preset, show_source_id: key.slice(0, -10) }, values).onAir : null;
}

let read = { guide: "", shows: [] };
/** The shows with a presenter that are still to come in Clara, the first one first. */
export function comingShows(guide, now = Date.now()) {
  if (guide !== read.guide) {
    let shows = [];
    try { shows = JSON.parse(guide || "{}").shows || []; } catch (e) { /* no programme */ }
    read = { guide, shows: shows.filter((x) => x.presenter).map((x) => ({ presenter: x.presenter, show: x.show, photos: x.photos || [], start: x.start, end: x.end, startAt: Date.parse(x.start_at) || 0, endAt: Date.parse(x.end_at) || 0 })) };
  }
  return read.shows.filter((x) => x.startAt > now).sort((a, b) => a.startAt - b.startAt);
}
// A show that is not on yet, as if it is a bit over half now. It moves on in steps, or the preview would never stand still.
const STEP = 10 * 60000;
function asIfLive(show, now = Date.now()) {
  const long = Math.max(STEP * 3, show.endAt - show.startAt), startAt = Math.floor(now / STEP) * STEP - long * 0.55;
  return { ...show, startAt, endAt: startAt + long };
}

/** What a design that needs a presenter gets in a preview: what is on now in Clara, or `chosen` (a coming show that somebody
 * wants to try). Never the next show by itself. Without a schedule there is somebody to look at. */
export function previewShow(design, onAir, chosen) {
  const { content } = design.style || {};
  if (content === "schedule") return onAir?.guide?.includes('"show"') ? onAir : sampleGuide();
  if (content === "presenter" && design.style.ofShow) return onAir;  // that show, or nothing when Clara does not have it
  if (chosen) return { ...asIfLive(chosen), next: onAir?.next?.show ? onAir.next : SAMPLE_NEXT };
  if (!onAir?.presenter && !onAir?.show) return sampleShow();
  return content !== "next" || onAir.next?.show ? onAir : { ...onAir, next: SAMPLE_NEXT };
}

/** The settings for the presenter when a design that only had a song gets one: in the places and colours of the song. */
export function presenterStart(s, height) {
  const lines = s.showText
    ? { pTextX: s.textX, pTextY: s.textY, pTextW: s.textW, pAlign: s.align, pLabel: { ...s.label, text: "Nu live" }, pName: { ...s.title }, pShow: { ...s.artist } }
    : { pTextX: 10, pTextY: 84, pTextW: 80, pAlign: "center", pName: line(Math.round(height * 0.06)), pShow: line(Math.round(height * 0.035)) };
  const px = (l) => (l.show ? l.size * 1.22 + s.gap : 0);
  const tall = ((s.showText ? px(lines.pLabel) : 0) + px(lines.pName) + px(lines.pShow)) / height * 100;
  const size = Math.max(12, Math.round((s.showText ? s.artist.size : height * 0.035) * 0.62));
  const barH = Math.max(6, Math.round(size * 0.45));
  // Text and bar together around the middle of the text of the song.
  const under = s.showText ? 100 * size * 1.6 / height : 0;
  const pTextY = lines.pTextY - under / 2;
  return {
    photoShape: s.shape === "vinyl" ? "circle" : s.shape, photoSize: s.showText ? s.coverSize : Math.min(s.coverSize, 58), photoX: s.coverX, photoY: s.showText ? s.coverY : Math.min(s.coverY, 42),
    ...lines, pTextY, barX: s.showText ? s.textX : 25, barW: s.showText ? Math.min(s.textW, 97 - s.textX) : 50, barY: Math.min(97, pTextY + tall / 2 + under * 0.6), barH, barTime: line(size),
  };
}

// A presenter to try a design with, for when nobody is live.
const PERSON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="700" height="940" viewBox="0 0 700 940"><path d="M20 940C10 640 60 520 210 480L350 450 490 480C640 520 690 640 680 940Z" fill="#27364f"/><path d="M270 400H430V500Q350 580 270 500Z" fill="#d99f7c"/><ellipse cx="350" cy="250" rx="138" ry="176" fill="#efb995"/><path d="M200 260C170 60 290 10 370 20 500 20 540 130 500 260 480 170 430 150 350 150 260 150 220 180 200 260Z" fill="#4a2f22"/><path d="M285 320Q350 380 415 320" fill="none" stroke="#a35f43" stroke-width="10" stroke-linecap="round"/><circle cx="298" cy="245" r="12" fill="#33241d"/><circle cx="402" cy="245" r="12" fill="#33241d"/></svg>')}`;
const hours = (from, to) => { const now = Math.floor(Date.now() / STEP) * STEP; return { startAt: now + from * 60000, endAt: now + to * 60000 }; };
const SAMPLE_NEXT = { presenter: "Noor & Elias", show: "Avondeditie", photos: [PERSON.replace("%2327364f", "%23803a4b").replace("%234a2f22", "%23c98f4e")], start: "18:00", end: "20:00", ...hours(50, 170) };
export const sampleShow = () => ({ next: SAMPLE_NEXT, presenter: "Sam Peeters", show: "De Namiddagshow", photos: [PERSON], start: "16:00", end: "18:00", ...hours(-70, 50) });
