import { isNewer } from "@/lib/studio";

test("only a newer Studio is offered", () => {
  expect(isNewer("0.15.0", "0.14.0")).toBe(true);
  expect(isNewer("0.14.0", "0.15.0")).toBe(false);
  expect(isNewer("0.10.0", "0.9.9")).toBe(true);
  expect(isNewer("0.15.0", "0.15.0")).toBe(false);
});
