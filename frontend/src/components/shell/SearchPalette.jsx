import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CornerDownLeft, Disc3, FileText, MonitorPlay, PanelTop, Search, Tv, Workflow } from "lucide-react";
import api from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";

const KINDS = [
  { id: "scenes", label: "Scenes", icon: MonitorPlay, api: "/scenes", route: "/scenes" },
  { id: "overlays", label: "Overlays", icon: PanelTop, api: "/pancartes", route: "/overlays" },
  { id: "now-playing", label: "Now playing", icon: Disc3, api: "/now-playing", route: "/now-playing" },
  { id: "screens", label: "Screens", icon: Tv, api: "/screens", route: "/screens" },
  { id: "flows", label: "Flows", icon: Workflow, api: "/flows", route: "/flows" },
  { id: "shows", label: "Show flows", icon: Workflow, api: "/shows", route: "/shows" },
  { id: "forms", label: "Forms", icon: FileText, api: "/forms", route: "/forms" },
];

/** Finds scenes, overlays, now playing designs, screens, flows and forms by name in this environment. */
export default function SearchPalette({ onClose }) {
  const nav = useNavigate();
  const { current, currentWs } = useWorkspace();
  const [q, setQ] = useState("");
  const [items, setItems] = useState(null);
  const [active, setActive] = useState(0);
  const listRef = useRef(null);

  useEffect(() => {
    if (!current) return undefined;
    let alive = true;
    Promise.all(KINDS.map((k) => api.get(`${k.api}?workspace_id=${current}`).then(({ data }) => data.map((d) => ({ id: d.id, name: d.name || "", kind: k }))).catch(() => [])))
      .then((lists) => { if (alive) setItems(lists.flat()); });
    return () => { alive = false; };
  }, [current]);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    const found = (items || []).filter((i) => i.name.toLowerCase().includes(term));
    return KINDS.flatMap((k) => found.filter((i) => i.kind === k).slice(0, term ? 8 : 4));
  }, [items, q]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" }); }, [active]);

  const open = (item) => { if (item) { nav(`${item.kind.route}/${item.id}`); onClose(); } };
  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(results.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); open(results[active]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <>
      <div className="fixed inset-0 z-[200] bg-zinc-900/10 backdrop-blur-[2px]" onClick={onClose} />
      <div className="fixed inset-0 z-[201] flex items-start justify-center pt-[12vh] px-4 pointer-events-none">
        <div role="dialog" aria-label="Search" onKeyDown={onKey} data-testid="search-popup"
          className="w-full max-w-xl pointer-events-auto bg-white rounded-2xl shadow-[0_30px_90px_rgba(16,24,40,0.18)] border border-zinc-200/70 overflow-hidden">
          <div className="flex items-center gap-3 px-5 py-4 border-b border-zinc-100">
            <Search className="w-5 h-5 text-zinc-400 shrink-0" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} data-testid="global-search-input"
              placeholder={`Search ${currentWs?.name || "this environment"}…`}
              className="flex-1 min-w-0 bg-transparent border-0 text-[15px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none" />
            <button type="button" onClick={onClose} className="px-2 py-0.5 text-[11px] font-medium text-zinc-500 bg-zinc-100 rounded-md border border-zinc-200 shrink-0">esc</button>
          </div>
          <div ref={listRef} className="max-h-[55vh] overflow-y-auto panel-scroll py-2">
            {results.length === 0 && (
              <div className="px-5 py-10 text-center text-sm text-zinc-400">{items === null ? "Loading…" : "No results found"}</div>
            )}
            {results.map((r, i) => {
              const Icon = r.kind.icon;
              const on = i === active;
              return (
                <div key={`${r.kind.id}-${r.id}`}>
                  {(i === 0 || results[i - 1].kind !== r.kind) && <div className="px-5 pt-2 pb-1.5 text-[12px] font-medium text-zinc-500">{r.kind.label}</div>}
                  <button type="button" onMouseMove={() => setActive(i)} onClick={() => open(r)} data-active={on} data-testid={`search-result-${r.id}`}
                    className={`w-full px-5 py-2 flex items-center gap-3 text-left transition-colors ${on ? "bg-brand-500/10" : ""}`}>
                    <span className="w-9 h-9 rounded-xl bg-zinc-100 text-zinc-500 flex items-center justify-center shrink-0"><Icon className="w-4 h-4" /></span>
                    <span className="flex-1 min-w-0 text-sm font-medium text-zinc-900 truncate">{r.name}</span>
                    {on && <CornerDownLeft className="w-3.5 h-3.5 text-brand-600 shrink-0" />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
