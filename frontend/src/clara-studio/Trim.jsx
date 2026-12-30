import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { act, useStudio } from "./connection";
import { Dialog } from "./parts";

const MOST = 12;
const STEP = 0.5;
export const decibel = (v) => `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(1)} dB`;

/** Louder or softer, for one file and everywhere it is used. The file itself does not change. `calm`: only visible when it is used or set. */
export default function Trim({ media, trim = 0, title, calm, disabled }) {
  const [value, setValue] = useState(trim);
  useEffect(() => setValue(trim), [trim, media]);
  const set = (to) => (e) => {
    e.stopPropagation();
    const next = Math.max(-MOST, Math.min(MOST, to));
    if (next === value) return;
    setValue(next);
    act("set_trim", { media, trim: next }).then((done) => { if (done === undefined) setValue(trim); });
  };
  return (
    <span className={`trim ${calm && !value ? "calm" : ""}`} role="group" aria-label={`Level of ${title}`} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
      <button type="button" aria-label={`Softer, ${title}`} title="Softer" disabled={disabled || value <= -MOST} onClick={set(value - STEP)}><Minus size={14} /></button>
      <button type="button" className="n val" aria-label={`${decibel(value)}, back to 0`} title="Back to 0" disabled={disabled} onClick={set(0)}>{decibel(value)}</button>
      <button type="button" aria-label={`Louder, ${title}`} title="Louder" disabled={disabled || value >= MOST} onClick={set(value + STEP)}><Plus size={14} /></button>
    </span>
  );
}

/** The level of what is in the playlist, away from the players themselves. */
export function LevelDialog({ id, onClose }) {
  const item = useStudio().items.find((i) => i.id === id);
  useEffect(() => { if (!item) onClose(); }, [item]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return null;
  return (
    <Dialog title="Level" sub={item.title} onClose={onClose}>
      <div className="lvlset"><Trim media={item.media} trim={item.trim} title={item.title} /><p className="dim">Louder or softer from now on, everywhere this file is used. Click the number to go back to 0.</p></div>
    </Dialog>
  );
}
