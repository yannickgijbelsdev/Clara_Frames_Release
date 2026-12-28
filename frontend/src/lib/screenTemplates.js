import { logoFor, readable } from "@/lib/branding";
import { isText, newItem, newPart } from "@/lib/screens";

/*
 * Ready-made layouts. `r` is the width of the picture divided by its height: every template has a version for
 * a screen that lies down and one for a screen that stands up. Places are in % of the picture.
 */
const BLUE = "#0a3a6b", NIGHT = "#0b1020", SOFT = "#d5def0", SKY = "#8ec2ff", AREA = "#1d5fa8";
const tall = (r) => r < 1;
const at = (x, y, w, h) => ({ x, y, w, h });
/** A square around (cx, cy) that is `size` % of the shortest side. */
const square = (r, cx, cy, size) => { const w = r > 1 ? size / r : size, h = r > 1 ? size : size * r; return at(cx - w / 2, cy - h / 2, w, h); };
const text = (words, place, extra) => newPart("text", { text: words, align: "left", ...place, ...extra });
const line = (kind, place, extra) => newPart(kind, { align: "left", ...place, ...extra });
const label = (words, place, extra) => text(words, place, { color: SKY, weight: 600, ...extra });
const quiet = { color: SOFT, weight: 500 };
const centred = { align: "center" };
const song = { when: "song" }, live = { when: "live" }, next = { when: "next" };
/** The song in the place of the presenter, for the hours that nobody is live. */
const meanwhile = (cover, words, title, artist, extra) => [
  newPart("cover", { ...cover, round: 6, when: "not_live" }), label("Nu op de radio", words, { ...extra, when: "not_live" }),
  line("title", title, { ...extra, when: "not_live" }), line("artist", artist, { ...quiet, ...extra, when: "not_live" }),
];
const ticker = (extra) => [
  newPart("box", { x: 0, y: 88, w: 100, h: 12, background: AREA }),
  text("Nu op de radio: {title} van {artist}", at(0, 88.5, 100, 11), { run: true, speed: 20, ...extra }),
];

