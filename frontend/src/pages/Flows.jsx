import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, MoreHorizontal, Play, Radio, Shuffle, Square } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import AutoHold from "@/components/flow/AutoHold";
import FlowButtons from "@/components/flow/FlowButtons";
import ShowVisuals from "@/components/flow/ShowVisuals";
import TemplateSetup from "@/components/flow/TemplateSetup";
import { EmptyState, Pill, RowButton, Section } from "@/components/shell/Overview";
import { PageTabs } from "@/components/shell/PageHeader";
import ShowList, { useShows } from "@/components/show/ShowList";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import PancarteView from "@/components/PancarteView";
import { KINDS, TRIGGER_TYPES, newTrigger } from "@/components/flow/kinds";
import { TriggerChips } from "@/components/flow/TriggerChip";
import { useFlowControls } from "@/components/flow/useFlowControls";
import { useWorkspace } from "@/context/WorkspaceContext";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WHOLE_SHOW, describeAfter, flowAfter, flowSeconds, flowSteps, flowTriggers, flowWindows, nextOnMs } from "@/lib/flow";
import { useBranded } from "@/lib/branding";
import { createForShows, createFromTemplate, withShows } from "@/lib/nowNext";
import { GUIDE_PRESETS, NEXT_PRESETS, SHOW_PRESETS, withPhoto } from "@/lib/nowPlaying";
import { fmtCountdown, fmtLength } from "@/lib/schedule";
import { exampleShow, newBlock } from "@/lib/show";
import { useFlowData, useNow } from "@/lib/useFlowData";

// Flows that come from a template, with their design and overlay.
const TEMPLATES = {
  one: { name: "", hint: "Looks like “Nu live”, for a show that you choose. Every show that you tick gets an overlay and a button of its own." },
  next: { name: "Now and next", hint: "The presenter who is live and the one who comes after, with a button to show and take off." },
  guide: { name: "Programme", hint: "The shows from Clara: of today, of the whole week, or only the ones you choose. With a button to show and take off." },
};

