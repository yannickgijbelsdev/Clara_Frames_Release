import { Shuffle } from "lucide-react";
import PancarteView from "@/components/PancarteView";
import { flowSteps } from "@/lib/flow";
import { fmtLength } from "@/lib/schedule";

/** The overlays of a flow side by side, as wide as the time they get. */
export default function Film({ flow, panById, sourceValues }) {
  const steps = flowSteps(flow).filter((s) => s.kind === "overlay");
  if (!steps.length) return <span className="flex h-12 items-center justify-center rounded-xl border border-dashed border-zinc-300 text-xs text-zinc-500">No overlays yet</span>;
  return (
    <span className="flex gap-0.5 h-12 rounded-xl overflow-hidden">
      {steps.slice(0, 8).map((s) => (
        <span key={s.index} className="relative min-w-[28px] bg-zinc-900 overflow-hidden" style={{ flexGrow: s.sec, flexBasis: 0 }} title={`${s.ids.length > 1 ? `Random, 1 of ${s.ids.length}` : panById[s.id]?.name || "Deleted overlay"}, ${fmtLength(s.sec)}`}>
          <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 aspect-video h-full">{panById[s.id] && <PancarteView pancarte={panById[s.id]} sourceValues={sourceValues} />}</span>
          {s.ids.length > 1 && <Shuffle className="absolute top-1 right-1 w-3.5 h-3.5 text-white" />}
        </span>
      ))}
    </span>
  );
}
