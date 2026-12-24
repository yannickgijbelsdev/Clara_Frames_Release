import { readFileSync } from "fs";
import { face, KINDS, newKey, places, swap } from "./streamdeck";

const device = { columns: 5, rows: 3, dials: 2, studio: { inputs: [{ id: "c", name: "Camera", kind: "camera" }, { id: "m", name: "Mic", kind: "audio" }], overlays: [], outputs: [{ id: "r", name: "Recording", kind: "record" }] } };
const flows = [{ id: "f", name: "Sponsors", items: ["Bakery"] }];
const words = (key) => face({ pos: 0, title: "", id: "", ...key }, device, flows).words;

test("every place is there once, row by row", () => {
  expect(places(device).keys.slice(0, 6)).toEqual(["0,0", "1,0", "2,0", "3,0", "4,0", "0,1"]);
  expect(places(device).keys).toHaveLength(15);
  expect(places(device).dials).toEqual(["dial:0", "dial:1"]);
});

test("a key shows what it is for", () => {
  expect(words({ kind: "input", do: "cut", id: "c" })).toBe("Camera");
  expect(words({ kind: "input", do: "cut", id: "c", title: "Host" })).toBe("Host");
  expect(words({ kind: "input", do: "cut" })).toBe("Choose input");
  expect(words({ kind: "overlay", do: "show", id: "gone" })).toBe("Not there now");
  expect(words({ kind: "mix", do: "black" })).toBe("To black");
  expect(words({ kind: "flow", do: "next", id: "f" })).toBe("Sponsors: Start");
  expect(words({ kind: "flow", do: "go", id: "f" })).toBe("Bakery");
});

test("the only choice is chosen already, and a microphone is not a picture", () => {
  expect(newKey("input", device, flows)).toMatchObject({ do: "cut", id: "c" });
  expect(newKey("sound", device, flows).id).toBe("");
});

test("dragging swaps two keys, and a dial only takes sound", () => {
  const sound = { kind: "sound" }, mix = { kind: "mix" };
  expect(swap({ "0,0": mix }, "0,0", "1,0")).toEqual({ "1,0": mix });
  expect(swap({ "0,0": mix, "1,0": sound }, "0,0", "1,0")).toEqual({ "0,0": sound, "1,0": mix });
  expect(swap({ "0,0": mix }, "0,0", "dial:0")).toEqual({ "0,0": mix });
  expect(swap({ "0,0": sound }, "0,0", "dial:0")).toEqual({ "dial:0": sound });
  expect(swap({ "dial:0": sound, "0,0": mix }, "dial:0", "0,0")).toEqual({ "dial:0": sound, "0,0": mix });
});

test("the server knows the same choices", () => {
  const block = readFileSync(`${__dirname}/../../../backend/server.py`, "utf8").match(/DECK_KINDS = \{([\s\S]*?)\n\}/)[1];
  const server = Object.fromEntries([...block.matchAll(/"(\w+)": \{([^}]*)\}/g)].map(([, kind, does]) => [kind, does.match(/\w+/g).sort()]));
  expect(server).toEqual(Object.fromEntries(Object.entries(KINDS).map(([kind, { does }]) => [kind, Object.keys(does).sort()])));
});
