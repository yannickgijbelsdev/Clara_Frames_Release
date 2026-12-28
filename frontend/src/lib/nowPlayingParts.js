import { bringInside, problemOf } from "@/lib/safeArea";

/*
 * The parts of a Now playing design that have a place of their own, as items for the safe area. The sizes follow
 * public/engine/now-playing.js. The rings around a photo or cover are decoration and may run off the screen.
 */
export const NAMES = {
  intro: "Intro",
  cover: "Cover", label: "Line above", title: "Title", artist: "Artist",
  photo: "Photo", pLabel: "Line above", pName: "Presenter", pShow: "Show", pTime: "Start and end", bar: "Bar",
  nPhoto: "Photo, next", nLabel: "Line above, next", nName: "Presenter, next", nShow: "Show, next", nTime: "Start and end, next",
  guide: "Programme", gLabel: "Line above", gDay: "Day", gDate: "Date", gPhoto: "Photos", gTime: "Times", gShow: "Shows", gWho: "Presenters", gBadge: "Word for live", gDots: "Dots",
};
export const extraName = (x) => (x.type === "text" ? x.text.trim().split("\n")[0].slice(0, 24) || "Text" : x.type === "image" ? "Image" : "Box");

export const pct = (v) => Math.round(v * 100) / 100;

function round(design, s, label, [size, x, y], up = 1) {
  const W = design.width, H = design.height, r = (H * s[size]) / 200, top = r * Math.max(1, up);
  return {
    label, keys: [x, y], ratio: true,
    item: { x: (W * s[x]) / 100 - r, y: (H * s[y]) / 100 - top, w: 2 * r, h: r + top },
    patch: (b) => { const k = b.w / (2 * r); return { [size]: pct(s[size] * k), [x]: pct(((b.x + b.w / 2) / W) * 100), [y]: pct(((b.y + top * k) / H) * 100) }; },
  };
}

// A block of lines around its middle. With wrapping, a long title is counted as two lines.
function text(design, s, label, [x, y, w], lines, wraps = []) {
  const W = design.width, H = design.height, on = lines.filter((k) => s[k].show && !s[k].free);
  const tall = on.reduce((sum, k) => sum + s[k].size * 1.22 * (s.longText === "wrap" && wraps.includes(k) ? 2 : 1), 0) + s.gap * Math.max(0, on.length - 1);
  return on.length ? {
    label, keys: [x, y],
    item: { x: (W * s[x]) / 100, y: (H * s[y]) / 100 - tall / 2, w: (W * s[w]) / 100, h: tall },
    patch: (b) => ({ [x]: pct((b.x / W) * 100), [y]: pct(((b.y + b.h / 2) / H) * 100), [w]: pct((b.w / W) * 100) }),
  } : null;
}

/** A line that somebody gave a place of its own. */
function lineOf(design, s, k) {
  const W = design.width / 100, H = design.height / 100, l = s[k], h = (k === "intro" ? Math.min(l.size, design.height * 0.7) : l.size) * 1.22;
  return {
    label: NAMES[k], keys: [k],
    item: { x: W * l.x, y: H * l.y - h / 2, w: W * l.w, h, rotation: l.turn },
    patch: (b) => ({ [k]: { ...l, x: pct(b.x / W), y: pct((b.y + b.h / 2) / H), w: pct(b.w / W) } }),
  };
}

/** A text, image or box that somebody added. */
function extraOf(design, s, x) {
  const W = design.width / 100, H = design.height / 100, text = x.type === "text", h = text ? x.size * 1.16 * x.text.split("\n").length : H * x.h;
  return {
    label: extraName(x), keys: [`x:${x.id}`],
    item: { x: W * x.x, y: H * x.y - (text ? h / 2 : 0), w: W * x.w, h, rotation: x.turn, solid: !text },
    patch: (b) => ({ extras: s.extras.map((o) => (o.id === x.id ? { ...o, x: pct(b.x / W), y: pct((b.y + (text ? b.h / 2 : 0)) / H), w: pct(b.w / W), ...(!text && { h: pct(b.h / H) }) } : o)) }),
  };
}
const loose = (design, s, lines) => lines.filter((k) => s[k].show && s[k].free).map((k) => lineOf(design, s, k));

