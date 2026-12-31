import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Minus, Pause, Play, Plus, Shuffle, SkipBack } from "lucide-react";
import PancarteView from "@/components/PancarteView";
import { OverlaySurface } from "@/components/SceneCanvas";
import { flowEntranceStyle } from "@/lib/elementRender";
import { flowAfter, hasPart, pickRound, stepsSeconds } from "@/lib/flow";
import { useEngine } from "@/lib/nowPlaying";
import { fmtCountdown, fmtLength } from "@/lib/schedule";

const PART_LABEL = { intro: "Intro", transition: "Transition", outro: "Outro" };
const NICE = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

/** The overlay `pan`, that takes the place of the one before it like on the real screen: the old one stays until the new one is there. */
function Turns({ flow, id, pan, sourceValues }) {
  const engine = useEngine();
  const [before, setBefore] = useState([]); // what is still on screen, the oldest first
  const last = useRef(null);
  const nodes = useRef({});
  const style = useRef(flow);
  style.current = flow;
  if (last.current?.id !== id) {
    const old = last.current;
    last.current = { id, pan, seen: false };
    // One that never got on screen can go.
    if (!id) { if (before.length) setBefore([]); } else if (old?.id && !before.some((x) => x.id === old.id)) setBefore((l) => (old.seen || !l.length ? [old] : l));
  }
  const under = id ? before.filter((x) => x.id !== id) : [], from = under[0]?.id;
  useLayoutEffect(() => {
    const me = last.current, node = nodes.current[id], old = nodes.current[from];
    if (!id || !node || me.seen) return undefined;
    const { animation = "" } = flowEntranceStyle(style.current);
    if (!old || !engine) { me.seen = true; node.style.animation = animation; return undefined; }
    node.style.opacity = 0;
    return undefined;
    // Only when another one comes on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, from]);
  // Not in the layout effect: the designs in it are only drawn after that.
  useEffect(() => {
    const me = last.current, node = nodes.current[id], old = nodes.current[from];
    if (!id || !node || !old || !engine || me.seen) return undefined;
    const { animation = "" } = flowEntranceStyle(style.current);
    let end;
    const stop = engine.whenReady(node, () => {
      me.seen = true;
      end = engine.takeOver(old, node, animation.split(" ")[0], style.current.entranceDuration || 0.6, () => { end = null; setBefore((l) => l.filter((x) => x.id !== from)); });
    });
    return () => { stop(); if (end) end(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, from]);
  return (
    <div className="absolute inset-0">
      {[...under, ...(id ? [{ id, pan }] : [])].map((x) => <div key={x.id} ref={(n) => { nodes.current[x.id] = n; }} style={{ position: "absolute", inset: 0 }}><PancarteView pancarte={x.pan} sourceValues={sourceValues} /></div>)}
    </div>
  );
}

/** What is on screen at step `i`; `late` = past the middle of a transition. */
function Stage({ flow, steps, i, late, again, picks, panById, sourceValues }) {
  const step = steps[i];
  const shown = step?.kind === "overlay" ? step : step?.kind === "transition" ? steps[late ? i + 1 : i - 1] : step?.kind === "intro" ? (late ? steps[i + 1] : again && steps[steps.length - 1].kind === "overlay" ? steps[steps.length - 1] : null) : step?.kind === "outro" ? (late ? null : steps[i - 1]) : null;
  const pan = shown && panById[picks[shown.index]];
  // An intro or outro that was just over fades away over what is behind it.
  const now = step && step.kind !== "overlay" ? { ...flow[step.kind], kind2: step.kind, key: `${step.kind}-${step.start}` } : null;
  const last = useRef(null);
  const leaving = !now && last.current && last.current.kind2 !== "transition" && flow.entrance && flow.entrance !== "none" ? last.current : null;
  const [, redraw] = useState(0);
  useEffect(() => { if (now) last.current = now; });
  const part = now || leaving;
  return (
    <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-zinc-900" data-testid="flow-preview">
      <Turns flow={flow} id={pan ? `${shown.index}-${shown.start}` : ""} pan={pan} sourceValues={sourceValues} />
      {part?.pancarteId && panById[part.pancarteId] && <div key={part.key} onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) { last.current = null; redraw((n) => n + 1); } }} style={{ position: "absolute", inset: 0, ...(leaving ? { animation: `clara-ex-fade ${flow.entranceDuration || 0.6}s ease-in-out both` } : flowEntranceStyle(flow)) }}><PancarteView pancarte={panById[part.pancarteId]} sourceValues={sourceValues} /></div>}
      {part?.url && <div key={part.key} onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) { last.current = null; redraw((n) => n + 1); } }} className="absolute inset-0" style={leaving ? { animation: `clara-ex-fade ${flow.entranceDuration || 0.6}s ease-in-out both` } : undefined}><OverlaySurface ov={part} /></div>}
      {!step && <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-400">{steps.length ? "Nothing on screen" : "Add an overlay to see it here"}</div>}
    </div>
  );
}

