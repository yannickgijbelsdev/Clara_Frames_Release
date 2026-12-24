import { useCallback, useRef, useState } from "react";

const MERGE_MS = 600; // a drag or a typed word is one step

/**
 * State with undo. `reset` loads something without making it a step; `set`
 * takes a value or an updater, like useState. Quick changes in a row count as one.
 */
export function useHistory() {
  const now = useRef(null);
  const past = useRef([]);
  const future = useRef([]);
  const last = useRef(0);
  const [, draw] = useState(0);

  const put = useCallback((v) => { now.current = v; draw((n) => n + 1); }, []);
  const reset = useCallback((v) => { past.current = []; future.current = []; last.current = 0; put(v); }, [put]);

  const set = useCallback((next) => {
    const value = typeof next === "function" ? next(now.current) : next;
    if (value === now.current) return;
    const t = Date.now();
    if (t - last.current > MERGE_MS) past.current = [...past.current.slice(-49), now.current];
    last.current = t;
    future.current = [];
    put(value);
  }, [put]);

  const move = (from, to) => {
    if (!from.current.length) return;
    to.current = [...to.current, now.current];
    const value = from.current[from.current.length - 1];
    from.current = from.current.slice(0, -1);
    last.current = 0;
    put(value);
  };
  const undo = useCallback(() => move(past, future), []); // eslint-disable-line react-hooks/exhaustive-deps
  const redo = useCallback(() => move(future, past), []); // eslint-disable-line react-hooks/exhaustive-deps

  return { value: now.current, set, reset, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
