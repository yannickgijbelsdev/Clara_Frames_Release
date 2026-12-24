import { BLOCKS, describeBlock, describePath, exampleShow, newBlock, placeAfter } from "@/lib/show";

global.crypto = global.crypto || {};  // jsdom has none

test("every block reads as something, also when nothing is chosen yet", () => {
  Object.keys(BLOCKS).forEach((type) => expect(describeBlock(newBlock(type)).title).toBeTruthy());
  const ctx = { overlays: { o: { name: "Lower third" } } };
  expect(describeBlock(newBlock("overlay", { ref: "o", texts: { a: "Eva", b: "" } }), ctx)).toEqual({ title: "Eva", detail: "Lower third · 8s" });
  expect(describeBlock(newBlock("start", { do: "data", field: "title" })).title).toBe("On a new title");
  expect(describeBlock(newBlock("start", { do: "data", field: "title", match: "contains", value: "News" })).title).toBe("When title contains “News”");
});

test("a new block never lands on another one", () => {
  const a = newBlock("start"), b = newBlock("wait", placeAfter([a], a)), c = newBlock("wait", placeAfter([a, b], a));
  expect(b.x).toBeGreaterThan(a.x);
  expect(c.y).toBeGreaterThan(b.y);
});

test("the example only has lines between its own blocks", () => {
  const { blocks, lines } = exampleShow();
  const ids = blocks.map((b) => b.id);
  lines.forEach((l) => { expect(ids).toContain(l.from); expect(ids).toContain(l.to); });
});

test("a path tells how long it still takes", () => {
  expect(describePath({ state: "wait", since: 0, until: 10000 }, null, 2500)).toMatchObject({ left: 7500, part: 0.25 });
});
