import { Fragment } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Plus, Repeat, Shuffle, Square, Timer, TriangleAlert } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import PancarteView from "@/components/PancarteView";
import { WHOLE_SHOW, describeAfter, describeDuring, describeTrigger, flowAfter, flowSeconds } from "@/lib/flow";
import { fmtLength } from "@/lib/schedule";
import { DURING, KINDS, TRIGGER_TYPES } from "./kinds";

const nodeClass = (on) => `w-full flex items-center gap-3 p-3 rounded-2xl border text-left transition-colors ${on ? "border-brand-500 bg-brand-50" : "border-zinc-200 bg-white hover:bg-zinc-50"}`;

function Node({ icon: Icon, tint, title, detail, problem, on, onClick, testId }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={nodeClass(on)} data-testid={testId}>
      <span className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center ${problem ? "bg-rose-50 text-rose-600" : tint}`}>
        {problem ? <TriangleAlert className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-zinc-900 truncate">{title}</span>
        <span className={`block text-xs truncate ${problem ? "text-rose-600" : "text-zinc-500"}`}>{problem || detail}</span>
      </span>
    </button>
  );
}

const Heading = ({ children, side }) => (
  <div className="flex items-baseline justify-between gap-2 mb-2.5">
    <h3 className="text-[13px] font-semibold text-zinc-900">{children}</h3>
    {side && <span className="text-xs text-zinc-500 tabular-nums">{side}</span>}
  </div>
);

const Arrow = () => (
  <div className="flex items-center justify-center text-zinc-400 lg:pt-6" aria-hidden="true">
    <ArrowRight className="w-5 h-5 rotate-90 lg:rotate-0" />
  </div>
);

export function AddTrigger({ onAdd, children }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {TRIGGER_TYPES.map((type) => {
          const k = KINDS[type];
          return (
            <DropdownMenuItem key={type} onSelect={() => onAdd(type)} className="gap-3 py-2" data-testid={`add-trigger-${type}`}>
              <span className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ${k.tint}`}><k.icon className="w-4 h-4" /></span>
              <span><span className="block text-sm font-medium">{k.label}</span><span className="block text-xs text-zinc-500">{k.hint}</span></span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The whole flow, left to right: starts when -> plays -> then. */
