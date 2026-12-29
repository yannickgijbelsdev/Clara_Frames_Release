import fs from "fs";
import path from "path";
import { KINDS, MOST_PARTS, PART_KINDS, SCREENS_VERSION, arrange, newItem, newPart, newScreen, toFree, usesShows } from "@/lib/screens";
import { SCREEN_TEMPLATES, WALL_TEMPLATES, applyToWall, fromTemplate, placesOn } from "@/lib/screenTemplates";

jest.mock("@/context/WorkspaceContext", () => ({ useWorkspace: () => ({ list: [], current: null }) }));
jest.mock("@/lib/api", () => ({ __esModule: true, default: {}, BACKEND: "" }));

global.crypto = global.crypto || {};  // jsdom has none
const read = (p) => fs.readFileSync(path.resolve(__dirname, "../../..", p), "utf8");
// eslint-disable-next-line no-new-func
new Function(read("frontend/public/engine/now-playing.js") + "\n" + read("frontend/public/engine/screens.js"))();
const engine = window.ClaraScreens;

test("the editor, the TV page and the engine name the same version", () => {
  expect(engine.VERSION).toBe(SCREENS_VERSION);
  expect(read("backend/server.py")).toContain(`SCREENS_VERSION = "${engine.VERSION}"`);
});

test("the server takes as many parts as the editor makes", () => {
  expect(read("backend/server.py")).toContain(`parts: List[ScreenPart] = Field([], max_length=${MOST_PARTS})`);
});

test("a TV has its real size", () => {
  const z = engine.sizeOf(newScreen(1, { inch: 55 }));
  expect([Math.round(z.w), Math.round(z.h)]).toEqual([122, 68]);
  expect(engine.sizeOf(newScreen(1, { inch: 55, portrait: true })).h).toBeCloseTo(z.w);
});

test("a picture runs on over the screens that take part, spaces included", () => {
  const screens = arrange([1, 2, 3].map((n) => newScreen(n)), "row", 10, engine.sizeOf);
  screens[2].use = "own";
  const { w } = engine.sizeOf(screens[0]);
  const second = engine.areaOf({ screens }, screens[1]);
  expect(second.x).toBeCloseTo(w + 10, 0);
  expect(second.w).toBeCloseTo(2 * w + 10, 0);
  expect(engine.areaOf({ screens }, screens[2])).toMatchObject({ x: 0, y: 0 });
});

test("a grid lines up", () => {
  const s = arrange([1, 2, 3, 4].map((n) => newScreen(n)), "grid", 0, engine.sizeOf);
  expect([s[0].x, s[0].y, s[2].x, s[1].y]).toEqual([0, 0, 0, 0]);
  expect(s[3]).toMatchObject({ x: s[1].x, y: s[2].y });
});

test("items take turns by the clock", () => {
  const items = [{ id: "a", seconds: 10 }, { id: "b", seconds: 5 }];
  expect([0, 9.9, 10, 14.9, 15].map((t) => engine.itemAt(items, t).id)).toEqual(["a", "a", "b", "b", "a"]);
  expect(engine.itemAt([], 3)).toBe(null);
});

test("every template fills every number of screens with known kinds", () => {
  const kinds = KINDS.map(([k]) => k), partKinds = PART_KINDS.map(([k]) => k);
  const good = (i) => kinds.includes(i.kind) && i.parts.length <= MOST_PARTS && i.parts.every((p) => partKinds.includes(p.kind) && [p.x, p.y, p.w, p.h].every(Number.isFinite) && p.w > 0 && p.h > 0);
  WALL_TEMPLATES.forEach((t) => [1, 2, 3, 7, 50].forEach((n) => [false, true].forEach((portrait) => {
    const wall = t.apply(arrange(Array.from({ length: n }, (_, i) => newScreen(i + 1, { portrait })), "row", 2, engine.sizeOf), engine);
    wall.screens.forEach((s) => { const list = s.use === "wall" ? wall.items : s.items; expect(list.length && list.every(good)).toBe(true); });
  })));
  SCREEN_TEMPLATES.forEach((t) => [16 / 9, 9 / 16, 1, 32 / 9].forEach((r) => expect(good(fromTemplate(t, r))).toBe(true)));
  expect(newItem("title").size).toBe(100);
});

