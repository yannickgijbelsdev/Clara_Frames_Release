import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { toast } from "sonner";
import { Pick, Toggle } from "@/components/fields";
import PancarteView from "@/components/PancarteView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import ShowPicker, { useGuide } from "@/components/ShowPicker";
import { TriggerForm } from "@/components/flow/Inspector";
import { KINDS, TRIGGER_TYPES, newTrigger } from "@/components/flow/kinds";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanTrigger } from "@/lib/flow";
import { bundleName, createBundle } from "@/lib/nowNext";
import { useFlowData } from "@/lib/useFlowData";

const NEW = "new";
const round = "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 disabled:opacity-30";

/** What still has to be filled in before this trigger can start something. */
const unfinished = (t) => (t?.type === "times" && !cleanTrigger(t).times.length ? "Fill in a time" : t?.type === "data" && !t.sourceId ? "Choose the data" : t?.type === "flow" && !t.flowId ? "Choose the other flow" : "");

// Not a <form>: on the Flows page it stands inside one.
/** Overlays that belong together: which ones, in which order, and when they come on screen. It becomes one flow. */
export default function BundleForm({ workspace, start = [], onClose, onDone }) {
  const { pancartes, panById, scenes, flows, sources, sourceValues, loaded } = useFlowData(workspace);
  const { guide, source } = useGuide(workspace);
  const [items, setItems] = useState(() => start.map((id) => ({ id, seconds: "10" })));
  const [adding, setAdding] = useState(!start.length);
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState(() => newTrigger("every"));
  const [limited, setLimited] = useState(false);
  const [shows, setShows] = useState([]);
  const [overTalk, setOverTalk] = useState(false);
  const [picked, setPicked] = useState(null);
  const [busy, setBusy] = useState(false);
  const made = useRef({}); // what already worked, when a later step fails

  const scene = picked || (!loaded ? "" : scenes.length === 1 ? scenes[0].id : scenes.length ? "" : NEW);
  const auto = useMemo(() => bundleName(items.map((x) => panById[x.id]?.name || "")), [items, panById]);
  const during = limited && !!trigger;
  const missing = !items.length ? "Choose the overlays" : items.some((x) => !(parseFloat(x.seconds) >= 1 && parseFloat(x.seconds) <= 3600)) ? "Fill in the seconds"
    : unfinished(trigger) || (during && !shows.length ? "Choose a programme" : during && !source ? "Waiting for Clara" : !scene ? "Choose a scene" : "");
  const toggle = (id) => setItems((l) => (l.some((x) => x.id === id) ? l.filter((x) => x.id !== id) : [...l, { id, seconds: l[l.length - 1]?.seconds || "10" }]));
  const move = (i, to) => setItems((l) => { const next = l.filter((_, k) => k !== i); next.splice(to, 0, l[i]); return next; });
  const create = async () => {
    if (busy || missing) return;
    setBusy(true);
    try {
      await createBundle({ workspace, name: name.trim() || auto, items: items.map((x) => ({ id: x.id, seconds: parseFloat(x.seconds) })), trigger, during: during ? { sourceId: source, shows } : null, overTalk, scene, made: made.current });
      onDone();
    } catch (err) { toast.error("Could not make this. Try again."); setBusy(false); }
  };

  return (
    <div className="min-w-0 space-y-5" data-testid="bundle-form">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-zinc-900">Which overlays, in this order</p>
          <button type="button" aria-expanded={adding} onClick={() => setAdding(!adding)} data-testid="bundle-add" className="h-8 rounded-full px-3 text-xs font-medium text-brand-600 hover:bg-brand-50">{adding ? "Hide the others" : "Add overlays"}</button>
        </div>
        {adding && (loaded && !pancartes.length ? <p className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500">No overlays yet. Make one on the Overlays page first.</p> : (
          <div className="grid max-h-60 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3" role="group" aria-label="Overlays">
            {pancartes.map((p) => {
              const at = items.findIndex((x) => x.id === p.id);
              return (
                <button key={p.id} type="button" aria-pressed={at >= 0} onClick={() => toggle(p.id)} data-testid={`bundle-pick-${p.id}`}
                  className={`rounded-2xl border p-1.5 text-left ${at >= 0 ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
                  <span className="relative block aspect-video overflow-hidden rounded-xl bg-zinc-700">
                    <PancarteView pancarte={p} sourceValues={sourceValues} />
                    {at >= 0 && <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{at + 1}</span>}
                  </span>
                  <span className="block truncate px-1 pb-0.5 pt-1.5 text-[13px] font-medium text-zinc-900">{p.name}</span>
                </button>
              );
            })}
          </div>
        ))}
        {items.length > 0 && <ol className="divide-y divide-zinc-200 rounded-2xl border border-zinc-200">
          {items.map((x, i) => {
            const label = panById[x.id]?.name || "Overlay";
            return (
              <li key={x.id} className="flex items-center gap-2 p-2" data-testid={`bundle-item-${i}`}>
                <span className="relative hidden aspect-video w-16 shrink-0 overflow-hidden rounded-lg bg-zinc-700 sm:block">{panById[x.id] && <PancarteView pancarte={panById[x.id]} sourceValues={sourceValues} />}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-900">{label}</span>
                <Input type="number" min={1} max={3600} value={x.seconds} aria-label={`Seconds for ${label}`} onChange={(e) => setItems((l) => l.map((y, k) => (k === i ? { ...y, seconds: e.target.value } : y)))} className="h-8 w-16 px-2" data-testid={`bundle-seconds-${i}`} />
                <span className="text-xs text-zinc-500">sec</span>
                <button type="button" disabled={i === 0} aria-label={`Move ${label} up`} onClick={() => move(i, i - 1)} className={round}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" disabled={i === items.length - 1} aria-label={`Move ${label} down`} onClick={() => move(i, i + 1)} className={round}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" aria-label={`Take ${label} out`} onClick={() => toggle(x.id)} className={round}><X className="h-4 w-4" /></button>
              </li>
            );
          })}
        </ol>}
      </div>

      <div className="space-y-3">
        <p className="text-sm font-medium text-zinc-900">When do they come on screen?</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="When">
          {[...TRIGGER_TYPES, "manual"].map((t) => {
            const k = KINDS[t], on = (trigger?.type || "manual") === t;
            return (
              <button key={t} type="button" aria-pressed={on} onClick={() => !on && setTrigger(t === "manual" ? null : newTrigger(t))} data-testid={`new-flow-${t}`}
                className={`flex items-start gap-2.5 rounded-2xl border p-2.5 text-left ${on ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${k.tint}`}><k.icon className="h-4 w-4" /></span>
                <span><span className="block text-[13px] font-medium text-zinc-900">{k.label}</span><span className="block text-xs text-zinc-500">{t === "always" && items.length > 1 ? "They take turns, all the time" : k.hint}</span></span>
              </button>
            );
          })}
        </div>
        {trigger && trigger.type !== "always" && <div className="space-y-4 rounded-2xl border border-zinc-200 p-4">
          <TriggerForm t={trigger} set={(patch) => setTrigger((t) => ({ ...t, ...patch }))} sources={sources} sourceValues={sourceValues} flows={flows} scenes={scenes.map((s) => (s.id === scene ? { ...s, flows: [...(s.flows || []), { flow_id: NEW }] } : s))} flowId={NEW} />
        </div>}
        {trigger && <>
          <Toggle label="Only during a programme from Clara" checked={limited} onChange={setLimited} testId="bundle-during" />
          {limited && <ShowPicker during guide={guide} chosen={shows} onChange={setShows} />}
          <Toggle label="Also start while someone speaks" checked={overTalk} onChange={setOverTalk} testId="bundle-over-talk" />
          {!overTalk && <p className="text-xs text-zinc-500">Otherwise it waits until nobody speaks, and until 5 minutes after a cut by hand.</p>}
        </>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="bundle-name" className="text-[13px]">Name</Label><Input id="bundle-name" data-testid="bundle-name" value={name} placeholder={auto || "For example New Year"} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} onChange={(e) => setName(e.target.value)} /></div>
        <Pick label="In scene" value={scene || undefined} onChange={setPicked} testId="bundle-scene" options={[...scenes.map((s) => [s.id, s.name]), [NEW, "A new scene"]]} />
      </div>
      {scene === NEW && <p className="text-xs text-zinc-500">The new scene gets the same name. Put its link in vMix, or choose it for your broadcast.</p>}

      <div className="flex items-center justify-end gap-2">
        {missing && <span className="mr-auto text-xs text-zinc-500">{missing}</span>}
        <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton type="button" onClick={create} disabled={busy || !!missing} data-testid="bundle-create">{busy ? "Making…" : "Create flow"}</PrimaryButton>
      </div>
    </div>
  );
}

export function BundleDialog({ onClose, ...props }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Bundle overlays in a flow</DialogTitle></DialogHeader>
        <BundleForm onClose={onClose} {...props} />
      </DialogContent>
    </Dialog>
  );
}
