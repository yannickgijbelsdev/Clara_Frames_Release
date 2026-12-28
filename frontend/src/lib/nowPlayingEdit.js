import { introHtml } from "@/lib/introAnimations";
import { NAMES, extraName, partsOf, pct } from "@/lib/nowPlayingParts";

/*
 * Editing every part of a Now playing design by itself. A template puts its lines together in a block, and the photo,
 * times and names of the programme in a row. As soon as one of them is moved, all of that group get a place of their
 * own, exactly where they were, so nothing else moves.
 * `measured` is what view.parts() of the engine gives. A box is {x, y, w, h} in pixels of the design.
 */
const BLOCKS = {
  song: { lines: ["label", "title", "artist"], x: "textX", y: "textY", w: "textW", align: "align", tab: "Text" },
  presenter: { lines: ["pLabel", "pName", "pShow", "pTime"], x: "pTextX", y: "pTextY", w: "pTextW", align: "pAlign", tab: "Presenter" },
  next: { lines: ["nLabel", "nName", "nShow", "nTime"], x: "nTextX", y: "nTextY", w: "nTextW", align: "nAlign", tab: "Next" },
};
const HEAD = ["gLabel", "gDay", "gDate"], IN_BOX = ["gPhoto", "gTime", "gShow", "gWho", "gBadge"];
const TEXT_IN_BOX = ["gTime", "gShow", "gWho"];
const PLACED = { cover: "coverX", photo: "photoX", nPhoto: "nPhotoX", bar: "barX", guide: "gX" };
const SWITCH = { cover: "showCover", photo: "showPhoto", nPhoto: "nShowPhoto", bar: "showBar", intro: "introOn", gPhoto: "gPhoto", gDots: "gDots" };

export const isExtra = (key) => key.startsWith("x:");
export const extraIn = (s, key) => s.extras.find((x) => `x:${x.id}` === key);
export const blockOf = (key) => Object.values(BLOCKS).find((b) => b.lines.includes(key));
// Shows of several days together have their day before the time, so not above them.
const mixed = (s) => s.gSpan === "mixed" && s.gLook !== "week";
const headOf = (s) => (s.gLook === "week" || mixed(s) ? ["gLabel"] : HEAD);
/** Inside the box of a show: what changes there, changes in every box. */
export const inBox = (key) => IN_BOX.includes(key);
export const isLine = (key) => !!blockOf(key) || HEAD.includes(key) || TEXT_IN_BOX.includes(key) || key === "gBadge" || key === "intro";
/** The day and the date above a column in the week belong to that column. */
export const isFixed = (s, key) => s.gLook === "week" && ["gDay", "gDate"].includes(key);
export const tabOf = (s, key) => (isExtra(key) ? null : key === "intro" ? "Intro" : blockOf(key)?.tab || (key === "cover" ? "Cover" : key === "nPhoto" ? "Next" : ["photo", "bar"].includes(key) ? "Presenter" : "Programme"));

/** Whether a part is on. */
export function isShown(s, key) {
  if (isExtra(key)) return !extraIn(s, key)?.hidden;
  if (SWITCH[key]) return s[SWITCH[key]] && !(key === "gPhoto" && s.gLook === "week" && !s.gFree);
  if (key === "guide") return true;
  return s[key].show && !(BLOCKS.song.lines.includes(key) && !s.showText) && !(key === "gBadge" && !s.gNow);
}
export function showPatch(s, key, show) {
  if (isExtra(key)) return { extras: s.extras.map((x) => (`x:${x.id}` === key ? { ...x, hidden: !show } : x)) };
  if (SWITCH[key]) return { [SWITCH[key]]: show };
  return { [key]: { ...s[key], show }, ...(show && BLOCKS.song.lines.includes(key) && { showText: true }), ...(show && key === "gBadge" && { gNow: true }) };
}

