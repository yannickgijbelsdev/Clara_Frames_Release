import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";
import PancarteView from "@/components/PancarteView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { Pill, Section } from "@/components/shell/Overview";
import SnowButton from "@/components/SnowButton";
import { useMode } from "@/lib/modes";
import { designIn } from "@/lib/nowNext";

/** Flows with a button: one press puts the overlay on screen, the next press takes it off. */
export default function FlowButtons({ flows, scenes, panById, sourceValues, onChange }) {
  const nav = useNavigate();
  const { can } = useMode();
  const list = flows.filter((f) => f.button);
  if (!list.length) return null;

  const press = async (flow, on) => {
    try {
      const { data } = await api.post(`/flows/${flow.id}/live`, { action: on ? "start" : "end", pos: 0 });
      onChange(flow.id, { live: data.live, paused: data.paused });
      // The one of the same group that was on made way.
      if (on && flow.group) flows.filter((f) => f.id !== flow.id && f.group === flow.group && f.live?.state === "live").forEach((f) => onChange(f.id, { live: null }));
    } catch (e) {
      // Somebody else already took it off.
      if (!on && e.response?.status === 409) onChange(flow.id, { live: null });
      else toast.error(apiErr(e.response?.data?.detail));
    }
  };

  return (
    <Section title="Buttons" hint="Press to show, press again to take it off." actions={<SnowButton workspaceId={list[0].workspace_id} values={sourceValues} />}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.map((f) => {
          const on = f.live?.state === "live", overlay = panById[f.pancarte_ids?.[on ? f.live.pos : 0]], design = designIn(overlay);
          const placed = scenes.filter((s) => (s.flows || []).some((p) => p.flow_id === f.id && p.enabled !== false));
          const ready = !!overlay && placed.length > 0;
          return (
            <div key={f.id} data-testid={`flow-button-${f.id}`} className={`clara-card p-3 ${on ? "ring-2 ring-rose-500" : ""}`}>
              <div className="relative aspect-video overflow-hidden rounded-xl bg-zinc-900">{overlay && <PancarteView pancarte={overlay} sourceValues={sourceValues} />}</div>
              <div className="mt-3 flex items-center gap-2 px-1">
                <div className="mr-auto min-w-0">
                  <div className="truncate text-sm font-semibold text-zinc-900">{f.name}</div>
                  <div className={`truncate text-xs ${ready ? "text-zinc-500" : "text-amber-700"}`}>{!overlay ? "No overlay in this flow yet" : placed.length ? `In ${placed.map((s) => s.name).join(", ")}` : "Not in a scene yet, so it cannot come on screen"}</div>
                </div>
                {on && <Pill tone="red" live>On screen</Pill>}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {on ? <SecondaryButton aria-pressed="true" className="h-12 flex-1 justify-center" onClick={() => press(f, false)} data-testid={`flow-hide-${f.id}`}>Take off</SecondaryButton>
                  : <PrimaryButton aria-pressed="false" className="h-12 flex-1 justify-center" disabled={!ready} onClick={() => press(f, true)} data-testid={`flow-show-${f.id}`}>Show on screen</PrimaryButton>}
                {can("edit") && overlay && <SecondaryButton className="h-12" onClick={() => nav(design ? `/now-playing/${design}` : `/overlays/${overlay.id}`)} data-testid={`flow-design-${f.id}`}>Design</SecondaryButton>}
                {can("edit") && <SecondaryButton className="h-12" onClick={() => nav(`/flows/${f.id}`)} data-testid={`flow-settings-${f.id}`}>Flow</SecondaryButton>}
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
