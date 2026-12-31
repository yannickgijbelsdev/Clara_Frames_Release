import { SecondaryButton } from "@/components/PrimaryButton";
import { ImageUpload } from "@/components/ImageUpload";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlignCenter, AlignLeft, AlignRight, ChevronDown, Copy, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import { FONTS, typeLabel } from "@/lib/elementDefs";
import { describeDuring } from "@/lib/flow";
import { fontValue } from "@/lib/fonts";
import DuringFields from "@/components/DuringFields";
import { MessageBubblesFields } from "@/components/MessageBubbles";
import { Range } from "@/components/fields";

const CLOCK_FORMATS = [["HH:mm", "14:05"], ["HH:mm:ss", "14:05:09"], ["DD/MM/YYYY", "24/12/2026"], ["dddd DD MMMM", "Thursday 24 December"]];
const MOVES = [["none", "None"], ["fade", "Fade"], ["slide-up", "Slide up"], ["slide-down", "Slide down"], ["slide-left", "Slide left"], ["slide-right", "Slide right"], ["zoom", "Zoom"]];
const LOOPS = [["none", "None"], ["pulse", "Pulse"], ["fade", "Fade"], ["spin", "Spin"], ["bounce", "Bounce"], ["float", "Float"], ["blink", "Blink"], ["slide", "Slide"]];
const WEIGHTS = [[300, "Light"], [400, "Regular"], [500, "Medium"], [600, "Semibold"], [700, "Bold"], [800, "Extra bold"]];

/** Settings you rarely need, folded away with their current value in view. */
export function Section({ title, summary, testId, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-zinc-100 pt-1">
      <button type="button" data-testid={testId} aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="w-full h-10 flex items-center gap-2 text-left">
        <span className="text-[13px] font-medium text-zinc-700 shrink-0">{title}</span>
        <span className="flex-1 min-w-0 truncate text-right text-xs text-zinc-400">{!open && summary}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="space-y-3 pb-3">{children}</div>}
    </div>
  );
}

export function PositionFields({ item, onChange }) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {[["x", "Left"], ["y", "Top"], ["w", "Width"], ["h", "Height"]].map(([k, name]) => (
        <div key={k} className="space-y-1"><Label className="text-[11px] text-zinc-500">{name}</Label>
          <Input type="number" data-testid={`prop-${k}`} value={item[k]} onChange={(e) => onChange({ [k]: parseInt(e.target.value) || 0 })} className="rounded-lg text-xs px-2" /></div>
      ))}
    </div>
  );
}

function timingSummary(timing) {
  const { during, ...rest } = timing || {};
  if (during?.shows?.length) {
    const when = describeDuring(during).title, base = timingSummary(rest);
    return base === "Always" ? when : `${base}, ${when[0].toLowerCase()}${when.slice(1)}`;
  }
  if (timing?.mode === "interval") return `Every ${timing.gap ?? 5} ${timing.gapUnit || "min"}`;
  if (timing?.mode === "onchange") return "When data changes";
  return "Always";
}

function RoundingControl({ sel, updateStyle }) {
  const r = sel.style?.borderRadius ?? 0;
  const circle = Math.round(Math.min(sel.w || 400, sel.h || 400) / 2);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between"><Label>Corner radius</Label><span className="text-xs text-zinc-400">{r}px</span></div>
      <input type="range" min="0" max={circle} value={Math.min(r, circle)} onChange={(e) => updateStyle({ borderRadius: parseInt(e.target.value) })} className="w-full accent-brand-600" data-testid="prop-radius" />
      <div className="flex gap-1.5">
        <button type="button" onClick={() => updateStyle({ borderRadius: 0 })} className="text-[11px] px-2 py-1 rounded-full border border-zinc-200 hover:bg-zinc-50" data-testid="radius-square">Square</button>
        <button type="button" onClick={() => updateStyle({ borderRadius: 24 })} className="text-[11px] px-2 py-1 rounded-full border border-zinc-200 hover:bg-zinc-50" data-testid="radius-rounded">Rounded</button>
        <button type="button" onClick={() => updateStyle({ borderRadius: circle })} className="text-[11px] px-2 py-1 rounded-full border border-zinc-200 hover:bg-zinc-50" data-testid="radius-circle">Circle</button>
      </div>
    </div>
  );
}

