import fs from "fs";
import path from "path";
import { templates } from "@/lib/elementDefs";
import { PRESETS } from "@/lib/nowPlaying";
import { designProblems, fixDesign, partsOf } from "@/lib/nowPlayingParts";
import { areaOf, bringInside, dragTo, fixScene, keepInside, placeNew, problemOf, resizeTo, sceneProblems } from "@/lib/safeArea";

// eslint-disable-next-line no-new-func
new Function(fs.readFileSync(path.resolve(__dirname, "../../public/engine/now-playing.js"), "utf8"))();
global.crypto = { randomUUID: () => String(Math.random()) };
const engine = window.ClaraNowPlaying;
const HD = { width: 1920, height: 1080 }, SAFE = { on: true, keep: true, margin: 5 };
const box = (x, y, w, h, more) => ({ x, y, w, h, rotation: 0, ...more });

test("the safe area is a margin on a screen, and the edge on a small design", () => {
  expect(areaOf(HD, 5)).toEqual({ x: 96, y: 54, w: 1728, h: 972 });
  expect(areaOf({ width: 1200, height: 240 }, 5)).toEqual({ x: 0, y: 0, w: 1200, h: 240 });
});

test("tells what is off the screen and what is only outside the safe area", () => {
  expect(problemOf(box(200, 200, 700, 120), HD, 5)).toBe(null);
  expect(problemOf(box(20, 200, 700, 120), HD, 5)).toBe("safe");
  expect(problemOf(box(-20, 200, 700, 120), HD, 5)).toBe("screen");
  expect(problemOf(box(1300, 200, 700, 120), HD, 5)).toBe("screen");
  expect(problemOf(box(100, 460, 900, 100, { rotation: 90 }), HD, 5)).toBe(null);
  expect(problemOf(box(100, 60, 900, 100, { rotation: 90 }), HD, 5)).toBe("screen");
});

test("a bar or picture that fills the width may lie against the edge, text may not", () => {
  expect(problemOf(box(0, 960, 1920, 120, { solid: true }), HD, 5)).toBe(null);
  expect(problemOf(box(0, 0, 1920, 1080, { solid: true }), HD, 5)).toBe(null);
  expect(problemOf(box(0, 990, 1920, 120, { solid: true }), HD, 5)).toBe("screen");
  expect(problemOf(box(0, 500, 1920, 120), HD, 5)).toBe("safe");
  expect(problemOf(box(0, 500, 1920, 120, { center: true }), HD, 5)).toBe(null);
  expect(problemOf(box(0, 0, 1920, 120, { center: true }), HD, 5)).toBe("safe");
});

test("dragging stops at the safe area and never pulls back what already lay outside", () => {
  const item = box(200, 200, 700, 120);
  expect(keepInside(item, -500, 5000, HD, 5)).toEqual({ x: 96, y: 906 });
  const out = box(20, 200, 700, 120);
  expect(keepInside(out, 10, 210, HD, 5)).toEqual({ x: 20, y: 210 });
  expect(keepInside(out, 60, 200, HD, 5)).toEqual({ x: 60, y: 200 });
  expect(dragTo(item, -500, 200, HD, { ...SAFE, keep: false }).x).toBe(-500);
});

test("the grid pulls when a line is near", () => {
  const near = dragTo(box(200, 200, 700, 120), 615, 300, HD, SAFE, 12);
  expect([near.x, near.lines.x]).toEqual([610, 960]);
  expect(dragTo(box(200, 200, 700, 120), 585, 300, HD, SAFE, 12).x).toBe(585);
});

test("resizing stops at the safe area, except for what starts at the edge of the screen", () => {
  expect(resizeTo(box(200, 200, 700, 120), 5000, 100, HD, SAFE)).toMatchObject({ w: 1624, h: 100 });
  expect(resizeTo(box(0, 960, 700, 100), 5000, 5000, HD, SAFE)).toMatchObject({ w: 1920, h: 100 });
});

test("bringing inside moves, and makes smaller only what does not fit", () => {
  expect(bringInside(box(-300, 1000, 700, 120), HD, 5)).toEqual({ x: 96, y: 906, w: 700, h: 120 });
  expect(bringInside(box(10, 200, 1900, 120), HD, 5)).toEqual({ x: 96, y: 200, w: 1728, h: 120 });
  const turned = { ...box(0, 0, 1800, 300, { rotation: 90 }) };
  expect(problemOf({ ...turned, ...bringInside(turned, HD, 5) }, HD, 5)).toBe(null);
});

test("a scene is mended without touching what is fine or hidden", () => {
  const el = (id, x, more) => ({ id, type: "text", x, y: 200, w: 300, h: 100, props: {}, style: {}, ...more });
  const scene = { ...HD, elements: [el("a", 200), el("b", -50), el("c", -50, { hidden: true })], flows: [{ id: "f", x: 1700, y: 300, w: 400, h: 300 }] };
  expect(sceneProblems(scene, 5).map((p) => p.id)).toEqual(["b", "f"]);
  const fixed = fixScene(scene, 5);
  expect(fixed.elements[0]).toBe(scene.elements[0]);
  expect(fixed.elements[2]).toBe(scene.elements[2]);
  expect(sceneProblems(fixed, 5)).toEqual([]);
});

test("every new element starts inside, on every size of canvas", () => {
  [HD, { width: 1080, height: 1920 }, { width: 1280, height: 720 }, { width: 640, height: 300 }].forEach((size) => {
    const elements = Object.values(templates).map((make) => placeNew(make(), size, SAFE));
    expect(sceneProblems({ ...size, elements }, 5).map((p) => p.label)).toEqual([]);
  });
});

test("the templates for now playing are inside, and a wrong design can be mended", () => {
  PRESETS.forEach((p) => expect([p.id, designProblems(p, engine.settings(p.style), 5).map((x) => x.label)]).toEqual([p.id, []]));
  PRESETS.forEach((p) => {
    const moved = { ...p, style: { ...p.style } };
    partsOf(p, engine.settings(p.style)).forEach(({ keys }, i) => { moved.style[keys[0]] = i % 2 ? -10 : 105; moved.style[keys[1]] = i % 2 ? 110 : -8; });
    expect(designProblems(moved, engine.settings(moved.style), 5).length).toBeGreaterThan(0);
    const mended = { ...moved, style: { ...moved.style, ...fixDesign(moved, engine.settings(moved.style), 5) } };
    expect([p.id, designProblems(mended, engine.settings(mended.style), 5).map((x) => x.label)]).toEqual([p.id, []]);
  });
});