const Clip = memo(function Clip({ step, left, width, pan, sourceValues, on, moving, onDown, onSelect }) {
  const random = step.ids.length > 1;
  const name = random ? `Random, 1 of ${step.ids.length}` : pan?.name || "Deleted overlay";
  return (
    <div className={`absolute inset-y-0 ${moving ? "opacity-50 z-10" : ""}`} style={{ left, width }}>
      <div role="button" tabIndex={0} aria-pressed={on} title={`${name}, ${fmtLength(step.sec)}`} data-testid={`clip-${step.index}`}
        onPointerDown={(e) => onDown(e, "move", step)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(step); } }}
        className={`absolute inset-y-0 left-px right-px rounded-xl overflow-hidden border-2 cursor-grab touch-none select-none bg-brand-50 ${on ? "border-brand-500" : "border-transparent hover:border-brand-300"}`}>
        {width > 90 && <div className="absolute left-1.5 top-1.5 bottom-1.5 aspect-video rounded-md overflow-hidden bg-zinc-900 pointer-events-none">{pan && <PancarteView pancarte={pan} sourceValues={sourceValues} />}</div>}
        <div className={`absolute inset-y-0 right-3 flex flex-col justify-center pointer-events-none ${width > 90 ? "left-[96px]" : "left-2"} ${width > 90 && width < 150 ? "hidden" : ""}`}>
          <span className="text-xs font-medium text-zinc-900 truncate">{random && <Shuffle className="inline w-3 h-3 mr-1 -mt-0.5" />}{name}</span>
          <span className="text-[11px] text-zinc-500 tabular-nums truncate">{step.playout ? "until it ends" : fmtLength(step.sec)}</span>
        </div>
      </div>
      <div onPointerDown={(e) => onDown(e, "resize", step)} title="Drag to change how long it stays" data-testid={`clip-resize-${step.index}`}
        className="absolute inset-y-0 -right-1 w-3 cursor-ew-resize touch-none z-10 flex items-center justify-center">
        <span className="w-1 h-6 rounded-full bg-brand-500" />
      </div>
    </div>
  );
});

/**
 * One run of the flow to scale, with a preview that follows the playhead.
 * Drag the right edge of a clip for its length, drag the clip to move it.
 */
