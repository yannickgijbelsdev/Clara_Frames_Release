import fs from "fs";
import path from "path";
import { ENGINE_VERSION, PRESETS } from "@/lib/nowPlaying";

const file = path.resolve(__dirname, "../../public/engine/now-playing.js");
// eslint-disable-next-line no-new-func
new Function(fs.readFileSync(file, "utf8"))();
const engine = window.ClaraNowPlaying;

test("the editor, the vMix page and the engine name the same version", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "../../../backend/server.py"), "utf8");
  expect(engine.VERSION).toBe(ENGINE_VERSION);
  expect(server).toContain(`/engine/now-playing.js?v=${engine.VERSION}"`);
});

test("the rings move like on grk.fm", () => {
  const s = engine.settings({});
  expect([s.pulse, s.speed, s.delay, s.ringCount]).toEqual([4, 5.5, 0.45, 10]);
  // HeroBackdrop.jsx of the GRK site
  const grk = (t, i) => (1 - Math.cos(((t - i * 0.45) / 5.5) * Math.PI * 2)) / 2;
  [0, 1.3, 9.9].forEach((t) => [0, 4, 9].forEach((i) => expect(engine.pulseAt(t, i, s)).toBeCloseTo(grk(t, i), 10)));
});

test("presets only use settings that exist, within their limits", () => {
  PRESETS.forEach(({ style }) => {
    const s = engine.settings(style);
    Object.entries(style).forEach(([k, v]) => { if (typeof v === "object") expect(s[k]).toMatchObject(v); else expect([k, s[k]]).toEqual([k, v]); });
  });
});

test("odd settings fall back", () => {
  const s = engine.settings({ coverSize: "x", ringCount: 99, pulse: -5, shape: 3, title: "no", speed: 0 });
  expect([s.coverSize, s.ringCount, s.pulse, s.shape, s.title.size, s.speed]).toEqual([50, 10, 0, "rings", 72, 0.5]);
});

test("a song comes from the source and fields of the design", () => {
  const values = { "a:title": "T", "a:artist": "A", "a:artwork": "C", "b:track": "X" };
  expect(engine.songOf({ source_id: "a" }, values)).toEqual({ title: "T", artist: "A", artwork: "C" });
  expect(engine.songOf({ source_id: "b", fields: { title: "track" } }, values).title).toBe("X");
});

test("the ball shrinks to nothing and shoots out past its size when the cover changes", () => {
  const at = Array.from({ length: 201 }, (_, i) => engine.bounce(i / 200));
  expect([at[0], at[200]]).toEqual([1, 1]);
  expect(Math.min(...at)).toBeLessThan(0.02);
  expect(Math.max(...at.slice(100))).toBeGreaterThan(1.08);
  at.slice(1).forEach((v, i) => expect(Math.abs(v - at[i])).toBeLessThan(0.12)); // no jump, also not at the end
  expect(engine.settings({}).transition).toBe("bounce");
});
