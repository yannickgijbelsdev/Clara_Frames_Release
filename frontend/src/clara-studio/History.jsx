import { useEffect, useState } from "react";
import { GripVertical, Headphones, Plus, Search } from "lucide-react";
import { act, useAnswer, useStudio } from "./connection";
import { Btn, clock, kindName, length } from "./parts";
import { long, text as dateText } from "./dates";

const STEP = 100;
const NOTES = { cart: "Cart", emergency: "Watchdog", "no sound": "No sound" };

/** Drag it into the playlist, or press plus to put it at the end. */
export const again = (m, onDrag) => ({
  draggable: m.there,
  onDoubleClick: () => m.there && act("add", { media: [m.media] }),
  onDragStart: (e) => { e.dataTransfer.effectAllowed = "copyMove"; e.dataTransfer.setData("text/plain", m.title); onDrag({ media: m.media }); },
  onDragEnd: () => onDrag(null),
});

/** What was on air, beside the playlist. */
export default function History({ onDrag, tabs }) {
  const { played, library } = useStudio();
  const [text, setText] = useState("");
  const [slow, setSlow] = useState("");
  const [limit, setLimit] = useState(STEP);
  useEffect(() => { const t = setTimeout(() => { setSlow(text); setLimit(STEP); }, 150); return () => clearTimeout(t); }, [text]);
  const [found] = useAnswer("history", { limit, text: slow }, [slow, limit, played, library.version]);
  const day = (m) => dateText(new Date(m.at * 1000));
  const today = dateText(new Date());
  return (
    <aside className="pane lib" aria-label="History">
      <div className="H">{tabs()}</div>
      <div className="srch"><Search size={17} /><input placeholder="Search title or artist" aria-label="Search in the history" value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="rows">
        {found?.map((m, n) => (
          <div key={`${m.at} ${m.media} ${n}`} className="past">
            {(n ? day(found[n - 1]) : today) !== day(m) && <h2 className="dim">{long(day(m))}</h2>}
            <div className={`R lb hist ${m.there ? "" : "skip"}`} {...again(m, onDrag)}>
              <GripVertical size={16} className="faint" /><span className="n dim">{clock(m.at)}</span>
              <span className="el"><b className="el blk">{m.title}</b><span className="dim el blk small">{[m.artist || kindName[m.kind], NOTES[m.note], !m.there && "No longer in the database"].filter(Boolean).join(", ")}</span></span>
              <span className="n ra dim">{length(m.seconds)}</span>
              <button type="button" className="more" aria-label={`Listen to ${m.title}`} disabled={!m.there} onClick={() => act("preview", { media: m.media })}><Headphones size={16} /></button>
              <button type="button" className="more" aria-label={`Add ${m.title} at the end`} disabled={!m.there} onClick={() => act("add", { media: [m.media] })}><Plus size={18} /></button>
            </div>
          </div>))}
        {found && !found.length && <p className="hint">{text ? "Nothing found." : "Nothing was played yet."}</p>}
        {found?.length >= limit && limit < 1000 && <Btn className="older" onClick={() => setLimit(limit + STEP)}>Show older</Btn>}
      </div>
    </aside>
  );
}
