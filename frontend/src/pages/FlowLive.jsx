import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import PancarteView from "@/components/PancarteView";
import { Pill } from "@/components/shell/Overview";
import { useMode } from "@/lib/modes";
import { flowAfter, livePicks, slotIds } from "@/lib/flow";
import { useFlowData } from "@/lib/useFlowData";

function Screen({ pancarte, sourceValues, empty }) {
  return (
    <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-zinc-900">
      {pancarte ? <PancarteView pancarte={pancarte} sourceValues={sourceValues} /> : <span className="absolute inset-0 flex items-center justify-center text-sm text-zinc-400">{empty}</span>}
    </div>
  );
}

const Key = ({ children }) => <kbd className="px-1.5 py-0.5 rounded-md bg-zinc-100 text-[11px] text-zinc-600 font-sans">{children}</kbd>;

/** Plays one flow by hand: every overlay stays until the next one is chosen. */
export default function FlowLive() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can, home } = useMode();
  const [flow, setFlow] = useState(null);
  const { panById, scenes, sourceValues, loaded } = useFlowData(flow?.workspace_id);
  const queue = useRef(Promise.resolve());
  const waiting = useRef(0);

  // Someone else can play the same flow, so keep looking.
  useEffect(() => {
    let alive = true;
    const load = () => api.get(`/flows/${id}`).then(({ data }) => { if (alive && !waiting.current) setFlow(data); });
    load().catch(() => { toast.error("Flow not found"); nav(home); });
    const t = setInterval(() => load().catch(() => {}), 2000);
    return () => { alive = false; clearInterval(t); };
  }, [id, nav, home]);

  // One request after the other, so quick presses arrive in order. The screen here follows at once.
  const send = useCallback((path, body, ahead) => {
    if (ahead) setFlow((f) => ({ ...f, ...ahead }));
    waiting.current += 1;
    queue.current = queue.current.then(() => api.post(`/flows/${id}/${path}`, body))
      .then(({ data: { ok, ...state } }) => { waiting.current -= 1; if (!waiting.current) setFlow((f) => ({ ...f, ...state })); })
      .catch((e) => { waiting.current -= 1; toast.error(apiErr(e.response?.data?.detail)); });
  }, [id]);

  const live = flow?.live?.state === "live" ? flow.live : null;
  const count = flow?.pancarte_ids?.length || 0;
  const loops = flow ? flowAfter(flow) === "loop" : false;
  const next = !live ? null : live.pos + 1 < count ? live.pos + 1 : loops && count > 1 ? 0 : null;
  const picks = useMemo(() => (live ? livePicks(flow, live.run) : {}), [flow, live]);

  const go = useCallback((pos) => {
    if (live) send("live", { action: "go", pos }, { live: { ...live, pos } });
    else send("live", { action: "start", pos });
  }, [live, send]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest?.("input, textarea, select, [role=dialog]")) return;
      const n = parseInt(e.key, 10);
      if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); if (!live && count) go(0); else if (next !== null) go(next); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); if (live?.pos > 0) go(live.pos - 1); }
      else if (n >= 1 && n <= count) go(n - 1);
      else if (e.key === "Escape" && live) send("live", { action: "end" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [live, next, count, go, send]);

  if (!flow || !loaded) return <AppLayout loading />;
  const placed = scenes.filter((s) => (s.flows || []).some((p) => p.flow_id === flow.id && p.enabled !== false));
  const panAt = (pos) => panById[picks[pos] || flow.pancarte_ids[pos]];
  const nameAt = (pos) => { const n = slotIds(flow, pos).length; return n > 1 && !live ? `Random, 1 of ${n}` : panAt(pos)?.name || "Deleted overlay"; };

  return (
    <AppLayout title={flow.name} subtitle={placed.length ? `Live on ${placed.map((s) => s.name).join(", ")}` : "Not in a scene yet, so nothing comes on screen"}
      actions={<>
        {live ? <Pill tone="red" live>Live</Pill> : flow.paused ? <Pill tone="amber">Stopped</Pill> : null}
        {can("edit") && <SecondaryButton onClick={() => nav(`/flows/${flow.id}`)}>Edit flow</SecondaryButton>}
        <SecondaryButton data-testid="live-stop" onClick={() => send("stop")}>Stop</SecondaryButton>
      </>}>
      <div className="space-y-5">
        <div className="clara-card p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-5">
          <div>
            <h2 className="text-[15px] font-semibold text-zinc-900 mb-2" data-testid="live-now">{live ? `Now: ${nameAt(live.pos)}` : "Now: not played live"}</h2>
            <Screen pancarte={live && panAt(live.pos)} sourceValues={sourceValues} empty={count ? "Press Start live, or choose an overlay below" : "This flow has no overlays yet"} />
          </div>
          <div className="flex flex-col gap-3">
            <div>
              <h2 className="text-[13px] font-semibold text-zinc-900 mb-2">{next !== null ? `Next: ${nameAt(next)}` : "Next"}</h2>
              <Screen pancarte={next !== null && panAt(next)} sourceValues={sourceValues} empty={live ? "This is the last one" : ""} />
            </div>
            <div className="mt-auto grid grid-cols-2 gap-2">
              {live ? (
                <>
                  <SecondaryButton data-testid="live-prev" disabled={live.pos === 0} onClick={() => go(live.pos - 1)} className="h-12 justify-center">Previous</SecondaryButton>
                  <PrimaryButton data-testid="live-next" disabled={next === null} onClick={() => go(next)} className="h-12 justify-center">Next</PrimaryButton>
                  <SecondaryButton data-testid="live-auto" onClick={() => send("live", { action: "auto" })} className="justify-center">Continue on time</SecondaryButton>
                  <SecondaryButton data-testid="live-end" onClick={() => send("live", { action: "end" })} className="justify-center">End</SecondaryButton>
                </>
              ) : (
                <>
                  <PrimaryButton data-testid="live-start" disabled={!count || !placed.length} onClick={() => go(0)} className="h-12 justify-center">Start live</PrimaryButton>
                  <SecondaryButton data-testid="live-timed" disabled={!count || !placed.length} onClick={() => send("trigger")} className="h-12 justify-center">Play on time</SecondaryButton>
                </>
              )}
            </div>
            <p className="text-xs text-zinc-500">{live ? "End plays the outro and lets the triggers work again. Stop also keeps the triggers off." : "Live: an overlay stays until you choose the next one. On time: each overlay leaves after its own seconds."}</p>
          </div>
        </div>

        <div className="clara-card p-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3">
            <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">Overlays in this flow</h2>
            <span className="hidden md:flex items-center gap-1.5 text-xs text-zinc-500"><Key>Space</Key> next <Key>←</Key> previous <Key>1</Key> to <Key>9</Key> choose <Key>Esc</Key> end</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {flow.pancarte_ids.map((_, pos) => (
              <button key={pos} type="button" data-testid={`live-item-${pos}`} disabled={!placed.length} onClick={() => go(pos)} aria-pressed={live?.pos === pos}
                className={`p-2 rounded-2xl border-2 text-left disabled:opacity-60 ${live?.pos === pos ? "border-rose-500" : live && next === pos ? "border-emerald-500" : "border-zinc-200 hover:bg-zinc-50"}`}>
                <span className="relative block w-full aspect-video rounded-xl overflow-hidden bg-zinc-900">{panAt(pos) && <PancarteView pancarte={panAt(pos)} sourceValues={sourceValues} />}</span>
                <span className="mt-1.5 px-1 flex items-center gap-2 text-sm font-medium text-zinc-900"><span className="text-zinc-500 tabular-nums">{pos + 1}</span><span className="truncate">{nameAt(pos)}</span></span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
