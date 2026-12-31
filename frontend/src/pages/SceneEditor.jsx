import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Eye, EyeOff, Film, PaintBucket } from "lucide-react";
import api, { BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { SecondaryButton } from "@/components/PrimaryButton";
import { Toggle } from "@/components/fields";
import { SafeAreaBar } from "@/components/SafeArea";
import SceneCanvas from "@/components/SceneCanvas";
import ElementInspector from "@/components/ElementInspector";
import LayersPanel from "@/components/LayersPanel";
import UndoRedo from "@/components/UndoRedo";
import LiveViewDialog from "@/components/LiveViewDialog";
import AddMenu from "@/components/scene/AddMenu";
import BackgroundPanel from "@/components/scene/BackgroundPanel";
import FlowPanel from "@/components/scene/FlowPanel";
import VmixButton, { copyText } from "@/components/scene/VmixButton";
import { injectFontFaces } from "@/lib/fonts";
import { logoFor, newElement, useBranding } from "@/lib/branding";
import { elementLabel, uid } from "@/lib/elementDefs";
import { flowOverlayIds } from "@/lib/flow";
import { spotOf } from "@/lib/layers";
import { fixScene, itemOf, keepInside, placeNew, sceneProblems, useSafeArea } from "@/lib/safeArea";
import { SaveState, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
// Hands back the same scene when nothing changed, so a plain click is not an edit.
const patchIn = (scene, key, id, patch) => {
  const item = (scene[key] || []).find((x) => x.id === id);
  if (!item || Object.keys(patch).every((k) => item[k] === patch[k])) return scene;
  return { ...scene, [key]: scene[key].map((x) => (x === item ? { ...x, ...patch } : x)) };
};

export default function SceneEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const history = useHistory();
  const { value: scene, set: setScene, reset } = history;
  const [sources, setSources] = useState([]);
  const [overlays, setOverlays] = useState([]);
  const [customFonts, setCustomFonts] = useState([]);
  const [sourceValues, setSourceValues] = useState({});
  const [formsList, setFormsList] = useState([]);
  const [flows, setFlows] = useState([]);
  const [pancartes, setPancartes] = useState([]);
  const [selected, setSelected] = useState(null); // { kind: "el" | "flow", id }; null = the background
  const [liveOpen, setLiveOpen] = useState(false);
  const [showFlows, setShowFlows] = useState(false);
  const [safe, setSafe] = useSafeArea();

  useEffect(() => {
    api.get(`/scenes/${id}`).then(({ data }) => reset(data)).catch(() => { toast.error("Scene not found"); nav("/scenes"); });
    api.get("/sources").then(({ data }) => setSources(data)).catch(() => {});
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ws = scene?.workspace_id;
  const branding = useBranding(ws);
  useEffect(() => {
    if (!ws) return undefined;
    const load = (path, put) => api.get(`/${path}?workspace_id=${ws}`).then(({ data }) => put(data)).catch(() => {});
    load("flows", setFlows);
    load("pancartes", setPancartes);
    load("overlays", setOverlays);
    load("fonts", (data) => { setCustomFonts(data); injectFontFaces(data); });
    load("forms", setFormsList);
    const values = () => load("sources/values", setSourceValues);
    values();
    const t = setInterval(values, 15000);
    return () => clearInterval(t);
  }, [ws]);

  const pancartesById = useMemo(() => Object.fromEntries(pancartes.map((p) => [p.id, p])), [pancartes]);
  const flowsData = useMemo(() => Object.fromEntries(flows.map((f) => [f.id, { flow: f, pancartes: flowOverlayIds(f).map((pid) => pancartesById[pid]).filter(Boolean) }])), [flows, pancartesById]);
  const flowCtx = { flows: Object.fromEntries(flows.map((f) => [f.id, f])), sources: Object.fromEntries(sources.map((s) => [s.id, s])) };

  const placements = scene?.flows || [];
  const sel = selected?.kind === "el" ? scene?.elements.find((e) => e.id === selected.id) : null;
  const selFlow = selected?.kind === "flow" ? placements.find((f) => f.id === selected.id) : null;
  const selectEl = useCallback((elId) => setSelected(elId ? { kind: "el", id: elId } : null), []);
  const selectFlow = useCallback((fid) => setSelected(fid ? { kind: "flow", id: fid } : null), []);

  const updateEl = useCallback((elId, patch) => setScene((s) => patchIn(s, "elements", elId, patch)), [setScene]);
  const updateFlow = useCallback((fid, patch) => setScene((s) => patchIn(s, "flows", fid, patch)), [setScene]);
  const updatePart = (part) => (patch) => setScene((s) => ({ ...s, elements: s.elements.map((e) => (e.id === sel.id ? { ...e, [part]: { ...e[part], ...patch } } : e)) }));

  const addEl = (made) => { const el = placeNew(made, scene, safe); setScene((s) => ({ ...s, elements: [...s.elements, el] })); selectEl(el.id); };
  const addFlow = () => {
    const f = { id: uid(), flow_id: "", x: 480, y: 270, w: 960, h: 540, enabled: true, disabledPancartes: [], schedule: { mode: "always", everyMinutes: 5, showSeconds: 20 } };
    setScene((s) => ({ ...s, flows: [...(s.flows || []), f] }));
    selectFlow(f.id);
  };
  const duplicate = () => addEl({ ...structuredClone(sel), id: uid(), x: sel.x + 40, y: sel.y + 40 });
  const removeSelected = () => {
    if (sel) setScene((s) => ({ ...s, elements: s.elements.filter((e) => e.id !== sel.id) }));
    if (selFlow) setScene((s) => ({ ...s, flows: s.flows.filter((f) => f.id !== selFlow.id) }));
    setSelected(null);
  };

  const save = () => api.put(`/scenes/${id}`, { name: scene.name, width: scene.width, height: scene.height, background: scene.background, elements: scene.elements, flows: scene.flows || [], clara_studio: !!scene.clara_studio });
  const auto = useAutoSave(scene, save, 1000, history);
  const preview = async () => {
    if (await auto.save()) setLiveOpen(true);
    else toast.error("Save failed");
  };

  const onKey = useRef(null);
  onKey.current = (e) => {
    // Typing, menus and dialogs keep their own keys.
    if (!scene || liveOpen || e.defaultPrevented || e.target.closest?.("input, textarea, select, [contenteditable], [role=dialog], [role=listbox], [role=combobox], [role=menu]")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const item = sel || selFlow;
    if (!item) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSelected(); }
    if (e.key === "Escape") setSelected(null);
    if (ARROWS[e.key]) {
      e.preventDefault();
      const [dx, dy] = ARROWS[e.key].map((n) => n * (e.shiftKey ? 10 : 1));
      const to = { x: item.x + dx, y: item.y + dy };
      const { x, y } = safe.on && safe.keep ? keepInside(itemOf(item), to.x, to.y, scene, safe.margin) : to;
      (sel ? updateEl : updateFlow)(item.id, { x: Math.round(x), y: Math.round(y) });
    }
  };
  useEffect(() => {
    const listen = (e) => onKey.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  if (!scene) return <AppLayout loading />;

  // The nearest element that lies over this flow.
  const behind = (pl) => { const el = scene.elements[spotOf(scene.elements, pl.over)]; return el ? elementLabel(el) : ""; };
  const elementUrl = sel && `${BACKEND}/api/public/scene/${scene.public_token}/element/${sel.id}.txt`;
  const listRow = (active) => `w-full flex items-center gap-2 px-3 h-11 rounded-xl border text-left text-sm transition-colors ${active ? "border-brand-300 bg-brand-50/70 ring-1 ring-brand-100" : "border-zinc-100 hover:bg-zinc-50"}`;

  return (
    <AppLayout title={scene.name}
      actions={<>
        <SaveState auto={auto} />
        <UndoRedo history={history} />
        <SecondaryButton data-testid="live-view-btn" disabled={auto.held} title={auto.held ? "Save first" : undefined} onClick={preview}>Preview</SecondaryButton>
        <VmixButton scene={scene} />
      </>}>

      <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_290px] gap-4 items-start">
        <div className="clara-card p-4 space-y-3 order-2 lg:order-none" data-testid="scene-contents">
          <AddMenu logo={!!logoFor(branding)} onAdd={(type) => addEl(newElement(type, branding))} onAddFlow={addFlow} />
          <div className="space-y-1">
            {/* Flows lie on top of the elements, unless somebody chose another layer. */}
            {placements.map((pl) => (
              <button key={pl.id} type="button" data-testid={`scene-seq-${pl.id}`} onClick={() => selectFlow(pl.id)} className={listRow(pl.id === selFlow?.id)}>
                <Film className="h-4 w-4 text-brand-600 shrink-0" />
                <span className={`truncate flex-1 ${pl.enabled === false ? "text-zinc-400" : "text-zinc-700"}`}>{flowCtx.flows[pl.flow_id]?.name || "Choose a flow"}</span>
                {behind(pl) && <span className="max-w-[45%] truncate text-xs text-zinc-400" title={`Behind ${behind(pl)}`}>Behind {behind(pl)}</span>}
                {pl.enabled === false && <span className="text-xs text-zinc-400 shrink-0">Off</span>}
              </button>
            ))}
            <LayersPanel elements={scene.elements} selectedId={sel?.id} onSelect={selectEl}
              onReorder={(elements) => setScene((s) => ({ ...s, elements }))}
              onToggleVisible={(elId) => updateEl(elId, { hidden: !scene.elements.find((e) => e.id === elId)?.hidden })} />
            <button type="button" data-testid="select-background" onClick={() => setSelected(null)} className={listRow(!sel && !selFlow)}>
              <PaintBucket className="h-4 w-4 text-zinc-400 shrink-0" />
              <span className="flex-1 text-zinc-700">Background</span>
            </button>
          </div>
        </div>

        <div className="bg-zinc-100 rounded-3xl clara-soft p-3 order-1 lg:order-none">
          <div className="mb-2 rounded-2xl bg-white px-4 py-2.5">
            <Toggle label="Play overlays from Clara Studio" checked={!!scene.clara_studio} onChange={(on) => setScene((s) => ({ ...s, clara_studio: on }))} testId="scene-clara-studio" />
            {scene.clara_studio && <p className="mt-1 text-xs text-zinc-500">What belongs to a sound in Clara Studio is seen over this whole scene while it sounds.</p>}
          </div>
          <SafeAreaBar size={scene} safe={safe} onChange={setSafe} problems={sceneProblems(scene, safe.margin)} onFix={() => setScene((s) => fixScene(s, safe.margin))}>
            {placements.length > 0 && (
              <button type="button" data-testid="toggle-flow-preview" aria-pressed={showFlows} onClick={() => setShowFlows((v) => !v)}
                className="h-9 px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-zinc-600 hover:bg-white transition-colors">
                {showFlows ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}{showFlows ? "Flows shown" : "Flows hidden"}
              </button>
            )}
          </SafeAreaBar>
          <div className="rounded-2xl overflow-hidden ring-1 ring-zinc-300 shadow-inner">
            <SceneCanvas scene={scene} editable safe={safe} selectedId={sel?.id} onSelect={selectEl} onUpdate={updateEl}
              selectedFlowId={selFlow?.id} onSelectFlow={selectFlow} onUpdateFlow={updateFlow} flowsData={flowsData} sourceValues={sourceValues} showFlowPreview={showFlows} />
          </div>
        </div>

        <div className="clara-card p-4 order-3 lg:order-none lg:col-span-2 xl:col-span-1">
          {selFlow && <FlowPanel scene={scene} placement={selFlow} flows={flows} overlaysById={pancartesById} ctx={flowCtx} onChange={(patch) => updateFlow(selFlow.id, patch)} onDelete={removeSelected} />}
          {sel && (
            <ElementInspector sel={sel} sources={sources} overlays={overlays} forms={formsList} customFonts={customFonts} allowTiming
              updateProps={updatePart("props")} updateStyle={updatePart("style")} updateEl={updateEl} delEl={removeSelected} onDuplicate={duplicate}
              footer={<SecondaryButton data-testid="copy-el-output" className="w-full justify-center" onClick={() => copyText(elementUrl, "Link copied")}>Copy text link for vMix</SecondaryButton>} />
          )}
          {!sel && !selFlow && <BackgroundPanel background={scene.background} onChange={(background) => setScene((s) => ({ ...s, background }))} />}
        </div>
      </div>

      <LiveViewDialog open={liveOpen} onOpenChange={setLiveOpen} token={scene.public_token} name={scene.name} />
    </AppLayout>
  );
}