export default function StepTimeline({ flow, steps, panById, sourceValues, selection, onSelect, onDuration, onMove, onAddPart }) {
  const scroller = useRef(null);
  const head = useRef(null);
  const clock = useRef(null);
  const time = useRef(0);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState({ i: 0, late: false });
  const [drag, setDrag] = useState(null); // { mode, index, sec | to, scale }

  // A random place shows another pick every time the preview starts over.
  const [round, setRound] = useState(0);
  const [again, setAgain] = useState(false); // this round came right after another one
  const picks = useMemo(() => Object.fromEntries(pickRound(steps.filter((s) => s.kind === "overlay").map((s) => ({ pos: s.index, ids: s.ids })), `preview ${round}`, null, false).map((x) => [x.pos, x.id])), [steps, round]);
  const total = stepsSeconds(steps);
  const loop = flowAfter(flow) === "loop";
  const entrance = flow.entrance && flow.entrance !== "none" ? flow.entranceDuration || 0.6 : 0.15;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const fit = total > 0 && width > 0 ? (width * zoom - 24) / total : 1;
  // Frozen while dragging an edge, otherwise the ruler would slide away under the pointer.
  const scale = drag?.scale || fit;
  const inner = Math.max(width * zoom, total * scale + 24);

  const place = useCallback((t) => {
    time.current = t;
    if (head.current) head.current.style.transform = `translateX(${t * scale}px)`;
    if (clock.current) clock.current.textContent = `${fmtCountdown(t * 1000)} / ${fmtCountdown(total * 1000)}`;
    const i = steps.findIndex((s) => t < s.start + s.sec);
    // The overlay behind an intro is there, and the one behind an outro goes, as soon as it is covered.
    const cover = i >= 0 && (steps[i].kind === "intro" || steps[i].kind === "outro") ? Math.min(steps[i].sec / 2, entrance) : 0;
    const late = i >= 0 && t > steps[i].start + (cover || steps[i].sec / 2);
    setPos((p) => (p.i === i && p.late === late ? p : { i, late }));
  }, [scale, steps, total, entrance]);

  useEffect(() => { place(Math.min(time.current, Math.max(0, total - 0.01))); }, [place, total]);

  useEffect(() => {
    if (!playing || !total) return undefined;
    let raf, last = performance.now();
    const step = (now) => {
      let t = time.current + (now - last) / 1000;
      last = now;
      if (t >= total) {
        if (!loop) { place(total); setPlaying(false); return; }
        t %= total;
        setAgain(true);
        setRound((r) => r + 1);
      }
      place(t);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, place, total, loop]);

  const clips = useMemo(() => steps.filter((s) => s.kind === "overlay"), [steps]);
  const live = useRef({});
  live.current = { clips, scale, onSelect, onDuration, onMove };

  const select = useCallback((step) => live.current.onSelect({ type: "item", key: step.index }), []);
  const onDown = useCallback((e, mode, step) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const { clips: list, scale: px } = live.current;
    const x0 = e.clientX;
    let result = null;
    live.current.onSelect({ type: "item", key: step.index });
    const move = (ev) => {
      const dx = ev.clientX - x0;
      if (mode === "resize") {
        const raw = step.sec + dx / px;
        const grid = raw < 5 ? 0.5 : 1;
        result = Math.max(0.5, Math.round(raw / grid) * grid);
        setDrag({ mode, index: step.index, sec: result, scale: px });
      } else if (Math.abs(dx) > 6 || result !== null) {
        const mid = step.start + step.sec / 2 + dx / px;
        const others = list.filter((c) => c.index !== step.index);
        result = others.filter((c) => c.start + c.sec / 2 < mid).length;
        setDrag({ mode, index: step.index, to: result, dx, scale: px });
      }
    };
    const end = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDrag(null);
      if (result === null || ev.type === "pointercancel") return;
      if (mode === "resize") live.current.onDuration(step.index, result);
      else live.current.onMove(step.index, result);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, []);

  const scrub = (e) => {
    if (!total) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const to = (x) => place(Math.min(total - 0.01, Math.max(0, (x - rect.left) / scale)));
    const move = (ev) => to(ev.clientX);
    const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
    to(e.clientX);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const every = NICE.find((n) => n * scale >= 56) || 3600;
  const marks = [];
  for (let t = 0; t <= inner / scale && marks.length < 500; t += every) marks.push(t);

  // Where the clip lands: before the clip that now has this place.
  const others = drag?.mode === "move" ? clips.filter((c) => c.index !== drag.index) : [];
  const dropAt = drag?.mode === "move" && others.length ? (others[drag.to] ? others[drag.to].start : others[others.length - 1].start + others[others.length - 1].sec) : null;
  const missing = ["intro", "transition", "outro"].filter((p) => !hasPart(flow[p]));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,420px)_1fr] gap-5">
        <Stage again={again} flow={flow} steps={steps} i={pos.i} late={pos.late} picks={picks} panById={panById} sourceValues={sourceValues} />
        <div className="flex flex-col gap-3 min-w-0">
          <ol className="flex-1 min-h-0 max-h-[184px] overflow-y-auto panel-scroll text-[13px]" data-testid="step-list">
            {steps.map((s, i) => (
              <li key={`${s.kind}-${s.start}`}>
                <button type="button" onClick={() => { place(s.start); onSelect(s.kind === "overlay" ? { type: "item", key: s.index } : { type: "part", key: s.kind }); }}
                  className={`w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-left ${pos.i === i ? "bg-zinc-100" : "hover:bg-zinc-50"}`}>
                  <span className="w-10 shrink-0 text-zinc-500 tabular-nums">{fmtCountdown(s.start * 1000)}</span>
                  <span className="min-w-0 flex-1 truncate text-zinc-900">{PART_LABEL[s.kind] || (s.ids.length > 1 ? `Random, 1 of ${s.ids.length}` : panById[s.id]?.name || "Deleted overlay")}</span>
                  <span className="shrink-0 text-zinc-500 tabular-nums">{s.playout ? "until it ends" : fmtLength(s.sec)}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={!total} onClick={() => { if (!playing && time.current >= total - 0.02) { place(0); setAgain(false); setRound((r) => r + 1); } setPlaying((p) => !p); }} data-testid="preview-play"
              aria-label={playing ? "Pause preview" : "Play preview"} className="w-11 h-11 rounded-full bg-zinc-900 text-white flex items-center justify-center disabled:opacity-40">
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button type="button" onClick={() => { place(0); setAgain(false); setRound((r) => r + 1); }} aria-label="Back to start" className="w-9 h-9 rounded-full text-zinc-600 hover:bg-zinc-100 flex items-center justify-center"><SkipBack className="w-4 h-4" /></button>
            <span ref={clock} className="text-sm text-zinc-900 tabular-nums" data-testid="preview-time" />
            <span className="text-xs text-zinc-500">Preview, not on air</span>
            <span className="ml-auto flex items-center gap-1 text-xs text-zinc-500">
              <button type="button" aria-label="Zoom out" disabled={zoom === 1} onClick={() => setZoom((z) => Math.max(1, z / 2))} className="w-8 h-8 rounded-full hover:bg-zinc-100 flex items-center justify-center disabled:opacity-40"><Minus className="w-3.5 h-3.5" /></button>
              Zoom
              <button type="button" aria-label="Zoom in" disabled={zoom === 16} onClick={() => setZoom((z) => Math.min(16, z * 2))} className="w-8 h-8 rounded-full hover:bg-zinc-100 flex items-center justify-center disabled:opacity-40"><Plus className="w-3.5 h-3.5" /></button>
            </span>
          </div>
        </div>
      </div>

      <div ref={scroller} className="overflow-x-auto rounded-2xl bg-zinc-50" data-testid="step-timeline">
        <div className="relative pb-3" style={{ width: inner }}>
          <div onPointerDown={scrub} className="relative h-8 cursor-col-resize touch-none select-none border-b border-zinc-200">
            {marks.map((t) => (
              <span key={t} className="absolute bottom-0 h-2 w-px bg-zinc-300" style={{ left: t * scale }}>
                <span className="absolute bottom-2 left-1 text-[11px] text-zinc-500 tabular-nums">{t < 60 ? `${t}s` : fmtCountdown(t * 1000)}</span>
              </span>
            ))}
          </div>
          <div className="relative h-16 mt-3">
            {clips.map((s) => {
              const d = drag?.index === s.index ? drag : null;
              return (
                <Clip key={`${s.id}-${s.index}`} step={d?.mode === "resize" ? { ...s, sec: d.sec, playout: false } : s} pan={panById[s.id]} sourceValues={sourceValues}
                  left={s.start * scale + (d?.dx || 0)} width={(d?.mode === "resize" ? d.sec : s.sec) * scale} moving={d?.mode === "move"}
                  on={selection?.type === "item" && selection.key === s.index} onDown={onDown} onSelect={select} />
              );
            })}
            {dropAt !== null && <span className="absolute -inset-y-1 w-1 rounded-full bg-brand-500 z-20" style={{ left: dropAt * scale - 2 }} />}
          </div>
          {steps.some((s) => PART_LABEL[s.kind]) && (
            <div className="relative h-8 mt-2">
              {steps.filter((s) => PART_LABEL[s.kind]).map((s) => (
                <button key={`${s.kind}-${s.start}`} type="button" onClick={() => onSelect({ type: "part", key: s.kind })} title={`${PART_LABEL[s.kind]}, ${fmtLength(s.sec)}`} data-testid={`part-${s.kind}`}
                  className={`absolute inset-y-0 rounded-lg px-1.5 text-[11px] font-medium text-left truncate border-2 bg-amber-100 text-amber-700 ${selection?.type === "part" && selection.key === s.kind ? "border-amber-500" : "border-transparent"}`}
                  style={{ left: s.start * scale + 1, width: Math.max(6, s.sec * scale - 2) }}>
                  {s.sec * scale > 44 ? PART_LABEL[s.kind] : ""}
                </button>
              ))}
            </div>
          )}
          <span ref={head} className="absolute top-0 bottom-0 left-0 w-0.5 bg-rose-500 pointer-events-none z-20"><span className="absolute -left-[5px] top-0 w-3 h-3 rounded-full bg-rose-500" /></span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
        <span>Drag the edge of a clip to change its length, or drag the clip to move it.</span>
        {missing.length > 0 && steps.length > 0 && (
          <span className="ml-auto flex flex-wrap gap-1.5">
            {missing.map((p) => (
              <button key={p} type="button" onClick={() => onAddPart(p)} data-testid={`add-part-${p}`} className="h-8 px-3 rounded-full border border-dashed border-zinc-300 text-zinc-600 font-medium hover:bg-zinc-50">+ {PART_LABEL[p]}</button>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}
