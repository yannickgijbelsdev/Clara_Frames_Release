import fs from "fs";
import path from "path";
import { ENGINE_VERSION, PRESETS, presenterStart } from "@/lib/nowPlaying";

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

test("the presenter comes on when the song has had its time, and leaves with the show", () => {
  const onAir = { presenter: "P", show: "S", startAt: 0, endAt: 7200000 };
  const phase = (style, state) => engine.phaseOf(engine.settings(style), { hasSong: true, songFor: 5, onAir, now: 3600, ...state });
  expect(phase({}, { songFor: 999 })).toBe("song");
  const both = { content: "both", songSec: 20 };
  expect(phase(both)).toBe("song");
  expect(phase(both, { songFor: 20 })).toBe("presenter");
  expect(phase(both, { hasSong: false })).toBe("presenter");
  expect(phase(both, { songFor: 99, onAir: null })).toBe("song");
  expect(phase(both, { songFor: 99, now: 7300 })).toBe("song"); // the show is over
  const nobody = { ...onAir, presenter: "" };
  expect(phase(both, { songFor: 99, onAir: nobody })).toBe("song");
  expect(phase({ ...both, noPresenter: "show" }, { songFor: 99, onAir: nobody })).toBe("presenter");
  expect(phase({ content: "presenter" })).toBe("presenter");
  expect(phase({ content: "presenter" }, { onAir: nobody })).toBe("none");
});

test("the bar and its times follow the show", () => {
  const show = { start: "23:30", end: "01:00", startAt: 0, endAt: 5400000 };
  expect([-5, 0, 2700, 5400, 9999].map((t) => engine.progressAt(t, show))).toEqual([0, 0, 0.5, 1, 1]);
  expect(engine.progressAt(5, { startAt: 0, endAt: 0 })).toBe(0);
  expect([engine.clockAt(60, show), engine.clockAt(1860, show)]).toEqual(["23:31", "00:01"]);
  expect([engine.span(3909), engine.span(309), engine.span(-4)]).toEqual(["1:05:09", "5:09", "0:00"]);
});

test("who is live comes from the second source, only when the design shows it", () => {
  const values = { "a:title": "T", "s:presenter": "P", "s:show": "S", "s:photo": "https://x.test/1.png", "s:start": "16:00", "s:end": "18:00", "s:start_at": "2026-12-24T16:00:00+01:00", "s:end_at": "2026-12-24T18:00:00+01:00" };
  expect(engine.songOf({ source_id: "a", show_source_id: "s", style: {} }, values).onAir).toBeUndefined();
  const { onAir } = engine.songOf({ source_id: "a", show_source_id: "s", style: { content: "both" } }, values);
  expect(onAir).toMatchObject({ presenter: "P", show: "S", photos: ["https://x.test/1.png"], start: "16:00" });
  expect(onAir.endAt - onAir.startAt).toBe(7200000);
});

test("a design that gets a presenter keeps its places and stays within the limits", () => {
  PRESETS.forEach(({ style, height }) => {
    const start = presenterStart(engine.settings(style), height), s = engine.settings({ ...style, ...start });
    Object.entries(start).forEach(([k, v]) => { if (typeof v !== "object") expect([k, s[k]]).toEqual([k, v]); });
    expect(s.barY).toBeLessThanOrEqual(97);
  });
});