/** Everything that a design can have on screen: [{key, name, shown}]. `showing` is "intro", "song" or "presenter". */
export function listParts(s, showing) {
  const keys = showing === "intro" ? ["intro"] : s.content === "schedule" ? ["guide", ...HEAD, ...IN_BOX, "gDots"]
    : showing === "song" ? ["cover", ...BLOCKS.song.lines] : ["photo", ...BLOCKS.presenter.lines, "bar", ...(s.content === "next" ? ["nPhoto", ...BLOCKS.next.lines] : [])];
  // Not possible in the week, as long as its boxes are as the template made them.
  const off = s.content === "schedule" && mixed(s) ? ["gDay", "gDate"] : s.content === "schedule" && s.gLook === "week" ? ["gDots", ...(s.gFree ? [] : ["gPhoto", "gBadge"])] : [];
  return [...keys.filter((k) => !off.includes(k)).map((key) => ({ key, name: NAMES[key], shown: !!isShown(s, key) })),
    ...s.extras.map((x) => ({ key: `x:${x.id}`, name: extraName(x), shown: !x.hidden }))];
}

/** Where the parts are now: [{key, item, box}]. A part in the programme comes once for every show. */
export function placesNow(design, s, showing, measured) {
  const known = partsOf(design, s, showing);
  return listParts(s, showing).filter((p) => p.shown).flatMap(({ key }) => {
    if (PLACED[key]) { const p = known.find((x) => x.keys[0] === PLACED[key]); return p ? [{ key, item: p.item }] : []; }
    return measured.filter((m) => m.key === key).map((m) => ({ key, item: { x: m.x, y: m.y, w: m.w, h: m.h, rotation: m.turn, solid: isExtra(key) && extraIn(s, key).type !== "text" }, box: m.box }));
  });
}

/** Whether a part has its own place already. */
export function isLoose(s, key) {
  if (inBox(key)) return s.gFree;
  if (key === "gDots") return s.gDotsFree;
  return PLACED[key] || isExtra(key) ? true : s[key].free;
}

const line = (l, box, m, extra) => ({ ...l, free: true, x: pct(((m.x - box.x) / box.w) * 100), y: pct(((m.y + m.h / 2 - box.y) / box.h) * 100), w: pct((m.w / box.w) * 100), ...extra });

// The height that the dots take below the shows, in %.
const dotsRoom = (design, s) => ((s.gGap + s.gDotsSize + 4) / design.height) * 100;

/** The settings that give a part, and those it stood together with, a place of their own where they are now. */
export function loosen(design, s, key, measured) {
  if (isLoose(s, key) || isFixed(s, key)) return {};
  const all = { x: 0, y: 0, w: design.width, h: design.height }, of = (k) => measured.find((m) => m.key === k);
  if (key === "intro") return {};  // it is never in a block
  const block = blockOf(key);
  if (key === "gDots") { const m = of(key); return m ? { gDotsFree: true, gDotsX: pct(((m.x + m.w / 2) / all.w) * 100), gDotsY: pct(((m.y + m.h / 2) / all.h) * 100), gH: pct(s.gH - dotsRoom(design, s)) } : {}; }
  if (inBox(key)) return loosenBox(design, s, measured);
  const lines = block ? block.lines : headOf(s), there = lines.map(of).filter(Boolean);
  if (!there.length) return {};
  let end = Math.max(...there.map((m) => m.y + m.h));
  const out = {};
  lines.forEach((k) => {
    if (s[k].free) return;
    const align = s[k].align || (block ? s[block.align] : "left"), m = of(k);
    if (m) { out[k] = line(s[k], all, m, { align }); return; }
    // It is off now. When it comes on, it stands below the others.
    const h = s[k].size * 1.22;
    out[k] = line(s[k], all, { x: there[0].x, y: Math.min(end, all.h - h), w: there[0].w, h }, { align });
    end += h;
  });
  if (!block) {  // the shows stay where they are, now that there is nothing above them
    const down = Math.max(...there.map((m) => m.y + m.h)) + s.gGap * 1.6 - (all.h * s.gY) / 100, part = (down / all.h) * 100;
    if (down > 0) Object.assign(out, { gY: pct(s.gY + part), gH: pct(s.gH - part) });
  }
  return out;
}

