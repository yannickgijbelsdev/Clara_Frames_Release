import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api, { BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { ImageUpload } from "@/components/ImageUpload";
import LiveViewDialog from "@/components/LiveViewDialog";
import NowPlayingView from "@/components/NowPlayingView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FONTS } from "@/lib/elementDefs";
import { fontValue, injectFontFaces } from "@/lib/fonts";
import { PRESETS, SONG_SOURCES, sampleSong, useEngine } from "@/lib/nowPlaying";
import { AutoSaveBadge, useAutoSave } from "@/lib/useAutoSave";

const TABS = ["Cover", "Movement", "Effects", "Text", "Song"];

const Row = ({ label, children }) => <div className="space-y-1.5"><Label className="text-[13px]">{label}</Label>{children}</div>;

function Pick({ label, value, onChange, options, testId }) {
  return (
    <Row label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger data-testid={testId}><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{options.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}</SelectContent>
      </Select>
    </Row>
  );
}

function Range({ label, value, onChange, min, max, step = 1, unit = "", testId }) {
  return (
    <label className="block space-y-1">
      <span className="flex items-center justify-between text-[13px] font-medium text-zinc-700">{label}<span className="text-xs font-normal text-zinc-400 tabular-nums">{Math.round(value * 100) / 100}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} data-testid={testId} className="w-full accent-brand-600" />
    </label>
  );
}

const Toggle = ({ label, checked, onChange, testId }) => (
  <label className="flex items-center justify-between gap-3 text-[13px] font-medium text-zinc-700">{label}<Switch checked={checked} onCheckedChange={onChange} data-testid={testId} /></label>
);
const Color = ({ label, value, onChange }) => (
  <label className="flex items-center justify-between gap-3 text-[13px] font-medium text-zinc-700">{label}
    <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-14 rounded-lg border border-zinc-200 cursor-pointer" /></label>
);

