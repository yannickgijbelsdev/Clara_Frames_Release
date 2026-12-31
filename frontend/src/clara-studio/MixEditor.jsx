import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Circle, Headphones, Square, ZoomIn, ZoomOut } from "lucide-react";
import { act, connection, say, upload, useStudio } from "./connection";
import { Btn, Wave, kindName } from "./parts";

const BEFORE = 22; // seconds of the first item in view, before its end
const VIEW = 40;
const NEAREST = 3; // seconds in view when somebody is as close as possible
const NORMAL = { from: 0, span: VIEW }; // what is in view, in seconds; the first item ends at BEFORE
const BEND = 2; // seconds beside a point where the line is still straight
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

/** What somebody changes, and saves itself: at once, or a moment after the last key. Also when the panel closes or shows another mix. */
function useKept(saved, send) {
  const [own, setOwn] = useState(null); // until Clara Studio has it
  const todo = useRef(null); // {value} that is not sent yet
  const timer = useRef(null);
  const sender = useRef(send);
  sender.current = send;
  const text = JSON.stringify(saved);
  const now = useRef(text);
  now.current = text;
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const what = todo.current;
    todo.current = null;
    if (!what) return;
    if (JSON.stringify(what.value) === now.current) { setOwn(null); return; }
    sender.current(what.value).then((done) => { if (done === undefined && !todo.current) setOwn(null); });
  }, []);
  useEffect(() => { if (!todo.current) setOwn(null); }, [text]);
  useEffect(() => { window.addEventListener("pagehide", flush); return () => { window.removeEventListener("pagehide", flush); flush(); }; }, [flush]);
  /** when: "now", "soon", or "" while it is dragged. */
  const set = (value, when) => { clearTimeout(timer.current); todo.current = { value }; setOwn({ value }); if (when === "now") flush(); else if (when) timer.current = setTimeout(flush, 400); };
  return [own ? own.value : saved, set, flush];
}

/** The volume at a moment, with straight lines between the points. */
const levelAt = (points, t) => {
  if (!points.length) return 1;
  const n = points.findIndex(([p]) => p > t);
  if (n === 0) return points[0][1];
  if (n < 0) return points[points.length - 1][1];
  const [[t0, v0], [t1, v1]] = [points[n - 1], points[n]];
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
};
const TOP = 18, LOW = 96; // where the line is in the picture, in percent
const height = (v) => LOW - v * (LOW - TOP);

/** The volume line of one item, over its waveform. Drag it anywhere to bend it, double-click a point to take it away.
 * `zero`: where the item starts in the view, in seconds. */
