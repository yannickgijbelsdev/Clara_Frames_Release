import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { EmptyState, Section } from "@/components/shell/Overview";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import PancarteView from "@/components/PancarteView";
import { useWorkspace } from "@/context/WorkspaceContext";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { CalendarDays, Check, Layers, Plus, Pencil, Trash2, Copy, Music, Radio, Link2 } from "lucide-react";
import { BundleDialog } from "@/components/flow/BundleForm";
import Film from "@/components/flow/Film";
import ShowVisuals from "@/components/flow/ShowVisuals";
import TemplateSetup from "@/components/flow/TemplateSetup";
import { TriggerChips } from "@/components/flow/TriggerChip";
import SnowButton from "@/components/SnowButton";
import ShowsDialog from "@/components/ShowsDialog";
import { PageTabs } from "@/components/shell/PageHeader";
import { flowOverlayIds } from "@/lib/flow";
import { useFlowData } from "@/lib/useFlowData";
import { newCanvas, useBranded, useBranding } from "@/lib/branding";
import { createForShows, createFromTemplate, designIn, withShows } from "@/lib/nowNext";
import { GUIDE_PRESETS, NEXT_PRESETS, SHOW_PRESETS, withPhoto } from "@/lib/nowPlaying";
import { BACKEND } from "@/lib/api";
import LiveViewDialog from "@/components/LiveViewDialog";

const KINDS = {
  one: { name: "", hint: "Looks like “Nu live”, for a show that you choose. Every show that you tick gets an overlay of its own." },
  guide: { name: "Shows", hint: "Several shows on one overlay. Choose a template, and then which shows from Clara are on it." },
  next: { name: "Now and next", hint: "The presenter who is live and the one who comes after." },
  visuals: { name: "", hint: "Pictures, videos or overlays that are only on screen while a programme from Clara is on." },
  empty: { name: "", hint: "Start with two texts and add everything yourself." },
};