export const SCREEN_TEMPLATES = [
  { id: "song", name: "Song", hint: "The cover with title and artist", backdrop: "cover", parts: (r) => (tall(r) ? [
    newPart("cover", { ...square(r, 50, 34, 84), round: 6, shadow: true }),
    label("Nu op de radio", at(8, 62, 84, 3.4), { ...centred, ...song }),
    line("title", at(8, 66.5, 84, 13), centred), line("artist", at(8, 80.5, 84, 6), { ...quiet, ...centred }),
  ] : [
    newPart("cover", { ...square(r, 28, 50, 72), round: 6, shadow: true }),
    label("Nu op de radio", at(52, 27, 42, 5.5), song),
    line("title", at(52, 34, 42, 26), { valign: "top" }), line("artist", at(52, 63, 42, 10), quiet),
  ]) },
  { id: "rings", name: "Song in the rings", hint: "The cover in the moving GRK rings", background: BLUE, parts: (r) => (tall(r) ? [
    newPart("cover", { look: "rings", size: 30, ...square(r, 50, 36, 210) }),
    line("title", at(8, 68, 84, 13), centred), line("artist", at(8, 82, 84, 6), { ...quiet, ...centred }),
  ] : [
    newPart("cover", { look: "rings", size: 30, ...square(r, 29, 50, 190) }),
    line("title", at(54, 32, 40, 24), { valign: "bottom" }), line("artist", at(54, 59, 40, 10), quiet),
  ]) },
  { id: "live", name: "Presenter who is live", hint: "Photo, name, show and how far the show is", background: BLUE, parts: (r) => (tall(r) ? [
    ...meanwhile(square(r, 50, 33, 80), at(8, 60, 84, 3.6), at(8, 64.5, 84, 9.5), at(8, 75, 84, 5), centred),
    newPart("photo", { ...square(r, 50, 33, 94) }),
    label("Nu live", at(8, 60, 84, 3.6), { ...centred, ...live }),
    text("{presenter}", at(8, 64.5, 84, 9.5), centred), text("{show}", at(8, 75, 84, 5), { ...quiet, ...centred }),
    newPart("bar", at(8, 84, 84, 5)),
  ] : [
    ...meanwhile(square(r, 28, 50, 70), at(54, 27, 40, 5.5), at(54, 34, 40, 15), at(54, 50, 40, 8)),
    newPart("photo", { ...square(r, 28, 50, 88) }),
    label("Nu live", at(54, 27, 40, 5.5), live),
    text("{presenter}", at(54, 34, 40, 15)), text("{show}", at(54, 50, 40, 8), quiet),
    newPart("bar", at(54, 65, 40, 7)),
  ]) },
  { id: "next", name: "Now and next", hint: "Who is live, and who comes after", background: BLUE, parts: (r) => (tall(r) ? [
    label("Nu live", at(8, 5, 84, 3.4), { ...centred, ...live }),
    ...meanwhile(square(r, 50, 24, 50), at(8, 5, 84, 3.4), at(8, 42, 84, 6.5), at(8, 49, 84, 3.8), centred),
    newPart("photo", { ...square(r, 50, 24, 60) }),
    text("{presenter}", at(8, 42, 84, 6.5), centred), text("{show}", at(8, 49, 84, 3.8), { ...quiet, ...centred }),
    newPart("box", { ...at(6, 58, 88, 36), background: "#ffffff", opacity: 0.08, round: 12, ...next }),
    label("Straks om {next start}", at(8, 60, 84, 3), centred),
    newPart("photo", { who: "next", ...square(r, 50, 73, 38) }),
    text("{next presenter}", at(10, 84.5, 80, 4.6), centred), text("{next show}", at(10, 89.4, 80, 3), { ...quiet, ...centred }),
  ] : [
    ...meanwhile(square(r, 24, 38, 50), at(45, 14, 49, 5), at(45, 20, 49, 14), at(45, 35, 49, 7.5)),
    newPart("photo", { ...square(r, 24, 38, 60) }),
    label("Nu live", at(45, 14, 49, 5), live),
    text("{presenter}", at(45, 20, 49, 14)), text("{show}", at(45, 35, 49, 7.5), quiet), newPart("bar", at(45, 48, 49, 6)),
    newPart("box", { ...at(5, 71, 90, 23), background: "#ffffff", opacity: 0.08, round: 25, ...next }),
    newPart("photo", { who: "next", ...square(r, 15, 82.5, 20) }),
    label("Straks om {next start}", at(24, 74, 66, 4)),
    text("{next presenter}", at(24, 78.5, 66, 8)), text("{next show}", at(24, 87, 66, 4.6), quiet),
  ]) },
  { id: "programme", name: "Programme of today", hint: "What is still to come, with the time", background: BLUE, parts: (r) => (tall(r) ? [
    newPart("clock", { ...at(62, 5, 32, 6), align: "right" }), newPart("programme", { ...at(6, 5, 88, 89), rows: 7 }),
  ] : [
    newPart("programme", at(5, 6, 90, 88)), newPart("clock", { ...at(75, 7, 20, 10), align: "right" }),
  ]) },
  { id: "week", name: "Programme of the week", hint: "All seven days, page after page on an upright screen", background: NIGHT, parts: (r) => [
    label("Het programma van deze week", at(5, 5, 90, tall(r) ? 3.4 : 6), { weight: 700 }),
    newPart("programme", { ...at(5, tall(r) ? 11 : 14, 90, tall(r) ? 84 : 81), span: "week", layout: tall(r) ? "list" : "week", rows: 8, accent: "#ffc24b" }),
  ] },
  { id: "studio", name: "Everything together", hint: "Clock, song, presenter and what comes next", background: NIGHT, parts: (r) => (tall(r) ? [
    newPart("clock", at(8, 4, 84, 13)), text("{day} {date}", at(8, 17.5, 84, 3.4), { ...quiet, ...centred }),
    newPart("cover", { ...square(r, 50, 39, 58), round: 6 }),
    line("title", at(8, 57, 84, 6), centred), line("artist", at(8, 63.5, 84, 3.6), { ...quiet, ...centred }),
    newPart("photo", { ...square(r, 21, 81, 34) }), label("Nu live", at(42, 73.5, 50, 2.4), live),
    text("{presenter}", at(42, 76.5, 50, 4.4)), text("{show}", at(42, 81.2, 50, 2.8), quiet), newPart("bar", at(42, 85.5, 50, 2.8)),
    text("Straks: {next show}", at(8, 94, 84, 2.6), { ...quiet, ...centred }),
  ] : [
    newPart("cover", { ...square(r, 20, 38, 54), round: 6 }),
    label("Nu op de radio", at(5, 69, 42, 4), song), line("title", at(5, 74, 42, 11), { valign: "top" }), line("artist", at(5, 87, 42, 6), quiet),
    newPart("box", { x: 50, y: 8, w: 0.2, h: 84, background: "#ffffff", opacity: 0.2 }),
    newPart("clock", { ...at(54, 6, 41, 24), align: "left" }), text("{day} {date}", at(54, 30, 41, 5), quiet),
    newPart("photo", { ...square(r, 63, 57, 34) }), label("Nu live", at(74, 44, 21, 4), live),
    text("{presenter}", at(74, 49, 21, 9)), text("{show}", at(74, 59, 21, 5), quiet), newPart("bar", at(54, 78, 41, 5)),
    text("Straks: {next show} met {next presenter}", at(54, 87, 41, 5), quiet),
  ]) },
  { id: "welcome", name: "Welcome", hint: "Your own words, with the song below", background: BLUE, parts: (r) => [
    newPart("cover", { look: "rings", size: 1, opacity: 0.5, ...square(r, tall(r) ? 50 : 82, tall(r) ? 28 : 40, tall(r) ? 170 : 190) }),
    text("Welkom", tall(r) ? at(8, 32, 84, 16) : at(6, 26, 88, 28), { weight: 800, ...(tall(r) && centred) }),
    text("bij GRK", tall(r) ? at(8, 48, 84, 8) : at(6, 54, 88, 13), { ...quiet, ...(tall(r) && centred) }),
    newPart("cover", { ...square(r, tall(r) ? 15 : 9, 88, tall(r) ? 16 : 13), round: 12 }),
    line("title", tall(r) ? at(27, 84, 65, 4) : at(15, 82, 60, 6.6), song), line("artist", tall(r) ? at(27, 88.5, 65, 3) : at(15, 89, 60, 4.8), { ...quiet, ...song }),
    ...(tall(r) ? [] : [newPart("clock", { ...at(78, 81, 16, 13), align: "right" })]),
  ] },
  { id: "picture", name: "Image or video with a ticker", hint: "Choose your own picture, the song runs along the bottom", background: NIGHT, parts: () => [
    newPart("image", { ...at(0, 0, 100, 100), backdrop: "color", background: "#12305c" }), ...ticker(),
  ] },
  { id: "clock", name: "Clock", hint: "The time and the date, large", background: NIGHT, parts: (r) => [
    newPart("clock", { ...(tall(r) ? at(6, 32, 88, 22) : at(6, 16, 88, 54)), weight: 800 }),
    text("{day} {date}", tall(r) ? at(6, 56, 88, 6) : at(6, 72, 88, 11), { ...quiet, ...centred }),
  ] },
];