function loosenBox(design, s, measured) {
  const boxes = new Map();
  measured.filter((m) => m.box).forEach((m) => { const id = `${Math.round(m.box.x)},${Math.round(m.box.y)}`; boxes.set(id, [...(boxes.get(id) || []), m]); });
  // The box that says most about the places: with every line, and without the word for live that makes them narrower.
  const best = [...boxes.values()].sort((a, b) => score(b) - score(a))[0];
  if (!best) return {};
  const { box } = best[0], of = (k) => best.find((m) => m.key === k), out = { gFree: true, gFreeH: pct(box.h) };
  TEXT_IN_BOX.forEach((k) => {
    const m = of(k), sizes = measured.filter((x) => x.key === k).map((x) => x.size);
    const other = best.find((x) => TEXT_IN_BOX.includes(x.key)) || { x: box.x, y: box.y, w: box.w, h: box.h };
    out[k] = line(s[k], box, m || other, { free: false, align: s[k].align || "left", ...(sizes.length && { size: pct(Math.max(...sizes)) }) });
  });
  const photo = of("gPhoto");
  Object.assign(out, photo
    ? { gPhotoX: pct(((photo.x - box.x) / box.w) * 100), gPhotoY: pct(((photo.y - box.y) / box.h) * 100), gPhotoW: pct((photo.w / box.w) * 100), gPhotoH: pct((photo.h / box.h) * 100) }
    : { gPhoto: false, gPhotoX: 0, gPhotoY: 0, gPhotoW: pct(Math.min(50, (box.h / box.w) * 100)), gPhotoH: 100 });
  const b = s.gBadge, wide = (s.gNowText.length * 0.58 + 1.4) * b.size, cards = s.gLook === "cards";
  const narrow = s.gLook === "week" || (s.gLook === "list" && window.ClaraNowPlaying.isNarrow(s, design.width));
  const seen = measured.find((m) => m.key === "gBadge" && m.box);
  if (seen) { out.gBadge = { ...b, x: pct(((seen.x + seen.w / 2 - seen.box.x) / seen.box.w) * 100), y: pct(((seen.y + seen.h / 2 - seen.box.y) / seen.box.h) * 100) }; return out; }
  out.gBadge = { ...b, show: b.show && !narrow, x: pct(cards ? ((s.gGap + wide / 2) / box.w) * 100 : 100 - ((wide / 2 + box.h * 0.24) / box.w) * 100), y: cards ? pct(((s.gGap + b.size * 0.78) / box.h) * 100) : 50 };
  return out;
}
const score = (list) => list.filter((m) => m.key !== "gBadge").length * 2 - (list.some((m) => m.key === "gBadge") ? 1 : 0);

/** The lines of a group back in the places that the template gives them. */
export function together(design, s, key) {
  if (inBox(key)) return { gFree: false };
  if (key === "gDots") return { gDotsFree: false, gH: pct(Math.min(100, s.gH + dotsRoom(design, s))) };
  const block = blockOf(key), lines = block ? block.lines : headOf(s);
  const out = Object.fromEntries(lines.map((k) => [k, { ...s[k], free: false }]));
  if (!block) {
    const up = ((lines.reduce((sum, k) => sum + (s[k].show ? s[k].size * 1.18 : 0), 0) + s.gGap * 1.6) / design.height) * 100, gY = Math.max(0, s.gY - up);
    Object.assign(out, { gY: pct(gY), gH: pct(s.gH + s.gY - gY) });
  }
  return out;
}

/**
 * The settings that put a part in box `b`. `s` has the part loose already; `box` is the box of the show that it is in,
 * and `scale` how much larger the letters become.
 */
