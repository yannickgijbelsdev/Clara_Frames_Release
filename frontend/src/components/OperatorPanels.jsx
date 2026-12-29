import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Play, Radio, RotateCcw, Square } from "lucide-react";
import api from "@/lib/api";
import StreamMonitor from "@/components/StreamMonitor";
import { ListCard, ListRow, Pill, RowButton, Section } from "@/components/shell/Overview";
import ShowList, { useShows } from "@/components/show/ShowList";
import AutoHold from "@/components/flow/AutoHold";
import FlowButtons from "@/components/flow/FlowButtons";
import { useFlowControls } from "@/components/flow/useFlowControls";
import { flowSeconds, flowWindows, nextOnMs } from "@/lib/flow";
import { fmtCountdown } from "@/lib/schedule";
import { useFlowData, useNow } from "@/lib/useFlowData";

const EMPTY = "clara-card px-4 py-5 text-[13px] text-zinc-500";

function FlowList({ flows, scenes, controls, values }) {
  const nav = useNavigate();
  const now = useNow();
  return (
    <Section title="Flows" hint="Start, stop or play them by hand.">
      {flows.length === 0 ? <p className={EMPTY}>No flows in this project yet.</p> : (
        <ListCard>
          {flows.map((f) => {
            const placed = scenes.some((s) => (s.flows || []).some((p) => p.flow_id === f.id && p.enabled !== false));
            const ready = placed && flowSeconds(f) > 0;
            const next = f.paused || !placed ? null : nextOnMs(f, now, flowWindows(f, values));
            const state = f.live?.state === "live" ? <Pill tone="red" live>Live</Pill> : f.paused ? <Pill tone="amber">Stopped</Pill> : null;
            return (
              <ListRow key={f.id} title={f.name} testId={`operator-flow-${f.id}`} meta={!placed ? "Not in a scene" : next ? `Starts in ${fmtCountdown(next - now)}` : "Ready"}>
                {state}
                {f.paused ? <RowButton icon={RotateCcw} aria-label={`Resume ${f.name}`} title="Resume" onClick={() => controls.resume(f)} /> : (
                  <>
                    <RowButton icon={Play} disabled={!ready} aria-label={`Play ${f.name} now`} title="Play on time" onClick={() => controls.play(f)} />
                    <RowButton icon={Square} disabled={!placed} aria-label={`Stop ${f.name}`} title="Stop" onClick={() => controls.stop(f)} />
                  </>
                )}
                <RowButton icon={Radio} disabled={!ready} aria-label={`Play ${f.name} live`} title="Play live" onClick={() => nav(`/flows/${f.id}/live`)} />
              </ListRow>
            );
          })}
        </ListCard>
      )}
    </Section>
  );
}

function DataSources({ sources, values }) {
  return (
    <Section title="Data sources" hint="What the overlays get right now.">
      {sources.length === 0 ? <p className={EMPTY}>No data sources in this project yet.</p> : (
        <ListCard>
          {sources.map((s) => {
            const got = (s.fields || []).map((f) => ({ label: f.label || f.key, value: values[`${s.id}:${f.key}`] })).filter((f) => f.value !== undefined && f.value !== null && f.value !== "");
            return (
              <div key={s.id} className="px-4 py-3" data-testid={`operator-source-${s.id}`}>
                <div className="flex items-center gap-2">
                  <span className="mr-auto truncate text-sm font-medium text-zinc-900">{s.name}</span>
                  {got.length ? <Pill tone="green" dot>Data</Pill> : <Pill>Empty</Pill>}
                </div>
                {got.map((f) => (
                  <div key={f.label} className="mt-1 flex gap-3 text-[12px]"><span className="w-24 shrink-0 truncate text-zinc-500">{f.label}</span><span className="min-w-0 truncate text-zinc-900" title={String(f.value)}>{String(f.value)}</span></div>
                ))}
              </div>
            );
          })}
        </ListCard>
      )}
    </Section>
  );
}

/** Everything around the cameras: flows, data and streams of this project. */
export default function OperatorPanels({ workspaceId }) {
  const { flows, scenes, sources, panById, sourceValues, reload, patchFlow } = useFlowData(workspaceId);
  const controls = useFlowControls(patchFlow);
  const [streams, setStreams] = useState([]);
  const { shows, reload: reloadShows } = useShows(workspaceId);

  // Others can play flows too, from a Stream Deck or another screen.
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, [reload]);
  useEffect(() => {
    if (workspaceId) api.get(`/streams?workspace_id=${workspaceId}`).then(({ data }) => setStreams(data)).catch(() => {});
  }, [workspaceId]);

  return (
    <>
      <AutoHold workspaceId={workspaceId} />
      <FlowButtons flows={flows} scenes={scenes} panById={panById} sourceValues={sourceValues} onChange={patchFlow} />
      {shows?.length > 0 && <ShowList shows={shows} reload={reloadShows} />}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <FlowList values={sourceValues} flows={flows} scenes={scenes} controls={controls} />
        <DataSources sources={sources} values={sourceValues} />
      </div>
      {streams.length > 0 && (
        <Section title="Streams" count={streams.length} hint="Add or remove them on the Timeline.">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{streams.map((s) => <StreamMonitor key={s.id} stream={s} />)}</div>
        </Section>
      )}
    </>
  );
}