export default function NowPlayingEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const engine = useEngine();
  const [design, setDesign] = useState(null);
  const [sources, setSources] = useState([]);
  const [fonts, setFonts] = useState([]);
  const [values, setValues] = useState({});
  const [sample, setSample] = useState(null);
  const [tab, setTab] = useState("Cover");
  const [live, setLive] = useState(false);
  const preview = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    api.get(`/now-playing/${id}`).then(({ data }) => setDesign(data)).catch(() => { toast.error("Design not found"); nav("/now-playing"); });
  }, [id, nav]);
  const ws = design?.workspace_id;
  useEffect(() => {
    if (!ws) return undefined;
    api.get(`/sources?workspace_id=${ws}`).then(({ data }) => setSources(data)).catch(() => {});
    api.get(`/fonts?workspace_id=${ws}`).then(({ data }) => { setFonts(data); injectFontFaces(data); }).catch(() => {});
    const pull = () => api.get(`/sources/values?workspace_id=${ws}`).then(({ data }) => setValues(data)).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => clearInterval(t);
  }, [ws]);

  const save = () => api.put(`/now-playing/${id}`, { name: design.name.trim() || "Now playing", width: design.width, height: design.height, source_id: design.source_id, fields: design.fields || {}, style: design.style });
  const status = useAutoSave(design, save, 800);

  if (!design || !engine) return <AppLayout loading />;

  const s = engine.settings(design.style);
  const lim = engine.LIMITS;
  const patch = (p) => setDesign((d) => ({ ...d, ...p }));
  const set = (p) => setDesign((d) => ({ ...d, style: { ...d.style, ...p } }));
  const setLine = (k, p) => set({ [k]: { ...s[k], ...p } });
  const range = (key, label, unit, step, max) => (
    <Range label={label} unit={unit} step={step} min={lim[key][0]} max={max ?? lim[key][1]} value={s[key]} onChange={(v) => set({ [key]: v })} testId={`np-${key}`} />
  );

  const onAir = engine.songOf(design, values);
  const hasLive = !!(onAir.title || onAir.artist);
  const song = sample === null && hasLive ? onAir : sampleSong(sample || 0);
  const source = sources.find((x) => x.id === design.source_id);
  const ownFields = source && !SONG_SOURCES.includes(source.type);
  const link = `${BACKEND}/api/public/now-playing/${design.public_token}/overlay`;

  // Drag the cover or the text to its place in the preview.
  const at = (e) => {
    const r = preview.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * 100, y: (e.clientY - r.top) / r.height * 100 };
  };
  const grab = (e) => {
    const p = at(e);
    const dx = (p.x - s.coverX) / 100 * design.width, dy = (p.y - s.coverY) / 100 * design.height;
    const onCover = s.showCover && (!s.showText || Math.hypot(dx, dy) < design.height * s.coverSize / 200);
    if (!onCover && !s.showText) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { p, keys: onCover ? ["coverX", "coverY"] : ["textX", "textY"], from: onCover ? [s.coverX, s.coverY] : [s.textX, s.textY] };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    const place = (v) => { const r = Math.round(v * 2) / 2; return Math.abs(r - 50) < 1 ? 50 : r; };  // sticks to the middle
    set({ [d.keys[0]]: place(d.from[0] + p.x - d.p.x), [d.keys[1]]: place(d.from[1] + p.y - d.p.y) });
  };
  const drop = () => { drag.current = null; };

  const fontOptions = [["default", "Standard"], ...FONTS.map((f) => [f, f.split(",")[0].replace(/'/g, "")]), ...fonts.map((f) => [fontValue(f.family), f.family])];

  return (
    <AppLayout title={design.name} subtitle="Style the song on air. Changes go live in vMix by themselves."
      actions={<>
        <AutoSaveBadge status={status} />
        <SecondaryButton onClick={() => nav("/now-playing")}>Back</SecondaryButton>
        <SecondaryButton data-testid="np-live" onClick={async () => { try { await save(); setLive(true); } catch (e) { toast.error("Save failed"); } }}>Live view</SecondaryButton>
        <PrimaryButton data-testid="np-link" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("vMix link copied")).catch(() => toast.error("Could not copy"))}>Copy vMix link</PrimaryButton>
      </>}>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        <div className="space-y-4 xl:sticky xl:top-24">
          <div className="clara-card p-4">
            <div ref={preview} onPointerDown={grab} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} data-testid="np-preview"
              className="relative w-full rounded-2xl overflow-hidden ring-1 ring-zinc-200 cursor-move touch-none"
              style={{ aspectRatio: `${design.width} / ${design.height}`, backgroundColor: "#0f172a", backgroundImage: "conic-gradient(#1e293b 25%,transparent 0 50%,#1e293b 0 75%,transparent 0)", backgroundSize: "24px 24px" }}>
              <NowPlayingView design={design} song={song} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <SecondaryButton data-testid="np-next-song" onClick={() => setSample((n) => (n === null ? 0 : n + 1))}>Try another song</SecondaryButton>
              {sample !== null && hasLive && <SecondaryButton onClick={() => setSample(null)}>Back to the song on air</SecondaryButton>}
              <p className="text-xs text-zinc-500 min-w-0 flex-1 basis-52">{sample === null && hasLive ? "This is the song on air." : "This is a sample song, only in this preview."} Drag the cover or the text to move it.</p>
            </div>
          </div>
          <div className="clara-card p-4">
            <div className="text-[13px] font-medium text-zinc-700 mb-2">Start again from</div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button key={p.id} type="button" title={p.hint} data-testid={`np-preset-${p.id}`} onClick={() => patch({ width: p.width, height: p.height, style: p.style })}
                  className="h-8 px-3 rounded-full text-xs font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition-colors">{p.name}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="clara-card p-4 space-y-4">
          <Row label="Name"><Input value={design.name} onChange={(e) => patch({ name: e.target.value })} data-testid="np-name" /></Row>
          <div className="flex flex-wrap gap-1" role="tablist">
            {TABS.map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`np-tab-${t.toLowerCase()}`} onClick={() => setTab(t)}
                className={`h-8 px-2.5 rounded-full text-xs font-medium transition-colors ${tab === t ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}>{t}</button>
            ))}
          </div>

          {tab === "Cover" && (
            <div className="space-y-4">
              <Toggle label="Show the cover" checked={s.showCover} onChange={(v) => set({ showCover: v })} testId="np-showCover" />
              {s.showCover && <>
                <Pick label="Shape" value={s.shape} onChange={(v) => set({ shape: v })} testId="np-shape" options={[["rings", "GRK rings"], ["circle", "Circle"], ["square", "Square"], ["vinyl", "Vinyl record"]]} />
                {s.shape !== "vinyl" && <Pick label="Where the cover shows" value={s.fill} onChange={(v) => set({ fill: v })} testId="np-fill"
                  options={[["inside", "In the inner ring"], ["bands", "In every ring"], ["lines", "Only in the lines"]]} />}
                {range("coverSize", "Size", "%", 1)}
                {range("ringCount", "Number of rings", "", 1)}
                {s.ringCount > 1 && range("ringSpread", "Space between the rings", "×", 0.05)}
                {s.fill !== "lines" && range("ringLine", "Strength of the lines", "", 0.01)}
                {range("ringWidth", "Thickness of the lines", " px", 0.5)}
                {s.fill !== "inside" && range("bandFade", "Fade out towards the edge", "", 0.01)}
                {s.fill !== "lines" && <Toggle label="Lines in the colour of the cover" checked={s.ringColorCover} onChange={(v) => set({ ringColorCover: v })} />}
                {s.fill !== "lines" && !s.ringColorCover && <Color label="Colour of the lines" value={s.ringColor} onChange={(v) => set({ ringColor: v })} />}
                <Row label="Image when a song has no cover"><ImageUpload value={s.fallbackCover} onChange={(v) => set({ fallbackCover: v })} testid="np-fallback" /></Row>
              </>}
            </div>
          )}

          {tab === "Movement" && (
            <div className="space-y-4">
              {range("pulse", "Breathing", "%", 0.5)}
              {range("speed", "One breath takes", " s", 0.1, 20)}
              {range("delay", "Delay per ring", " s", 0.05, 2)}
              <SecondaryButton data-testid="np-grk-move" onClick={() => set({ pulse: engine.DEFAULTS.pulse, speed: engine.DEFAULTS.speed, delay: engine.DEFAULTS.delay })}>Same as grk.fm</SecondaryButton>
              {range("spin", s.spin ? "One turn takes" : "Turning (off)", " s", 1, 60)}
              {s.fill === "bands" && s.shape !== "vinyl" && range("twist", "Twist between the rings", "°", 1)}
            </div>
          )}

          {tab === "Effects" && (
            <div className="space-y-4">
              <Pick label="When the song changes" value={s.transition} onChange={(v) => set({ transition: v })} testId="np-transition"
                options={[["ripple", "Spread from the middle"], ["fade", "Fade"], ["zoom", "Zoom"], ["flip", "Turn around"], ["none", "Cut"]]} />
              {s.transition !== "none" && range("transitionSec", "Duration", " s", 0.1)}
              {range("glow", "Glow", "", 0.01)}
              <Toggle label="Shadow behind the cover" checked={s.shadow} onChange={(v) => set({ shadow: v })} />
              {range("snow", "Snow", "", 5)}
              <Toggle label="Accent colour from the cover" checked={s.accentCover} onChange={(v) => set({ accentCover: v })} />
              <Color label={s.accentCover ? "Accent without a cover" : "Accent colour"} value={s.accent} onChange={(v) => set({ accent: v })} />
              <Pick label="Background" value={s.background} onChange={(v) => set({ background: v })} testId="np-background" options={[["none", "Transparent"], ["color", "Colour"], ["cover", "Blurred cover"]]} />
              {s.background !== "none" && <>
                <Color label="Background colour" value={s.bgColor} onChange={(v) => set({ bgColor: v })} />
                {range("bgOpacity", "Background strength", "", 0.01)}
                {range("radius", "Rounded corners", " px", 1, 200)}
              </>}
              <Row label="Size of the design">
                <div className="grid grid-cols-2 gap-2">
                  {["width", "height"].map((k) => (
                    <Input key={k} type="number" min="16" max="7680" aria-label={k} value={design[k]} onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 16 && v <= 7680) patch({ [k]: v }); }} />
                  ))}
                </div>
              </Row>
            </div>
          )}

          {tab === "Text" && (
            <div className="space-y-4">
              <Toggle label="Show text" checked={s.showText} onChange={(v) => set({ showText: v })} testId="np-showText" />
              {s.showText && <>
                {range("textW", "Width", "%", 1)}
                <div className="grid grid-cols-2 gap-2">
                  <Pick label="Align" value={s.align} onChange={(v) => set({ align: v })} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />
                  <Pick label="First" value={s.order} onChange={(v) => set({ order: v })} options={[["title", "Title"], ["artist", "Artist"]]} />
                </div>
                {range("gap", "Space between the lines", " px", 1, 80)}
                <Pick label="Long titles" value={s.longText} onChange={(v) => set({ longText: v })} testId="np-longText" options={[["shrink", "Become smaller"], ["scroll", "Scroll"], ["wrap", "Go to the next line"]]} />
                <Pick label="How new text appears" value={s.textAnim} onChange={(v) => set({ textAnim: v })} options={[["slide-up", "Slide up"], ["slide-left", "Slide in"], ["zoom", "Zoom"], ["wipe", "Wipe"], ["fade", "Fade"], ["none", "Cut"]]} />
                <Toggle label="Text shadow" checked={s.textShadow} onChange={(v) => set({ textShadow: v })} />
                {[["title", "Title"], ["artist", "Artist"], ["label", "Line above"]].map(([k, name]) => (
                  <div key={k} className="pt-4 border-t border-zinc-100 space-y-3">
                    <Toggle label={name} checked={s[k].show} onChange={(v) => setLine(k, { show: v })} testId={`np-${k}-show`} />
                    {s[k].show && <>
                      {k === "label" && <Input value={s.label.text} onChange={(e) => setLine("label", { text: e.target.value })} aria-label="Text of the line above" />}
                      <Range label="Size" unit=" px" min={10} max={300} value={s[k].size} onChange={(v) => setLine(k, { size: v })} />
                      <Range label="Weight" min={300} max={800} step={100} value={s[k].weight} onChange={(v) => setLine(k, { weight: v })} />
                      <Pick label="Font" value={s[k].font || "default"} onChange={(v) => setLine(k, { font: v === "default" ? "" : v })} options={fontOptions} />
                      <Toggle label="Capitals" checked={s[k].upper} onChange={(v) => setLine(k, { upper: v })} />
                      <Toggle label="In the accent colour" checked={s[k].accent} onChange={(v) => setLine(k, { accent: v })} />
                      {!s[k].accent && <Color label="Colour" value={s[k].color} onChange={(v) => setLine(k, { color: v })} />}
                    </>}
                  </div>
                ))}
              </>}
            </div>
          )}

          {tab === "Song" && (
            <div className="space-y-4">
              <Pick label="Where the song comes from" value={design.source_id || undefined} onChange={(v) => patch({ source_id: v, fields: {} })} testId="np-source" options={sources.map((x) => [x.id, x.name])} />
              {!sources.some((x) => x.type === "builtin_nowplaying") && (
                <p className="text-xs text-zinc-500">To follow the radio, add a “Now Playing (radio)” source on the <Link to="/sources" className="text-brand-600 font-medium">API Sources</Link> page.</p>
              )}
              {ownFields && [["title", "Title"], ["artist", "Artist"], ["artwork", "Cover (image address)"]].map(([k, name]) => (
                <Pick key={k} label={name} value={design.fields?.[k] || undefined} onChange={(v) => patch({ fields: { ...design.fields, [k]: v } })}
                  options={(source.fields || []).filter((f) => f.key).map((f) => [f.key, f.label || f.key])} />
              ))}
              <Pick label="When no song is playing" value={s.whenEmpty} onChange={(v) => set({ whenEmpty: v })} options={[["hide", "Hide everything"], ["keep", "Stay on screen without text"]]} />
              <p className="text-xs text-zinc-500">Also in an overlay or scene: add the element <b>Now playing</b> there and choose this design. A flow can show it at every new song.</p>
            </div>
          )}
        </div>
      </div>
      <LiveViewDialog open={live} onOpenChange={setLive} token={design.public_token} name={design.name} kind="now-playing" />
    </AppLayout>
  );
}
