import { useEffect, useRef, useState } from "react";
import { ArrowDown, Hand, X } from "lucide-react";

const p2 = (n) => String(Math.floor(n)).padStart(2, "0");
/** 01:47, or 1:02:03 for what lasts longer than an hour. */
export const length = (s) => { const t = Math.max(0, s); return t >= 3600 ? `${Math.floor(t / 3600)}:${p2((t / 60) % 60)}:${p2(t % 60)}` : `${p2(t / 60)}:${p2(t % 60)}`; };
/** What is left: 00:00 only when it is over. */
export const left = (s) => length(Math.ceil(s - 0.02));
export const clock = (t) => { const d = new Date(t * 1000); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
export const dayTime = (s) => `${p2(s / 3600)}:${p2((s / 60) % 60)}`;
export const KINDS = [["song", "Music"], ["jingle", "Jingles"], ["voice", "Voice tracks"], ["commercial", "Commercials"], ["video", "Video"], ["filler", "Fillers"], ["emergency", "Emergency"]];
/** Without video as long as it is off in the settings. */
export const kindsOf = (state) => KINDS.filter(([k]) => k !== "video" || state.video);
/** What a player can be set to play. */
export const USES = [["music", "Music"], ["jingles", "Jingles"], ["commercials", "Commercials"], ["news", "News"]];
export const LETTERS = ["A", "B", "C", "D"];
const EVERY = { count: 4, use: LETTERS.map(() => USES.map(([id]) => id)) };
/** The players, also of a program from before this could be set. */
export const playersOf = (state) => state.players || EVERY;
export const kindName = { song: "Song", jingle: "Jingle", voice: "Voice track", commercial: "Commercial", video: "Video", filler: "Filler", emergency: "Emergency music", live: "Live", news: "News" };

export const Btn = ({ primary, round, className = "", ...props }) => <button type="button" className={`${round ? "ib" : "btn"} ${primary ? "pri" : ""} ${className}`} {...props} />;
export const Switch = ({ on, onChange, label, disabled }) => <button type="button" role="switch" aria-checked={!!on} aria-label={label} title={label} disabled={disabled} className={`sw ${on ? "on" : ""}`} onClick={() => onChange(!on)} />;

export function Choice({ value, options, onChange, disabled }) {
  return (
    <div className="two" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map(([v, label]) => <button type="button" key={String(v)} disabled={disabled} className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => onChange(v)}>{label}</button>)}
    </div>
  );
}
export const Tabs = ({ value, options, onChange }) => <div className="seg">{options.map(([v, label]) => <button type="button" key={v} className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => onChange(v)}>{label}</button>)}</div>;

export const Head = ({ title, sub, children }) => <div className="H"><h1>{title}</h1>{sub && <span className="dim el">{sub}</span>}<span className="r" />{children}</div>;
export const Field = ({ label, children }) => <label className="fld"><span>{label}</span>{children}</label>;
export const Picker = ({ value, options, onChange, label, ...rest }) => <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)} {...rest}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>;

export function Dialog({ title, sub, wide, onClose, extra, children }) {
  const box = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus();
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); before?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dlg ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        <div className="row"><div className="el"><h1 className="el">{title}</h1>{sub && <div className="dim el">{sub}</div>}</div><span className="r" />{extra}<Btn round aria-label="Close" onClick={onClose}><X size={18} /></Btn></div>
        {children}
      </div>
    </div>
  );
}

/** The player of an item, with the arrow that links it to the next one. */
export function Badge({ item, onLink, fixed }) {
  return (
    <span className="lk">
      {item.letter && item.kind !== "live" ? <span className={`B ${item.state === "playing" ? "w" : ""} ${item.kind === "emergency" || (item.dog && item.state === "playing") ? "e" : ""}`}>{item.letter}</span> : <span className="B none"><Hand size={18} /></span>}
      {fixed ? <span className="ar"><ArrowDown size={17} strokeWidth={2.4} /><span className="tip">Commercials stay linked</span></span> : onLink && <button type="button" className={`ar ${item.linked ? "" : "off"}`} aria-label={item.linked ? "Linked to the next. Click to stop after this" : "Click to link to the next"} aria-pressed={item.linked}
        onClick={(e) => { e.stopPropagation(); onLink(!item.linked); }}><ArrowDown size={17} strokeWidth={2.4} /><span className="tip">{item.linked ? "Click to stop after this" : "Click to link to the next"}</span></button>}
    </span>
  );
}

export function Menu({ options, icon: Icon, label }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);
  return (
    <span className="menu">
      <button type="button" className="more" aria-label={label} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}><Icon size={18} /></button>
      {open && <div className="pop">{options.filter(Boolean).map(([text, run]) => <button type="button" key={text} onClick={run}>{text}</button>)}</div>}
    </span>
  );
}

/** The outline of a file. `from` and `to` in seconds, `gain` from 0 to 1 per second of the file. */
export function Wave({ wave, from, to, color = "#96999f", gain }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const draw = () => {
      const w = (canvas.width = Math.round(canvas.clientWidth * devicePixelRatio));
      const h = (canvas.height = Math.round(canvas.clientHeight * devicePixelRatio));
      const c = canvas.getContext("2d");
      c.clearRect(0, 0, w, h);
      if (!wave?.length) return;
      for (const [part, alpha] of [[1, 0.55], [0.55, 1]]) {
        c.fillStyle = color;
        c.globalAlpha = alpha;
        c.beginPath();
        for (let x = 0; x < w; x += 1) {
          const a = Math.floor((from + ((to - from) * x) / w) * 50);
          const b = Math.max(a + 1, Math.floor((from + ((to - from) * (x + 1)) / w) * 50));
          let v = 0;
          for (let i = Math.max(0, a); i < Math.min(wave.length, b); i += 1) v = Math.max(v, wave[i]);
          if ((to - from) * 50 < w) { const p = (from + ((to - from) * x) / w) * 50 - a; v = v * (1 - p) + (wave[a + 1] || 0) * p; } // closer than the drawing itself: no steps
          const size = Math.max(1, (v / 256) * h * 0.92 * part * (gain ? gain(a / 50) : 1));
          c.rect(x, (h - size) / 2, 1, size);
        }
        c.fill();
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  });
  return <canvas ref={ref} className="wave" />;
}
