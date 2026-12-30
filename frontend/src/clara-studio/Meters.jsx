import { BLUE, RED, useBallistics } from "@/components/VUMeter";
import { BANDS } from "@/lib/processing";
import { useMeters } from "./connection";

// The same meters as the sound processing of a video broadcast.
const part = (db) => Math.min(1, Math.max(0, (db + 60) / 60));
const less = (db = 0) => (db < 0.05 ? "0" : `-${db.toFixed(1)}`);
const signed = (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;

function Change({ value, middle, color = BLUE }) {
  const size = useBallistics(Math.abs(value)) * (middle ? 50 : 100);
  const place = !middle ? { top: 0 } : value < 0 ? { top: "50%" } : { bottom: "50%" };
  return <div className="mt"><i style={{ ...place, height: `${size}%`, background: color }} />{middle && <u />}</div>;
}
const PEAK = 85; // percent of the bar where red begins
function Side({ db }) {
  const size = useBallistics(part(db)) * 100;
  return <div><div className="mt"><i style={{ bottom: 0, height: `${Math.min(size, PEAK)}%`, background: BLUE }} />{size > PEAK && <i style={{ bottom: `${PEAK}%`, height: `${size - PEAK}%`, background: RED }} />}</div></div>;
}
const Sound = ({ db = [-90, -90] }) => <div className="pairb same"><Side db={db[0]} /><Side db={db[1]} /></div>;
const Band = ({ m, i }) => <div className="pairb"><div><Change value={(m.bands?.[i] || 0) / 18} /></div><div><Change color={RED} value={(m.band_limits?.[i] || 0) / 12} /></div></div>;
const loudness = (m) => (m.lufs > -70 ? m.lufs.toFixed(1) : "–");

/** How wide the sound really is, growing from the middle. Red: more difference between left and right than they share, which a mono radio loses. */
function Width({ value = 0 }) {
  const size = Math.min(100, useBallistics(Math.min(1, value / 150)) * 100);
  const safe = 100 / 1.5;
  return <div className="mt wide-m" data-testid="width-meter" title="Red: a radio in mono loses part of this sound"><i style={{ left: `${50 - size / 2}%`, width: `${size}%`, background: size > safe ? RED : BLUE }} /><i style={{ left: `${50 - Math.min(size, safe) / 2}%`, width: `${Math.min(size, safe)}%`, background: BLUE }} /><u /></div>;
}
const widthText = (v = 0) => (v < 1 ? "Mono" : `${Math.round(v)}%`);

/** One quiet line under an output. */
export function SmallMeters({ id }) {
  const m = useMeters(id) || {};
  return (
    <div className="mini" data-testid="small-meters">
      <span className="mi"><span className="tall"><Sound db={m.in} /></span><span className="dim">In</span></span>
      {BANDS.map(([name], i) => <span key={name} className="mi"><span className="tall"><Band m={m} i={i} /></span><span className="dim">{name}</span></span>)}
      <span className="mi"><span className="tall"><Sound db={m.out} /></span><span className="dim">Out</span></span>
      <span className="mi wm"><Width value={m.wide} /><span className="dim n">Width {widthText(m.wide)}</span></span>
      <span className="lu n"><b>{loudness(m)}</b> <span className="dim">LUFS</span></span>
    </div>
  );
}

function Display({ title, value, wide, children }) {
  return <div className="ds"><span className="dim">{title}</span><div className={wide ? "dw" : ""}>{children}</div><b className="n">{value}</b></div>;
}

export function LargeMeters({ id, on }) {
  const live = useMeters(id);
  const m = on ? live || {} : {};
  const shown = (v) => (on && live ? v : "–");
  const top = (db) => shown(db ? `${Math.round(Math.max(...db))} dB` : "–");
  return (
    <div className="meters" data-testid="large-meters">
      <section><h3>Coming in</h3><div><Display title="Sound" value={top(m.in)}><Sound db={m.in} /></Display><Display title="Level" value={shown(signed(m.level || 0))}><Change middle value={(m.level || 0) / 20} /></Display></div></section>
      <section><h3><i style={{ background: BLUE }} />Compression<i style={{ background: RED }} />Limiter</h3><div>{BANDS.map(([name], i) => <Display key={name} wide title={name} value={<>{shown(less(m.bands?.[i]))}<span className="faint"> | </span>{shown(less(m.band_limits?.[i]))}</>}><Band m={m} i={i} /></Display>)}</div></section>
      <section><h3>Going out</h3><div><Display title="Limiter" value={shown(less(m.limit))}><Change value={(m.limit || 0) / 12} /></Display><Display title="Sound" value={top(m.out)}><Sound db={m.out} /></Display></div></section>
      <section className="loud"><h3>Loudness</h3><b className="n">{shown(loudness(m))}</b><span className="dim">LUFS</span><h3 className="sw-h">Stereo width</h3><Width value={m.wide} /><b className="n small">{shown(widthText(m.wide))}</b></section>
    </div>
  );
}
