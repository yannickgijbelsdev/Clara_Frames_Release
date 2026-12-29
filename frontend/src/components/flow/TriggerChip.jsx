import { TriangleAlert } from "lucide-react";
import { describeDuring, describeTrigger, flowTriggers } from "@/lib/flow";
import { DURING, KINDS } from "./kinds";

/** One trigger in one short line. */
export function TriggerChip({ trigger, ctx }) {
  const kind = trigger.type === "during" ? DURING : KINDS[trigger.type] || KINDS.manual;
  const { title, detail, problem } = trigger.type === "manual" ? { title: "By hand" } : trigger.type === "during" ? describeDuring(trigger, ctx) : describeTrigger(trigger, ctx);
  const Icon = problem ? TriangleAlert : kind.icon;
  return (
    <span title={[title, problem || detail].filter(Boolean).join(" · ")}
      className={`inline-flex items-center gap-1.5 h-6 pl-2 pr-2.5 max-w-full rounded-full text-[11px] font-medium ${problem ? "bg-rose-50 text-rose-600" : kind.tint}`}>
      <Icon className="w-3 h-3 shrink-0" /><span className="truncate">{problem || title}</span>
    </span>
  );
}

/** All triggers of a flow; a flow without any only starts by hand. */
export function TriggerChips({ flow, ctx, max = 9 }) {
  const all = flowTriggers(flow);
  const shown = all.length ? all.slice(0, max) : [{ id: "manual", type: "manual" }];
  return (
    <span className="flex flex-wrap items-center gap-1 min-w-0">
      {shown.map((t) => <TriggerChip key={t.id} trigger={t} ctx={{ ...ctx, during: flow.during }} />)}
      {all.length > max && <span className="text-[11px] text-zinc-500">+{all.length - max}</span>}
      {flow.during && <TriggerChip trigger={{ ...flow.during, type: "during" }} ctx={ctx} />}
    </span>
  );
}
