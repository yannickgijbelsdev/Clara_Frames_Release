import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Copy, Trash2, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import ShowPicker, { useGuide } from "@/components/ShowPicker";
import PancarteView from "@/components/PancarteView";
import { TRANSITIONS, WEEK, flowAfter, hasPart, itemSeconds, slotIds } from "@/lib/flow";
import { DURING, KINDS } from "./kinds";

const Field = ({ label, hint, children }) => (
  <div className="space-y-1.5">
    {label && <Label className="text-[13px]">{label}</Label>}
    {children}
    {hint && <p className="text-xs text-zinc-500">{hint}</p>}
  </div>
);

const Pick = ({ value, onChange, options, placeholder, testId }) => (
  <Select value={value || ""} onValueChange={onChange}>
    <SelectTrigger data-testid={testId}><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent>{options.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
  </Select>
);

// While typing, the text stays as typed; only numbers within the limits are passed on.
function Num({ value, onChange, unit, min = 0, max = Infinity, step = 1, testId }) {
  const [draft, setDraft] = useState(null);
  return (
    <div className="flex items-center gap-2">
      <Input type="number" min={min} max={Number.isFinite(max) ? max : undefined} step={step} value={draft ?? value} data-testid={testId} className="w-24" onBlur={() => setDraft(null)}
        onChange={(e) => { setDraft(e.target.value); const v = parseFloat(e.target.value); if (v >= min && v <= max) onChange(v); }} />
      <span className="text-sm text-zinc-500">{unit}</span>
    </div>
  );
}

const toggleClass = (on) => `h-8 px-2.5 rounded-full text-xs font-medium transition-colors ${on ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`;

function Days({ days, onChange }) {
  const all = !days?.length;
  const toggle = (id) => {
    const next = all ? [id] : days.includes(id) ? days.filter((d) => d !== id) : [...days, id];
    onChange(next.length === 7 || !next.length ? undefined : next);
  };
  return (
    <Field label="Days">
      <div className="flex flex-wrap gap-1">
        <button type="button" aria-pressed={all} onClick={() => onChange(undefined)} className={toggleClass(all)}>Every day</button>
        {WEEK.map((d) => <button key={d.id} type="button" aria-pressed={!all && days.includes(d.id)} onClick={() => toggle(d.id)} className={toggleClass(!all && days.includes(d.id))} data-testid={`day-${d.id}`}>{d.label}</button>)}
      </div>
    </Field>
  );
}

export function TriggerForm({ t, set, sources, sourceValues, flows, scenes, flowId }) {
  const nav = useNavigate();
  const delay = (
    <Field label="Wait first" hint="0 starts it right away.">
      <Num value={t.delay ?? 0} max={86400} onChange={(delay) => set({ delay })} unit="seconds" testId="trigger-delay" />
    </Field>
  );
  if (t.type === "every") {
    return (
      <>
        <Field label="Every" hint="Counted from midnight, so 15 means :00, :15, :30 and :45.">
          <Num value={t.minutes ?? 15} min={1} max={1440} onChange={(minutes) => set({ minutes })} unit="minutes" testId="trigger-minutes" />
        </Field>
        <Field label="Only between" hint="Leave empty for the whole day.">
          <div className="flex items-center gap-2">
            <Input type="time" value={t.start || ""} onChange={(e) => set({ start: e.target.value || undefined })} data-testid="trigger-start" className="min-w-0 px-2" />
            <span className="text-sm text-zinc-500">and</span>
            <Input type="time" value={t.end || ""} onChange={(e) => set({ end: e.target.value || undefined })} data-testid="trigger-end" className="min-w-0 px-2" />
          </div>
        </Field>
        <Days days={t.days} onChange={(days) => set({ days })} />
      </>
    );
  }
  if (t.type === "times") {
    const times = t.times || [];
    return (
      <>
        <Field label="Times">
          <div className="space-y-1.5">
            {times.map((x, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <Input type="time" value={x} onChange={(e) => set({ times: times.map((y, k) => (k === i ? e.target.value : y)) })} data-testid={`trigger-time-${i}`} />
                <button type="button" aria-label={`Remove ${x}`} onClick={() => set({ times: times.filter((_, k) => k !== i) })} className="w-9 h-9 shrink-0 rounded-full text-zinc-500 hover:bg-rose-50 hover:text-rose-600 flex items-center justify-center"><X className="w-4 h-4" /></button>
              </div>
            ))}
            <button type="button" onClick={() => set({ times: [...times, "12:00"] })} data-testid="trigger-add-time" className="h-9 px-3 rounded-full border border-dashed border-zinc-300 text-xs font-medium text-zinc-600 hover:bg-zinc-50">+ Add time</button>
          </div>
        </Field>
        <Days days={t.days} onChange={(days) => set({ days })} />
      </>
    );
  }
  if (t.type === "data") {
    const usable = sources.filter((s) => s.fields?.length);
    const source = usable.find((s) => s.id === t.sourceId);
    const value = sourceValues[`${t.sourceId}:${t.fieldKey}`];
    if (!usable.length) return <p className="text-sm text-zinc-500">There is no data to listen to yet. <button type="button" onClick={() => nav("/sources")} className="text-brand-600 font-medium">Add an API source</button></p>;
    return (
      <>
        <Field label="Source">
          <Pick value={t.sourceId} placeholder="Choose a source" testId="trigger-source" options={usable.map((s) => ({ id: s.id, label: s.name }))}
            onChange={(sourceId) => { const s = usable.find((x) => x.id === sourceId); set({ sourceId, fieldKey: (s.fields.find((f) => f.key === "title") || s.fields[0]).key }); }} />
        </Field>
        {source && (
          <Field label="Field" hint={<>Now: <span className="text-zinc-900">{value === undefined || value === "" || value === null ? "empty" : String(value)}</span></>}>
            <Pick value={t.fieldKey} onChange={(fieldKey) => set({ fieldKey })} testId="trigger-field" options={source.fields.filter((f) => f.key).map((f) => ({ id: f.key, label: f.label || f.key }))} />
          </Field>
        )}
        <Field label="Starts when it">
          <Pick value={t.match || "change"} onChange={(match) => set({ match })} testId="trigger-match" options={[{ id: "change", label: "changes" }, { id: "equals", label: "becomes exactly" }, { id: "contains", label: "contains" }]} />
        </Field>
        {t.match && t.match !== "change" && (
          <Field label="Text" hint="Capitals do not matter."><Input value={t.value || ""} onChange={(e) => set({ value: e.target.value })} data-testid="trigger-value" /></Field>
        )}
        {delay}
        <p className="text-xs text-zinc-500">The scene looks for new data every 5 seconds.</p>
      </>
    );
  }
  if (t.type === "flow") {
    const others = flows.filter((f) => f.id !== flowId);
    const has = (s, id) => (s.flows || []).some((p) => p.flow_id === id && p.enabled !== false);
    const shared = scenes.filter((s) => has(s, flowId) && has(s, t.flowId));
    const parent = others.find((f) => f.id === t.flowId);
    if (!others.length) return <p className="text-sm text-zinc-500">There is no other flow yet. Make a second one to let them follow each other.</p>;
    return (
      <>
        <Field label="Flow"><Pick value={t.flowId} placeholder="Choose a flow" onChange={(id) => set({ flowId: id })} testId="trigger-flow" options={others.map((f) => ({ id: f.id, label: f.name }))} /></Field>
        <Field label="Moment" hint={parent && t.on !== "start" && flowAfter(parent) === "loop" ? `${parent.name} loops, so this happens after every round.` : undefined}>
          <Pick value={t.on || "end"} onChange={(on) => set({ on })} testId="trigger-on" options={[{ id: "end", label: "When it ends" }, { id: "start", label: "When it starts" }]} />
        </Field>
        {delay}
        {parent && (shared.length
          ? <p className="text-xs text-zinc-500">Works in {shared.map((s) => s.name).join(", ")}.</p>
          : <p className="text-xs text-amber-700 bg-amber-50 rounded-xl p-2.5">Both flows must be in the same scene. No scene has both yet.</p>)}
      </>
    );
  }
  return <p className="text-sm text-zinc-500">Starts as soon as vMix opens the scene, and again after you resume it.</p>;
}

/** The programmes of Clara that a flow follows. */
function DuringForm({ flow, set, onRemove }) {
  const { guide, source } = useGuide(flow.workspace_id);
  return (
    <>
      <p className="text-sm text-zinc-500">The triggers then only count while one of these programmes is on. When it ends, the flow leaves the screen. By hand it always plays.</p>
      <ShowPicker during guide={guide} chosen={flow.during?.shows || []} onChange={(shows) => source && set({ during: { sourceId: source, shows } })} />
      {flow.during && <button type="button" data-testid="remove-during" onClick={onRemove}
        className="h-9 px-3 rounded-full text-xs font-medium text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5"><Trash2 className="w-3.5 h-3.5" />Not only during programmes</button>}
    </>
  );
}

const PART_HINT = { intro: "Plays once, before the first overlay.", transition: "Plays between every two overlays.", outro: "Plays once, after the last overlay or when you stop the flow." };

function PartForm({ part, flow, set, assets, pancartes }) {
  const nav = useNavigate();
  const v = flow[part];
  const [kind, setKind] = useState(v?.pancarteId ? "overlay" : v?.url ? "asset" : "none");
  const seconds = v?.seconds ?? (part === "transition" ? 1 : 3);
  const missing = (list, id, name) => (id && !list.some((x) => x.id === id) ? [{ id, label: `${name || "Unknown"} (missing)` }] : []);
  return (
    <>
      <Field label="What plays" hint={PART_HINT[part]}>
        <Pick value={kind} testId={`part-kind-${part}`} options={[{ id: "none", label: "Nothing" }, { id: "overlay", label: "One of your overlays" }, { id: "asset", label: "A video, image or HTML file" }]}
          onChange={(k) => { setKind(k); if (k === "none") set({ [part]: null }); }} />
      </Field>
      {kind === "overlay" && (
        <Field label="Overlay">
          <Pick value={v?.pancarteId} placeholder="Choose an overlay" testId={`part-overlay-${part}`} onChange={(pancarteId) => set({ [part]: { pancarteId, seconds } })}
            options={[...pancartes.map((p) => ({ id: p.id, label: p.name })), ...missing(pancartes, v?.pancarteId)]} />
        </Field>
      )}
      {kind === "asset" && (assets.length || v?.overlayId ? (
        <Field label="File">
          <Pick value={v?.overlayId} placeholder="Choose a file" testId={`part-asset-${part}`}
            onChange={(id) => { const a = assets.find((x) => x.id === id); if (a) set({ [part]: { overlayId: id, url: a.url, kind: a.kind, name: a.name, seconds, playout: a.kind === "video" && part !== "transition" } }); }}
            options={[...assets.map((a) => ({ id: a.id, label: `${a.name} (${a.kind})` })), ...missing(assets, v?.overlayId, v?.name)]} />
        </Field>
      ) : <p className="text-sm text-zinc-500">There are no files yet. <button type="button" onClick={() => nav("/assets")} className="text-brand-600 font-medium">Upload one</button></p>)}
      {hasPart(v) && v.kind === "video" && part !== "transition" && (
        <label className="flex items-center justify-between gap-3 text-sm text-zinc-700">Play the video to the end<Switch checked={!!v.playout} onCheckedChange={(playout) => set({ [part]: { ...v, playout } })} data-testid={`part-playout-${part}`} /></label>
      )}
      {hasPart(v) && <Field label={v.playout ? "At most" : "Length"}><Num value={v.seconds ?? 3} min={0.2} step={0.5} onChange={(sec) => set({ [part]: { ...v, seconds: sec } })} unit="seconds" testId={`part-seconds-${part}`} /></Field>}
    </>
  );
}

/** The overlays of one place. With more than one, a random one plays each time. */
function PoolForm({ ids, panById, onRemove, onAdd }) {
  return (
    <Field label={ids.length > 1 ? "Random, one of these" : "Random"} hint={ids.length > 1 ? "Picked at random each time. Not the same one as last time, and not one that is already in this flow, if there is another choice." : "Add more overlays here and a random one plays each time."}>
      <div className="space-y-1.5">
        {ids.length > 1 && ids.map((id) => (
          <div key={id} className="flex items-center gap-2.5 text-sm text-zinc-900" data-testid={`pool-${id}`}>
            <span className="relative w-14 aspect-video shrink-0 rounded-md overflow-hidden bg-zinc-900">{panById[id] && <PancarteView pancarte={panById[id]} />}</span>
            <span className="min-w-0 flex-1 truncate">{panById[id]?.name || "Deleted overlay"}</span>
            <button type="button" aria-label={`Remove ${panById[id]?.name || "overlay"}`} onClick={() => onRemove(id)} className="w-8 h-8 shrink-0 rounded-full text-zinc-500 hover:bg-rose-50 hover:text-rose-600 flex items-center justify-center"><X className="w-3.5 h-3.5" /></button>
          </div>
        ))}
        <button type="button" onClick={onAdd} data-testid="pool-add" className="h-9 px-3 rounded-full border border-dashed border-zinc-300 text-xs font-medium text-zinc-600 hover:bg-zinc-50">+ Add to this place</button>
      </div>
    </Field>
  );
}

/** Settings of whatever is selected in the flow; the flow itself when nothing is. */
export default function Inspector({ flow, set, selection, onSelect, panById, pancartes, items, onAddToPool, sources, sourceValues, flows, scenes, assets }) {
  const nav = useNavigate();
  const { type, key } = selection || {};
  const trigger = type === "trigger" ? flow.triggers.find((t) => t.id === key) : null;
  const item = type === "item" ? items.list[key] : null;
  const pan = item && panById[item.id];
  let title = "Flow settings", body;

  if (trigger) {
    title = KINDS[trigger.type].label;
    body = (
      <>
        <TriggerForm t={trigger} sources={sources} sourceValues={sourceValues} flows={flows} scenes={scenes} flowId={flow.id}
          set={(patch) => set({ triggers: flow.triggers.map((t) => (t.id === key ? { ...t, ...patch } : t)) })} />
        <button type="button" data-testid="remove-trigger" onClick={() => { set({ triggers: flow.triggers.filter((t) => t.id !== key) }); onSelect(null); }}
          className="h-9 px-3 rounded-full text-xs font-medium text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5"><Trash2 className="w-3.5 h-3.5" />Remove trigger</button>
      </>
    );
  } else if (item) {
    title = item.pool.length ? "Random overlay" : pan?.name || "Deleted overlay";
    body = (
      <>
        <PoolForm ids={slotIds(flow, key)} panById={panById} onAdd={() => onAddToPool(key)}
          onRemove={(id) => { const rest = slotIds(flow, key).filter((x) => x !== id); items.update(key, { id: rest[0], pool: rest.slice(1) }); }} />
        <Field label="Stays on screen" hint={item.play ? "The longest it may take, if its video does not end by itself. A programme always shows all its pages." : undefined}>
          <Num value={itemSeconds(flow, key)} min={0.2} step={0.5} onChange={(dur) => items.update(key, { dur })} unit="seconds" testId="item-seconds" />
        </Field>
        <label className="flex items-center justify-between gap-3 text-sm text-zinc-700">Let its video or programme play to the end<Switch checked={item.play} onCheckedChange={(play) => items.update(key, { play })} data-testid="item-playout" /></label>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" disabled={key === 0} aria-label="Move earlier" onClick={() => items.move(key, key - 1)} className="w-9 h-9 rounded-full text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 flex items-center justify-center" data-testid="item-earlier"><ChevronLeft className="w-4 h-4" /></button>
          <button type="button" disabled={key === items.list.length - 1} aria-label="Move later" onClick={() => items.move(key, key + 1)} className="w-9 h-9 rounded-full text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 flex items-center justify-center" data-testid="item-later"><ChevronRight className="w-4 h-4" /></button>
          <button type="button" aria-label="Duplicate" onClick={() => items.duplicate(key)} className="w-9 h-9 rounded-full text-zinc-600 hover:bg-zinc-100 flex items-center justify-center"><Copy className="w-4 h-4" /></button>
          <button type="button" aria-label="Remove from flow" onClick={() => items.remove(key)} className="w-9 h-9 rounded-full text-zinc-600 hover:bg-rose-50 hover:text-rose-600 flex items-center justify-center" data-testid="item-remove"><Trash2 className="w-4 h-4" /></button>
          {pan && !item.pool.length && <button type="button" onClick={() => nav(`/overlays/${pan.id}`)} className="ml-auto h-9 px-3 rounded-full text-xs font-medium text-brand-600 hover:bg-brand-50">Edit design</button>}
        </div>
      </>
    );
  } else if (type === "part") {
    title = { intro: "Intro", transition: "Transition", outro: "Outro" }[key];
    body = <PartForm key={key} part={key} flow={flow} set={set} assets={assets} pancartes={pancartes} />;
  } else if (type === "during") {
    title = DURING.label;
    body = <DuringForm flow={flow} set={set} onRemove={() => { set({ during: null }); onSelect(null); }} />;
  } else if (type === "after") {
    title = "After the last overlay";
    body = (
      <>
        <Field><Pick value={flow.after} onChange={(after) => set({ after })} testId="after-mode" options={[{ id: "stop", label: "Leave the screen" }, { id: "loop", label: "Start again right away" }, { id: "wait", label: "Wait, then play again" }]} /></Field>
        {flow.after === "wait" && <Field label="Wait"><Num value={flow.repeatEvery ?? 5} min={0.1} step={0.5} onChange={(repeatEvery) => set({ repeatEvery })} unit="minutes" testId="after-wait" /></Field>}
      </>
    );
  } else {
    body = (
      <>
        <Field label="Name"><Input value={flow.name || ""} onChange={(e) => set({ name: e.target.value })} data-testid="flow-name-field" /></Field>
        <div>
          <label className="flex items-center justify-between gap-3 text-sm text-zinc-700">Button to show and take off<Switch checked={!!flow.button} onCheckedChange={(button) => set({ button })} data-testid="flow-button-field" /></label>
          {flow.button && <p className="mt-1 text-xs text-zinc-500">On the Flows and Operator pages. It shows the first overlay until you press again. Triggers still work next to it.</p>}
        </div>
        <Field label="Play the overlays" hint={flow.rounds > 1 ? "Between one intro and one outro." : undefined}><Num value={flow.rounds || 1} min={1} max={100} onChange={(n) => set({ rounds: Math.round(n) })} unit={flow.rounds > 1 ? "times in a row" : "time"} testId="flow-rounds" /></Field>
        <label className="flex items-center justify-between gap-3 text-sm text-zinc-700">In a random order each time<Switch checked={!!flow.shuffle} onCheckedChange={(shuffle) => set({ shuffle })} data-testid="flow-shuffle" /></label>
        <Field label="When someone speaks or just cut by hand" hint={flow.overTalk ? undefined : "This flow then waits. When you start it by hand, it always plays."}>
          <Pick value={flow.overTalk ? "play" : "wait"} testId="flow-over-talk" onChange={(v) => set({ overTalk: v === "play" })}
            options={[{ id: "wait", label: "Wait" }, { id: "play", label: "Start anyway" }]} />
        </Field>
        <Field label="Triggered again while playing">
          <Pick value={flow.retrigger || "ignore"} onChange={(retrigger) => set({ retrigger })} testId="flow-retrigger" options={[{ id: "ignore", label: "Finish first, ignore it" }, { id: "restart", label: "Start over" }]} />
        </Field>
        <Field label="Overlays come in with">
          <Pick value={flow.entrance || "none"} onChange={(entrance) => set({ entrance })} testId="flow-entrance-field" options={TRANSITIONS.map((x) => ({ id: x, label: x === "none" ? "No animation" : x[0].toUpperCase() + x.slice(1).replace("-", " ") }))} />
        </Field>
        {flow.entrance && flow.entrance !== "none" && <Field label="Animation length"><Num value={flow.entranceDuration ?? 0.6} min={0.1} max={5} step={0.1} onChange={(entranceDuration) => set({ entranceDuration })} unit="seconds" /></Field>}
        <label className="flex items-center justify-between gap-3 text-sm text-zinc-700">Show a countdown while waiting<Switch checked={!!flow.showCountdown} onCheckedChange={(showCountdown) => set({ showCountdown })} data-testid="flow-countdown-field" /></label>
        {flow.showCountdown && <Field label="Text above the countdown" hint="Counts down to the next start on the clock."><Input value={flow.countdownLabel || ""} placeholder="Starts in" onChange={(e) => set({ countdownLabel: e.target.value })} data-testid="flow-countdown-label" /></Field>}
      </>
    );
  }
  return (
    <div className="clara-card p-5" data-testid="flow-inspector">
      <div className="flex items-center gap-2 mb-4">
        <h2 className="text-[15px] font-semibold text-zinc-900 truncate mr-auto">{title}</h2>
        {selection && <button type="button" onClick={() => onSelect(null)} className="h-8 px-3 shrink-0 rounded-full text-xs font-medium text-zinc-600 hover:bg-zinc-100">Flow settings</button>}
      </div>
      <div className="space-y-4">{body}</div>
    </div>
  );
}