const made = (t, r) => newItem("free", { background: t.background || NIGHT, backdrop: t.backdrop || "color", parts: t.parts(r) });
const one = (id, r) => made(SCREEN_TEMPLATES.find((t) => t.id === id), r);

// The colours of the templates, by what they are for in the branding.
const ROLES = { [BLUE]: "background", [NIGHT]: "background", [AREA]: "main", "#12305c": "background", [SKY]: "accent", "#5fa8ff": "accent", "#ffc24b": "accent", "#ffffff": "text", [SOFT]: "soft" };
const DARK = "#222222"; // what a blurred cover looks like behind a text

/** A part or an item in the branding `b`, on the colour `back`: its place and size stay. */
export function brandContent(p, b, back = b?.background) {
  if (!b) return p;
  const to = (c) => b[ROLES[(c || "").toLowerCase()]] || c, on = p.backdrop === "color" ? to(p.background) : back;
  const font = isText(p.kind) && !p.font ? ((p.weight || 700) >= 700 && p.color.toLowerCase() !== SOFT ? b.titleFont : b.textFont) : p.font;
  return { ...p, background: to(p.background), accent: to(p.accent), color: isText(p.kind) ? readable(on, to(p.color), b.text) : to(p.color), font: font || p.font || "" };
}

const cross = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// What a logo may lie on: a coloured area, the rings, and a picture behind everything.
const isBehind = (p) => p.kind === "box" || p.kind === "image" || (p.kind === "cover" && p.look === "rings");
/** The logo in a corner of screen `place` where nothing else is, on the side of the branding when there is room. */
function logoPart(parts, b, back, ratio, place) {
  const logo = b.logoOn && logoFor(b, back);
  if (!logo) return [];
  const r = (ratio * place.w) / place.h, h = Math.min(9, (22 * r) / logo.ratio), w = (h * logo.ratio) / r;
  const left = b.logoPlace === "left" ? [5, 95 - w] : [95 - w, 5];
  const spots = [6, 94 - h].flatMap((y) => left.map((x) => putInto([at(x, y, w, h)], place)[0]));
  const free = spots.find((s) => !parts.some((p) => !isBehind(p) && cross(s, p)) && !parts.some((p) => p.kind === "box" && (p.opacity ?? 1) === 1 && cross(s, p)));
  return free ? [newPart("image", { ...free, url: logo.src, fit: "contain" })] : [];
}

