import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { Pick, Row, Toggle } from "@/components/fields";
import { ImageUpload } from "@/components/ImageUpload";
import NowPlayingView from "@/components/NowPlayingView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { useWorkspace } from "@/context/WorkspaceContext";
import { BRAND_COLORS, NEW_BRANDING, brandDesign, contrast } from "@/lib/branding";
import { FONTS } from "@/lib/elementDefs";
import { fontValue, injectFontFaces } from "@/lib/fonts";
import { PRESETS, previewShow, sampleSong, withoutSong } from "@/lib/nowPlaying";

const EXAMPLES = ["rings-text", "guide-today", "next-bar"].map((id) => PRESETS.find((p) => p.id === id));
const SONGS = EXAMPLES.map((p) => ({ ...sampleSong(0), onAir: withoutSong(p) ? previewShow(p) : null }));

/** Width divided by height, or 0 when the picture doesn't say. */
const ratioOf = (src) => new Promise((resolve) => {
  if (!src) { resolve(0); return; }
  const img = new Image();
  img.onload = () => resolve(img.naturalHeight ? Math.min(50, img.naturalWidth / img.naturalHeight) : 0);
  img.onerror = () => resolve(0);
  img.src = src;
});

const swatch = "h-10 w-14 shrink-0 rounded-xl border border-zinc-200 cursor-pointer";

function Card({ title, hint, children }) {
  return (
    <section className="clara-card p-5 space-y-4">
      <div><h2 className="text-base font-semibold text-zinc-900">{title}</h2>{hint && <p className="text-[13px] text-zinc-500 mt-0.5">{hint}</p>}</div>
      {children}
    </section>
  );
}

