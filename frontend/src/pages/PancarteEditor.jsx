import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { SecondaryButton } from "@/components/PrimaryButton";
import { SafeAreaBar } from "@/components/SafeArea";
import SceneCanvas from "@/components/SceneCanvas";
import ElementInspector from "@/components/ElementInspector";
import { injectFontFaces } from "@/lib/fonts";
import LayersPanel from "@/components/LayersPanel";
import { ImageUpload } from "@/components/ImageUpload";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { ArrowLeft, Link2, Radio } from "lucide-react";
import { logoFor, newElement, useBranding } from "@/lib/branding";
import { LOGO_TOOL, TOOLS } from "@/lib/elementDefs";
import { BACKEND } from "@/lib/api";
import UndoRedo from "@/components/UndoRedo";
import LiveViewDialog from "@/components/LiveViewDialog";
import { fixScene, placeNew, sceneProblems, useSafeArea } from "@/lib/safeArea";
import { SaveState, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";

export default function PancarteEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const history = useHistory();
  const { value: pan, set: setPan, reset } = history;
  const [sources, setSources] = useState([]);
  const [overlays, setOverlays] = useState([]);
  const [customFonts, setCustomFonts] = useState([]);
  const [sourceValues, setSourceValues] = useState({});
  const [formsList, setFormsList] = useState([]);
  const [selId, setSelId] = useState(null);
  const [liveOpen, setLiveOpen] = useState(false);
  const [safe, setSafe] = useSafeArea();

  useEffect(() => {
    api.get(`/pancartes/${id}`).then(({ data }) => reset(data)).catch(() => { toast.error("Overlay not found"); nav("/overlays"); });
    api.get("/sources").then(({ data }) => setSources(data)).catch(() => {});
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!pan?.workspace_id) return;
    api.get(`/overlays?workspace_id=${pan.workspace_id}`).then(({ data }) => setOverlays(data.filter((a) => !a.empty))).catch(() => {});
    api.get(`/fonts?workspace_id=${pan.workspace_id}`).then(({ data }) => { setCustomFonts(data); injectFontFaces(data); }).catch(() => {});
    api.get(`/forms?workspace_id=${pan.workspace_id}`).then(({ data }) => setFormsList(data)).catch(() => {});
    const fetchVals = () => api.get(`/sources/values?workspace_id=${pan.workspace_id}`).then(({ data }) => setSourceValues(data)).catch(() => {});
    fetchVals();
    const t = setInterval(fetchVals, 15000);
    return () => clearInterval(t);
  }, [pan?.workspace_id]);

  const branding = useBranding(pan?.workspace_id);
  const sel = pan?.elements.find((e) => e.id === selId) || null;

  const updateEl = useCallback((elId, patch) => {
    setPan((s) => ({ ...s, elements: s.elements.map((e) => e.id === elId ? { ...e, ...patch } : e) }));
  }, [setPan]);
  const updateProps = (patch) => setPan((s) => ({ ...s, elements: s.elements.map((e) => e.id === selId ? { ...e, props: { ...e.props, ...patch } } : e) }));
  const updateStyle = (patch) => setPan((s) => ({ ...s, elements: s.elements.map((e) => e.id === selId ? { ...e, style: { ...e.style, ...patch } } : e) }));
  const addEl = (type) => { const el = placeNew(newElement(type, branding), pan, safe); setPan((s) => ({ ...s, elements: [...s.elements, el] })); setSelId(el.id); };
  const delEl = () => { setPan((s) => ({ ...s, elements: s.elements.filter((e) => e.id !== selId) })); setSelId(null); };
  const reorderEls = (arr) => setPan((s) => ({ ...s, elements: arr }));
  const toggleVisible = (elId) => setPan((s) => ({ ...s, elements: s.elements.map((e) => e.id === elId ? { ...e, hidden: !e.hidden } : e) }));

  const auto = useAutoSave(pan, () => api.put(`/pancartes/${id}`, { name: pan.name, width: pan.width, height: pan.height, background: pan.background, elements: pan.elements }), 1000, history);

  if (!pan) return <AppLayout loading />;

  return (
    <AppLayout title={pan.name} subtitle="Design this overlay — its own background and freely-placed elements."
      actions={<>
        <SaveState auto={auto} />
        <UndoRedo history={history} />
        <SecondaryButton icon={ArrowLeft} onClick={() => nav("/overlays")}>Back</SecondaryButton>
        <SecondaryButton icon={Link2} data-testid="copy-overlay-link" onClick={() => { try { navigator.clipboard.writeText(`${BACKEND}/api/public/overlay/${pan.public_token}/overlay`); toast.success("vMix overlay link copied"); } catch (e) { toast.error("Could not copy"); } }}>vMix link</SecondaryButton>
        <SecondaryButton icon={Radio} data-testid="live-overlay-btn" disabled={auto.held} title={auto.held ? "Save first" : undefined} onClick={async () => { if (await auto.save()) setLiveOpen(true); else toast.error("Save failed"); }}>Live view</SecondaryButton>
      </>}>

      <div className="grid grid-cols-1 xl:grid-cols-[220px_1fr_300px] gap-4">
        {/* toolbar */}
        <div className="clara-card p-4 h-fit">
          <div className="text-[12px] font-medium text-zinc-500 mb-2">Add element</div>
          <div className="space-y-1.5">
            {(logoFor(branding) ? [...TOOLS, LOGO_TOOL] : TOOLS).map((t) => (
              <button key={t.type} data-testid={`add-${t.type}`} onClick={() => addEl(t.type)}
                className="w-full text-left flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium text-zinc-700 hover:bg-zinc-50 border border-zinc-100 transition-colors">
                <t.icon className="h-4 w-4 text-brand-600" />{t.label}
              </button>
            ))}
          </div>
          <div className="mt-5">
            <div className="text-[12px] font-medium text-zinc-500 mb-2">Layers <span className="text-zinc-300 normal-case tracking-normal">· top = front</span></div>
            <LayersPanel elements={pan.elements} selectedId={selId}
              onSelect={setSelId} onReorder={reorderEls} onToggleVisible={toggleVisible} />
          </div>
          <div className="mt-5 space-y-2">
            <Label className="text-[12px] font-medium text-zinc-500">Background</Label>
            <input type="color" list="brand-colors" data-testid="bg-color" value={pan.background?.color || "#0b1020"}
              onChange={(e) => setPan({ ...pan, background: { ...pan.background, color: e.target.value } })}
              className="w-full h-9 rounded-lg cursor-pointer border border-zinc-200" />
            <Label className="text-[12px] font-medium text-zinc-500 pt-1 block">Image / video background</Label>
            <ImageUpload accept="image/*,video/*" previewClass="h-20"
              value={pan.background?.type && pan.background?.type !== "color" ? pan.background?.src : ""}
              onChange={(url) => setPan({ ...pan, background: url
                ? { color: pan.background?.color || "#0b1020", type: /\.(mp4|webm|mov|ogg)$/i.test(url) ? "video" : "image", src: url }
                : { color: pan.background?.color || "#0b1020" } })}
              testid="bg-media" />
            {pan.background?.src && pan.background?.type !== "color" && (
              <div className="space-y-1 pt-1">
                <Label className="text-[12px] font-medium text-zinc-500">Fit</Label>
                <Select value={pan.background?.fit || "cover"} onValueChange={(v) => setPan({ ...pan, background: { ...pan.background, fit: v } })}>
                  <SelectTrigger data-testid="bg-fit"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cover">Fill (cover)</SelectItem>
                    <SelectItem value="contain">Fit (contain)</SelectItem>
                    <SelectItem value="repeat">Repeat (tile)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <Label className="text-[12px] font-medium text-zinc-500 pt-3 block">Canvas size</Label>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label className="text-[12px] text-zinc-500">Width</Label>
                <Input type="number" data-testid="pan-width" value={pan.width} onChange={(e) => setPan({ ...pan, width: parseInt(e.target.value) || 1920 })} className="rounded-lg text-xs px-2" /></div>
              <div className="space-y-1"><Label className="text-[12px] text-zinc-500">Height</Label>
                <Input type="number" data-testid="pan-height" value={pan.height} onChange={(e) => setPan({ ...pan, height: parseInt(e.target.value) || 1080 })} className="rounded-lg text-xs px-2" /></div>
            </div>
          </div>
        </div>

        {/* canvas */}
        <div className="bg-zinc-100 rounded-3xl clara-soft p-4">
          <SafeAreaBar size={pan} safe={safe} onChange={setSafe} problems={sceneProblems(pan, safe.margin)} onFix={() => setPan((s) => fixScene(s, safe.margin))} />
          <div className="rounded-2xl overflow-hidden ring-1 ring-zinc-300 shadow-inner">
            <SceneCanvas scene={pan} editable safe={safe} selectedId={selId} onSelect={setSelId} onUpdate={updateEl} sourceValues={sourceValues} />
          </div>
          <p className="text-xs text-zinc-400 mt-2 text-center">Overlay {pan.width}×{pan.height} · click an element to edit · drag the corner to resize</p>
        </div>

        {/* properties */}
        <div className="clara-card p-4 h-fit">
          {!sel ? (
            <p className="text-sm text-zinc-400 text-center py-8">Select an element to edit its properties.</p>
          ) : (
            <ElementInspector sel={sel} sources={sources} overlays={overlays} forms={formsList} customFonts={customFonts} updateProps={updateProps} updateStyle={updateStyle} updateEl={updateEl} delEl={delEl} />
          )}
        </div>
      </div>

      <LiveViewDialog open={liveOpen} onOpenChange={setLiveOpen} token={pan.public_token} name={pan.name} kind="overlay" />
    </AppLayout>
  );
}
