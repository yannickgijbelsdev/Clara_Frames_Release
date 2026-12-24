import { useCallback, useRef, useState } from "react";

const MERGE_MS = 600; // a drag or a typed word is one step

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * State with undo. `set` takes a value or an updater, like useState; quick
 * changes in a row count as one step, and a click that changes nothing is none.
 * Without making a step: `reset` loads something new, `replace` swaps what is
 * there now, and `sync` changes every version, for what undo must not touch.
 */
export function useHistory() {
  const now = useRef(null);
  const past = useRef([]);
  const future = useRef([]);
  const last = useRef(0);
  const moved = useRef(false); // undo or redo was used since the last save; see useAutoSave
  const [, draw] = useState(0);

  const put = useCallback((v) => { now.current = v; draw((n) => n + 1); }, []);
  const reset = useCallback((v) => { past.current = []; future.current = []; last.current = 0; moved.current = false; put(v); }, [put]);

  const set = useCallback((next) => {
    const value = typeof next === "function" ? next(now.current) : next;
    if (same(value, now.current)) return;
    const t = Date.now();
    if (t - last.current > MERGE_MS) past.current = [...past.current.slice(-49), now.current];
    last.current = t;
    future.current = [];
    put(value);
  }, [put]);

  const replace = useCallback((v) => { last.current = 0; put(v); }, [put]);
  const sync = useCallback((fn) => {
    past.current = past.current.map(fn);
    future.current = future.current.map(fn);
    put(fn(now.current));
  }, [put]);

  const move = (from, to) => {
    if (!from.current.length) return;
    to.current = [...to.current, now.current];
    const value = from.current[from.current.length - 1];
    from.current = from.current.slice(0, -1);
    last.current = 0;
    moved.current = true;
    put(value);
  };
  const undo = useCallback(() => move(past, future), []); // eslint-disable-line react-hooks/exhaustive-deps
  const redo = useCallback(() => move(future, past), []); // eslint-disable-line react-hooks/exhaustive-deps

  return { value: now.current, set, reset, replace, sync, undo, redo, moved, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