/** The overlays of a flow side by side, as wide as the time they get. */
function Film({ flow, panById, sourceValues }) {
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

function NewFlow({ open, onClose, workspaceId, scenes, onCreated }) {
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [type, setType] = useState("every");
  const [what, setWhat] = useState("show");
  const [example, setExample] = useState(true);
  const [chosen, setChosen] = useState({});
  const [photo, setPhoto] = useState("rings");
  const one = what === "one";
  const presets = { one: useBranded(SHOW_PRESETS).map((p) => withPhoto(p, photo)), next: useBranded(NEXT_PRESETS), guide: useBranded(GUIDE_PRESETS) }[what];
  const template = TEMPLATES[what], preset = presets && (presets.find((p) => p.id === chosen[what]) || presets[0]);
  const [chosenShows, setChosenShows] = useState([]);
  const [picked, setPicked] = useState("");
  const [each, setEach] = useState([]); // the shows that get one of their own
  const made = useRef(new Set()); // what already worked, when a later one fails
  const [busy, setBusy] = useState(false);
  const scene = scenes.some((s) => s.id === picked) ? picked : scenes.length === 1 ? scenes[0].id : "";
  const list = (path) => api.get(`${path}?workspace_id=${workspaceId}`).then(({ data }) => data).catch(() => []);
  const ready = one ? each.length > 0 : !!name.trim();
  const create = async (e) => {
    e.preventDefault();
    if (busy || !ready || what === "visuals") return;
    setBusy(true);
    try {
      if (one) {
        await createForShows({ workspace: workspaceId, preset, shows: each.filter((k) => !made.current.has(k)), scene, done: (k) => made.current.add(k) });
        toast.success(scene ? "Ready. The buttons are at the top of this page." : "Overlays made. Without a scene they have no button yet.");
        onCreated(); onClose();
        return;
      }
      if (template) {
        await createFromTemplate({ workspace: workspaceId, name: name.trim(), preset: withShows(preset, chosenShows), scene });
        toast.success("Ready. Its button is at the top of this page.");
        onCreated(); onClose();
        return;
      }
      if (what === "show") {
        const [scenes, walls, designs, studio] = example ? await Promise.all([...["/scenes", "/screens", "/now-playing"].map(list), api.get("/studio/inputs").then(({ data }) => data).catch(() => ({}))]) : [];
        const { data } = await api.post("/shows", { name: name.trim(), workspace_id: workspaceId, ...(example ? exampleShow({ scenes, walls, designs, studios: studio.studios }) : { blocks: [newBlock("start")] }) });
        nav(`/shows/${data.id}`);
        return;
      }
      const { data } = await api.post("/flows", {
        name: name.trim(), workspace_id: workspaceId, interval: 5, entrance: "fade", entranceDuration: 0.6,
        triggers: type === "manual" ? [] : [newTrigger(type)], after: type === "always" ? "loop" : "stop",
      });
      nav(`/flows/${data.id}`);
    } catch (err) { toast.error("Could not create the flow"); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>New flow</DialogTitle></DialogHeader>
        <form onSubmit={create} className="min-w-0 space-y-4">
          <div>
            <PageTabs value={what} onChange={(v) => { setWhat(v); setName((n) => (!n || Object.values(TEMPLATES).some((t) => t.name === n) ? TEMPLATES[v]?.name || "" : n)); }} tabs={[{ id: "show", label: "Whole show", testId: "new-what-show" }, { id: "overlays", label: "Only overlays", testId: "new-what-overlays" }, { id: "visuals", label: "During a programme", testId: "new-what-visuals" }, { id: "next", label: "Now and next", testId: "new-what-next" }, { id: "one", label: "One per show", testId: "new-what-one" }, { id: "guide", label: "Programme", testId: "new-what-guide" }]} />
            <p className="text-xs text-zinc-500 mt-2">{template ? template.hint : what === "visuals" ? "Pictures, videos or overlays that are only on screen while a programme from Clara is on." : what === "show" ? "Draw what the cameras, overlays, player, screens and sound do, from start to end." : "Overlays that come on screen by themselves, on the clock or on a new song."}</p>
          </div>
          {what === "visuals" ? <ShowVisuals workspace={workspaceId} scenes={scenes} onClose={onClose} onDone={() => { toast.success("Ready. It follows the schedule of Clara."); onCreated(); onClose(); }} /> : <>
          {!one && <div className="space-y-1.5"><Label htmlFor="flow-name">Name</Label>
            <Input id="flow-name" data-testid="flow-name-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={what === "show" ? "For example Morning show" : "For example New song"} autoFocus /></div>}
          {template ? <TemplateSetup key={what} workspace={workspaceId} each={one} photo={photo} onPhoto={setPhoto} shows={one ? each : chosenShows} onShows={one ? setEach : setChosenShows} presets={presets} preset={preset} onPreset={(p) => setChosen((c) => ({ ...c, [what]: p.id }))} scenes={scenes} scene={scene} onScene={setPicked} /> : what === "show" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[[true, "Start with an example", "An opening with camera, name, player and screens to change"], [false, "Start empty", "Only the Start block"]].map(([v, label, hint]) => (
                <button key={label} type="button" aria-pressed={example === v} onClick={() => setExample(v)} data-testid={v ? "new-show-example" : "new-show-empty"}
                  className={`p-3 rounded-2xl border text-left ${example === v ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
                  <span className="block text-[13px] font-medium text-zinc-900">{label}</span><span className="block text-xs text-zinc-500">{hint}</span>
                </button>
              ))}
            </div>
          ) : <div>
            <p className="text-sm font-medium text-zinc-900 mb-2">What starts it?</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[...TRIGGER_TYPES, "manual"].map((t) => {
                const k = KINDS[t];
                return (
                  <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)} data-testid={`new-flow-${t}`}
                    className={`flex items-start gap-2.5 p-2.5 rounded-2xl border text-left ${type === t ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
                    <span className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ${k.tint}`}><k.icon className="w-4 h-4" /></span>
                    <span><span className="block text-[13px] font-medium text-zinc-900">{k.label}</span><span className="block text-xs text-zinc-500">{k.hint}</span></span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-zinc-500 mt-2">You can add more triggers later.</p>
          </div>}
          <div className="flex justify-end gap-2">
            <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
            <PrimaryButton type="submit" data-testid="create-flow-confirm" disabled={busy || !ready || (!!template && scenes.length > 0 && !scene)}>Create</PrimaryButton>
          </div>
          </>}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Flows() {
  const nav = useNavigate();
  const { current } = useWorkspace();
  const { flows, scenes, panById, ctx, sourceValues, loaded, reload, patchFlow } = useFlowData(current);
  const now = useNow();
  const controls = useFlowControls(patchFlow);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState(null);
  const { shows, reload: reloadShows } = useShows(current);
  // Somebody else can press the same buttons, also on a Stream Deck.
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, [reload]);

  const duplicate = async (f) => {
    try { await api.post(`/flows/${f.id}/duplicate`); toast.success("Flow duplicated"); reload(); }
    catch (e) { toast.error("Duplicate failed"); }
  };
  const remove = async () => {
    try {
      await api.delete(`/${removing.types ? "shows" : "flows"}/${removing.id}`);
      toast.success(removing.types ? "Show deleted" : "Flow deleted"); reload(); reloadShows();
    }
    catch (e) { toast.error("Delete failed"); }
    setRemoving(null);
  };
  const placedIn = (f) => scenes.filter((s) => (s.flows || []).some((p) => p.flow_id === f.id));
  const dependents = removing ? flows.filter((f) => flowTriggers(f).some((t) => t.type === "flow" && t.flowId === removing.id)) : [];

  if (!loaded || !shows) return <AppLayout loading />;
  return (
    <AppLayout title="Flows" subtitle="What starts, what plays and what happens after"
      actions={<><SecondaryButton onClick={() => nav("/timeline")}>Timeline</SecondaryButton><PrimaryButton data-testid="new-flow-btn" onClick={() => setCreating(true)}>New flow</PrimaryButton></>}>
      {flows.length + shows.length > 0 && <div className="mb-6"><AutoHold workspaceId={current} /></div>}
      {flows.some((f) => f.button) && <div className="mb-7"><FlowButtons flows={flows} scenes={scenes} panById={panById} sourceValues={sourceValues} onChange={patchFlow} /></div>}
      {shows.length > 0 && <div className="mb-7"><ShowList shows={shows} reload={reloadShows} onRemove={setRemoving} /></div>}
      {flows.length + shows.length === 0 && (
        <EmptyState title="No flows yet" hint="Draw a whole show with cameras, overlays, player and screens, or let overlays come on screen by themselves." />
      )}
      {flows.length > 0 && (
        <Section title="Only overlays" hint="These come on screen by themselves. A show can play them too."><div className="space-y-3 clara-stagger">
          {flows.map((f) => {
            const scenesOf = placedIn(f), next = f.paused ? null : nextOnMs(f, now, flowWindows(f, sourceValues)), then = describeAfter(f);
            const total = flowSeconds(f), whole = f.during && (flowAfter(f) === "loop" || total >= WHOLE_SHOW);
            return (
              <div key={f.id} data-testid={`flow-card-${f.id}`} className="clara-card p-4 flex flex-col lg:flex-row lg:items-center gap-3">
                <button type="button" onClick={() => nav(`/flows/${f.id}`)} className="min-w-0 flex-1 text-left grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_16px_minmax(0,1.4fr)_16px_minmax(0,.8fr)] items-center gap-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-zinc-900 truncate">{f.name}</span>
                    <span className={`block text-xs truncate ${scenesOf.length ? "text-zinc-500" : "text-amber-700"}`}>{scenesOf.length ? `In ${scenesOf.map((s) => s.name).join(", ")}` : "Not in a scene yet"}</span>
                  </span>
                  <TriggerChips flow={f} ctx={ctx} max={3} />
                  <ArrowRight className="hidden lg:block w-4 h-4 text-zinc-400" />
                  <Film flow={f} panById={panById} sourceValues={sourceValues} />
                  <ArrowRight className="hidden lg:block w-4 h-4 text-zinc-400" />
                  <span className="min-w-0">
                    <span className="block text-[13px] text-zinc-900 truncate">{whole ? "Leaves the screen" : then.title}</span>
                    <span className="block text-xs text-zinc-500 truncate">{whole ? "when the programme ends" : total ? `after ${fmtLength(total)}` : ""}</span>
                  </span>
                </button>
                <div className="flex items-center gap-1.5 lg:w-[240px] lg:justify-end shrink-0">
                  <span className="mr-auto lg:mr-1">{f.live?.state === "live" ? <Pill tone="red" live>Live</Pill> : f.paused ? <Pill tone="amber">Stopped</Pill> : next ? <Pill tone="blue"><span className="tabular-nums">in {fmtCountdown(next - now)}</span></Pill> : null}</span>
                  {f.paused ? <RowButton onClick={() => controls.resume(f)} data-testid={`resume-${f.id}`}>Resume</RowButton> : (
                    <>
                      <RowButton icon={Play} disabled={!total || !scenesOf.length} aria-label={`Play ${f.name} now`} title="Play on time" onClick={() => controls.play(f)} data-testid={`play-${f.id}`} />
                      <RowButton icon={Square} aria-label={`Stop ${f.name}`} title="Stop" onClick={() => controls.stop(f)} data-testid={`stop-${f.id}`} />
                    </>
                  )}
                  <RowButton icon={Radio} disabled={!total || !scenesOf.length} aria-label={`Play ${f.name} live`} title="Play live" onClick={() => nav(`/flows/${f.id}/live`)} data-testid={`live-${f.id}`} />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><RowButton icon={MoreHorizontal} aria-label={`More for ${f.name}`} data-testid={`more-${f.id}`} /></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => duplicate(f)} data-testid={`dup-flow-${f.id}`}>Duplicate</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setRemoving(f)} className="text-rose-600" data-testid={`del-flow-${f.id}`}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            );
          })}
        </div></Section>
      )}

      <NewFlow open={creating} onClose={() => setCreating(false)} workspaceId={current} scenes={scenes} onCreated={reload} />
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing?.types ? "What it uses stays, only the drawing goes away." : "The overlays in it stay."}{dependents.length > 0 && ` ${dependents.map((f) => f.name).join(", ")} will no longer start after it.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} data-testid="confirm-delete-flow">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
