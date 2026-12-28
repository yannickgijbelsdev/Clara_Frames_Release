import { useCallback, useEffect, useState } from "react";
import { elementLabel } from "@/lib/elementDefs";

/*
 * The safe area: the part of the picture that every screen shows. A help for the editors only; nothing of it is
 * saved in a scene or drawn on air. An item is {x, y, w, h, rotation} in pixels of the canvas, and optionally
 * `solid` (a picture or a bar: it may run to the edge when it fills the whole width or height) and
 * `center` (text in the middle of its box, so the box itself may be as wide as the screen).
 */
export const COLS = 12, ROWS = 6;
const EPS = 1; // rounding is not a mistake
const STORE = "clara.safeArea";
const STANDARD = { on: true, keep: true, margin: 5 };

const read = () => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE)) || {};
    return { on: v.on !== false, keep: v.keep !== false, margin: Math.min(15, Math.max(0, Number(v.margin ?? STANDARD.margin) || 0)) };
  } catch (e) { return STANDARD; }
};

/** The settings of this browser, the same in every editor. */
export function useSafeArea() {
  const [safe, setSafe] = useState(read);
  useEffect(() => {
    const other = (e) => { if (e.key === STORE) setSafe(read()); };
    window.addEventListener("storage", other);
    return () => window.removeEventListener("storage", other);
  }, []);
  const change = useCallback((patch) => setSafe((s) => {
    const next = { ...s, ...patch };
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch (e) { /* only for this visit then */ }
    return next;
  }), []);
  return [safe, change];
}

/** A small design is a piece that gets its place in a scene, so only its own edge counts. */
export const isScreen = (size) => Math.min(size.width, size.height) >= 700;

/** The safe area of a canvas, in pixels. */
export function areaOf(size, margin) {
  const m = isScreen(size) ? margin / 100 : 0;
  return { x: size.width * m, y: size.height * m, w: size.width * (1 - 2 * m), h: size.height * (1 - 2 * m) };
}

