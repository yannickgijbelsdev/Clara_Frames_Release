import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import PancarteView from "@/components/PancarteView";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import FlowDiagram from "@/components/flow/FlowDiagram";
import Inspector from "@/components/flow/Inspector";
import RunTrack, { ClockRuler } from "@/components/flow/RunTrack";
import StepTimeline from "@/components/flow/StepTimeline";
import { newTrigger } from "@/components/flow/kinds";
import { useFlowControls } from "@/components/flow/useFlowControls";
import { flowAfter, flowSteps, flowTriggers, itemSeconds, nextStartMs, plannedRuns, stepsSeconds, waitsFor } from "@/lib/flow";
import { fmtClock, fmtCountdown } from "@/lib/schedule";
import { AutoSaveBadge, useAutoSave } from "@/lib/useAutoSave";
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
  triggers: f.triggers.map(cleanTrigger), after: f.after, retrigger: f.retrigger || "ignore", repeatEvery: f.repeatEvery ?? 5,
  pancarte_ids: f.pancarte_ids, durations: f.durations, playouts: f.playouts,
  showCountdown: !!f.showCountdown, countdownLabel: f.countdownLabel || "",
  intro: f.intro || null, transition: f.transition || null, outro: f.outro || null,
  // Kept as they were for flows that were made before triggers existed.
  repeat: f.repeat, loop: f.loop, scheduleMode: f.scheduleMode, scheduleTimes: f.scheduleTimes, scheduleEveryMin: f.scheduleEveryMin,
});

const prepare = (f) => {
  const ids = f.pancarte_ids || [];
  return {
    ...f, triggers: flowTriggers(f), after: flowAfter(f), pancarte_ids: ids,
    durations: ids.map((_, i) => itemSeconds(f, i)), playouts: ids.map((_, i) => !!f.playouts?.[i]),
  };
};

