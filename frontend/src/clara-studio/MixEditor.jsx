import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Circle, Headphones, Square } from "lucide-react";
import { act, connection, say, upload, useStudio } from "./connection";
import { Btn, Picker, Wave, kindName } from "./parts";

const BEFORE = 22; // seconds of the first item in view, before its end
const VIEW = 40;
const DUCK = -14;
const DUCK_TIME = 0.6;
const FADES = [["smooth", "Smooth"], ["line", "Even"], ["late", "Late"], ["early", "Early"]];
const SHAPES = { line: (x) => 1 - x, late: (x) => Math.cos((x * Math.PI) / 2), early: (x) => (1 - x) ** 2, smooth: (x) => (1 + Math.cos(x * Math.PI)) / 2 };
// The drawings that were asked before: of the same file they never change, so they are there at once.
const waves = new Map(); // "id seconds" -> the drawing, or a promise of it
const waveKey = (item) => `${connection.view.state?.edition} ${item.media} ${item.seconds}`;
function loadWave(item) {
  const key = waveKey(item);
  if (!waves.has(key)) {
    if (waves.size > 60) waves.delete(waves.keys().next().value);
    waves.set(key, connection.send("wave", { media: item.media }).then((w) => { if (w?.length) waves.set(key, w); else waves.delete(key); return w; }, () => { waves.delete(key); return null; }));
  }
  return waves.get(key);
}
function useWave(item) {
  const [wave, setWave] = useState(() => { const w = waves.get(waveKey(item)); return Array.isArray(w) ? w : null; });
  useEffect(() => {
    let gone = false, again;
    const ask = async () => { const w = await loadWave(item); if (gone) return; if (w?.length) setWave(w); else again = setTimeout(ask, 700); }; // a new file is still read
    ask();
    return () => { gone = true; clearTimeout(again); };
  }, [item.media, item.seconds]); // eslint-disable-line react-hooks/exhaustive-deps
  return wave;
}
const db = (v) => 10 ** (v / 20);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function Recorder({ before, onDone }) {
  const [state, setState] = useState("off"); // off, on, busy
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef(null);
  useEffect(() => { if (state !== "on") return undefined; const t0 = Date.now(); const t = setInterval(() => setSeconds((Date.now() - t0) / 1000), 200); return () => clearInterval(t); }, [state]);
  useEffect(() => () => { const r = recorder.current; if (r?.state === "recording") { r.onstop = null; r.stop(); } r?.stream.getTracks().forEach((t) => t.stop()); }, []);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const r = new MediaRecorder(stream);
      const parts = [];
      recorder.current = r;
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setState("busy");
        try {
          const d = new Date();
          const title = `Voice track ${d.getHours()}.${String(d.getMinutes()).padStart(2, "0")}`;
          const media = await upload(new File(parts, `${title}.webm`), { kind: "voice" });
          await connection.send("add", { media: [media], before });
          say(`${title} is in the playlist`);
          onDone();
        } catch (e) { say(e.message, true); }
        setState("off");
      };
      r.start(1000);
      setSeconds(0);
      setState("on");
    } catch (e) { say(e.name === "NotAllowedError" ? "Allow the microphone to record" : "No microphone was found", true); }
  };
  return state === "on" ? <Btn onClick={() => recorder.current.stop()}><Square size={13} fill="#e5453a" color="#e5453a" />Stop, {Math.floor(seconds)} s</Btn>
    : <Btn round={state !== "busy"} aria-label="Record a voice track" title="Record a voice track before the second item" disabled={state === "busy"} onClick={start}><Circle size={15} fill="#e5453a" color="#e5453a" />{state === "busy" && "Saving"}</Btn>;
}

/** The mixes of the playlist, beside it: the next one, and the one after it as soon as something else plays.
 * `ask`: {id} of an item somebody wants to mix with the one before it, or with the one after it when `first`. */
