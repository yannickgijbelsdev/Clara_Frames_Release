import { useEffect, useRef } from "react";
import { Redo2, Undo2 } from "lucide-react";

const button = "h-full w-10 inline-flex items-center justify-center text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 disabled:text-zinc-300 disabled:hover:bg-transparent transition-colors";
// Text fields undo their own typing, and dialogs and menus keep their own keys.
const OWN_KEYS = "input, textarea, select, [contenteditable], [role=dialog], [role=listbox], [role=menu]";

/**
 * Undo and redo for an editor that keeps its work in `useHistory`: two buttons
 * at the top of the page, and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y.
 */
export default function UndoRedo({ history }) {
  const latest = useRef(history);
  latest.current = history;
  useEffect(() => {
    const onKey = (e) => {
      const key = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || (key !== "z" && key !== "y") || e.defaultPrevented) return;
      if (e.target.closest?.(OWN_KEYS) || document.querySelector("[role=dialog][data-state=open]")) return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) latest.current.redo(); else latest.current.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <span className="inline-flex h-10 shrink-0 overflow-hidden rounded-full border border-black/[0.08] bg-white" role="group" aria-label="Undo and redo">
      <button type="button" data-testid="undo-btn" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={history.undo} disabled={!history.canUndo} className={button}><Undo2 className="h-[18px] w-[18px]" /></button>
      <button type="button" data-testid="redo-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={history.redo} disabled={!history.canRedo} className={button}><Redo2 className="h-[18px] w-[18px]" /></button>
    </span>
  );
}