/** The next 24 hours of this one flow. */
function DayStrip({ flow, scenes, flows, ctx, seconds }) {
  const now = useNow();
  const minute = Math.floor(now / 6e4);
  const from = minute * 6e4 - 36e5, to = from + 25 * 36e5;
  // Flows that can start this one: those in the first scene that has it, or all.
  const runs = useMemo(() => {
    const scene = scenes.find((s) => (s.flows || []).some((p) => p.flow_id === flow.id));
    const near = flows.filter((f) => f.id !== flow.id && (!scene || scene.flows.some((p) => p.flow_id === f.id && p.enabled !== false)));
    const all = [flow, ...near];
    return plannedRuns(all, Object.fromEntries(all.map((f) => [f.id, stepsSeconds(flowSteps(f))])), from, to)[flow.id] || [];
  }, [flow, flows, scenes, from, to]);
  const next = nextStartMs(flow, now);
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
        idle={!seconds ? "Add an overlay first." : flow.paused ? "Stopped" : waits ? `No fixed time. Waits for: ${waits}` : "No fixed time. Starts by hand."} />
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
  const [flow, setFlow] = useState(null);
  const [assets, setAssets] = useState([]);
  const [selection, setSelection] = useState(null);
  const [adding, setAdding] = useState(false);
  const panel = useRef(null);
  const data = useFlowData(flow?.workspace_id);
  const { pancartes, panById, sources, scenes, sourceValues } = data;

  useEffect(() => {
    api.get(`/flows/${id}`).then(({ data: d }) => setFlow(prepare(d))).catch(() => { toast.error("Flow not found"); nav("/flows"); });
  }, [id, nav]);
  useEffect(() => { api.get("/overlays").then(({ data: d }) => setAssets((d || []).filter((o) => o.kind === "html"))).catch(() => {}); }, []);

  const set = (patch) => setFlow((f) => ({ ...f, ...patch }));
  const saved = useMemo(() => (flow ? JSON.stringify(payload(flow)) : null), [flow]);
  const save = () => api.put(`/flows/${flow.id}`, payload(flow));
  const status = useAutoSave(saved, save, 1000);
  const controls = useFlowControls((_, patch) => setFlow((f) => ({ ...f, ...Object.fromEntries(CONTROL.filter((k) => k in patch).map((k) => [k, patch[k]])) })));

  const steps = useMemo(() => (flow ? flowSteps(flow) : []), [flow]);
  const flows = useMemo(() => (flow ? data.flows.map((f) => (f.id === flow.id ? flow : f)) : []), [data.flows, flow]);
  const ctx = useMemo(() => ({ ...data.ctx, flows: Object.fromEntries(flows.map((f) => [f.id, f])) }), [data.ctx, flows]);

  if (!flow) return <AppLayout loading />;

  const list = flow.pancarte_ids.map((pid, i) => ({ id: pid, dur: flow.durations[i], play: flow.playouts[i] }));
  const commit = (next) => set({ pancarte_ids: next.map((x) => x.id), durations: next.map((x) => x.dur), playouts: next.map((x) => x.play) });
  const items = {
    list,
    add: (pid) => { commit([...list, { id: pid, dur: flow.interval || 5, play: false }]); setSelection({ type: "item", key: list.length }); },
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
        <AutoSaveBadge status={status} />
        <SecondaryButton onClick={() => nav("/flows")}>All flows</SecondaryButton>
        {flow.paused
          ? <SecondaryButton data-testid="flow-resume" onClick={() => controls.resume(flow)}>Resume</SecondaryButton>
          : <SecondaryButton data-testid="flow-stop" onClick={() => controls.stop(flow)}>Stop</SecondaryButton>}
        <PrimaryButton data-testid="flow-play" disabled={!steps.length || !placed.length} onClick={async () => { await save().catch(() => {}); controls.play(flow); }}>Play now</PrimaryButton>
      </>}>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
          <div className="clara-card p-5">
            <FlowDiagram flow={flow} steps={steps} panById={panById} sourceValues={sourceValues} ctx={ctx} followers={followers}
              selection={selection} onSelect={select} onAddTrigger={addTrigger} onAddOverlay={() => setAdding(true)} />
          </div>
          <div className="clara-card p-5">
            <h2 className="text-[15px] font-semibold text-zinc-900 mb-4">One run, second by second</h2>
            <StepTimeline flow={flow} steps={steps} panById={panById} sourceValues={sourceValues} selection={selection} onSelect={select}
              onDuration={(i, dur) => items.update(i, { dur, play: false })} onMove={items.move} onAddPart={(part) => select({ type: "part", key: part })} />
          </div>
          <DayStrip flow={flow} scenes={scenes} flows={flows} ctx={ctx} seconds={stepsSeconds(steps)} />
        </div>
        <div ref={panel} className="xl:sticky xl:top-[88px]">
          <Inspector flow={flow} set={set} selection={selection} onSelect={setSelection} panById={panById} items={items}
            sources={sources} sourceValues={sourceValues} flows={flows} scenes={scenes} assets={assets} />
        </div>
      </div>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add an overlay</DialogTitle></DialogHeader>
          {pancartes.length === 0 ? (
            <p className="text-sm text-zinc-500">There are no overlays yet. <button type="button" onClick={() => nav("/overlays")} className="text-brand-600 font-medium">Design one first</button></p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3" data-testid="flow-library">
              {pancartes.map((p) => (
                <button key={p.id} type="button" data-testid={`lib-add-${p.id}`} onClick={() => { items.add(p.id); setAdding(false); }}
                  className="p-2 text-left rounded-2xl border border-zinc-200 hover:bg-zinc-50">
                  <span className="relative block w-full aspect-video rounded-xl overflow-hidden bg-zinc-900"><PancarteView pancarte={p} sourceValues={sourceValues} /></span>
                  <span className="block mt-1.5 px-1 text-sm font-medium text-zinc-900 truncate">{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
