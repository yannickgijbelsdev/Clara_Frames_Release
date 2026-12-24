/** @jest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useAutoSave } from "./useAutoSave";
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

describe("saving", () => {
  let a, server, h2, root, fail;
  const Editor = () => {
    h2 = useHistory();
    a = useAutoSave(h2.value, async () => { if (fail) throw new Error(); server.push(h2.value.a); }, 500, h2);
    return null;
  };
  const wait = (ms) => act(async () => { clock += ms; jest.advanceTimersByTime(ms); });
  const edit = async (n) => { act(() => h2.set((s) => ({ ...s, a: n }))); await wait(1000); };
  beforeEach(async () => {
    jest.useFakeTimers({ now: 1e6 });
    server = []; fail = false;
    root = createRoot(document.createElement("div"));
    act(() => root.render(<Editor />));
    act(() => h2.reset({ a: 0 }));
    await wait(1000);
  });
  afterEach(() => jest.useRealTimers());

  test("an edit saves itself, an undo waits for Save", async () => {
    expect(server).toEqual([]);
    await edit(1);
    expect(server).toEqual([1]);
    act(() => h2.undo());
    await wait(5000);
    expect(a.status).toBe("held");
    expect(server).toEqual([1]);
    await act(() => a.save());
    expect(server).toEqual([1, 0]);
    expect(a.status).toBe("saved");
    await edit(4);
    expect(server).toEqual([1, 0, 4]);
  });

  test("an edit after an undo waits too, and redo to what is live ends the wait", async () => {
    await edit(1);
    act(() => h2.undo());
    act(() => h2.redo());
    await wait(1000);
    expect(a.status).toBe("saved");
    act(() => h2.undo());
    await edit(7);
    expect(a.status).toBe("held");
    expect(server).toEqual([1]);
    act(() => root.unmount());
    await wait(5000);
    expect(server).toEqual([1]);
  });

  test("undo before the edit was saved cancels that save", async () => {
    act(() => h2.set((s) => ({ ...s, a: 1 })));
    await wait(200);
    act(() => h2.undo());
    await wait(5000);
    expect(server).toEqual([]);
    expect(a.status).toBe("saved");
  });

  test("a failed save can be tried again", async () => {
    fail = true;
    await edit(1);
    expect(a.status).toBe("error");
    fail = false;
    await act(() => a.save());
    expect(server).toEqual([1]);
    expect(a.status).toBe("saved");
  });
});
