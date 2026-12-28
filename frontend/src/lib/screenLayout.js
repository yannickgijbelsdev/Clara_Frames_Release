import { bringInside, dragTo, problemOf, resizeTo } from "@/lib/safeArea";

/*
 * Editing a free layout. Its parts have places in %; the safe area counts in pixels, so a picture gets a size in which
 * the shortest side of its smallest screen is 1080. `places` are the screens on it, in % (see placesOn).
 */
export function sizeFor(ratio, places) {
  const least = Math.min(...places.map((p) => Math.min(p.w * ratio, p.h))) / 100;
  const height = 1080 / least;
  return { width: height * ratio, height };
}

const round = (v) => Math.round(v * 100) / 100;
export const boxOf = (p, size) => ({ x: (p.x * size.width) / 100, y: (p.y * size.height) / 100, w: (p.w * size.width) / 100, h: (p.h * size.height) / 100, rotation: p.turn || 0, solid: !["title", "artist", "song", "text", "clock"].includes(p.kind) });
export const percentOf = (b, size) => ({ x: round((b.x / size.width) * 100), y: round((b.y / size.height) * 100), w: Math.max(0.2, round((b.w / size.width) * 100)), h: Math.max(0.2, round((b.h / size.height) * 100)) });
const rectOf = (place, size) => ({ x: (place.x * size.width) / 100, y: (place.y * size.height) / 100, width: (place.w * size.width) / 100, height: (place.h * size.height) / 100 });

/** The screen that a box is on most, and nothing when it is larger than that screen: then it runs over more of them. */
function homeOf(box, size, places) {
  let best = null, most = 0;
  places.forEach((place) => {
    const r = rectOf(place, size);
    const over = Math.max(0, Math.min(box.x + box.w, r.x + r.width) - Math.max(box.x, r.x)) * Math.max(0, Math.min(box.y + box.h, r.y + r.height) - Math.max(box.y, r.y));
    if (over > most) { most = over; best = { ...r, id: place.id }; }
  });
  return best && box.w <= best.width + 1 && box.h <= best.height + 1 ? best : null;
}

/** Where a dragged part lands: {box, lines, on}. `lines` are those of the grid on screen `on`. */
export function dragPart(box, x, y, size, places, safe, near) {
  const want = { ...box, x, y }, home = homeOf(want, size, places);
  if (!safe.on || !home) {
    const mid = (at, len, all) => (near && Math.abs(at + len / 2 - all / 2) < near ? (all - len) / 2 : at);
    return { box: { ...want, x: mid(x, box.w, size.width), y: mid(y, box.h, size.height) }, lines: {}, on: null };
  }
  // With more screens a part must be able to go on to the next one, so only the lines pull there.
  const to = dragTo({ ...box, x: box.x - home.x, y: box.y - home.y }, x - home.x, y - home.y, home, { ...safe, keep: safe.keep && places.length === 1 }, near);
  return { box: { ...box, x: to.x + home.x, y: to.y + home.y }, lines: to.lines, on: home.id };
}

export function resizePart(box, w, h, size, places, safe, near) {
  const home = homeOf(box, size, places);
  if (!safe.on || !home) return { box: { ...box, w, h }, lines: {}, on: null };
  const to = resizeTo({ ...box, x: box.x - home.x, y: box.y - home.y }, w, h, home, { ...safe, keep: safe.keep && places.length === 1 }, near);
  return { box: { ...box, w: to.w, h: to.h }, lines: to.lines, on: home.id };
}

// Pictures, boxes and rings may run off a screen on purpose, and a running text always does.
const mayRunOff = (p) => ["image", "video", "box", "now_playing", "overlay", "scene"].includes(p.kind) || (p.kind === "cover" && p.look === "rings") || p.run;

/** The parts that fall off a screen or outside its safe area: [{id, label, problem, item, home}]. */
export function layoutProblems(parts, size, places, margin, nameOf) {
  return parts.filter((p) => !p.hidden && !mayRunOff(p)).flatMap((p) => {
    const item = boxOf(p, size), home = homeOf(item, size, places);
    if (!home) return places.length === 1 ? [{ id: p.id, label: nameOf(p), problem: "screen", item }] : [];
    const local = { ...item, x: item.x - home.x, y: item.y - home.y }, problem = problemOf(local, home, margin);
    return problem ? [{ id: p.id, label: nameOf(p), problem, item }] : [];
  });
}

/** The parts with everything that lies outside brought back on its screen. */
export function fixLayout(parts, size, places, margin) {
  const wrong = layoutProblems(parts, size, places, margin, () => "").map((x) => x.id);
  return parts.map((p) => {
    if (!wrong.includes(p.id)) return p;
    const item = boxOf(p, size), home = homeOf(item, size, places) || { ...rectOf(places[0], size) };
    const b = bringInside({ ...item, x: item.x - home.x, y: item.y - home.y }, home, margin, !["title", "artist", "song", "text", "clock", "bar", "programme"].includes(p.kind));
    return { ...p, ...percentOf({ ...b, x: b.x + home.x, y: b.y + home.y }, size) };
  });
}
