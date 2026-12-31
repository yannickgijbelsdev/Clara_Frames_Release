import fs from "fs";
import path from "path";
import { behindSpot, overAt, spotOf } from "./layers";

const el = (id, w = 200, h = 100) => ({ id, x: w === 1920 ? 0 : 50, y: h === 1080 ? 0 : 50, w, h });
const elements = [el("back", 1920, 1080), el("photo", 1920, 1080), el("clock"), el("song")];

test("a flow lies in front, or behind what is not in its list", () => {
  expect(spotOf(elements, undefined)).toBe(4);
  expect(spotOf(elements, null)).toBe(4);
  expect(spotOf(elements, [])).toBe(0);
  [0, 1, 2, 3, 4].forEach((n) => expect(spotOf(elements, overAt(elements, n))).toBe(n));
  // Something new comes on top of it, and one that was removed changes nothing.
  expect(spotOf([...elements, el("logo")], ["back", "photo", "gone"])).toBe(2);
});

test("behind the elements still lies over a picture that fills the scene", () => {
  expect(behindSpot({ width: 1920, height: 1080, elements })).toBe(2);
  expect(behindSpot({ width: 1920, height: 1080, elements: [el("clock"), elements[0]] })).toBe(0);
  expect(behindSpot({ width: 1920, height: 1080, elements: [elements[0]] })).toBe(0);
});

test("the overlay page has the same rule", () => {
  const page = fs.readFileSync(path.resolve(__dirname, "../../../backend/server.py"), "utf8");
  const code = page.slice(page.indexOf("function layerSpot("), page.indexOf("// ---- Flows of pancartes ----"));
  const at = (over) => new Function("SCENE", "elementNodes", `${code}; return layerSpot(${JSON.stringify(over)})`)({ elements }, { back: "back", photo: "photo", song: "song" }); // the clock is hidden
  expect([at(null), at([]), at(["back"]), at(["back", "photo"]), at(["song"])]).toEqual([null, "back", "photo", "song", null]);
});
