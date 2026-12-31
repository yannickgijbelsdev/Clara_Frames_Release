import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Play, Radio, RotateCcw, Square } from "lucide-react";
import AppLayout from "@/components/AppLayout";
import LiveMonitor from "@/components/LiveMonitor";
import { EmptyState, RowButton } from "@/components/shell/Overview";
import { PageTabs } from "@/components/shell/PageHeader";
import AutoHold from "@/components/flow/AutoHold";
import RunTrack, { ClockRuler } from "@/components/flow/RunTrack";
import { TriggerChip, TriggerChips } from "@/components/flow/TriggerChip";
import { KINDS } from "@/components/flow/kinds";
import { useFlowControls } from "@/components/flow/useFlowControls";
import { useWorkspace } from "@/context/WorkspaceContext";
import { useMode } from "@/lib/modes";
import { elementWindows, inWindows, flowOverlayIds, describeTrigger, flowSeconds, flowTriggers, flowWindows, plannedRuns, waitsFor } from "@/lib/flow";
import { fmtCountdown } from "@/lib/schedule";
import { useFlowData, useNow } from "@/lib/useFlowData";

const SPANS = [
  { id: "1h", label: "1 hour", hours: 1 },
  { id: "6h", label: "6 hours", hours: 6 },
  { id: "24h", label: "24 hours", hours: 24 },
];
const COLS = "grid grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] gap-x-4";

const gapSeconds = (tm) => Math.max(0, parseFloat(tm.gap) || 0) * ({ hour: 3600, sec: 1 }[tm.gapUnit] || 60);

/** Loose elements in a scene that come and go by themselves, counted from midnight. */
function elementRuns(tm, from, to, windows) {
  if (!tm.mode || tm.mode === "always") return (windows || []).filter((w) => w[1] > from && w[0] < to).map((w) => ({ from: w[0], to: w[1], why: "always" }));
  if (tm.mode !== "interval" && !tm.alsoInterval) return [];
  const show = Math.max(1, tm.showSeconds || 10) * 1000, cycle = show + gapSeconds(tm) * 1000;
  const day = new Date(from); day.setHours(0, 0, 0, 0);
  const out = [];
  for (let t = day.getTime() + Math.floor((from - day.getTime()) / cycle) * cycle; t < to && out.length < 20000; t += cycle) if (t + show > from && inWindows(windows, t)) out.push({ from: t, to: t + show, why: "clock" });
  return out;
}

function FlowRow({ row, plan, span, now, ctx, controls }) {
  const nav = useNavigate();
  const { flow, enabled } = row;
  const runs = enabled ? plan[flow.id] || [] : [];
  const live = runs.find((r) => r.from <= now && r.to > now);
  const next = runs.find((r) => r.from > now);
  const waits = waitsFor(flow, ctx);
  const status = !enabled ? "Off in this scene" : flow.paused ? "Stopped" : flow.live?.state === "live" ? "Played live" : live ? "On screen" : next ? `in ${fmtCountdown(next.from - now)}` : waits ? "Waiting" : "";
  const idle = !enabled ? "" : flow.paused ? "Stopped. Resume it to let the triggers work again." : !(flow.pancarte_ids || []).length ? "No overlays in this flow yet." : waits ? `Waits for: ${waits}` : flowTriggers(flow).length ? "Nothing in this period." : "Starts by hand.";
  return (
    <div className={`${COLS} items-center py-2 border-t border-zinc-100 ${enabled ? "" : "opacity-50"}`} data-testid={`tl-flow-${flow.id}`}>
      <div className="min-w-0 flex items-center gap-1">
        <button type="button" onClick={() => nav(`/flows/${flow.id}`)} className="min-w-0 flex-1 text-left">
          <span className="flex items-baseline gap-2">
            <span className="text-sm font-medium text-zinc-900 truncate">{flow.name}</span>
            <span className={`text-xs tabular-nums shrink-0 ${live && !flow.paused ? "text-emerald-600 font-medium" : flow.paused ? "text-amber-700" : "text-zinc-500"}`}>{status}</span>
          </span>
          <span className="block mt-1"><TriggerChips flow={flow} ctx={ctx} max={2} /></span>
        </button>
        {enabled && (flow.paused
          ? <RowButton icon={RotateCcw} aria-label={`Resume ${flow.name}`} title="Resume" onClick={() => controls.resume(flow)} data-testid={`tl-resume-${flow.id}`} />
          : <>
              <RowButton icon={Play} aria-label={`Play ${flow.name} now`} title="Play on time" onClick={() => controls.play(flow)} data-testid={`tl-play-${flow.id}`} />
              <RowButton icon={Radio} aria-label={`Play ${flow.name} live`} title="Play live" onClick={() => nav(`/flows/${flow.id}/live`)} />
              <RowButton icon={Square} aria-label={`Stop ${flow.name}`} title="Stop" onClick={() => controls.stop(flow)} data-testid={`tl-stop-${flow.id}`} />
            </>)}
      </div>
      <RunTrack runs={runs} from={span.from} to={span.to} now={now} idle={idle} onClick={() => nav(`/flows/${flow.id}`)} />
    </div>
  );
}