function bar(design, s) {
  const W = design.width, H = design.height, size = s.barTime.size, times = s.barTimes !== "none";
  const knob = s.barMarker === "none" ? s.barH : s.barH * (s.barMarker === "line" ? 2.2 : 2.45);
  const below = times && s.barPlace === "below";
  const row = below ? size * 1.1 + size * 0.45 : 0;
  // The track is in the middle of the block, or above the middle when the times are below it.
  const mid = (H * s.barY) / 100 - row / 2;
  const up = Math.max(knob / 2, s.barTimes === "now" ? s.barH * 0.95 + size * 1.45 : 0, times && !below ? size * 0.55 : 0);
  const down = below ? s.barH / 2 + row : Math.max(knob / 2, times ? size * 0.55 : 0);
  return {
    label: "Bar", keys: ["barX", "barY"],
    item: { x: (W * s.barX) / 100, y: mid - up, w: (W * s.barW) / 100, h: up + down },
    patch: (b) => ({ barX: pct((b.x / W) * 100), barY: pct(((b.y + up + row / 2) / H) * 100), barW: pct((b.w / W) * 100) }),
  };
}

function programme(design, s) {
  const W = design.width / 100, H = design.height / 100;
  return {
    label: "Programme", keys: ["gX", "gY"],
    item: { x: W * s.gX, y: H * s.gY, w: W * s.gW, h: H * s.gH },
    patch: (b) => ({ gX: pct(b.x / W), gY: pct(b.y / H), gW: pct(b.w / W), gH: pct(b.h / H) }),
  };
}

const songParts = (d, s) => [
  s.showCover && round(d, s, "Cover", ["coverSize", "coverX", "coverY"]),
  s.showText && text(d, s, "Text", ["textX", "textY", "textW"], ["label", "title", "artist"], ["title", "artist"]),
  ...(s.showText ? loose(d, s, ["label", "title", "artist"]) : []),
];

function showParts(d, s) {
  // The head of a presenter comes out of the shape.
  const high = (shape, zoom, pop) => (shape === "free" ? 2 * zoom - 1 : pop ? 2.16 * zoom - 1.02 : 1);
  const up = high(s.photoShape, s.photoZoom, s.photoPop), nUp = s.nSame ? up : high(s.nPhotoShape, s.nPhotoZoom, s.nPhotoPop);
  const next = s.content === "next";
  return [
    s.showPhoto && round(d, s, "Photo", ["photoSize", "photoX", "photoY"], up),
    text(d, s, "Text of the presenter", ["pTextX", "pTextY", "pTextW"], ["pLabel", "pName", "pShow", "pTime"], ["pName", "pShow"]),
    ...loose(d, s, ["pLabel", "pName", "pShow", "pTime"]),
    s.showBar && bar(d, s),
    next && s.nShowPhoto && round(d, s, "Photo of the next one", ["nPhotoSize", "nPhotoX", "nPhotoY"], nUp),
    next && text(d, s, "Text of the next one", ["nTextX", "nTextY", "nTextW"], ["nLabel", "nName", "nShow", "nTime"], ["nName", "nShow"]),
    ...(next ? loose(d, s, ["nLabel", "nName", "nShow", "nTime"]) : []),
  ];
}

/** `showing`: "song", "presenter", or nothing for everything that the design can show. `s` are the settings from the engine. */
export function partsOf(design, s, showing) {
  const own = s.extras.filter((x) => !x.hidden && (!showing || x.on === "always" || x.on === showing || (x.on === "main" && showing !== "intro"))).map((x) => extraOf(design, s, x));
  const intro = s.introOn && !(s.introAnim === "html" && s.introHtml) && (!showing || showing === "intro") ? [lineOf(design, s, "intro")] : [];
  if (showing === "intro") return [...intro, ...own];
  if (s.content === "schedule") return [...intro, programme(design, s), ...loose(design, s, s.gLook === "week" || s.gSpan === "mixed" ? ["gLabel"] : ["gLabel", "gDay", "gDate"]), ...own];
  const song = s.content === "song" || s.content === "both", show = s.content !== "song";
  return [...intro, ...(song && showing !== "presenter" ? songParts(design, s) : []), ...(show && showing !== "song" ? showParts(design, s) : []), ...own].filter(Boolean);
}

export const designProblems = (design, s, margin) => partsOf(design, s)
  .map((p) => ({ ...p, id: p.keys[0], problem: problemOf(p.item, design, margin) })).filter((p) => p.problem);

/** The settings that bring every part inside. */
export const fixDesign = (design, s, margin) => designProblems(design, s, margin).reduce((done, { id }) => {
  const now = { ...s, ...done }, p = partsOf(design, now).find((x) => x.keys[0] === id);
  return { ...done, ...p.patch(bringInside(p.item, design, margin, p.ratio)) };
}, {});
