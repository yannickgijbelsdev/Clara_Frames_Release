import { GripVertical, Headphones, Plus, X } from "lucide-react";
import { act } from "./connection";
import { Btn, length } from "./parts";
import { Finder, useSearch } from "./AddDialog";

/** The database beside the playlist: drag something to its place, or press plus to put it at the end. */
export default function Library({ onDrag, onClose }) {
  const search = useSearch("song", 300);
  const rows = search.found?.rows || [];
  const add = (m) => act("add", { media: [m.id] });
  return (
    <aside className="pane lib" aria-label="Database">
      <div className="H"><h1>Database</h1><span className="dim el">Drag to the playlist</span><span className="r" /><Btn round aria-label="Close the database" onClick={onClose}><X size={18} /></Btn></div>
      <Finder {...search} calm />
      <div className="rows">
        {rows.map((m) => {
          const ok = m.state !== "error";
          return (
            <div key={m.id} className={`R lb ${ok ? "" : "skip"}`} draggable={ok} data-testid={`media-${m.id}`} onDoubleClick={() => ok && add(m)}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; e.dataTransfer.setData("text/plain", m.title); onDrag({ media: m.id }); }} onDragEnd={() => onDrag(null)}>
              <GripVertical size={16} className="faint" />
              <span className="el"><b className="el blk">{m.title}</b><span className="dim el blk small">{ok ? m.artist || m.category : m.error}</span></span>
              <span className="n ra dim">{m.seconds ? length(m.cue_out - m.cue_in) : ""}</span>
              <button type="button" className="more" aria-label={`Listen to ${m.title}`} onClick={() => act("preview", { media: m.id })}><Headphones size={16} /></button>
              <button type="button" className="more" aria-label={`Add ${m.title} at the end`} disabled={!ok} onClick={() => add(m)}><Plus size={18} /></button>
            </div>
          );
        })}
        {search.found && !rows.length && <p className="hint">{search.text ? "Nothing found." : "Nothing here yet. Import files on the page Database."}</p>}
      </div>
    </aside>
  );
}
