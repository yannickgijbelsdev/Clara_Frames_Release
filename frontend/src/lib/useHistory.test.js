/** @jest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useHistory } from "./useHistory";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let h, clock;
const Probe = () => { h = useHistory(); return null; };
const later = (fn) => { clock += 1000; act(fn); };

beforeEach(() => {
  clock = 1e6;
  jest.spyOn(Date, "now").mockImplementation(() => clock);
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  act(() => h.reset({ a: 0, live: false }));
});
afterEach(() => jest.restoreAllMocks());

test("goes back and forward, and a new edit ends the way forward", () => {
  later(() => h.set((s) => ({ ...s, a: 1 })));
  later(() => h.set((s) => ({ ...s, a: 2 })));
  act(() => h.undo());
  expect(h.value.a).toBe(1);
  act(() => h.redo());
  expect(h.value.a).toBe(2);
  act(() => h.undo());
  later(() => h.set((s) => ({ ...s, a: 5 })));
  expect(h.canRedo).toBe(false);
});

test("quick changes are one step, and no change is none", () => {
  later(() => h.set((s) => ({ ...s })));
  expect(h.canUndo).toBe(false);
  later(() => { h.set((s) => ({ ...s, a: 1 })); h.set((s) => ({ ...s, a: 2 })); });
  act(() => h.undo());
  expect(h.value.a).toBe(0);
  expect(h.canUndo).toBe(false);
});

test("undo leaves synced values alone", () => {
  later(() => h.set((s) => ({ ...s, a: 1 })));
  act(() => h.sync((s) => ({ ...s, live: true })));
  act(() => h.undo());
  expect(h.value).toEqual({ a: 0, live: true });
});