/** An item in the branding. `places` are the screens that it runs over. */
function brandItem(item, b, ratio, places) {
  if (!b) return item;
  const back = item.backdrop === "cover" ? DARK : b.background;
  if (item.kind !== "free") return brandContent(item, b, back);
  // A text on an area, such as the ticker, has to be readable there.
  const under = (p, i) => item.parts.slice(0, i).reverse().find((x) => x.kind === "box" && (x.opacity ?? 1) === 1 && x.h >= p.h && cross(x, p) && x.y <= p.y + 0.01 && x.y + x.h >= p.y + p.h - 0.01);
  const parts = item.parts.map((p, i) => brandContent(p, b, under(p, i) ? b[ROLES[under(p, i).background]] || under(p, i).background : back));
  const home = places[b.logoPlace === "left" ? 0 : places.length - 1];
  return { ...item, background: brandContent(item, b).background, parts: [...parts, ...logoPart(item.parts, b, back, ratio, home)] };
}
const WHOLE = [{ x: 0, y: 0, w: 100, h: 100 }];

/** A template for one screen of this shape, in the branding when there is one. */
export const fromTemplate = (t, r, b) => brandItem(made(t, r), b, r, WHOLE);

const ratioOf = (engine, screen) => { const z = engine.sizeOf(screen); return z.w / z.h; };

/** The screens on the picture that runs over all of them, in % of it. */
export function placesOn(engine, screens) {
  return screens.map((s) => { const a = engine.areaOf({ screens }, s); return { id: s.id, x: (a.x / a.w) * 100, y: (a.y / a.h) * 100, w: (a.sw / a.w) * 100, h: (a.sh / a.h) * 100 }; });
}
/** Parts that were made for a picture of their own, inside a piece of a larger one. */
export const putInto = (parts, box) => parts.map((p) => ({ ...p, x: box.x + (p.x * box.w) / 100, y: box.y + (p.y * box.h) / 100, w: (p.w * box.w) / 100, h: (p.h * box.h) / 100 }));

/** A box around the middle of one screen that covers all of them, so the rings of its cover reach the others. */
function ringsFrom(place, area) {
  const cx = place.x + place.w / 2, cy = place.y + place.h / 2, x = Math.max(cx, 100 - cx), y = Math.max(cy, 100 - cy);
  const cm = (w, h) => Math.min((w * area.w) / 100, (h * area.h) / 100);
  return { x: cx - x, y: cy - y, w: 2 * x, h: 2 * y, size: Math.max(5, (70 * cm(place.w, place.h)) / cm(2 * x, 2 * y)) };
}

const own = (item) => (s) => ({ ...s, use: "own", items: [item(s)] });
const together = (screens) => screens.map((s) => ({ ...s, use: "wall" }));
const overAll = (screens, item) => ({ items: [item], screens: together(screens) });
const TURN = ["song", "live", "programme", "next", "clock"];

