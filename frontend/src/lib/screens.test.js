import fs from "fs";
import path from "path";
import { KINDS, SCREENS_VERSION, STARTS, arrange, newItem, newScreen } from "@/lib/screens";

jest.mock("@/lib/api", () => ({ __esModule: true, default: {}, BACKEND: "" }));

global.crypto = global.crypto || {};  // jsdom has none
const read = (p) => fs.readFileSync(path.resolve(__dirname, "../../..", p), "utf8");
// eslint-disable-next-line no-new-func
new Function(read("frontend/public/engine/screens.js"))();
const engine = window.ClaraScreens;

test("the editor, the TV page and the engine name the same version", () => {
  expect(engine.VERSION).toBe(SCREENS_VERSION);
  expect(read("backend/server.py")).toContain(`SCREENS_VERSION = "${engine.VERSION}"`);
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

test("every start fills every number of screens with known kinds", () => {
  const kinds = KINDS.map(([k]) => k);
  STARTS.forEach((start) => [1, 2, 3, 7].forEach((n) => {
    const wall = start.apply(Array.from({ length: n }, (_, i) => newScreen(i + 1)));
    wall.screens.forEach((s) => { const list = s.use === "wall" ? wall.items : s.items; expect(list.length && list.every((i) => kinds.includes(i.kind))).toBe(true); });
  }));
  expect(newItem("title").size).toBe(100);
});