function NewOverlay({ workspace, onClose, onMade }) {
  const nav = useNavigate();
  const branding = useBranding();
  const [kind, setKind] = useState("one");
  const [name, setName] = useState(KINDS.one.name);
  const [chosen, setChosen] = useState({});
  const [shows, setShows] = useState([]);
  const [each, setEach] = useState([]); // the shows that get an overlay of their own
  const [left, setLeft] = useState(0);
  const [scenes, setScenes] = useState([]);
  const [picked, setPicked] = useState(null); // null: nobody chose yet
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState("rings");
  const one = kind === "one";
  const presets = { one: useBranded(SHOW_PRESETS).map((p) => withPhoto(p, photo)), guide: useBranded(GUIDE_PRESETS), next: useBranded(NEXT_PRESETS) }[kind];
  const preset = presets && (presets.find((p) => p.id === chosen[kind]) || presets[0]);
  const scene = picked === null && scenes.length === 1 ? scenes[0].id : picked || "";
  useEffect(() => { api.get(`/scenes?workspace_id=${workspace}`).then(({ data }) => setScenes(data)).catch(() => {}); }, [workspace]);

  const made = useRef(new Set()); // what already worked, when a later one fails
  const ready = one ? each.length > 0 : !!name.trim();
  const create = async (e) => {
    e.preventDefault();
    if (busy || !ready || kind === "visuals") return;
    setBusy(true);
    try {
      if (one) {
        const todo = each.filter((k) => !made.current.has(k));
        setLeft(todo.length);
        await createForShows({ workspace, preset, shows: todo, scene, done: (k) => { made.current.add(k); setLeft((n) => n - 1); } });
        toast.success(scene ? "Ready. The buttons to show them are on the Flows page." : each.length === 1 ? "Overlay made" : `${each.length} overlays made`);
        onMade(); onClose();
        return;
      }
      if (preset) {
        await createFromTemplate({ workspace, name: name.trim(), preset: withShows(preset, shows), scene, flow: !!scene });
        toast.success(scene ? "Ready. The button to show it is on the Flows page." : "Overlay made");
        onMade(); onClose();
        return;
      }
      const { data } = await api.post("/pancartes", {
        name: name.trim(), width: 1920, height: 1080, workspace_id: workspace, ...newCanvas([
          { x: 140, y: 760, w: 1100, h: 140,
            props: { name: "title", text: "Jane Doe" }, style: { color: "#ffffff", fontSize: 96, fontWeight: 800, fontFamily: "'Outfit', sans-serif" } },
          { x: 140, y: 900, w: 1100, h: 90,
            props: { name: "subtitle", text: "Host" }, style: { color: "#c9d0ee", fontSize: 52, fontWeight: 500, fontFamily: "'Plus Jakarta Sans', sans-serif" } },
        ], branding),
      });
      nav(`/overlays/${data.id}`);
    } catch (err) { toast.error("Could not make the overlay"); setBusy(false); }
  };
  const change = (k) => { setKind(k); setName((n) => (!n || Object.values(KINDS).some((x) => x.name === n) ? KINDS[k].name : n)); };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>New overlay</DialogTitle></DialogHeader>
        <form onSubmit={create} className="min-w-0 space-y-4">
          <div>
            <PageTabs value={kind} onChange={change} tabs={[{ id: "one", label: "One per show", testId: "new-overlay-one" }, { id: "guide", label: "Shows together", testId: "new-overlay-shows" }, { id: "next", label: "Now and next", testId: "new-overlay-next" }, { id: "visuals", label: "During a programme", testId: "new-overlay-visuals" }, { id: "empty", label: "Empty", testId: "new-overlay-empty" }]} />
            <p className="mt-2 text-xs text-zinc-500">{KINDS[kind].hint}</p>
          </div>
          {kind === "visuals" ? <ShowVisuals workspace={workspace} scenes={scenes} onClose={onClose} onDone={() => { toast.success("Ready. You can change it on the Flows page."); onMade(); onClose(); }} /> : <>
          {!one && <div className="space-y-1.5"><Label htmlFor="overlay-name">Overlay name</Label>
            <Input id="overlay-name" data-testid="pancarte-name-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Presenter card" /></div>}
          {preset && <TemplateSetup key={kind} workspace={workspace} presets={presets} preset={preset} onPreset={(p) => setChosen((c) => ({ ...c, [kind]: p.id }))}
            each={one} photo={photo} onPhoto={setPhoto} shows={one ? each : shows} onShows={one ? setEach : setShows} scenes={scenes} scene={scene} onScene={setPicked} optional />}
          <div className="flex justify-end gap-2 pt-1">
            <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
            <PrimaryButton type="submit" data-testid="create-pancarte-confirm" disabled={busy || !ready}>{busy && left > 1 ? `Still ${left} to make` : one && each.length > 1 ? `Create ${each.length} overlays` : "Create"}</PrimaryButton>
          </div>
          </>}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Pancartes() {
  const nav = useNavigate();
  const { current } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [designs, setDesigns] = useState([]);
  const [editing, setEditing] = useState(null);
  const [liveItem, setLiveItem] = useState(null);
  const { pancartes: items, flows, scenes, panById, ctx, sourceValues, loaded, reload } = useFlowData(current);
  const [ticked, setTicked] = useState([]); // in the order in which they will play
  const [bundling, setBundling] = useState(false);
  const chosen = ticked.filter((id) => panById[id]);
  const bundles = flows.filter((f) => flowOverlayIds(f).length > 1);
  const tick = (id) => setTicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  const loadDesigns = () => { if (current) api.get(`/now-playing?workspace_id=${current}`).then(({ data }) => setDesigns(data)).catch(() => {}); };
  // The design with the programme on an overlay, when it has one.
  const guideOf = (p) => designs.find((d) => d.id === designIn(p) && (d.style?.content === "schedule" || (d.style?.content === "presenter" && d.style.ofShow)));
  const load = () => { reload(); loadDesigns(); };
  useEffect(() => { loadDesigns(); setTicked([]); }, [current]);

  const duplicate = async (p) => {
    const { data } = await api.post("/pancartes", { name: `${p.name} copy`, width: p.width, height: p.height, background: p.background, elements: p.elements, workspace_id: current });
    toast.success("Overlay duplicated"); load();
  };
  const remove = async (id) => { await api.delete(`/pancartes/${id}`); toast.success("Overlay deleted"); load(); };
  const copyLink = (p) => { try { navigator.clipboard.writeText(`${BACKEND}/api/public/overlay/${p.public_token}/overlay`); toast.success("vMix overlay link copied"); } catch (e) { toast.error("Could not copy"); } };

  if (!loaded) return <AppLayout loading />;
  return (
    <AppLayout title="Overlays" subtitle={`${items.length} overlay design(s) · each with its own vMix link, reusable across flows & scenes`}
      actions={<div className="flex items-center gap-2">
        <SnowButton workspaceId={current} values={sourceValues} />
        <SecondaryButton icon={Music} data-testid="np-template-btn" onClick={() => nav("/now-playing")}>Now playing designs</SecondaryButton>
        {items.length > 0 && <SecondaryButton icon={Layers} data-testid="bundle-btn" onClick={() => setBundling(true)}>Bundle</SecondaryButton>}
        <PrimaryButton icon={Plus} data-testid="new-pancarte-btn" onClick={() => setOpen(true)}>New overlay</PrimaryButton>
      </div>}>

      {bundles.length > 0 && (
        <div className="mb-7"><Section title="Bundles" hint="Overlays that play together in a flow, and when.">
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {bundles.map((f) => {
              const inScenes = scenes.filter((s) => (s.flows || []).some((p) => p.flow_id === f.id));
              return (
                <button key={f.id} type="button" onClick={() => nav(`/flows/${f.id}`)} data-testid={`bundle-card-${f.id}`} className="clara-card grid grid-cols-1 items-center gap-3 p-4 text-left sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                  <span className="min-w-0 space-y-1.5">
                    <span className="block truncate text-sm font-semibold text-zinc-900">{f.name}</span>
                    <span className={`block truncate text-xs ${inScenes.length ? "text-zinc-500" : "text-amber-700"}`}>{inScenes.length ? `In ${inScenes.map((s) => s.name).join(", ")}` : "Not in a scene yet"}</span>
                    <TriggerChips flow={f} ctx={ctx} max={2} />
                  </span>
                  <Film flow={f} panById={panById} sourceValues={sourceValues} />
                </button>
              );
            })}
          </div>
        </Section></div>
      )}

      {items.length === 0 ? (
        <EmptyState title="No overlays yet" hint="Choose a template with the shows from Clara, or design one with your own background, images and texts." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {items.map((p, i) => (
            <motion.div key={p.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
              data-testid={`pancarte-card-${p.id}`}
              className={`clara-card clara-lift overflow-hidden ${chosen.includes(p.id) ? "ring-2 ring-brand-500" : ""}`}>
              <div className="p-3 bg-zinc-100">
                <div className="relative w-full rounded-2xl overflow-hidden ring-1 ring-zinc-200" style={{ aspectRatio: `${p.width || 1920} / ${p.height || 1080}` }}>
                  <PancarteView pancarte={p} sourceValues={sourceValues} />
                  <button type="button" role="checkbox" aria-checked={chosen.includes(p.id)} aria-label={`Choose ${p.name} for a bundle`} title="Choose for a bundle" onClick={() => tick(p.id)} data-testid={`tick-pancarte-${p.id}`}
                    className={`absolute left-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-semibold text-white ${chosen.includes(p.id) ? "border-brand-600 bg-brand-600" : "bg-black/40 hover:bg-black/60"}`} style={chosen.includes(p.id) ? undefined : { borderColor: "#fff" }}>
                    {chosen.includes(p.id) ? (chosen.length > 1 ? chosen.indexOf(p.id) + 1 : <Check className="h-4 w-4" />) : null}
                  </button>
                </div>
              </div>
              <div className="p-4 flex flex-wrap items-center gap-x-1.5 gap-y-2">
                <div className="basis-full min-w-0 px-1">
                  <div className="font-semibold text-zinc-900 truncate">{p.name}</div>
                  <div className="text-xs text-zinc-400">{(p.elements || []).length} element(s)</div>
                </div>
                <button data-testid={`live-pancarte-${p.id}`} onClick={() => setLiveItem(p)} title="Live view (vMix)" className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-brand-50 hover:text-brand-600 transition-colors"><Radio className="h-4 w-4" /></button>
                <button data-testid={`link-pancarte-${p.id}`} onClick={() => copyLink(p)} title="Copy vMix link" className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 transition-colors"><Link2 className="h-4 w-4" /></button>
                <button data-testid={`dup-pancarte-${p.id}`} onClick={() => duplicate(p)} className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 transition-colors"><Copy className="h-4 w-4" /></button>
                <SecondaryButton className="ml-auto" icon={Pencil} data-testid={`edit-pancarte-${p.id}`} onClick={() => nav(`/overlays/${p.id}`)}>Edit</SecondaryButton>
                {guideOf(p) && <SecondaryButton icon={CalendarDays} data-testid={`shows-pancarte-${p.id}`} onClick={() => setEditing(guideOf(p))}>{guideOf(p).style.ofShow && guideOf(p).style.content === "presenter" ? "Show" : "Shows"}</SecondaryButton>}
                <button data-testid={`del-pancarte-${p.id}`} onClick={() => remove(p.id)} className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"><Trash2 className="h-4 w-4" /></button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {chosen.length > 0 && (
        <div className="sticky bottom-5 z-20 mt-5 flex justify-center">
          <div className="clara-card flex flex-wrap items-center gap-2 px-4 py-3 shadow-lg" data-testid="bundle-bar">
            <span className="mr-2 text-sm font-medium text-zinc-900">{chosen.length === 1 ? "1 overlay chosen" : `${chosen.length} overlays chosen`}</span>
            <SecondaryButton onClick={() => setTicked([])}>Clear</SecondaryButton>
            <PrimaryButton icon={Layers} data-testid="bundle-chosen" onClick={() => setBundling(true)}>{chosen.length === 1 ? "Make a flow" : "Bundle in a flow"}</PrimaryButton>
          </div>
        </div>
      )}
      {bundling && <BundleDialog workspace={current} start={chosen} onClose={() => setBundling(false)} onDone={() => { toast.success("Flow made. Click it to change anything."); setBundling(false); setTicked([]); load(); }} />}
      {open && <NewOverlay workspace={current} onClose={() => setOpen(false)} onMade={load} />}
      {editing && <ShowsDialog design={editing} onClose={() => { setEditing(null); loadDesigns(); }} />}

      <LiveViewDialog open={!!liveItem} onOpenChange={(o) => !o && setLiveItem(null)}
        token={liveItem?.public_token} name={liveItem?.name} kind="overlay" />
    </AppLayout>
  );
}
