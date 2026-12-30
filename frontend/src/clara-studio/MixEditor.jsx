import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Circle, Headphones, Square } from "lucide-react";
import { act, connection, say, upload, useAnswer, useStudio } from "./connection";
import { Btn, Head, Picker, Wave, kindName } from "./parts";

const BEFORE = 22; // seconds of the first item in view, before its end
const VIEW = 40;
const DUCK = -14;
const DUCK_TIME = 0.6;
const FADES = [["smooth", "Smooth"], ["line", "Even"], ["late", "Late"], ["early", "Early"]];
const SHAPES = { line: (x) => 1 - x, late: (x) => Math.cos((x * Math.PI) / 2), early: (x) => (1 - x) ** 2, smooth: (x) => (1 + Math.cos(x * Math.PI)) / 2 };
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
    : <Btn disabled={state === "busy"} onClick={start}><Circle size={13} fill="#e5453a" color="#e5453a" />{state === "busy" ? "Saving" : "Record voice"}</Btn>;
}

export default function MixEditor({ id }) {
  const { items } = useStudio();
  const pairs = items.map((item, n) => [items[n - 1], item]).filter(([a, b]) => a && b.state === "waiting" && a.media && b.media && a.kind !== "emergency");
  const [chosen, setChosen] = useState(id || null);
  const at = Math.max(0, pairs.findIndex(([, b]) => b.id === chosen));
  const pair = pairs[at];
  if (!pair) return <div className="page"><Head title="Mix editor" /><p className="hint">Put two items in the playlist to mix them.</p></div>;
  return <Mix key={pair[1].id} a={pair[0]} b={pair[1]} previous={pairs[at - 1]?.[1].id} next={pairs[at + 1]?.[1].id} go={setChosen} />;
}

function Mix({ a, b, previous, next, go }) {
  const [waveA] = useAnswer("wave", { media: a.media }, [a.media]);
  const [waveB] = useAnswer("wave", { media: b.media }, [b.media]);
  const planned = a.linked && b.sure ? clamp(a.end - b.at, 0, 60) : 0;
  const saved = b.mix || { overlap: Math.round(planned * 10) / 10, duck: DUCK, fade: "smooth" };
  const [mix, setMix] = useState(saved);
  const area = useRef(null);
  const hold = useRef(null);
  const limit = Math.min(BEFORE - 2, a.seconds, b.seconds);
  const changed = JSON.stringify(mix) !== JSON.stringify(saved);
  const start = BEFORE - mix.overlap;
  const voice = [a.kind, b.kind].includes("voice") && a.kind !== b.kind;
  const auto = !b.mix && !changed;
  const x = (s) => `${(s / VIEW) * 100}%`;
  const ramp = (t, from, to) => clamp((t - from) / Math.max(0.05, to - from), 0, 1);
  // The volume at second t of the view, as the plan of the engine makes it.
  const levelA = (t) => (t > BEFORE ? 0 : voice && b.kind === "voice" ? 1 - (1 - db(mix.duck)) * ramp(t, start - DUCK_TIME, start) : auto || voice || t < start ? 1 : SHAPES[mix.fade](ramp(t, start, BEFORE)));
  const levelB = (t) => (t < start ? 0 : voice && a.kind === "voice" ? db(mix.duck) + (1 - db(mix.duck)) * ramp(t, BEFORE - DUCK_TIME / 2, BEFORE + DUCK_TIME / 2) : 1);
  const line = (level, from, to) => Array.from({ length: 200 }, (_, i) => from + ((to - from) * i) / 199).map((t) => `${(t / VIEW) * 1000},${100 - level(t) * 78 - 4}`).join(" ");
  const drag = {
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); hold.current = { x: e.clientX, overlap: mix.overlap }; },
    onPointerMove: (e) => { if (!hold.current) return; const moved = ((e.clientX - hold.current.x) / area.current.clientWidth) * VIEW; setMix({ ...mix, overlap: Math.round(clamp(hold.current.overlap - moved, 0, limit) * 10) / 10 }); },
    onPointerUp: () => { hold.current = null; },
  };
  const save = async () => (await act("set_mix", { id: b.id, ...mix })) !== undefined;
  const listen = async () => { if (!changed || (await save())) act("preview_mix", { id: b.id }); };
  const step = (e) => { const by = { ArrowLeft: 0.1, ArrowRight: -0.1 }[e.key]; if (by) { e.preventDefault(); setMix({ ...mix, overlap: Math.round(clamp(mix.overlap + by, 0, limit) * 10) / 10 }); } };
  const endB = Math.min(VIEW, start + b.seconds);
  const beginA = Math.max(0, BEFORE - a.seconds);
  const Name = ({ item }) => <div className="who"><span className="B">{item.letter}</span><div className="el"><b className="pt el blk">{item.title}</b><div className="dim el">{item.artist || kindName[item.kind]}</div></div></div>;
  return (
    <div className="page">
      <Head title={`${a.title} to ${b.title}`}><Btn disabled={!previous} onClick={() => go(previous)}><ChevronLeft size={17} />Previous mix</Btn><Btn disabled={!next} onClick={() => go(next)}>Next mix<ChevronRight size={17} /></Btn></Head>
      <div className="tracks">
        <div className="trk">{Name({ item: a })}<div className="well" ref={area}>
          <div className="clip" style={{ left: x(beginA), width: x(BEFORE - beginA) }}><Wave wave={waveA} from={a.cue_out - (BEFORE - beginA)} to={a.cue_out} gain={(s) => levelA(BEFORE - (a.cue_out - s))} /></div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points={line(levelA, beginA, BEFORE)} /></svg></div></div>
        <div className="trk">{Name({ item: b })}<div className="well">
          <div className="clip move" style={{ left: x(start), width: x(endB - start) }} role="slider" tabIndex={0} aria-label="Overlap in seconds" aria-valuenow={mix.overlap} aria-valuemin={0} aria-valuemax={limit} onKeyDown={step} {...drag}><Wave wave={waveB} from={b.cue_in} to={b.cue_in + endB - start} gain={(s) => levelB(start + s - b.cue_in)} /></div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points={line(levelB, start, endB)} /></svg></div></div>
        <div className="needle"><i style={{ left: x(start) }} /></div>
      </div>
      <div className="foot"><Btn onClick={listen}><Headphones size={17} />Play mix</Btn><Recorder key={b.id} before={b.id} onDone={() => {}} /><span className="r" />
        <span className="set"><span className="dim">Overlap</span><b className="n">{mix.overlap.toFixed(1)} s</b></span>
        {voice ? <span className="set"><span className="dim">Music under voice</span><Picker label="Music under voice" value={mix.duck} options={[...new Set([-6, -10, -14, -18, -24, mix.duck])].sort((p, q) => q - p).map((v) => [v, `${v} dB`])} onChange={(v) => setMix({ ...mix, duck: Number(v) })} /></span>
          : <span className="set"><span className="dim">Fade</span><Picker label="Fade" value={mix.fade} options={FADES} onChange={(fade) => setMix({ ...mix, fade })} /></span>}
        {b.mix && <Btn onClick={async () => { await act("set_mix", { id: b.id }); setMix({ overlap: 0, duck: DUCK, fade: "smooth" }); go(b.id); }}>Automatic</Btn>}
        <Btn primary disabled={!changed} onClick={save}>Save</Btn></div>
      {!a.linked && <p className="hint">{a.title} is not linked, so {b.title} waits for start. Click the arrow in the playlist to link them.</p>}
    </div>
  );
}