function ElementRow({ el, span, now, ctx, values }) {
  const tm = el.timing;
  const runs = useMemo(() => elementRuns(tm, span.from, span.to, elementWindows(el, values)), [tm, el, values, span.from, span.to]);
  const trigger = tm.mode === "onchange" ? { id: el.id, type: "data", sourceId: tm.triggerSource || el.props?.sourceId, fieldKey: tm.triggerField || el.props?.fieldKey } : null;
  const live = runs.find((r) => r.from <= now && r.to > now), next = runs.find((r) => r.from > now);
  return (
    <div className={`${COLS} items-center py-2 border-t border-zinc-100`} data-testid={`tl-el-${el.id}`}>
      <div className="min-w-0">
        <span className="flex items-baseline gap-2">
          <span className="text-sm text-zinc-900 truncate">{el.props?.name || el.type}</span>
          <span className="text-xs text-zinc-500 tabular-nums shrink-0">{live ? "On screen" : next ? `in ${fmtCountdown(next.from - now)}` : "Waiting"}</span>
        </span>
        <span className="flex items-center gap-1.5 mt-1 text-xs text-zinc-500">Single element{tm.during?.shows?.length > 0 && <TriggerChip trigger={{ ...tm.during, type: "during" }} ctx={ctx} />}{trigger && <TriggerChip trigger={trigger} ctx={ctx} />}</span>
      </div>
      <RunTrack runs={runs} from={span.from} to={span.to} now={now} idle={trigger ? `Waits for: ${describeTrigger(trigger, ctx).title}` : ""} className="h-9" />
    </div>
  );
}

