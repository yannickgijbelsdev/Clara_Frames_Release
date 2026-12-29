import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import UndoRedo from "@/components/UndoRedo";
import FlowDiagram from "@/components/flow/FlowDiagram";
import Inspector from "@/components/flow/Inspector";
import OverlayPicker from "@/components/flow/OverlayPicker";
import RunTrack, { ClockRuler } from "@/components/flow/RunTrack";
import StepTimeline from "@/components/flow/StepTimeline";
import { newTrigger } from "@/components/flow/kinds";
import { useFlowControls } from "@/components/flow/useFlowControls";
import { WHOLE_SHOW, flowAfter, flowSeconds, flowSteps, flowTriggers, flowWindows, itemSeconds, nextOnMs, plannedRuns, waitsFor } from "@/lib/flow";
import { TURNS } from "@/lib/nowNext";
import { fmtClock, fmtCountdown } from "@/lib/schedule";
import { SaveState, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";
import { useFlowData, useNow } from "@/lib/useFlowData";

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const CONTROL = ["paused", "manual_trigger", "manual_stop"];

// A half-typed time is left out until it is complete.
const cleanTrigger = (t) => ({
  ...t,
  ...(t.times && { times: t.times.filter((x) => CLOCK.test(x)) }),
  start: CLOCK.test(t.start || "") ? t.start : undefined,
  end: CLOCK.test(t.end || "") ? t.end : undefined,
});

const payload = (f) => ({
  name: f.name, interval: f.interval, entrance: f.entrance, entranceDuration: f.entranceDuration,
  triggers: f.triggers.map(cleanTrigger), after: f.after, retrigger: f.retrigger || "ignore", during: f.during || null, repeatEvery: f.repeatEvery ?? 5,
  pancarte_ids: f.pancarte_ids, pools: f.pools, durations: f.durations, playouts: f.playouts,
  shuffle: !!f.shuffle, rounds: f.rounds || 1, overTalk: !!f.overTalk, button: !!f.button,
  showCountdown: !!f.showCountdown, countdownLabel: f.countdownLabel || "",
  intro: f.intro || null, transition: f.transition || null, outro: f.outro || null,
  // Kept as they were for flows that were made before triggers existed.
  repeat: f.repeat, loop: f.loop, scheduleMode: f.scheduleMode, scheduleTimes: f.scheduleTimes, scheduleEveryMin: f.scheduleEveryMin,
});

const prepare = (f) => {
  const ids = f.pancarte_ids || [];
  return {
    ...f, triggers: flowTriggers(f), after: flowAfter(f), pancarte_ids: ids,
    pools: ids.map((_, i) => f.pools?.[i] || []), durations: ids.map((_, i) => itemSeconds(f, i)), playouts: ids.map((_, i) => !!f.playouts?.[i]),
  };
};

/** The next 24 hours of this one flow. */
function DayStrip({ flow, scenes, flows, ctx, seconds, values }) {
  const now = useNow();
  const minute = Math.floor(now / 6e4);
  const from = minute * 6e4 - 36e5, to = from + 25 * 36e5;
  // Flows that can start this one: those in the first scene that has it, or all.
  const runs = useMemo(() => {
    const scene = scenes.find((s) => (s.flows || []).some((p) => p.flow_id === flow.id));
    const near = flows.filter((f) => f.id !== flow.id && (!scene || scene.flows.some((p) => p.flow_id === f.id && p.enabled !== false)));
    const all = [flow, ...near];
    return plannedRuns(all, Object.fromEntries(all.map((f) => [f.id, flowSeconds(f)])), from, to, Object.fromEntries(all.map((f) => [f.id, flowWindows(f, values)])))[flow.id] || [];
  }, [flow, flows, scenes, from, to, values]);
  const next = nextOnMs(flow, now, flowWindows(flow, values));
  const waits = waitsFor(flow, ctx);
  return (
    <div className="clara-card p-5" data-testid="flow-day">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-2">
        <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">Next 24 hours</h2>
        <span className="text-sm text-zinc-500" data-testid="flow-next-start">
          {flow.paused ? "Stopped. Resume it to let the triggers work again." : next ? <>Next start {fmtClock(next)}, in <span className="text-zinc-900 font-medium tabular-nums">{fmtCountdown(next - now)}</span></> : ""}
        </span>
      </div>
      <ClockRuler from={from} to={to} now={now} />
      <RunTrack runs={runs} from={from} to={to} now={now} muted={flow.paused}
        idle={!seconds ? "Add an overlay first." : flow.paused ? "Stopped" : waits ? `No fixed time. Waits for: ${waits}` : flow.during ? "Not in the next 24 hours." : "No fixed time. Starts by hand."} />
    </div>
  );
}

// A fresh editor per flow, so an unsaved edit is saved before the next flow opens.
export default function FlowEditor() {
  const { id } = useParams();
  return <Editor key={id} id={id} />;
}

function Editor({ id }) {
  const nav = useNavigate();
  const history = useHistory();
  const { value: flow, set: setFlow, reset, sync } = history;
  const [assets, setAssets] = useState([]);
  const [selection, setSelection] = useState(null);
  const [adding, setAdding] = useState(null); // null, "item", or the place that gets another random overlay
  const panel = useRef(null);
  const data = useFlowData(flow?.workspace_id);
  const { pancartes, panById, sources, scenes, sourceValues } = data;

  useEffect(() => {
    api.get(`/flows/${id}`).then(({ data: d }) => reset(prepare(d))).catch(() => { toast.error("Flow not found"); nav("/flows"); });
  }, [id, nav, reset]);
  useEffect(() => { api.get("/overlays").then(({ data: d }) => setAssets((d || []))).catch(() => {}); }, []);

  // The schedule of Clara can be made here, when the first programme is chosen.
  const { reload, loaded } = data, follows = flow?.during?.sourceId;
  const known = !follows || !!data.ctx.sources[follows];
  useEffect(() => { if (loaded && !known) reload(); }, [follows, loaded, known, reload]);

  const set = (patch) => setFlow((f) => ({ ...f, ...patch }));
  const saved = useMemo(() => (flow ? JSON.stringify(payload(flow)) : null), [flow]);
  const save = () => api.put(`/flows/${flow.id}`, payload(flow));
  const auto = useAutoSave(saved, save, 1000, history);
  // On air or stopped is not an edit, so undo leaves it alone.
  const controls = useFlowControls((_, patch) => sync((f) => ({ ...f, ...Object.fromEntries(CONTROL.filter((k) => k in patch).map((k) => [k, patch[k]])) })));

  const steps = useMemo(() => (flow ? flowSteps(flow) : []), [flow]);
  const flows = useMemo(() => (flow ? data.flows.map((f) => (f.id === flow.id ? flow : f)) : []), [data.flows, flow]);
  const ctx = useMemo(() => ({ ...data.ctx, flows: Object.fromEntries(flows.map((f) => [f.id, f])) }), [data.ctx, flows]);

  if (!flow) return <AppLayout loading />;

  const list = flow.pancarte_ids.map((pid, i) => ({ id: pid, pool: flow.pools[i], dur: flow.durations[i], play: flow.playouts[i] }));
  const fields = (next) => ({ pancarte_ids: next.map((x) => x.id), pools: next.map((x) => x.pool), durations: next.map((x) => x.dur), playouts: next.map((x) => x.play) });
  const commit = (next) => set(fields(next));
  const whole = !!flow.during && list.length === 1 && list[0].dur >= WHOLE_SHOW;
  const items = {
    list,
    add: ([pid, ...pool]) => {
      const added = { id: pid, pool, dur: flow.interval || 5, play: false };
      // One that stays the whole programme would never make room for the next: from now on they take turns.
      if (whole) set({ ...fields([...list, added].map((x) => ({ ...x, dur: 15 }))), rounds: TURNS }); else commit([...list, added]); setSelection({ type: "item", key: list.length });
    },
    update: (i, patch) => commit(list.map((x, k) => (k === i ? { ...x, ...patch } : x))),
    remove: (i) => { commit(list.filter((_, k) => k !== i)); setSelection(null); },
    duplicate: (i) => { commit([...list.slice(0, i + 1), { ...list[i] }, ...list.slice(i + 1)]); setSelection({ type: "item", key: i + 1 }); },
    move: (i, to) => { const next = list.filter((_, k) => k !== i); next.splice(to, 0, list[i]); commit(next); setSelection({ type: "item", key: to }); },
  };

  const select = (next) => {
    setSelection(next);
    // On narrow screens the settings sit below the flow.
    if (next && window.innerWidth < 1280) requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };
  const addTrigger = (type) => { const t = newTrigger(type); set({ triggers: [...flow.triggers, t] }); select({ type: "trigger", key: t.id }); };
  const placed = scenes.filter((s) => (s.flows || []).some((p) => p.flow_id === flow.id));
  const followers = data.flows.filter((f) => f.id !== flow.id && flowTriggers(f).some((t) => t.type === "flow" && t.flowId === flow.id));

  return (
    <AppLayout title={flow.name} subtitle={placed.length ? `In ${placed.map((s) => s.name).join(", ")}` : data.loaded ? "Not in a scene yet, so it cannot come on screen" : " "}
      actions={<>
        <SaveState auto={auto} />
        <UndoRedo history={history} />
        <SecondaryButton onClick={() => nav("/flows")}>All flows</SecondaryButton>
        {flow.paused
          ? <SecondaryButton data-testid="flow-resume" onClick={() => controls.resume(flow)}>Resume</SecondaryButton>
          : <SecondaryButton data-testid="flow-stop" onClick={() => controls.stop(flow)}>Stop</SecondaryButton>}
        <SecondaryButton data-testid="flow-live" title={auto.held ? "Save first" : undefined} disabled={auto.held || !steps.length || !placed.length} onClick={async () => { await auto.save(); nav(`/flows/${flow.id}/live`); }}>Play live</SecondaryButton>
        <PrimaryButton data-testid="flow-play" title={auto.held ? "Save first" : undefined} disabled={auto.held || !steps.length || !placed.length} onClick={async () => { await auto.save(); controls.play(flow); }}>Play on time</PrimaryButton>
      </>}>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
          <div className="clara-card p-5">
            <FlowDiagram flow={flow} steps={steps} panById={panById} sourceValues={sourceValues} ctx={ctx} followers={followers}
              selection={selection} onSelect={select} onAddTrigger={addTrigger} onAddOverlay={() => setAdding("item")} />
          </div>
          <div className="clara-card p-5">
            <h2 className="text-[15px] font-semibold text-zinc-900 mb-4">One run, second by second</h2>
            {whole ? <p className="text-sm text-zinc-500" data-testid="flow-whole">On screen for as long as the programme is on. Choose it above to give it a time of its own, or add another one and they take turns.</p> : <StepTimeline flow={flow} steps={steps} panById={panById} sourceValues={sourceValues} selection={selection} onSelect={select}
              onDuration={(i, dur) => items.update(i, { dur, play: false })} onMove={items.move} onAddPart={(part) => select({ type: "part", key: part })} />}
          </div>
          <DayStrip flow={flow} scenes={scenes} flows={flows} ctx={ctx} seconds={flowSeconds(flow)} values={sourceValues} />
        </div>
        <div ref={panel} className="xl:sticky xl:top-[88px]">
          <Inspector flow={flow} set={set} selection={selection} onSelect={setSelection} panById={panById} pancartes={pancartes} items={items} onAddToPool={setAdding}
            sources={sources} sourceValues={sourceValues} flows={flows} scenes={scenes} assets={assets} />
        </div>
      </div>

      <OverlayPicker open={adding !== null} onClose={() => setAdding(null)} pancartes={pancartes} sourceValues={sourceValues} allowRandom={adding === "item"}
        onPick={(ids) => {
          if (adding === "item") items.add(ids);
          else items.update(adding, { pool: [...new Set([...list[adding].pool, ...ids])].filter((x) => x !== list[adding].id) });
          setAdding(null);
        }} />
    </AppLayout>
  );
}
