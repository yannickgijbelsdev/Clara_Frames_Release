import { useEffect, useState } from "react";
import { Check, Search } from "lucide-react";
import { useAnswer, useStudio } from "./connection";
import { Btn, Dialog, KINDS, Tabs, length } from "./parts";

export function Finder({ kind, setKind, text, setText, calm, only }) {
  return <div className="finder"><div className="srch"><Search size={17} /><input autoFocus={!calm} placeholder="Search title or artist" aria-label="Search title or artist" value={text} onChange={(e) => setText(e.target.value)} /></div>
    {!only && <Tabs value={kind} onChange={setKind} options={KINDS.slice(0, 6)} />}</div>;
}

export function useSearch(first = "song", limit = 200) {
  const { library } = useStudio();
  const [kind, setKind] = useState(first);
  const [text, setText] = useState("");
  const [slow, setSlow] = useState("");
  useEffect(() => { const t = setTimeout(() => setSlow(text), 150); return () => clearTimeout(t); }, [text]);
  const [found, again] = useAnswer("search", { kind, text: slow, limit }, [kind, slow, limit, library.version]);
  return { kind, setKind, text, setText, found, again };
}

/** Chooses files from the database: one with `onPick`, several with `onAdd`. */
export default function AddDialog({ onClose, onPick, onAdd, title, first, only }) {
  const search = useSearch(only || first);
  const [chosen, setChosen] = useState([]);
  const rows = search.found?.rows || [];
  const toggle = (id) => (onPick ? onPick(id) : setChosen((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])));
  return (
    <Dialog wide title={title} onClose={onClose}>
      <Finder {...search} only={only} />
      <div className="rows list">
        {rows.map((m) => (
          <button type="button" key={m.id} disabled={m.state !== "ok"} className={`R pick ${chosen.includes(m.id) ? "now" : ""}`} onClick={() => toggle(m.id)}>
            <span className="tick">{chosen.includes(m.id) ? <b className="B w">{chosen.indexOf(m.id) + 1}</b> : !onPick && <Check size={16} className="faint" />}</span>
            <b className="el">{m.title}</b><span className="dim el">{m.artist}</span><span className="dim el">{m.category}</span><span className="n ra">{m.state === "ok" ? length(m.cue_out - m.cue_in) : m.state === "new" ? "Reading" : "Damaged"}</span>
          </button>
        ))}
        {search.found && !rows.length && <p className="hint">Nothing found. Import files on the page Database.</p>}
      </div>
      {!onPick && <div className="row g10 end">
        <span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary disabled={!chosen.length} onClick={() => { onAdd(chosen); onClose(); }}>{chosen.length > 1 ? `Add ${chosen.length}` : "Add"}</Btn></div>}
    </Dialog>
  );
}