// What a turned item takes up on the screen.
function boxOf({ x, y, w, h, rotation }) {
  if (!rotation) return { x, y, w, h };
  const a = (rotation * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const bw = w * c + h * s, bh = w * s + h * c;
  return { x: x + (w - bw) / 2, y: y + (h - bh) / 2, w: bw, h: bh };
}

// Per direction: where the item may be, and whether it fills the screen on purpose.
function axesOf(item, size, margin) {
  const box = boxOf(item), area = areaOf(size, margin);
  const fillsX = box.w >= size.width, fillsY = box.h >= size.height;
  const axis = (at, len, screen, lo, room, fills, otherFills) => {
    const edge = item.solid && otherFills;
    return { at, len, screen, lo: edge ? 0 : lo, hi: edge ? screen : lo + room, free: fills && !!(item.solid || item.center) };
  };
  return {
    x: axis(box.x, box.w, size.width, area.x, area.w, fillsX, fillsY),
    y: axis(box.y, box.h, size.height, area.y, area.h, fillsY, fillsX),
  };
}

function problemOn({ at, len, screen, lo, hi, free }) {
  if (free) return at > EPS || at + len < screen - EPS ? "screen" : null;
  if (at < -EPS || at + len > screen + EPS) return "screen";
  return at < lo - EPS || at + len > hi + EPS ? "safe" : null;
}

/** "screen": a part falls off the screen; "safe": it is outside the safe area; null: all is well. */
export function problemOf(item, size, margin) {
  const { x, y } = axesOf(item, size, margin);
  const found = [problemOn(x), problemOn(y)];
  return found.includes("screen") ? "screen" : found.includes("safe") ? "safe" : null;
}

// The first and last place on an axis. What does not fit in the safe area may use the whole screen,
// and what is larger than the screen keeps covering it.
function rangeOf({ len, screen, lo, hi }) {
  if (len <= hi - lo + EPS) return [lo, Math.max(lo, hi - len)];
  return len <= screen ? [0, screen - len] : [screen - len, 0];
}
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

/** The place of an item that is being put at (x, y), kept inside. What already lay outside may stay, but goes no further. */
export function keepInside(item, x, y, size, margin) {
  const axes = axesOf(item, size, margin);
  const one = (axis, delta) => {
    const [lo, hi] = rangeOf(axis);
    return clamp(axis.at + delta, [Math.min(lo, axis.at), Math.max(hi, axis.at)]) - axis.at;
  };
  return { x: item.x + one(axes.x, x - item.x), y: item.y + one(axes.y, y - item.y) };
}

// Moves an edge or the middle of the box to a line of the grid that is near.
function snapAxis(at, len, start, room, count, near) {
  let best = null;
  const attempt = (from, line) => { const d = line - from; if (Math.abs(d) <= near && (!best || Math.abs(d) < Math.abs(best.d) - 0.01)) best = { d, line }; };
  attempt(at + len / 2, start + room / 2);
  for (let i = 0; i <= count; i += 1) { const line = start + (room * i) / count; attempt(at, line); attempt(at + len, line); }
  return best;
}

/** Where a dragged item lands. `near` is how close (in canvas pixels) a line pulls. `lines` are the ones it sits on now. */
export function dragTo(item, x, y, size, safe, near = 0) {
  const area = areaOf(size, safe.margin), box = boxOf({ ...item, x, y });
  const sx = snapAxis(box.x, box.w, area.x, area.w, COLS, near), sy = snapAxis(box.y, box.h, area.y, area.h, ROWS, near);
  const to = { x: x + (sx?.d || 0), y: y + (sy?.d || 0) };
  const end = safe.keep ? keepInside(item, to.x, to.y, size, safe.margin) : to;
  return { ...end, lines: { x: sx && Math.abs(end.x - to.x) < 0.5 ? sx.line : null, y: sy && Math.abs(end.y - to.y) < 0.5 ? sy.line : null } };
}

/** The size of an item whose corner is dragged. Something that starts at the edge of the screen may reach the other edge. */
export function resizeTo(item, w, h, size, safe, near = 0) {
  if (item.rotation) return { w, h, lines: {} };
  const area = areaOf(size, safe.margin);
  const one = (at, was, len, start, room, count, screen) => {
    const pull = near ? snapAxis(at + len, 0, start, room, count, near) : null;
    const want = len + (pull?.d || 0), most = Math.max((at <= 0 ? screen : start + room) - at, was);
    const end = safe.keep ? Math.min(want, most) : want;
    return [end, pull && end === want ? pull.line : null];
  };
  const [ew, lx] = one(item.x, item.w, w, area.x, area.w, COLS, size.width);
  const [eh, ly] = one(item.y, item.h, h, area.y, area.h, ROWS, size.height);
  return { w: ew, h: eh, lines: { x: lx, y: ly } };
}

/** The same item inside the safe area; smaller when it does not fit. `ratio` keeps its shape. */
export function bringInside(item, size, margin, ratio = false) {
  let next = { ...item };
  const { x, y } = axesOf(item, size, margin);
  const part = (axis) => (axis.free ? 1 : Math.min(1, (axis.hi - axis.lo) / axis.len));
  const kx = part(x), ky = part(y);
  if (kx < 1 || ky < 1) {
    const k = Math.min(kx, ky), both = ratio || item.rotation;
    const w = item.w * (both ? k : kx), h = item.h * (both ? k : ky);
    next = { ...next, x: item.x + (item.w - w) / 2, y: item.y + (item.h - h) / 2, w, h };
  }
  const after = axesOf(next, size, margin);
  const put = (axis) => clamp(axis.at, rangeOf(axis)) - axis.at;
  return { x: next.x + put(after.x), y: next.y + put(after.y), w: next.w, h: next.h };
}

const PLAIN = ["text", "clock", "api_field", "timed_text", "messages"];
/** An element of a scene or overlay as an item. */
export const itemOf = (el) => ({
  x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation || 0,
  solid: !PLAIN.includes(el.type) || !!el.style?.backgroundColor, center: el.style?.textAlign === "center",
});

// Whole pixels, without rounding over the edge again.
const whole = (b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.floor(b.w), h: Math.floor(b.h) });

/** What lies outside in a scene or overlay: [{ id, kind, label, problem, item }]. */
export function sceneProblems(scene, margin) {
  const look = (kind, label) => (o) => ({ id: o.id, kind, label: label(o), item: itemOf(o), problem: o.hidden || o.enabled === false ? null : problemOf(itemOf(o), scene, margin) });
  return [...(scene.elements || []).map(look("el", elementLabel)), ...(scene.flows || []).map(look("flow", () => "Flow"))].filter((p) => p.problem);
}

/** The scene with everything that lies outside brought inside. */
export function fixScene(scene, margin) {
  const wrong = new Set(sceneProblems(scene, margin).map((p) => p.id));
  const fix = (o) => (wrong.has(o.id) ? { ...o, ...whole(bringInside(itemOf(o), scene, margin)) } : o);
  return { ...scene, elements: (scene.elements || []).map(fix), ...(scene.flows && { flows: scene.flows.map(fix) }) };
}

/** A new element: always inside, whatever the size of the canvas. */
export const placeNew = (el, scene, safe) => (safe.on && safe.keep && problemOf(itemOf(el), scene, safe.margin)
  ? { ...el, ...whole(bringInside(itemOf(el), scene, safe.margin)) } : el);