export function placeAt(design, s, showing, key, b, { box, scale = 1 } = {}) {
  const all = { x: 0, y: 0, w: design.width, h: design.height };
  if (PLACED[key]) {
    const p = partsOf(design, s, showing).find((x) => x.keys[0] === PLACED[key]);
    return p ? { ...p.patch(b), ...(key === "bar" && scale !== 1 && { barH: pct(s.barH * scale), barTime: { ...s.barTime, size: pct(s.barTime.size * scale) } }) } : {};
  }
  if (isExtra(key)) {
    const x = extraIn(s, key), text = x.type === "text";
    const to = { x: pct((b.x / all.w) * 100), y: pct(((b.y + (text ? b.h / 2 : 0)) / all.h) * 100), w: pct((b.w / all.w) * 100), ...(text ? { size: pct(x.size * scale) } : { h: pct((b.h / all.h) * 100) }) };
    return { extras: s.extras.map((o) => (o === x ? { ...o, ...to } : o)) };
  }
  if (key === "gDots") return { gDotsX: pct(((b.x + b.w / 2) / all.w) * 100), gDotsY: pct(((b.y + b.h / 2) / all.h) * 100), gDotsSize: pct(s.gDotsSize * scale) };
  if (key === "gPhoto") return { gPhotoX: pct(((b.x - box.x) / box.w) * 100), gPhotoY: pct(((b.y - box.y) / box.h) * 100), gPhotoW: pct((b.w / box.w) * 100), gPhotoH: pct((b.h / box.h) * 100) };
  const size = pct(s[key].size * scale);
  if (key === "gBadge") return { gBadge: { ...s.gBadge, size, x: pct(((b.x + b.w / 2 - box.x) / box.w) * 100), y: pct(((b.y + b.h / 2 - box.y) / box.h) * 100) } };
  return { [key]: { ...line(s[key], box || all, b), free: !inBox(key), size } };
}

/** Moves all lines of a group by (dx, dy) pixels. */
export function moveTogether(design, s, key, dx, dy) {
  const x = (dx / design.width) * 100, y = (dy / design.height) * 100, block = blockOf(key), lines = block ? block.lines : headOf(s);
  const out = Object.fromEntries(lines.filter((k) => s[k].free).map((k) => [k, { ...s[k], x: pct(s[k].x + x), y: pct(s[k].y + y) }]));
  return block && lines.some((k) => !s[k].free) ? { ...out, [block.x]: pct(s[block.x] + x), [block.y]: pct(s[block.y] + y) } : out;
}

const WORDS = { song: ["title", "artist"], presenter: ["presenter", "show", "start", "end"], next: ["next presenter", "next show", "next start", "next end"] };
/** The words that a text of your own can fill in by itself. */
export const wordsFor = (s) => [...(["song", "both"].includes(s.content) ? WORDS.song : []), ...(s.content !== "song" ? WORDS.presenter : []), ...(["next", "schedule"].includes(s.content) ? WORDS.next : []), "clock"];

/** Something of your own in the middle of the design: "text", "image" or "box". */
export function newExtra(type, design) {
  const px = Math.round(Math.min(design.width / 14, design.height / 8)), wide = design.width / design.height;
  const base = { id: crypto.randomUUID(), type, on: type === "box" ? "always" : "main" };
  if (type === "text") return { ...base, text: "Text", size: px, x: 30, y: 50, w: 40, align: "center" };
  if (type === "image") return { ...base, src: "", x: 40, y: pct(50 - 10 * wide), w: 20, h: pct(Math.min(80, 20 * wide)) };
  return { ...base, x: 30, y: 35, w: 40, h: 30, color: "#1d5fa8", round: 20, behind: true };
}

/** The settings for a design that gets an intro for the first time: letters that fit in it, and a look like the rest. */
export const introStart = (design, s) => ({ introOn: true, ...(!design.style?.intro && { introAnim: "html", introName: "rings", introHtml: introHtml("rings"), intro: { ...s.intro, size: Math.round(Math.min(design.height * 0.4, design.width * 0.085)) } }) });