function Line({ item, zero, from, to, bend, busy, view }) {
  const [points, set, flush] = bend;
  const box = useRef(null);
  const hold = useRef(null); // {base, n, moved}
  const long = item.seconds;
  const spot = (e) => { const r = box.current.getBoundingClientRect(); return [view.from + ((e.clientX - r.left) / r.width) * view.span - zero, clamp((LOW - ((e.clientY - r.top) / r.height) * 100) / (LOW - TOP), 0, 1)]; };
  // Around a point that gets another volume the line stays as it was, a little further on.
  const moved = (base, n, t, v) => {
    const [was, level] = base[n];
    const at = clamp(t, n ? base[n - 1][0] + 0.05 : 0, n < base.length - 1 ? base[n + 1][0] - 0.05 : long);
    const next = base.map((p, k) => (k === n ? [at, v] : p));
    if (Math.abs(v - level) > 0.02) {
      if (n === base.length - 1 && at + BEND < long - 0.2) next.push([Math.max(at, was) + BEND, level]);
      if (n === 0 && at > BEND + 0.2) next.unshift([Math.min(at, was) - BEND, level]);
    }
    return next.map(([p, w]) => [Math.round(clamp(p, 0, long) * 1000) / 1000, Math.round(w * 1000) / 1000]);
  };
  const press = (e, n) => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation();
    let base = points;
    if (n === undefined) {
      const t = clamp(spot(e)[0], 0, long);
      n = points.filter(([p]) => p < t).length;
      base = [...points.slice(0, n), [t, levelAt(points, t)], ...points.slice(n)];
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    busy.current = true;
    hold.current = { base, n, moved: false, x: e.clientX, y: e.clientY };
  };
  const drag = {
    onPointerMove: (e) => {
      const h = hold.current;
      if (!h || (!h.moved && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 4)) return;
      h.moved = true;
      const [t, v] = spot(e);
      set(moved(h.base, h.n, t, v > 0.96 ? 1 : v), "");
    },
    onPointerUp: () => { const h = hold.current; hold.current = null; busy.current = false; if (h?.moved) flush(); },
    onPointerCancel: () => { hold.current = null; busy.current = false; flush(); },
  };
  const keys = (e, n) => {
    const [t, v] = points[n];
    const to2 = { ArrowLeft: [t - 0.1, v], ArrowRight: [t + 0.1, v], ArrowUp: [t, Math.min(1, v + 0.05)], ArrowDown: [t, Math.max(0, v - 0.05)] }[e.key];
    if (to2) { e.preventDefault(); set(moved(points, n, ...to2), "soon"); }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); set(points.filter((_, k) => k !== n), "now"); }
  };
  const marks = [from, ...points.map(([t]) => t + zero).filter((p) => p > from && p < to), to];
  const path = marks.map((p) => `${((p - view.from) / view.span) * 1000},${height(levelAt(points, p - zero))}`).join(" ");
  return (
    <div className="bend" ref={box} {...drag}>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points={path} /><polyline className="grab" points={path} onPointerDown={(e) => press(e)}><title>Drag the line to change the volume. Double-click a point to remove it</title></polyline></svg>
      {points.map(([t, v], n) => t + zero >= from && t + zero <= to && (
        <button type="button" key={n} className="dot" role="slider" aria-label={`Volume of ${item.title}, point ${n + 1}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} style={{ left: `${((t + zero - view.from) / view.span) * 100}%`, top: `${height(v)}%` }}
          onPointerDown={(e) => { e.currentTarget.focus(); press(e, n); }} onDoubleClick={() => set(points.filter((_, k) => k !== n), "now")} onKeyDown={(e) => keys(e, n)} />))}
    </div>
  );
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
  const [view, setView] = useState(NORMAL); // also for the next mix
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
      <div className="H">{tabs()}</div>
      {!pair ? <p className="hint">Put two items in the playlist to mix them.</p> :
        <Mix key={`${pair[0].id} ${pair[1].id}`} a={pair[0]} b={pair[1]} busy={busy} view={view} setView={setView} nav={<div className="mixn"><Btn round aria-label="Previous mix" title="Previous mix" disabled={!at} onClick={() => go(at - 1)}><ChevronLeft size={18} /></Btn>
        <span className="dim el">{at ? `${at + 1} of ${pairs.length}` : "Next mix"}</span>
        <Btn round aria-label="Following mix" title="Following mix" disabled={at + 1 >= pairs.length} onClick={() => go(at + 1)}><ChevronRight size={18} /></Btn></div>} />}
    </aside>
  );
}

/** Closer and further away: the wheel or the buttons. Move what is in view with the bar, with shift and the wheel, or by dragging beside the line. */
function useZoom(low, high, middle, view, setView, busy) {
  const fit = ({ from, span }) => { const s = clamp(span, NEAREST, high - low); return { span: s, from: clamp(from, low, high - s) }; };
  const now = useRef(null);
  now.current = { shown: fit(view), change: (next) => setView(fit(next)) };
  const zoom = (by, place) => {
    const { shown, change } = now.current;
    const mix = (middle - shown.from) / shown.span;
    const spot = place ?? (mix > 0 && mix < 1 ? mix : 0.5); // the buttons keep the mix where it is
    const span = clamp(shown.span * by, NEAREST, high - low);
    change({ span, from: shown.from + spot * (shown.span - span) });
  };
  const wheel = useRef(null);
  wheel.current = (e, box) => {
    if (e.altKey) return;
    e.preventDefault();
    if (busy.current) return;
    const { shown, change } = now.current;
    const unit = e.deltaMode === 1 ? 30 : 1;
    const side = e.shiftKey ? e.deltaX || e.deltaY : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
    if (side) { change({ ...shown, from: shown.from + ((side * unit) / box.clientWidth) * shown.span }); return; }
    const r = box.getBoundingClientRect();
    zoom(Math.exp(clamp(e.deltaY * unit, -120, 120) * (e.ctrlKey ? 0.01 : 0.002)), clamp((e.clientX - r.left) / r.width, 0, 1));
  };
  const box = useRef(null);
  useEffect(() => {
    const el = box.current;
    const go = (e) => wheel.current(e, el);
    el.addEventListener("wheel", go, { passive: false }); // else the page scrolls or zooms too
    return () => el.removeEventListener("wheel", go);
  }, []);
  const hold = useRef(null);
  /** `per`: how much of the whole one pixel is, in seconds. */
  const mover = (per) => ({
    onPointerDown: (e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); busy.current = true; hold.current = { x: e.clientX, from: now.current.shown.from }; },
    onPointerMove: (e) => { if (hold.current) now.current.change({ ...now.current.shown, from: hold.current.from + (e.clientX - hold.current.x) * per(e.currentTarget) }); },
    onPointerUp: () => { hold.current = null; busy.current = false; },
    onPointerCancel: () => { hold.current = null; busy.current = false; },
  });
  return { view: now.current.shown, change: now.current.change, zoom, box, mover, all: high - low };
}

function Mix({ a, b, busy, view: wanted, setView, nav }) {
  const waveA = useWave(a);
  const waveB = useWave(b);
  const planned = a.linked && b.sure ? clamp(a.end - b.at, 0, 60) : 0;
  const [mix, setMix, saveMix] = useKept(b.mix, (value) => act("set_mix", { id: b.id, ...value }));
  const bendA = useKept(a.bend || [], (points) => act("set_bend", { id: a.id, points }));
  const bendB = useKept(b.bend || [], (points) => act("set_bend", { id: b.id, points }));
  const overlap = mix ? mix.overlap : Math.round(planned * 10) / 10;
  const area = useRef(null);
  const hold = useRef(null);
  useEffect(() => () => { busy.current = false; }, [busy]);
  const limit = Math.min(BEFORE - 2, a.seconds, b.seconds);
  const start = BEFORE - overlap;
  const zeroA = BEFORE - a.seconds;
  const low = Math.min(0, zeroA), high = Math.max(VIEW, start + b.seconds);
  const { view, change, zoom, box, mover, all } = useZoom(low, high, start, wanted, setView, busy);
  const end = view.from + view.span;
  const fine = view.span < 12 ? 100 : 10; // steps in a second
  const x = (s) => `${((s - view.from) / view.span) * 100}%`;
  const drag = {
    onPointerDown: (e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); busy.current = true; hold.current = { x: e.clientX, overlap }; },
    onPointerMove: (e) => { if (!hold.current || (e.clientX === hold.current.x && !hold.current.moved)) return; hold.current.moved = true; const by = ((e.clientX - hold.current.x) / area.current.clientWidth) * view.span; setMix({ overlap: Math.round(clamp(hold.current.overlap - by, 0, limit) * fine) / fine }, ""); },
    onPointerUp: () => { hold.current = null; busy.current = false; saveMix(); },
    onPointerCancel: () => { hold.current = null; busy.current = false; saveMix(); },
  };
  const step = (e) => {
    const by = { ArrowLeft: 1 / fine, ArrowRight: -1 / fine }[e.key];
    if (!by) return;
    e.preventDefault();
    setMix({ overlap: Math.round(clamp(overlap + by, 0, limit) * fine) / fine }, "soon");
  };
  const beginA = Math.max(view.from, zeroA), endA = Math.min(end, BEFORE); // what is in view of the first item
  const beginB = Math.max(view.from, start), endB = Math.min(end, start + b.seconds);
  const wide = (s) => `${(s / view.span) * 100}%`;
  const fitted = { span: Math.min(VIEW, all), from: 0 };
  const old = a.bend === undefined; // a program from before the lines
  const Name = ({ item }) => <div className="who"><span className="B">{item.letter}</span><b className="pt el">{item.title}</b><span className="dim el">{item.artist || kindName[item.kind]}</span></div>;
  const reset = () => { if (mix) setMix(null, "now"); if (bendA[0].length) bendA[1]([], "now"); if (bendB[0].length) bendB[1]([], "now"); };
  return (
    <>
      <div className="tracks" ref={box}>
        <div className="trk">{Name({ item: a })}<div className="well pans" ref={area} {...mover((el) => -view.span / el.clientWidth)}>
          {endA > beginA && <div className="clip" style={{ left: x(beginA), width: wide(endA - beginA) }}><Wave wave={waveA} from={a.cue_out - (BEFORE - beginA)} to={a.cue_out - (BEFORE - endA)} gain={(s) => levelAt(bendA[0], s - a.cue_in)} /></div>}
          <i className="nd" style={{ left: x(start) }} />{!old && endA > beginA && <Line item={a} zero={zeroA} from={beginA} to={endA} bend={bendA} busy={busy} view={view} />}</div></div>
        <div className="trk">{Name({ item: b })}<div className="well">
          {endB > beginB && <div className="clip move" style={{ left: x(beginB), width: wide(endB - beginB) }} role="slider" tabIndex={0} aria-label="Overlap in seconds" aria-valuenow={overlap} aria-valuemin={0} aria-valuemax={limit} onKeyDown={step} {...drag}><Wave wave={waveB} from={b.cue_in + beginB - start} to={b.cue_in + endB - start} gain={(s) => levelAt(bendB[0], s - b.cue_in)} /></div>}
          <i className="nd" style={{ left: x(start) }} />{!old && endB > beginB && <Line item={b} zero={start} from={beginB} to={endB} bend={bendB} busy={busy} view={view} />}</div></div>
        <div className="zoom"><Btn round aria-label="Zoom out" title="Zoom out" disabled={view.span >= all - 0.01} onClick={() => zoom(1.6)}><ZoomOut size={17} /></Btn>
          <div className="pan" title="Drag to move"><i role="slider" tabIndex={0} aria-label="What is in view" aria-valuemin={0} aria-valuemax={Math.round(all)} aria-valuenow={Math.round(view.from - low)} style={{ left: `${((view.from - low) / all) * 100}%`, width: `${(view.span / all) * 100}%` }}
            {...mover((el) => all / el.parentElement.clientWidth)} onKeyDown={(e) => { const by = { ArrowLeft: -0.1, ArrowRight: 0.1 }[e.key]; if (by) { e.preventDefault(); change({ ...view, from: view.from + by * view.span }); } }} /></div>
          <Btn round aria-label="Zoom in" title="Zoom in. The mouse wheel does it too" disabled={view.span <= NEAREST + 0.01} onClick={() => zoom(1 / 1.6)}><ZoomIn size={17} /></Btn>
          <Btn className="fit" disabled={view.from === fitted.from && view.span === fitted.span} title="The end of the first item and the start of the second" onClick={() => setView(NORMAL)}>Reset zoom</Btn></div>
      </div>
      {!a.linked && <p className="hint">{a.title} is not linked, so {b.title} waits for start. Click the arrow in the playlist to link them.</p>}
      <div className="foot">
        <Btn onClick={() => { saveMix(); bendA[2](); bendB[2](); act("preview_mix", { id: b.id }); }}><Headphones size={17} />Play mix</Btn>
        <span className="set"><span className="dim">Overlap</span><b className="n">{overlap.toFixed(Number.isInteger(Math.round(overlap * 1000) / 100) ? 1 : 2)} s</b></span>
        {(mix || bendA[0].length > 0 || bendB[0].length > 0) && <Btn title="The mix that Clara Studio chooses, and straight lines" onClick={reset}>Reset</Btn>}
        <span className="r" />{nav}<Recorder key={b.id} before={b.id} onDone={() => {}} /></div>
    </>
  );
}