export default function Timeline() {
  const nav = useNavigate();
  const { can } = useMode();
  const { current } = useWorkspace();
  const { flows, scenes, panById, ctx, sourceValues, loaded, patchFlow } = useFlowData(current);
  const controls = useFlowControls(patchFlow);
  const [view, setView] = useState("1h");
  const now = useNow();

  // The window moves along once every 10 seconds; the red line moves every second.
  const beat = Math.floor(now / 1e4) * 1e4;
  const span = useMemo(() => {
    const size = SPANS.find((s) => s.id === view).hours * 36e5;
    return { from: beat - size / 10, to: beat + size * 0.9 };
  }, [beat, view]);

  const rows = useMemo(() => scenes.map((scene) => ({
    scene,
    flows: (scene.flows || []).filter((p) => ctx.flows[p.flow_id]).map((p) => ({ key: p.id, flow: ctx.flows[p.flow_id], enabled: p.enabled !== false, disabled: p.disabledPancartes || [] })),
    elements: (scene.elements || []).filter((el) => !el.hidden && ((el.timing?.mode && el.timing.mode !== "always") || el.timing?.during?.shows?.length)),
  })), [scenes, ctx]);

  const plans = useMemo(() => Object.fromEntries(rows.map(({ scene, flows: list }) => {
    const on = list.filter((r) => r.enabled);
    const unique = [...new Map(on.map((r) => [r.flow.id, r])).values()];
    return [scene.id, plannedRuns(unique.map((r) => r.flow), Object.fromEntries(unique.map((r) => [r.flow.id, flowSeconds(r.flow, r.disabled)])), span.from, span.to, Object.fromEntries(unique.map((r) => [r.flow.id, flowWindows(r.flow, sourceValues)])))];
  })), [rows, span, sourceValues]);

  const flowsData = useMemo(() => Object.fromEntries(flows.map((f) => [f.id, { flow: f, pancartes: flowOverlayIds(f).map((id) => panById[id]).filter(Boolean) }])), [flows, panById]);
  const busy = rows.filter((r) => r.flows.length || r.elements.length);
  const loose = flows.filter((f) => !scenes.some((s) => (s.flows || []).some((p) => p.flow_id === f.id)));

  if (!loaded) return <AppLayout loading />;
  return (
    <AppLayout title="Timeline" subtitle="What comes on screen, when, and what starts it"
      actions={<PageTabs value={view} onChange={setView} tabs={SPANS.map((s) => ({ id: s.id, label: s.label, testId: `span-${s.id}` }))} />}>
      <div className="space-y-5">
        <AutoHold workspaceId={current} />
        {busy.length === 0 ? (
          <EmptyState title="Nothing planned yet" hint="Make a flow and put it in a scene. It then shows up here with the times it comes on screen." />
        ) : (
          <div className="clara-card p-5" data-testid="timeline-tracks">
            <div className={`${COLS} mb-1`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500 mb-2 md:mb-0">
                {[["every", "Clock"], ["flow", "Other flow"], ["always", "Always on"], ["manual", "By hand"]].map(([k, label]) => (
                  <span key={k} className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-sm ${KINDS[k].bar}`} />{label}</span>
                ))}
              </div>
              <ClockRuler from={span.from} to={span.to} now={now} />
            </div>
            <div className="space-y-6">
              {busy.map(({ scene, flows: list, elements }) => (
                <section key={scene.id} data-testid={`timeline-scene-${scene.id}`}>
                  <button type="button" disabled={!can("edit")} onClick={() => nav(`/scenes/${scene.id}`)} className="enabled:hover:text-brand-600 text-[13px] font-semibold text-zinc-900 mb-2">{scene.name}</button>
                  {list.map((r) => <FlowRow key={r.key} row={r} plan={plans[scene.id]} span={span} now={now} ctx={ctx} controls={controls} />)}
                  {elements.map((el) => <ElementRow key={el.id} el={el} span={span} now={now} ctx={ctx} values={sourceValues} />)}
                </section>
              ))}
            </div>
            <p className="mt-4 text-xs text-zinc-500">These are the planned times. A flow comes later when someone is speaking at that moment. Lighter blocks depend on when vMix opened the scene.</p>
          </div>
        )}

        {loose.length > 0 && (
          <div className="clara-card p-5" data-testid="timeline-loose">
            <h2 className="text-[15px] font-semibold text-zinc-900">Not in a scene</h2>
            <p className="text-xs text-zinc-500 mb-3">These flows cannot come on screen until you put them in a scene.</p>
            <div className="flex flex-wrap gap-2">
              {loose.map((f) => <button key={f.id} type="button" onClick={() => nav(`/flows/${f.id}`)} className="h-9 px-3.5 rounded-full border border-zinc-200 text-[13px] font-medium text-zinc-700 hover:bg-zinc-50">{f.name}</button>)}
            </div>
          </div>
        )}

        <LiveMonitor workspaceId={current} scenes={scenes} flowsData={flowsData} sourceValues={sourceValues} />
      </div>
    </AppLayout>
  );
}
