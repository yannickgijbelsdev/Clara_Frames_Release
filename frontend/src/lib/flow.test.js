import fs from "fs";
import path from "path";
import { dataFires, flowSeconds, pickRound, flowAfter, flowSteps, flowTriggers, nextStartMs, plannedRuns } from "@/lib/flow";

// The rules as the vMix overlay runs them, cut out of the page that the server makes.
const server = fs.readFileSync(path.resolve(__dirname, "../../../backend/server.py"), "utf8");
const block = server.split("// [flow-triggers]")[1].split("// [/flow-triggers]")[0];
// eslint-disable-next-line no-new-func
const overlay = new Function(`${block.slice(block.indexOf("\n"))}; return { flowTriggers, flowAfter, nextStartMs, dataFires, pickRound };`)();

const at = (h, m = 0, day = 23) => new Date(2026, 11, day, h, m).getTime(); // 23 Dec 2026 is a Wednesday
const flow = (triggers, extra) => ({ id: "f", triggers, after: "stop", pancarte_ids: ["a"], interval: 10, ...extra });

describe("the app and the overlay agree", () => {
  const flows = [
    {}, { loop: false }, { repeat: "once" }, { repeat: "interval", repeatEvery: 3 },
    { repeat: "schedule", scheduleEveryMin: 7 }, { repeat: "schedule", scheduleMode: "times", scheduleTimes: ["23:55", "08:00"] },
    flow([]), flow([{ type: "always" }]), flow([{ type: "every", minutes: 7.5 }]),
    flow([{ type: "every", minutes: 20, start: "22:00", end: "02:00", days: [5, 6] }]),
    flow([{ type: "every", minutes: 50, start: "09:10", end: "17:00" }, { type: "times", times: ["12:01"], days: [0] }]),
    flow([{ type: "times", times: [] }]),
  ];
  test.each(flows.map((f, i) => [i, f]))("flow %i", (_, f) => {
    expect(overlay.flowTriggers(f)).toEqual(flowTriggers(f));
    expect(overlay.flowAfter(f)).toBe(flowAfter(f));
    let t = at(6, 13);
    for (let i = 0; i < 60; i++) {
      const next = nextStartMs(f, t);
      expect(overlay.nextStartMs(f, t)).toBe(next);
      t = next === null ? t + 36e5 : next;
    }
  });
  test("data triggers", () => {
    const values = [undefined, null, "", "A", "a", "News: x", " A "];
    ["change", "equals", "contains"].forEach((match) => values.forEach((p) => values.forEach((n) => {
      const t = { match, value: "a" };
      expect(overlay.dataFires(t, p, n)).toBe(dataFires(t, p, n));
    })));
  });
});

test("random picks: same seed, same picks, in the app and the overlay", () => {
  const slots = [{ pos: 0, ids: ["a"] }, { pos: 1, ids: ["b", "c", "d"] }, { pos: 2, ids: ["b", "c", "d"] }];
  const seen = new Set();
  let before = null;
  for (let i = 0; i < 200; i++) {
    const got = pickRound(slots, `run ${i}`, before, i % 2 === 1);
    expect(overlay.pickRound(slots, `run ${i}`, before, i % 2 === 1)).toEqual(got);
    const by = Object.fromEntries(got.map((x) => [x.pos, x.id]));
    expect(by[0]).toBe("a");
    expect(by[1]).not.toBe(by[2]);
    expect(by[1]).not.toBe(before?.[1]);
    seen.add(by[1]); before = by;
  }
  expect([...seen].sort()).toEqual(["b", "c", "d"]);
});

test("a run lasts its rounds, with one intro and one outro", () => {
  const f = { pancarte_ids: ["a", "b"], pools: [[], ["c"]], durations: [3, 4], rounds: 3, intro: { pancarteId: "i", seconds: 2 }, outro: { url: "o", seconds: 1 }, transition: { url: "t", seconds: 1 } };
  expect(flowSeconds(f)).toBe(2 + 3 * 7 + 5 * 1 + 1);
  expect(flowSteps(f, ["b"]).find((s) => s.index === 1).ids).toEqual(["c"]);
});

