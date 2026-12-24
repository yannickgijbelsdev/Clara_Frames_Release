import fs from "fs";
import path from "path";
import { MESSAGES_VERSION } from "@/lib/messages";

const file = path.resolve(__dirname, "../../public/engine/messages.js");
// eslint-disable-next-line no-new-func
new Function(fs.readFileSync(file, "utf8"))();
const { VERSION, settings, turns, mount } = window.ClaraMessages;

const at = (sec, id) => ({ id, at: sec * 1000, name: "", text: id });
const ids = (items, props, sec, begun) => turns(items, settings({ props }), sec * 1000, begun).map((t) => t.id).join("");
const abc = [at(0, "a"), at(1, "b"), at(2, "c")];

test("the editor, the vMix page and the engine name the same version", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "../../../backend/server.py"), "utf8");
  expect(VERSION).toBe(MESSAGES_VERSION);
  expect(server).toContain(`/engine/messages.js?v=${VERSION}"`);
});

test("messages wait for each other and appear once", () => {
  const at10 = (sec) => ids(abc, { seconds: 10, once: true }, sec);
  expect([0, 9.9, 10, 20, 29.9, 30, 500].map(at10)).toEqual(["a", "a", "b", "c", "c", "", ""]);
});

test("more bubbles at the same time, never more than the maximum", () => {
  const p = { seconds: 10, max: 2 };
  for (let t = 0; t < 100; t += 0.5) expect(ids(abc, p, t).length).toBeLessThanOrEqual(2);
  expect(ids(abc, p, 7)).toBe("ab");
});

test("with repeat they take turns, and a new approval comes right away", () => {
  const p = { seconds: 10 };
  expect([30, 40, 50, 60].map((t) => ids(abc, p, t))).toEqual(["a", "b", "c", "a"]);
  expect(ids([...abc, at(65, "d")], p, 65)).toContain("d");
});

test("taking a message away does not move one that is on screen", () => {
  const begun = {};
  expect(ids(abc, { seconds: 10, once: true }, 5, begun)).toBe("a");
  expect(ids(abc, { seconds: 10, once: true }, 12, begun)).toBe("b");
  expect(ids(abc.slice(1), { seconds: 10, once: true }, 19, begun)).toBe("b");
});

test("a repeat waits while starts are on hold, an approval does not", () => {
  jest.useFakeTimers({ now: 1000000 });
  const host = document.createElement("div");
  const texts = () => [...host.querySelectorAll("[data-message]")].map((n) => n.getAttribute("data-message")).join("");
  const view = mount(host, { props: { seconds: 10 } });
  const items = [{ id: "a", at: 1000000, name: "<b>", text: "<img src=x>" }];
  view.update({ items, now: 1000000, hold: true });
  expect(texts()).toBe("a");
  expect(host.querySelector("img")).toBeNull();
  jest.advanceTimersByTime(10500);
  expect(texts()).toBe("");
  view.update({ items, now: Date.now(), hold: false });
  jest.advanceTimersByTime(10000);
  expect(texts()).toBe("a");
  view.destroy();
  jest.useRealTimers();
});

test("bubbles go on to the next message, also after a change of style", () => {
  jest.useFakeTimers({ now: 5000000 });
  const host = document.createElement("div");
  const view = mount(host, { props: { seconds: 10 } });
  view.update({ items: ["a", "b", "c"].map((id) => ({ id, at: 0, name: "", text: id })) });
  const seen = [];
  for (let i = 0; i < 4; i++) {
    view.setElement({ props: { seconds: 10, bubbleColor: "#ff0000" } });
    seen.push([...host.querySelectorAll("[data-message]")].map((n) => n.getAttribute("data-message")).join("+"));
    jest.advanceTimersByTime(10000);
  }
  expect(new Set(seen.slice(0, 3))).toEqual(new Set(["a", "b", "c"]));
  expect(seen[3]).toBe(seen[0]);
  view.destroy();
  jest.useRealTimers();
});

test("odd settings fall back", () => {
  const s = settings({ props: { seconds: "x", max: 99, side: 3 }, style: { fontSize: -1 } });
  expect([s.seconds, s.max, s.side, s.size]).toEqual([12, 4, "left", 10]);
});