function BrandingForm({ workspace, onSave }) {
  const saved = workspace.branding;
  const [b, setB] = useState({ ...NEW_BRANDING, ...saved });
  const [fonts, setFonts] = useState([]);
  const [busy, setBusy] = useState(false);
  const set = (p) => setB((old) => ({ ...old, ...p }));
  const changed = !saved || JSON.stringify(b) !== JSON.stringify({ ...NEW_BRANDING, ...saved });

  useEffect(() => { api.get(`/fonts?workspace_id=${workspace.id}`).then(({ data }) => { setFonts(data); injectFontFaces(data); }).catch(() => {}); }, [workspace.id]);

  const examples = useMemo(() => EXAMPLES.map((p) => brandDesign(p, b)), [b]);
  const fontOptions = [["default", "As in the template"], ...FONTS.map((f) => [f, f.split(",")[0].replace(/'/g, "")]), ...fonts.map((f) => [fontValue(f.family), f.family])];
  const hard = ["text", "soft", "accent"].filter((k) => contrast(b[k], b.background) < 3).map((k) => BRAND_COLORS.find(([id]) => id === k)[1].toLowerCase());

  const save = async (value) => {
    setBusy(true);
    try {
      const [logoRatio, logoLightRatio] = value ? await Promise.all([ratioOf(value.logo), ratioOf(value.logoLight)]) : [];
      const next = value && { ...value, logoRatio, logoLightRatio };
      await onSave(workspace.id, next);
      setB(next || NEW_BRANDING);
      toast.success(next ? "Branding saved" : "Branding removed");
    } catch (e) { toast.error("The branding could not be saved. Check the address of the logo."); }
    setBusy(false);
  };
  const remove = () => { if (window.confirm("Remove the branding? What you made with it stays as it is.")) save(null); };

  return (
    <AppLayout title="Branding" subtitle={`The colours, logo and fonts of ${workspace.name}. Everything new starts with them.`}
      actions={<>
        {saved && <SecondaryButton onClick={remove} disabled={busy} data-testid="branding-remove">Remove</SecondaryButton>}
        <PrimaryButton onClick={() => save(b)} disabled={busy || !changed} data-testid="branding-save">Save branding</PrimaryButton>
      </>}>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_400px] gap-5 items-start">
        <div className="space-y-5">
          <Card title="Colours">
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
              {BRAND_COLORS.map(([k, name, hint]) => (
                <label key={k} className="flex items-center gap-3 cursor-pointer">
                  <input type="color" value={b[k]} onChange={(e) => set({ [k]: e.target.value })} className={swatch} data-testid={`branding-${k}`} />
                  <span className="min-w-0"><span className="block text-sm font-medium text-zinc-900">{name}</span><span className="block text-xs text-zinc-500">{hint}</span></span>
                </label>
              ))}
            </div>
            {hard.length > 0 && <p role="status" data-testid="branding-contrast" className="text-[13px] text-amber-700">On this background, the {hard.join(" and ")} colour is hard to read.</p>}
            <div className="pt-4 border-t border-zinc-100">
              <div className="text-sm font-medium text-zinc-900">More colours</div>
              <p className="text-xs text-zinc-500 mb-2.5">Not used by themselves. Every colour field in the editors offers them, next to the five above.</p>
              <div className="flex flex-wrap items-center gap-3">
                {b.extra.map((c, i) => (
                  <span key={i} className="relative">
                    <input type="color" aria-label={`Extra colour ${i + 1}`} value={c} onChange={(e) => set({ extra: b.extra.map((x, n) => (n === i ? e.target.value : x)) })} className={swatch} />
                    <button type="button" aria-label={`Remove extra colour ${i + 1}`} onClick={() => set({ extra: b.extra.filter((_, n) => n !== i) })} className="absolute -top-2 -right-2 h-5 w-5 rounded-full bg-zinc-900 text-white flex items-center justify-center"><X className="h-3 w-3" /></button>
                  </span>
                ))}
                {b.extra.length < 8 && <SecondaryButton icon={Plus} onClick={() => set({ extra: [...b.extra, "#ffc24b"] })} data-testid="branding-add-colour">Add colour</SecondaryButton>}
              </div>
            </div>
          </Card>

          <Card title="Logo" hint="A PNG or SVG without a background works best.">
            <div className="grid sm:grid-cols-2 gap-6">
              {[["logo", "Logo", b.background], ["logoLight", "For light backgrounds, if it differs", "#ffffff"]].map(([k, name, back]) => (
                <div key={k} className="space-y-2 min-w-0">
                  <div className="h-28 rounded-2xl ring-1 ring-zinc-200 flex items-center justify-center p-4" style={{ background: back }}>
                    {b[k] ? <img src={b[k]} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-xs" style={{ color: contrast("#ffffff", back) > 3 ? "#ffffff" : "#52525b" }}>No logo yet</span>}
                  </div>
                  <Row label={name}><ImageUpload value={b[k]} onChange={(v) => set({ [k]: v.trim() })} testid={`branding-${k}-file`} preview={false} /></Row>
                </div>
              ))}
            </div>
            <div className="pt-4 border-t border-zinc-100 space-y-4">
              <Toggle label="Put the logo on new designs that fill the screen" checked={b.logoOn} onChange={(v) => set({ logoOn: v })} testId="branding-logo-on" />
              {b.logoOn && <Pick label="Corner" value={b.logoPlace} onChange={(v) => set({ logoPlace: v })} options={[["right", "Top right"], ["left", "Top left"]]} testId="branding-logo-place" />}
            </div>
          </Card>

          <Card title="Fonts">
            <div className="grid sm:grid-cols-2 gap-4">
              <Pick label="Titles and names" value={b.titleFont || "default"} onChange={(v) => set({ titleFont: v === "default" ? "" : v })} options={fontOptions} testId="branding-title-font" />
              <Pick label="Other text" value={b.textFont || "default"} onChange={(v) => set({ textFont: v === "default" ? "" : v })} options={fontOptions} testId="branding-text-font" />
            </div>
            <p className="text-xs text-zinc-500">Add a font of your own on the <Link to="/fonts" className="text-brand-600 font-medium">Fonts</Link> page.</p>
          </Card>
        </div>

        <div className="space-y-3 xl:sticky xl:top-4">
          {examples.map((p, i) => (
            <div key={p.id} className="relative rounded-2xl overflow-hidden ring-1 ring-zinc-200 bg-zinc-700" style={{ aspectRatio: `${p.width} / ${p.height}` }}><NowPlayingView design={p} song={SONGS[i]} /></div>
          ))}
          <p className="text-xs text-zinc-500">Designs, overlays and scenes that you already have don't change by themselves. In a Now playing design, press “Use the branding”.</p>
        </div>
      </div>
    </AppLayout>
  );
}

export default function Branding() {
  const { currentWs, saveBranding } = useWorkspace();
  if (!currentWs) return <AppLayout loading />;
  return <BrandingForm key={currentWs.id} workspace={currentWs} onSave={saveBranding} />;
}