export default function MixEditor({ ask, tabs }) {
  const { items } = useStudio();
  const pairs = items.map((item, n) => [items[n - 1], item]).filter(([a, b]) => a && b.state === "waiting" && a.media && b.media && a.kind !== "emergency");
  const [chosen, setChosen] = useState(null);
  // The last item has nothing after it: then the mix with the one before it.
  useEffect(() => { if (ask) setChosen(((ask.first && pairs.find(([a]) => a.id === ask.id)) || pairs.find(([, b]) => b.id === ask.id))?.[1].id || null); }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = useRef(false); // somebody drags
  const plays = items.filter((i) => i.state === "playing").pop()?.id;
  const heard = useRef(plays);
  useEffect(() => {
    if (plays && plays !== heard.current && !busy.current) setChosen(null);
    heard.current = plays;
  }, [plays]);
  const at = Math.max(0, pairs.findIndex(([, b]) => b.id === chosen));
  const pair = pairs[at];
  useEffect(() => { pairs.slice(at, at + 2).forEach(([a, b]) => { loadWave(a); loadWave(b); }); }); // there before somebody looks
  const go = (n) => setChosen(n > 0 ? pairs[n][1].id : null);
  return (
    <aside className="pane lib mix" aria-label="Mix editor">
      <div className="H">{tabs(pair && <div className="mixn"><Btn round aria-label="Previous mix" title="Previous mix" disabled={!at} onClick={() => go(at - 1)}><ChevronLeft size={18} /></Btn>
        <span className="dim el">{at ? `${at + 1} of ${pairs.length}` : "Next mix"}</span>
        <Btn round aria-label="Following mix" title="Following mix" disabled={at + 1 >= pairs.length} onClick={() => go(at + 1)}><ChevronRight size={18} /></Btn></div>)}</div>
      {!pair ? <p className="hint">Put two items in the playlist to mix them.</p> :
        <Mix key={pair[1].id} a={pair[0]} b={pair[1]} busy={busy} />}
    </aside>
  );
}

function Mix({ a, b, busy }) {
  const waveA = useWave(a);
  const waveB = useWave(b);
  const planned = a.linked && b.sure ? clamp(a.end - b.at, 0, 60) : 0;
  const saved = b.mix || { overlap: Math.round(planned * 10) / 10, duck: DUCK, fade: "smooth" };
  const [own, setOwn] = useState(null); // while it changes, until Clara Studio has it
  const mix = own || saved;
  const area = useRef(null);
  const hold = useRef(null);
  const later = useRef(null);
  useEffect(() => { if (!hold.current && !later.current) setOwn(null); }, [JSON.stringify(b.mix)]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (now) => {
    clearTimeout(later.current);
    later.current = null;
    if (JSON.stringify(now) === JSON.stringify(b.mix)) setOwn(null);
    else if ((await act("set_mix", { id: b.id, ...now })) === undefined) setOwn(null);
  };
  const change = (now) => { setOwn(now); save(now); };
  useEffect(() => () => { busy.current = false; clearTimeout(later.current); }, [busy]);
  const limit = Math.min(BEFORE - 2, a.seconds, b.seconds);
  const start = BEFORE - mix.overlap;
  const voice = [a.kind, b.kind].includes("voice") && a.kind !== b.kind;
  const auto = !b.mix && !own;
  const x = (s) => `${(s / VIEW) * 100}%`;
  const ramp = (t, from, to) => clamp((t - from) / Math.max(0.05, to - from), 0, 1);
  // The volume at second t of the view, as the plan of the engine makes it.
  const levelA = (t) => (t > BEFORE ? 0 : voice && b.kind === "voice" ? 1 - (1 - db(mix.duck)) * ramp(t, start - DUCK_TIME, start) : auto || voice || t < start ? 1 : SHAPES[mix.fade](ramp(t, start, BEFORE)));
  const levelB = (t) => (t < start ? 0 : voice && a.kind === "voice" ? db(mix.duck) + (1 - db(mix.duck)) * ramp(t, BEFORE - DUCK_TIME / 2, BEFORE + DUCK_TIME / 2) : 1);
  const line = (level, from, to) => Array.from({ length: 200 }, (_, i) => from + ((to - from) * i) / 199).map((t) => `${(t / VIEW) * 1000},${100 - level(t) * 78 - 4}`).join(" ");
  const drag = {
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); busy.current = true; hold.current = { x: e.clientX, overlap: mix.overlap }; },
    onPointerMove: (e) => { if (!hold.current) return; const moved = ((e.clientX - hold.current.x) / area.current.clientWidth) * VIEW; setOwn({ ...mix, overlap: Math.round(clamp(hold.current.overlap - moved, 0, limit) * 10) / 10 }); },
    onPointerUp: () => { const moved = hold.current && own; hold.current = null; busy.current = false; if (moved) save(own); },
    onPointerCancel: () => { hold.current = null; busy.current = false; setOwn(null); },
  };
  const step = (e) => {
    const by = { ArrowLeft: 0.1, ArrowRight: -0.1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const now = { ...mix, overlap: Math.round(clamp(mix.overlap + by, 0, limit) * 10) / 10 };
    setOwn(now);
    clearTimeout(later.current);
    later.current = setTimeout(() => save(now), 400);
  };
  const endB = Math.min(VIEW, start + b.seconds);
  const beginA = Math.max(0, BEFORE - a.seconds);
  const Name = ({ item }) => <div className="who"><span className="B">{item.letter}</span><b className="pt el">{item.title}</b><span className="dim el">{item.artist || kindName[item.kind]}</span></div>;
  return (
    <>
      <div className="tracks">
        <div className="trk">{Name({ item: a })}<div className="well" ref={area}>
          <div className="clip" style={{ left: x(beginA), width: x(BEFORE - beginA) }}><Wave wave={waveA} from={a.cue_out - (BEFORE - beginA)} to={a.cue_out} gain={(s) => levelA(BEFORE - (a.cue_out - s))} /></div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points={line(levelA, beginA, BEFORE)} /></svg><i className="nd" style={{ left: x(start) }} /></div></div>
        <div className="trk">{Name({ item: b })}<div className="well">
          <div className="clip move" style={{ left: x(start), width: x(endB - start) }} role="slider" tabIndex={0} aria-label="Overlap in seconds" aria-valuenow={mix.overlap} aria-valuemin={0} aria-valuemax={limit} onKeyDown={step} {...drag}><Wave wave={waveB} from={b.cue_in} to={b.cue_in + endB - start} gain={(s) => levelB(start + s - b.cue_in)} /></div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points={line(levelB, start, endB)} /></svg><i className="nd" style={{ left: x(start) }} /></div></div>
      </div>
      {!a.linked && <p className="hint">{a.title} is not linked, so {b.title} waits for start. Click the arrow in the playlist to link them.</p>}
      <div className="foot">
        <Btn onClick={() => act("preview_mix", { id: b.id })}><Headphones size={17} />Play mix</Btn>
        <span className="set"><span className="dim">Overlap</span><b className="n">{mix.overlap.toFixed(1)} s</b></span>
        {voice ? <span className="set"><span className="dim">Music under voice</span><Picker label="Music under voice" value={mix.duck} options={[...new Set([-6, -10, -14, -18, -24, mix.duck])].sort((p, q) => q - p).map((v) => [v, `${v} dB`])} onChange={(v) => change({ ...mix, duck: Number(v) })} /></span>
          : <span className="set"><span className="dim">Fade</span><Picker label="Fade" value={mix.fade} options={FADES} onChange={(fade) => change({ ...mix, fade })} /></span>}
        {b.mix && <Btn onClick={() => { setOwn(null); act("set_mix", { id: b.id }); }}>Automatic</Btn>}
        <span className="r" /><Recorder key={b.id} before={b.id} onDone={() => {}} /></div>
    </>
  );
}