function NowPlayingFields({ sel, updateProps, updateEl }) {
  const { current } = useWorkspace();
  const [designs, setDesigns] = useState(null);
  useEffect(() => { if (current) api.get(`/now-playing?workspace_id=${current}`).then(({ data }) => setDesigns(data)).catch(() => {}); }, [current]);
  const choose = (id) => {
    const d = designs.find((x) => x.id === id);
    updateProps({ designId: id });
    // The first time, the element gets the size of the design.
    if (!sel.props.designId) updateEl(sel.id, { w: d.width, h: d.height });
  };
  return (
    <div className="space-y-1.5"><Label>Design</Label>
      <Select value={sel.props.designId || ""} onValueChange={choose}>
        <SelectTrigger data-testid="prop-now-playing"><SelectValue placeholder="Choose a design" /></SelectTrigger>
        <SelectContent>{(designs || []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
      </Select>
      {sel.props.designId
        ? <>
          <Link to={`/now-playing/${sel.props.designId}`} className="inline-block text-xs text-brand-600 font-medium">Style this design</Link>
          {designs?.find((d) => d.id === sel.props.designId)?.style?.content === "both" && <p className="text-[11px] text-zinc-400">This design changes from the song to the presenter by itself. Leave “When to show” on always, or the presenter disappears with the song.</p>}
        </>
        : designs?.length === 0 && <p className="text-[11px] text-zinc-400">Make a design on the <Link to="/now-playing" className="text-brand-600 font-medium">Now playing</Link> page first.</p>}
    </div>
  );
}

export default function ElementInspector({ sel, sources = [], overlays = [], forms = [], customFonts = [], updateProps, updateStyle, updateEl, delEl, footer = null, allowTiming = false, onDuplicate = null }) {
  const rawFields = (sources.find((s) => s.id === sel?.props?.sourceId)?.fields || []).filter((f) => (f.key || "").trim());
  const srcFields = rawFields.length ? rawFields : [{ key: "text", label: "Response text" }];
  const triggerSrcId = sel?.timing?.triggerSource || sel?.props?.sourceId;
  const triggerRaw = (sources.find((s) => s.id === triggerSrcId)?.fields || []).filter((f) => (f.key || "").trim());
  const triggerFields = triggerRaw.length ? triggerRaw : [{ key: "text", label: "Response text" }];
  const { current } = useWorkspace();
  const on = (v) => !!v && v !== "none";
  const timed = (!!sel.timing?.mode && sel.timing.mode !== "always") || !!sel.timing?.during?.shows?.length || (sel.type === "timed_text" && !!(sel.props.start || sel.props.end));
  const moving = on(sel.props.entrance) || on(sel.props.exit) || on(sel.props.animation);
  return (
    <div className="space-y-3" data-testid="properties-panel">
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-semibold text-zinc-900">{typeLabel(sel.type)}</span>
        <span className="flex items-center -mr-2">
          {onDuplicate && <button type="button" data-testid="duplicate-el-btn" title="Duplicate" aria-label="Duplicate" onClick={onDuplicate} className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"><Copy className="h-4 w-4" /></button>}
          <button type="button" data-testid="delete-el-btn" title="Delete" aria-label="Delete" onClick={delEl} className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
        </span>
      </div>

      {(sel.type === "text") && (
        <div className="space-y-1.5"><Label>Text</Label>
          <Textarea value={sel.props.text || ""} onChange={(e) => updateProps({ text: e.target.value })} className="text-sm" data-testid="prop-text" /></div>
      )}

      {sel.type === "clock" && (
        <>
          <div className="space-y-1.5"><Label>Shows</Label>
            <Select value={CLOCK_FORMATS.some(([f]) => f === sel.props.format) ? sel.props.format : "custom"} onValueChange={(v) => { if (v !== "custom") updateProps({ format: v }); }}>
              <SelectTrigger data-testid="prop-clock-format"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CLOCK_FORMATS.map(([f, example]) => <SelectItem key={f} value={f}>{example}</SelectItem>)}
                {!CLOCK_FORMATS.some(([f]) => f === sel.props.format) && <SelectItem value="custom">Your own: {sel.props.format || "HH:mm:ss"}</SelectItem>}
              </SelectContent>
            </Select></div>
        </>
      )}

      {sel.type === "image" && (
        <>
          <div className="space-y-1.5"><Label>Image / logo</Label>
            <ImageUpload value={sel.props.src} onChange={(url) => updateProps({ src: url })} testid="prop-src" /></div>
          <div className="space-y-1.5"><Label>Live source (optional)</Label>
            <Select value={sel.props.sourceId || "none"} onValueChange={(v) => updateProps({ sourceId: v === "none" ? "" : v, fieldKey: v === "none" ? "" : (sel.props.fieldKey || "artwork") })}>
              <SelectTrigger data-testid="prop-img-source"><SelectValue placeholder="Static image" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Static image</SelectItem>
                {sources.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select></div>
          {sel.props.sourceId && (
            <div className="space-y-1.5"><Label>Image field</Label>
              <Select value={sel.props.fieldKey || ""} onValueChange={(v) => updateProps({ fieldKey: v })}>
                <SelectTrigger data-testid="prop-img-field"><SelectValue placeholder="Choose field" /></SelectTrigger>
                <SelectContent>{srcFields.map((f) => <SelectItem key={f.key} value={f.key}>{f.key}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-[11px] text-zinc-400">A picture address, such as the field <code className="font-mono">artwork</code> of Now playing.</p>
            </div>
          )}
          <RoundingControl sel={sel} updateStyle={updateStyle} />
        </>
      )}

      {sel.type === "now_playing" && <NowPlayingFields sel={sel} updateProps={updateProps} updateEl={updateEl} />}

      {sel.type === "messages" && <MessageBubblesFields key={sel.id} sel={sel} forms={forms} customFonts={customFonts} updateProps={updateProps} updateStyle={updateStyle} inScene={allowTiming} />}

      {sel.type === "timed_text" && (
        <>
          <div className="space-y-1.5"><Label>Text</Label>
            <Textarea value={sel.props.text || ""} onChange={(e) => updateProps({ text: e.target.value })} className="text-sm" data-testid="prop-text" /></div>
          <div className="space-y-1.5"><Label>Photo</Label>
            <ImageUpload value={sel.props.image} onChange={(url) => updateProps({ image: url })} testid="prop-photo" /></div>
          <div className="space-y-1.5"><Label>Photo position</Label>
            <Select value={sel.props.imagePosition || "left"} onValueChange={(v) => updateProps({ imagePosition: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="left">Left</SelectItem><SelectItem value="top">Top</SelectItem></SelectContent>
            </Select></div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label>Show from</Label><Input type="time" value={sel.props.start || ""} onChange={(e) => updateProps({ start: e.target.value })} className="text-sm" data-testid="prop-start" /></div>
            <div className="space-y-1.5"><Label>until</Label><Input type="time" value={sel.props.end || ""} onChange={(e) => updateProps({ end: e.target.value })} className="text-sm" data-testid="prop-end" /></div>
          </div>
          <p className="text-[11px] text-zinc-400">Leave times empty to always show.</p>
        </>
      )}

      {sel.type === "api_field" && (
        <>
          <div className="space-y-1.5"><Label>Source</Label>
            <Select value={sel.props.sourceId || ""} onValueChange={(v) => updateProps({ sourceId: v, fieldKey: "" })}>
              <SelectTrigger data-testid="prop-source"><SelectValue placeholder="Choose source" /></SelectTrigger>
              <SelectContent>{sources.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select></div>
          <div className="space-y-1.5"><Label>Field</Label>
            <Select value={sel.props.fieldKey || ""} onValueChange={(v) => updateProps({ fieldKey: v })}>
              <SelectTrigger data-testid="prop-field"><SelectValue placeholder="Choose field" /></SelectTrigger>
              <SelectContent>{srcFields.map((f) => <SelectItem key={f.key} value={f.key}>{f.key}</SelectItem>)}</SelectContent>
            </Select></div>
          <div className="space-y-1.5"><Label>Display as</Label>
            <Select value={sel.props.display || "text"} onValueChange={(v) => updateProps({ display: v })}>
              <SelectTrigger data-testid="prop-display"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="text">Text</SelectItem>
                <SelectItem value="image">Image (render URL as picture)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-zinc-400">Choose <b>Image</b> when the field is a picture URL (e.g. <code className="font-mono">artwork</code> or a presenter photo).</p>
          </div>
          {sel.props.display === "image" ? (
            <>
              <div className="space-y-1.5"><Label>Fit</Label>
                <Select value={sel.style?.objectFit || "contain"} onValueChange={(v) => updateStyle({ objectFit: v })}>
                  <SelectTrigger data-testid="prop-apiimg-fit"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="contain">Contain</SelectItem><SelectItem value="cover">Cover</SelectItem></SelectContent>
                </Select></div>
              <RoundingControl sel={sel} updateStyle={updateStyle} />
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5"><Label>Prefix</Label><Input value={sel.props.prefix || ""} onChange={(e) => updateProps({ prefix: e.target.value })} className="text-sm" /></div>
              <div className="space-y-1.5"><Label>Suffix</Label><Input value={sel.props.suffix || ""} onChange={(e) => updateProps({ suffix: e.target.value })} className="text-sm" /></div>
            </div>
          )}
        </>
      )}

      {sel.type === "overlay" && (
        <>
          <div className="space-y-1.5"><Label>Overlay source</Label>
            <Select value={sel.props.overlayId || ""} onValueChange={(v) => { const o = overlays.find((x) => x.id === v); updateProps({ overlayId: v, url: o?.url || "", kind: o?.kind || "", name: o?.name || sel.props.name }); }}>
              <SelectTrigger data-testid="prop-overlay"><SelectValue placeholder="Choose an overlay" /></SelectTrigger>
              <SelectContent>{overlays.map((o) => <SelectItem key={o.id} value={o.id}>{o.name} · {o.kind}</SelectItem>)}</SelectContent>
            </Select>
            {overlays.length === 0 && <p className="text-[11px] text-zinc-400">Upload overlays on the <b>Overlays</b> page first.</p>}
            {sel.props.kind === "html" && <p className="text-[11px] text-zinc-400">HTML overlay shown in a transparent iframe.</p>}
          </div>
          {sel.props.kind && sel.props.kind !== "html" && (
            <div className="space-y-1.5"><Label>Fit</Label>
              <Select value={sel.style.objectFit || "contain"} onValueChange={(v) => updateStyle({ objectFit: v })}>
                <SelectTrigger data-testid="prop-overlay-fit"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="contain">Fit (contain)</SelectItem><SelectItem value="cover">Fill (cover)</SelectItem></SelectContent>
              </Select></div>
          )}
          <RoundingControl sel={sel} updateStyle={updateStyle} />
        </>
      )}

      {sel.type === "ticker" && (
        <>
          <div className="space-y-1.5"><Label>Messages from form</Label>
            <Select value={sel.props.formId || "none"} onValueChange={(v) => updateProps({ formId: v === "none" ? "" : v })}>
              <SelectTrigger data-testid="prop-ticker-form"><SelectValue placeholder="None" /></SelectTrigger>
              <SelectContent><SelectItem value="none">None (free text only)</SelectItem>{forms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-[11px] text-zinc-400">Only messages marked <b>Live</b> in Messages appear here.</p>
          </div>
          {sel.props.formId && (() => {
            const tf = forms.find((f) => f.id === sel.props.formId);
            const flds = tf?.fields || [];
            const selKeys = sel.props.fields || [];
            if (!flds.length) return null;
            const toggleKey = (k) => updateProps({ fields: selKeys.includes(k) ? selKeys.filter((x) => x !== k) : [...selKeys, k] });
            return (
              <div className="space-y-1.5">
                <Label>Fields to show</Label>
                <div className="flex flex-wrap gap-1.5" data-testid="ticker-fields">
                  {flds.map((f) => (
                    <button key={f.key} type="button" data-testid={`ticker-field-${f.key}`} onClick={() => toggleKey(f.key)}
                      className={`text-[11px] px-2.5 py-1 rounded-full border transition-colors ${selKeys.includes(f.key) ? "bg-brand-500 text-white border-brand-600" : "border-zinc-200 text-zinc-600 hover:bg-zinc-50"}`}>
                      {f.label || f.key}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-400">{selKeys.length ? "Showing selected fields, in the order you tap them." : "Nothing selected = all fields."}</p>
              </div>
            );
          })()}
          <div className="space-y-1.5"><Label>Free text (scrolls along)</Label>
            <Input value={sel.props.freeText || ""} onChange={(e) => updateProps({ freeText: e.target.value })} className="text-sm" data-testid="prop-ticker-text" placeholder="e.g. Welcome to Radio GRK" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label>Separator icon</Label>
              <Select value={sel.props.icon || "\u25CF"} onValueChange={(v) => updateProps({ icon: v })}>
                <SelectTrigger data-testid="prop-ticker-icon"><SelectValue /></SelectTrigger>
                <SelectContent>{["\u25CF", "\u2605", "\u266A", "\u25C6", "\u25B2", "\u25A0", "\u27A4", "\u2726", "\u2014", "|", "\u2665"].map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label>Speed</Label>
              <Select value={String(sel.props.speed ?? 0.35)} onValueChange={(v) => updateProps({ speed: parseFloat(v) })}>
                <SelectTrigger data-testid="prop-ticker-speed"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="0.6">Slow</SelectItem><SelectItem value="0.35">Normal</SelectItem><SelectItem value="0.18">Fast</SelectItem></SelectContent>
              </Select></div>
          </div>
        </>
      )}

      {!["image", "overlay", "now_playing", "messages"].includes(sel.type) && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label>Font size</Label><Input type="number" value={sel.style.fontSize || 40} onChange={(e) => updateStyle({ fontSize: parseInt(e.target.value) || 40 })} className="text-sm" /></div>
            <div className="space-y-1.5"><Label>Color</Label><input type="color" list="brand-colors" value={sel.style.color || "#ffffff"} onChange={(e) => updateStyle({ color: e.target.value })} className="w-full h-9 rounded-lg border border-zinc-200 cursor-pointer" data-testid="prop-color" /></div>
          </div>
          <div className="space-y-1.5"><Label>Font</Label>
            <Select value={sel.style.fontFamily || FONTS[0]} onValueChange={(v) => updateStyle({ fontFamily: v })}>
              <SelectTrigger data-testid="prop-font"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FONTS.map((f) => <SelectItem key={f} value={f}><span style={{ fontFamily: f }}>{f.split(",")[0].replace(/'/g, "")}</span></SelectItem>)}
                {customFonts.length > 0 && <div className="px-2 py-1 text-[12px] font-medium text-zinc-500">Your fonts</div>}
                {customFonts.map((f) => { const v = fontValue(f.family); return <SelectItem key={f.id} value={v}><span style={{ fontFamily: v }}>{f.family}</span></SelectItem>; })}
              </SelectContent>
            </Select></div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label>Weight</Label>
              <Select value={String(sel.style.fontWeight || 600)} onValueChange={(v) => updateStyle({ fontWeight: parseInt(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{WEIGHTS.map(([w, name]) => <SelectItem key={w} value={String(w)}>{name}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label>Align</Label>
              <div className="flex h-9 rounded-lg border border-zinc-200 p-0.5">
                {[["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]].map(([a, Icon]) => (
                  <button key={a} type="button" title={`Align ${a}`} aria-label={`Align ${a}`} aria-pressed={(sel.style.textAlign || "left") === a} data-testid={`align-${a}`} onClick={() => updateStyle({ textAlign: a })}
                    className={`flex-1 flex items-center justify-center rounded-md ${(sel.style.textAlign || "left") === a ? "bg-brand-50 text-brand-600" : "text-zinc-400 hover:text-zinc-700"}`}><Icon className="h-4 w-4" /></button>
                ))}
              </div></div>
          </div>
          <div className="space-y-1.5"><Label>Background</Label>
            <div className="flex gap-2 items-center">
              <input type="color" list="brand-colors" value={sel.style.backgroundColor || "#000000"} onChange={(e) => updateStyle({ backgroundColor: e.target.value })} className="h-9 w-14 rounded-lg border border-zinc-200 cursor-pointer" />
              <SecondaryButton onClick={() => updateStyle({ backgroundColor: undefined })} className="text-xs py-1.5">Clear</SecondaryButton>
            </div></div>
        </>
      )}

      {allowTiming && (
        <Section title="When to show" summary={timingSummary(sel.timing)} testId="section-timing">
          <Select value={sel.timing?.mode || "always"}
            onValueChange={(v) => updateEl(sel.id, { timing: { ...(sel.timing || {}), mode: v, showSeconds: sel.timing?.showSeconds ?? 10, gap: sel.timing?.gap ?? 5, gapUnit: sel.timing?.gapUnit ?? "min" } })}>
            <SelectTrigger data-testid="el-timing-mode"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="always">Always visible</SelectItem>
              <SelectItem value="interval">Show on interval</SelectItem>
              <SelectItem value="onchange">Show when data changes</SelectItem>
            </SelectContent>
          </Select>
          <DuringFields key={sel.id} workspace={current} value={sel.timing?.during} onChange={(during) => updateEl(sel.id, { timing: { ...(sel.timing || {}), mode: sel.timing?.mode || "always", during: during || undefined } })} />
          {sel.timing?.mode && sel.timing.mode !== "always" && (
            <div className="space-y-1.5"><Label>Stays on screen (sec)</Label>
              <Input type="number" min="1" value={sel.timing?.showSeconds ?? 10}
                onChange={(e) => updateEl(sel.id, { timing: { ...sel.timing, showSeconds: parseInt(e.target.value) || 1 } })}
                className="text-sm" data-testid="el-timing-show" /></div>
          )}
          {sel.timing?.mode === "interval" && (
            <>
              <div className="space-y-1.5"><Label>Gap between appearances</Label>
                <div className="flex gap-2">
                  <Input type="number" min="0" value={sel.timing?.gap ?? 5}
                    onChange={(e) => updateEl(sel.id, { timing: { ...sel.timing, gap: parseFloat(e.target.value) || 0 } })}
                    className="text-sm" data-testid="el-timing-gap" />
                  <Select value={sel.timing?.gapUnit || "min"} onValueChange={(v) => updateEl(sel.id, { timing: { ...sel.timing, gapUnit: v } })}>
                    <SelectTrigger className="rounded-xl w-32" data-testid="el-timing-gap-unit"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sec">seconds</SelectItem>
                      <SelectItem value="min">minutes</SelectItem>
                      <SelectItem value="hour">hours</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-[11px] text-zinc-400">Clock-aligned: appears, stays {sel.timing?.showSeconds ?? 10}s, disappears, repeats.</p>
            </>
          )}
          {sel.timing?.mode === "onchange" && (
            <>
              <div className="space-y-1.5"><Label>Trigger source</Label>
                <Select value={sel.timing?.triggerSource || sel.props?.sourceId || ""}
                  onValueChange={(v) => updateEl(sel.id, { timing: { ...sel.timing, triggerSource: v, triggerField: "" } })}>
                  <SelectTrigger data-testid="el-trigger-source"><SelectValue placeholder="Choose source" /></SelectTrigger>
                  <SelectContent>{sources.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1.5"><Label>Trigger field</Label>
                <Select value={sel.timing?.triggerField || sel.props?.fieldKey || ""}
                  onValueChange={(v) => updateEl(sel.id, { timing: { ...sel.timing, triggerField: v } })}>
                  <SelectTrigger data-testid="el-trigger-field"><SelectValue placeholder="Choose field" /></SelectTrigger>
                  <SelectContent>{triggerFields.map((f) => <SelectItem key={f.key} value={f.key}>{f.key}</SelectItem>)}</SelectContent>
                </Select></div>
              <p className="text-[11px] text-zinc-400">Appears {sel.timing?.showSeconds ?? 10}s as soon as this field changes (e.g. the title of a new Now-Playing track), then hides. Link your background image or overlay to your now-playing source here.</p>
              <label className="flex items-center justify-between rounded-xl border border-zinc-200 px-3 py-2 cursor-pointer" data-testid="el-also-interval">
                <span className="text-sm font-medium text-zinc-700">Also show on an interval</span>
                <input type="checkbox" checked={!!sel.timing?.alsoInterval}
                  onChange={(e) => updateEl(sel.id, { timing: { ...sel.timing, alsoInterval: e.target.checked, gap: sel.timing?.gap ?? 5, gapUnit: sel.timing?.gapUnit ?? "min" } })}
                  className="h-4 w-4 rounded accent-brand-600" />
              </label>
              {sel.timing?.alsoInterval && (
                <div className="space-y-1.5"><Label>Interval between appearances</Label>
                  <div className="flex gap-2">
                    <Input type="number" min="0" value={sel.timing?.gap ?? 5}
                      onChange={(e) => updateEl(sel.id, { timing: { ...sel.timing, gap: parseFloat(e.target.value) || 0 } })}
                      className="text-sm" data-testid="el-onchange-gap" />
                    <Select value={sel.timing?.gapUnit || "min"} onValueChange={(v) => updateEl(sel.id, { timing: { ...sel.timing, gapUnit: v } })}>
                      <SelectTrigger className="rounded-xl w-32" data-testid="el-onchange-gap-unit"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sec">seconds</SelectItem>
                        <SelectItem value="min">minutes</SelectItem>
                        <SelectItem value="hour">hours</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <p className="text-[11px] text-zinc-400">On top of the on-change trigger, it also appears every {sel.timing?.gap ?? 5} {sel.timing?.gapUnit || "min"} for {sel.timing?.showSeconds ?? 10}s.</p>
                </div>
              )}
            </>
          )}
        </Section>
      )}

      <Section title="Movement" summary={moving ? "On" : "None"} testId="section-movement">
        <div className="space-y-1.5"><Label>Comes in with</Label>
          <Select value={sel.props.entrance || "none"} onValueChange={(v) => updateProps({ entrance: v })}>
            <SelectTrigger data-testid="prop-entrance"><SelectValue /></SelectTrigger>
            <SelectContent>{MOVES.map(([v, name]) => <SelectItem key={v} value={v}>{name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {on(sel.props.entrance) && (
          <>
            <Range label="Takes" unit="s" min={0.2} max={3} step={0.1} value={sel.props.entranceDuration ?? 0.6} onChange={(v) => updateProps({ entranceDuration: v })} testId="prop-entrance-dur" />
            <Range label="Waits first" unit="s" min={0} max={5} step={0.1} value={sel.props.entranceDelay ?? 0} onChange={(v) => updateProps({ entranceDelay: v })} testId="prop-entrance-delay" />
          </>
        )}
        {/* An element that is always on screen never leaves, so it has no exit. */}
        {(timed || on(sel.props.exit)) && (
          <div className="space-y-1.5"><Label>Leaves with</Label>
            <Select value={sel.props.exit || "none"} onValueChange={(v) => updateProps({ exit: v })}>
              <SelectTrigger data-testid="prop-exit"><SelectValue /></SelectTrigger>
              <SelectContent>{MOVES.map(([v, name]) => <SelectItem key={v} value={v}>{name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        {on(sel.props.exit) && <Range label="Takes" unit="s" min={0.2} max={3} step={0.1} value={sel.props.exitDuration ?? 0.6} onChange={(v) => updateProps({ exitDuration: v })} testId="prop-exit-dur" />}
        <div className="space-y-1.5"><Label>Keeps moving</Label>
          <Select value={sel.props.animation || "none"} onValueChange={(v) => updateProps({ animation: v })}>
            <SelectTrigger data-testid="prop-animation"><SelectValue /></SelectTrigger>
            <SelectContent>{LOOPS.map(([v, name]) => <SelectItem key={v} value={v}>{name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {on(sel.props.animation) && <Range label="One round takes" unit="s" min={0.3} max={6} step={0.1} value={sel.props.animationDuration ?? 2} onChange={(v) => updateProps({ animationDuration: v })} testId="prop-anim-speed" />}
      </Section>

      <Section title="Position and size" summary={`${sel.w} × ${sel.h}`} testId="section-position">
        <PositionFields item={sel} onChange={(patch) => updateEl(sel.id, patch)} />
        <Range label="Opacity" unit="%" min={0} max={100} step={5} value={(sel.opacity ?? 1) * 100} onChange={(v) => updateEl(sel.id, { opacity: v / 100 })} testId="prop-opacity" />
      </Section>

      <Section title="Advanced" summary={sel.props.name || ""} testId="section-advanced">
        <div className="space-y-1.5"><Label>Name in vMix</Label>
          <Input value={sel.props.name || ""} onChange={(e) => updateProps({ name: e.target.value })} className="text-sm font-mono" data-testid="prop-name" />
          <p className="text-[11px] text-zinc-400">The column name if vMix reads this scene as data. A title in vMix that uses the old name stops updating when you change it.</p></div>
        {sel.type === "clock" && (
          <>
            <div className="space-y-1.5"><Label>Own format</Label>
              <Input value={sel.props.format || ""} onChange={(e) => updateProps({ format: e.target.value })} className="text-sm font-mono" placeholder="HH:mm:ss" data-testid="prop-clock-own" />
              <p className="text-[11px] text-zinc-400">Use HH mm ss DD MM YYYY MMMM dddd</p></div>
            <div className="space-y-1.5"><Label>Time zone</Label>
              <Input value={sel.props.timezone || ""} onChange={(e) => updateProps({ timezone: e.target.value })} className="text-sm" placeholder="Europe/Brussels" /></div>
          </>
        )}
        {footer}
      </Section>
    </div>
  );
}
