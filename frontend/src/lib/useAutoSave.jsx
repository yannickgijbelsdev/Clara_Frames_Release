import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const FAILED = "Save failed";

/**
 * Saves an edit by itself, `delay` ms after the last change. What was loaded
 * first is never saved.
 *
 * With a `history` from useHistory, undo and redo wait: from then on nothing is
 * saved, later edits included, until `save` is called. Going back to exactly
 * what the server has ends the wait.
 *
 * Gives `status` (saved, pending, saving, error or held), `held`, and `save`,
 * which saves now and tells whether that worked.
 */
export function useAutoSave(data, saveFn, delay = 1000, history = null) {
  const [phase, setPhase] = useState("saved");
  const text = useMemo(() => (data == null || typeof data === "string" ? data ?? null : JSON.stringify(data)), [data]);
  const sent = useRef(null); // what the server has, or is getting right now
  const busy = useRef(null);
  const dirty = useRef(false);
  const held = !!history?.moved.current && text !== null && sent.current !== null && text !== sent.current;
  const now = useRef({});
  now.current = { text, saveFn, held };

  const save = useRef(() => {
    const { text: next, saveFn: send } = now.current;
    if (next === sent.current) return busy.current || Promise.resolve(true);
    const before = sent.current, earlier = busy.current;
    sent.current = next;
    dirty.current = false;
    if (history) history.moved.current = false;
    setPhase("saving");
    const run = (async () => {
      await earlier; // one at a time, so an older version never arrives last
      try {
        await send();
        if (sent.current === next) setPhase((p) => (p === "saving" ? "saved" : p));
        return true;
      } catch (e) {
        if (sent.current === next) { sent.current = before; setPhase("error"); }
        return false;
      } finally { if (busy.current === run) busy.current = null; }
    })();
    busy.current = run;
    return run;
  }).current;

  useEffect(() => {
    if (text === null) return undefined;
    if (sent.current === null) sent.current = text;
    if (text === sent.current) {
      dirty.current = false;
      if (history) history.moved.current = false;
      setPhase((p) => (p === "pending" || p === "error" ? (busy.current ? "saving" : "saved") : p));
      return undefined;
    }
    if (held) { dirty.current = false; return undefined; }
    setPhase("pending");
    dirty.current = true;
    const t = setTimeout(save, delay);
    return () => clearTimeout(t);
  }, [text, held, delay, history?.moved, save]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const warn = (e) => { if (now.current.held) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      // Leaving within the delay still saves the last edit. An undo that waits is not saved unasked.
      const { saveFn: send, held: waiting } = now.current;
      if (dirty.current) Promise.resolve(send()).catch(() => {});
      else if (waiting) {
        toast("Your undo was not saved", {
          duration: 15000,
          action: { label: "Save it", onClick: () => Promise.resolve(send()).then(() => toast.success("Saved")).catch(() => toast.error(FAILED)) },
        });
      }
    };
  }, []);

  return { status: held ? "held" : phase, held, save };
}

/** How the work is saved, with a Save button whenever that does not go by itself. */
export function SaveState({ auto, where = "in vMix", saved }) {
  const { status, save } = auto;
  const map = {
    pending: { t: "Editing…", dot: "bg-zinc-300", c: "text-zinc-400" },
    saving: { t: "Saving…", dot: "bg-amber-400", c: "text-zinc-500" },
    saved: { t: saved || `Saved · live ${where}`, dot: "bg-emerald-500", c: "text-emerald-600" },
    held: { t: saved ? "Not saved yet" : `Not live ${where} yet`, dot: "bg-amber-500", c: "text-amber-700" },
    error: { t: FAILED, dot: "bg-rose-500", c: "text-rose-600" },
  };
  const s = map[status];
  return (
    <>
      <span data-testid="autosave-status" className={`inline-flex items-center gap-1.5 text-xs font-medium ${s.c}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${s.dot} ${status === "saving" ? "animate-pulse" : ""}`} />
        {s.t}
      </span>
      {(status === "held" || status === "error") && (
        <button type="button" data-testid="save-btn" onClick={async () => { if (!(await save())) toast.error(FAILED); }}
          className="inline-flex items-center h-10 px-4 shrink-0 rounded-full bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors">
          {status === "held" ? "Save" : "Try again"}
        </button>
      )}
    </>
  );
}