test("clock starts respect the hours and weekdays", () => {
  const f = flow([{ type: "every", minutes: 30, start: "09:00", end: "10:00", days: [1, 2, 3, 4, 5] }]);
  expect(nextStartMs(f, at(8))).toBe(at(9));
  expect(nextStartMs(f, at(9, 30))).toBe(at(10));
  expect(nextStartMs(f, at(10, 0, 25))).toBe(at(9, 0, 28)); // Friday to Monday
  expect(nextStartMs(flow([{ type: "data" }]))).toBeNull();
});

test("data triggers never fire on the first look or on a blank", () => {
  expect(dataFires({ match: "change" }, undefined, "A")).toBe(false);
  expect(dataFires({ match: "change" }, "A", "")).toBe(false);
  expect(dataFires({ match: "change" }, "A", "B")).toBe(true);
  expect(dataFires({ match: "contains", value: "news" }, "Song", "The NEWS")).toBe(true);
  expect(dataFires({ match: "contains", value: "news" }, "news 1", "news 2")).toBe(false);
});

test("steps follow each other and skip overlays a scene leaves out", () => {
  const f = { pancarte_ids: ["a", "b", "a"], durations: [3, 4, 5], intro: { url: "i", seconds: 2 }, transition: { url: "t", seconds: 1 } };
  expect(flowSteps(f).map((s) => [s.kind, s.start, s.sec])).toEqual(
    [["intro", 0, 2], ["overlay", 2, 3], ["transition", 5, 1], ["overlay", 6, 4], ["transition", 10, 1], ["overlay", 11, 5]]);
  expect(flowSteps(f, ["a"]).map((s) => s.kind)).toEqual(["intro", "overlay"]);
  expect(flowSteps(f, ["a", "b"])).toEqual([]);
});

describe("planned runs", () => {
  const runs = (flows, from, to) => {
    const r = plannedRuns(flows, Object.fromEntries(flows.map((f) => [f.id, 10])), from, to);
    return Object.fromEntries(Object.entries(r).map(([id, list]) => [id, list.map((x) => (x.from - from) / 1000)]));
  };
  const every15 = flow([{ type: "every", minutes: 15 }], { id: "a" });

  test("a flow after another one starts when that one ends", () => {
    const b = flow([{ type: "flow", flowId: "a", delay: 5 }], { id: "b" });
    expect(runs([every15, b], at(9, 1), at(9, 31))).toEqual({ a: [840, 1740], b: [855, 1755] });
  });
  test("flows that start each other keep taking turns", () => {
    const a = flow([{ type: "every", minutes: 1440 }, { type: "flow", flowId: "b" }], { id: "a" });
    const b = flow([{ type: "flow", flowId: "a" }], { id: "b" });
    expect(runs([a, b], at(0), at(0) + 45000)).toEqual({ a: [0, 20, 40], b: [-10, 10, 30].slice(1) });
  });
  test("a pause repeats, a paused flow stays away, a manual start interrupts", () => {
    const wait = flow([{ type: "times", times: ["09:00"] }], { id: "w", after: "wait", repeatEvery: 1 });
    expect(runs([wait], at(9), at(9, 3)).w).toEqual([0, 70, 140]);
    expect(runs([{ ...every15, paused: true }], at(9), at(10)).a).toEqual([]);
    expect(runs([{ ...every15, manual_trigger: at(9) + 4000 }], at(9), at(9, 10)).a).toEqual([0, 4]);
  });
  test("a stop ends what came before it", () => {
    const f = { ...every15, manual_trigger: at(9, 20), manual_stop: at(9, 20) + 3000 };
    expect(runs([f], at(9, 16), at(9, 31)).a).toEqual([840]);
    const loop = flow([{ type: "times", times: ["08:00"] }], { id: "l", after: "loop", manual_stop: at(9) });
    expect(runs([loop], at(9), at(10)).l).toEqual([]);
  });
  test("an always on loop fills the whole window", () => {
    const f = flow([{ type: "always" }], { after: "loop" });
    const [r] = plannedRuns([f], { f: 10 }, at(9), at(10)).f;
    expect(r.to).toBe(Infinity);
    expect(r.approx).toBe(true);
  });
});
