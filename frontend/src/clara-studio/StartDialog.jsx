import { useState } from "react";
import { act, now } from "./connection";
import { Btn, Choice, Dialog, clock, kindName, length } from "./parts";

/** The next moment that the clock on the wall shows this time. */
export function nextTime(text, from = now()) {
  const m = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/.exec(text.trim());
  if (!m || +m[1] > 24 || +m[2] > 59 || +(m[3] || 0) > 59) return null;
  const d = new Date(from * 1000);
  d.setHours(+m[1], +m[2], +(m[3] || 0), 0);
  if (d.getTime() / 1000 <= from) d.setDate(d.getDate() + 1);
  return d.getTime() / 1000;
}

export default function StartDialog({ item, before, onClose }) {
  const [kind, setKind] = useState(item.ends ? "ends" : item.hard ? "hard" : "after");
  const [text, setText] = useState(clock(item.ends || item.hard || Math.ceil((item.at + 30) / 60) * 60));
  const [over, setOver] = useState(item.over);
  const [gap, setGap] = useState(item.gap);
  const at = nextTime(text);
  const save = async () => {
    const args = { id: item.id, over, gap, hard: kind === "hard" ? at : null, ends: kind === "ends" ? at : null };
    if ((await act("set_start", args)) !== undefined) onClose();
  };
  const begins = kind === "ends" ? at - item.seconds : at;
  const far = at && begins - now() > 12 * 3600;
  return (
    <Dialog title={item.title} sub={item.source ? "Live" : [item.artist || kindName[item.kind], length(item.seconds)].join(", ")} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (kind === "after" || at) save(); }}>
        <h2>Start</h2>
        <Choice value={kind} onChange={setKind} options={[["after", before ? "After the one before" : "By hand"], ["hard", "Hard start"], ...(item.source ? [] : [["ends", "Ends at"]])]} />
        {kind !== "after" && <>
          <input className="big n" aria-label={kind === "ends" ? "Ends at" : "Starts at"} value={text} maxLength={8} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
          <h2>If the one before is still playing</h2>
          <Choice value={over} onChange={setOver} options={[["fade", "Fade it out"], ["cut", "Cut it off"]]} />
          <h2>If there is time left</h2>
          <Choice value={gap} onChange={setGap} options={[["music", "Fill with music"], ["jingle", "Play a jingle"]]} />
          <p className="note dim">{!at ? "Write a time like 19:57:00" : kind === "ends" ? `It starts at ${clock(begins)}${far ? " tomorrow" : ""}, so it ends exactly at ${clock(at)}.` : `It starts exactly at ${clock(at)}${far ? ", tomorrow" : ""}, whatever is playing.`}</p>
        </>}
        <div className="row g10 end"><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={kind !== "after" && !at}>Save</Btn></div>
      </form>
    </Dialog>
  );
}