test("a template follows the branding, and keeps its own look without one", () => {
  const b = { background: "#112211", main: "#ffee00", accent: "#ff8800", text: "#fefefe", soft: "#cccccc", logo: "/logo.png", logoRatio: 3, logoLight: "", logoOn: true, logoPlace: "right", titleFont: "Big", textFont: "" };
  const looks = SCREEN_TEMPLATES.flatMap((t) => [1.78, 0.56].flatMap((r) => fromTemplate(t, r, b).parts.flatMap((p) => [p.color, p.accent, ...(p.kind === "box" ? [p.background] : [])])));
  // Almost black is for a text that can't be read otherwise; logo pictures have no colours of their own.
  expect([...new Set(looks)].filter((c) => !["#0b1020", "#ffffff", "#5fa8ff", ...Object.values(b)].includes(c))).toEqual([]);
  const next = fromTemplate(SCREEN_TEMPLATES.find((t) => t.id === "live"), 16 / 9, b);
  expect(next.background).toBe("#112211");
  expect(next.parts[next.parts.length - 1]).toMatchObject({ kind: "image", url: "/logo.png" });
  // White can't be read on the yellow of the ticker.
  const wall = applyToWall(WALL_TEMPLATES.find((t) => t.id === "words"), arrange([1, 2].map((n) => newScreen(n)), "row", 2, engine.sizeOf), engine, b);
  expect(wall.items[0].parts.find((p) => p.run && p.text.includes("{title}")).color).toBe("#0b1020");
  const strip = (x) => JSON.stringify(x).replace(/"id":"[^"]*"/g, "");
  SCREEN_TEMPLATES.forEach((t) => expect(strip(fromTemplate(t, 1, null))).toBe(strip(fromTemplate(t, 1))));
});

test("what a screen shows becomes a free layout with the same look", () => {
  const free = toFree(newItem("title", { id: "a", color: "#ff0000", background: "#112233", seconds: 40 }));
  expect(free).toMatchObject({ id: "a", kind: "free", background: "#112233", seconds: 40 });
  expect(free.parts).toHaveLength(1);
  expect(free.parts[0]).toMatchObject({ kind: "title", color: "#ff0000", backdrop: "none" });
  expect(free.parts[0]).not.toHaveProperty("seconds");
  expect(toFree(newItem("black"))).toMatchObject({ background: "#000000", parts: [] });
  expect(toFree(free)).toBe(free);
});

test("the schedule is only asked for when something shows it", () => {
  expect(usesShows([newItem("text", { text: "{title} {clock}" })])).toBe(false);
  expect(usesShows([newItem("free", { parts: [newPart("text", { text: "{Next show}" })] })])).toBe(true);
  expect(usesShows([newItem("free", { parts: [newPart("box", { when: "live" })] })])).toBe(true);
});

test("a part shows when it should", () => {
  const song = { title: "x" }, live = { now: { show: "y" }, next: null };
  expect(["always", "song", "no_song", "live", "not_live", "next"].map((w) => engine.isOn(w, song, live))).toEqual([true, true, false, true, false, false]);
  // The music of the station is on, but nobody is live.
  expect(["live", "not_live"].map((w) => engine.isOn(w, song, { now: { show: "the feelgood station" } }))).toEqual([false, true]);
});

test("screens have their place in the picture over all of them", () => {
  const places = placesOn(engine, arrange([1, 2].map((n) => newScreen(n)), "row", 0, engine.sizeOf));
  expect(places.map((p) => Math.round(p.x))).toEqual([0, 50]);
  expect(Math.round(places[1].w)).toBe(50);
});