/** For all screens at once. */
export const WALL_TEMPLATES = [
  { id: "split", name: "Cover, title, artist", hint: "Each screen its own part of the song",
    apply: (screens) => ({ items: [newItem("cover")], screens: screens.map((s, i) => ({ ...s, use: "own", items: [i % 3 === 0 ? newItem("cover") : newItem(screens.length === 2 ? "song" : ["", "title", "artist"][i % 3], { backdrop: "cover" })] })) }) },
  { id: "each", name: "Something else on each", hint: "Song, presenter, programme, now and next, clock",
    apply: (screens, engine) => ({ items: [newItem("cover")], screens: screens.map((s, i) => own((x) => one(TURN[i % TURN.length], ratioOf(engine, x)))(s)) }) },
  { id: "ticker", name: "Something else on each, one ticker", hint: "The song runs along the bottom, from screen to screen",
    apply: (screens, engine) => {
      const all = together(screens), places = placesOn(engine, all), wide = engine.areaOf({ screens: all }, all[0]);
      const low = Math.max(...places.map((p) => p.y + p.h)), bar = Math.min(...places.map((p) => p.h)) * 0.12;
      const parts = places.flatMap((p, i) => { const box = { ...p, h: p.y + p.h > low - bar ? low - bar - p.y : p.h }; return putInto(SCREEN_TEMPLATES.find((t) => t.id === ["live", "programme", "next", "clock"][i % 4]).parts((box.w * wide.w) / (box.h * wide.h)), box); });
      return overAll(screens, newItem("free", { background: BLUE, parts: [...parts, ...ticker().map((p) => ({ ...p, y: low - bar * (p.kind === "box" ? 1 : 0.96), h: bar * (p.kind === "box" ? 1 : 0.92) }))] }));
    } },
  { id: "spread", name: "One song over all screens", hint: "Rings behind everything, cover, title and artist each on a screen",
    apply: (screens, engine) => {
      const all = together(screens), places = placesOn(engine, all), n = places.length, mid = n > 2 ? Math.floor(n / 2) : 0, rest = places.filter((_, i) => i !== mid);
      if (n === 1) return { items: [newItem("cover")], screens: [own((x) => one("rings", ratioOf(engine, x)))(screens[0])] };
      const words = rest.map((p, i) => (n === 2 ? newPart("song", putInto([at(8, 20, 84, 60)], p)[0]) : newPart(i % 2 ? "artist" : "title", { ...putInto([at(8, 25, 84, 50)], p)[0], size: i % 2 ? 70 : 100 })));
      return overAll(screens, newItem("free", { background: BLUE, parts: [
        newPart("cover", { look: "rings", ...ringsFrom(places[mid], engine.areaOf({ screens: all }, all[0])) }), ...words] }));
    } },
  { id: "words", name: "Welcome over all screens", hint: "Your own words run on from screen to screen, the song below",
    apply: (screens) => overAll(screens, newItem("free", { background: BLUE, backdrop: "cover", parts: [
      text("Welkom bij GRK  •", at(0, 14, 100, 60), { run: true, speed: 30, weight: 800 }), ...ticker()] })) },
  { id: "cover", name: "One cover over all screens", hint: "The picture continues from screen to screen",
    apply: (screens) => overAll(screens, newItem("cover")) },
  { id: "rings", name: "GRK rings over all screens", hint: "The cover in the middle, the moving rings run on",
    apply: (screens) => overAll(screens, newItem("cover", { look: "rings", background: BLUE })) },
  { id: "run", name: "Running title", hint: "Title and artist run from screen to screen",
    apply: (screens) => overAll(screens, newItem("song", { run: true, backdrop: "cover", size: 70 })) },
];

/** What a template for all screens puts on them, in the branding when there is one. */
export function applyToWall(t, screens, engine, b) {
  const done = t.apply(screens, engine);
  if (!b) return done;
  const on = done.screens.filter((s) => s.use === "wall"), area = on.length ? engine.areaOf({ screens: on }, on[0]) : null;
  return { items: done.items.map((i) => brandItem(i, b, area ? area.w / area.h : 1, on.length ? placesOn(engine, on) : WHOLE)),
    screens: done.screens.map((s) => (s.use === "own" ? { ...s, items: s.items.map((i) => brandItem(i, b, ratioOf(engine, s), WHOLE)) } : s)) };
}