export default function FlowDiagram({ flow, steps, panById, sourceValues, ctx, followers, selection, onSelect, onAddTrigger, onAddOverlay }) {
  const nav = useNavigate();
  const is = (type, key) => selection?.type === type && (key === undefined || selection.key === key);
  const after = describeAfter(flow);
  const mode = flowAfter(flow);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_28px_minmax(0,1.5fr)_28px_minmax(0,1fr)] gap-3" data-testid="flow-diagram">
      <div>
        <Heading>Starts when</Heading>
        <div className="space-y-1.5">
          {flow.triggers.map((t, i) => {
            const k = KINDS[t.type];
            return (
              <Fragment key={t.id}>
                {i > 0 && <div className="text-[11px] text-zinc-400 pl-7">or</div>}
                <Node icon={k.icon} tint={k.tint} {...describeTrigger(t, { ...ctx, during: flow.during })} on={is("trigger", t.id)} onClick={() => onSelect({ type: "trigger", key: t.id })} testId={`trigger-${t.type}`} />
              </Fragment>
            );
          })}
          {flow.triggers.length === 0 && (
            <p className="rounded-2xl bg-zinc-50 px-3 py-3 text-xs text-zinc-500">Nothing starts this flow by itself. It plays when you press Play.</p>
          )}
          <AddTrigger onAdd={onAddTrigger}>
            <button type="button" data-testid="add-trigger" className="w-full h-10 rounded-2xl border border-dashed border-zinc-300 text-[13px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 inline-flex items-center justify-center gap-1.5">
              <Plus className="w-3.5 h-3.5" />Add trigger
            </button>
          </AddTrigger>
          {flow.during ? <Node icon={DURING.icon} tint={DURING.tint} {...describeDuring(flow.during, ctx)} on={is("during")} onClick={() => onSelect({ type: "during" })} testId="flow-during" /> : (
            <button type="button" data-testid="add-during" onClick={() => onSelect({ type: "during" })} className="w-full h-10 rounded-2xl border border-dashed border-zinc-300 text-[13px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 inline-flex items-center justify-center gap-1.5">
              <DURING.icon className="w-3.5 h-3.5" />{DURING.label}
            </button>
          )}
        </div>
      </div>

      <Arrow />

      <div className="min-w-0">
        <Heading side={steps.length ? [flow.rounds > 1 && `${flow.rounds} times`, flow.shuffle && "random order", flowSeconds(flow) < WHOLE_SHOW && fmtLength(flowSeconds(flow))].filter(Boolean).join(" · ") : null}>Plays</Heading>
        <div className="flex flex-wrap gap-2">
          {steps.filter((s) => s.kind !== "transition").map((s) => {
            const pan = panById[s.kind === "overlay" ? s.id : flow[s.kind].pancarteId];
            const random = s.ids?.length > 1;
            const sel = s.kind === "overlay" ? { type: "item", key: s.index } : { type: "part", key: s.kind };
            const name = s.kind === "intro" ? "Intro" : s.kind === "outro" ? "Outro" : random ? `Random, 1 of ${s.ids.length}` : pan?.name || "Deleted overlay";
            return (
              <button key={`${s.kind}-${s.index ?? ""}`} type="button" onClick={() => onSelect(sel)} title={name} aria-pressed={is(sel.type, sel.key)}
                className={`w-[104px] p-1.5 rounded-2xl border text-left transition-colors ${is(sel.type, sel.key) ? "border-brand-500 bg-brand-50" : "border-zinc-200 bg-white hover:bg-zinc-50"}`}>
                <span className="relative block w-full aspect-video rounded-lg overflow-hidden bg-zinc-900">
                  {pan ? <PancarteView pancarte={pan} sourceValues={sourceValues} />
                    : <span className="absolute inset-0 flex items-center justify-center text-[11px] text-zinc-400">{s.kind === "overlay" ? "?" : name}</span>}
                  {random && <span className="absolute top-1 right-1 w-5 h-5 rounded-md bg-white text-zinc-900 flex items-center justify-center"><Shuffle className="w-3 h-3" /></span>}
                </span>
                <span className="block mt-1 px-0.5 text-[11px] font-medium text-zinc-900 truncate">{name}</span>
                <span className="block px-0.5 text-[11px] text-zinc-500 tabular-nums">{flow.during && s.sec >= WHOLE_SHOW ? (flow.during.hide ? "all the time" : "whole programme") : s.playout ? "until it ends" : fmtLength(s.sec)}</span>
              </button>
            );
          })}
          <button type="button" onClick={onAddOverlay} data-testid="add-overlay"
            className="w-[104px] min-h-[92px] rounded-2xl border border-dashed border-zinc-300 text-[12px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 flex flex-col items-center justify-center gap-1">
            <Plus className="w-4 h-4" />Add overlay
          </button>
        </div>
      </div>

      <Arrow />

      <div>
        <Heading>Then</Heading>
        <Node icon={mode === "loop" ? Repeat : mode === "wait" ? Timer : Square} tint="bg-zinc-100 text-zinc-600" {...after} on={is("after")} onClick={() => onSelect({ type: "after" })} testId="flow-after" />
        {followers.length > 0 && (
          <div className="mt-3">
            <p className="text-xs text-zinc-500 mb-1.5">This flow also starts</p>
            <div className="flex flex-wrap gap-1.5">
              {followers.map((f) => (
                <button key={f.id} type="button" onClick={() => nav(`/flows/${f.id}`)} className={`inline-flex items-center gap-1.5 h-7 px-2.5 max-w-full rounded-full text-xs font-medium ${KINDS.flow.tint}`}>
                  <KINDS.flow.icon className="w-3 h-3 shrink-0" /><span className="truncate">{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
