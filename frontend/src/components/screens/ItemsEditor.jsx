import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { ImageUpload } from "@/components/ImageUpload";
import { SecondaryButton } from "@/components/PrimaryButton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FONTS } from "@/lib/elementDefs";
import { fontValue } from "@/lib/fonts";
import { KINDS, KIND_LABEL, isText, newItem } from "@/lib/screens";

const small = "h-8 w-8 flex items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-30 transition-colors";
const REFS = { now_playing: ["Design", "/now-playing", "Now playing"], overlay: ["Overlay", "/overlays", "Overlays"], scene: ["Scene", "/scenes", "Scenes"] };

export function ItemFields({ item, set, lib, fonts }) {
  const { kind } = item;
  const ref = REFS[kind];
  const text = isText(kind);
  return (
    <div className="space-y-4">
      <Pick label="What to show" value={kind} testId="item-kind" options={KINDS}
        onChange={(v) => { const n = newItem(v); set({ kind: v, ref: "", size: n.size, fit: n.fit, text: item.text || n.text }); }} />
      {ref && (lib[kind].length
        ? <Pick label={ref[0]} value={item.ref || undefined} onChange={(v) => set({ ref: v })} testId="item-ref" options={lib[kind].map((d) => [d.id, d.name || "Untitled"])} />
        : <p className="text-xs text-zinc-500">There is nothing to choose yet. Make one on the <Link to={ref[1]} className="text-brand-600 font-medium">{ref[2]}</Link> page.</p>)}
      {kind === "cover" && <Pick label="Shape" value={item.look} onChange={(v) => set({ look: v })} testId="item-look"
        options={[["full", "Fills the screen"], ["rings", "In the GRK rings"], ["vinyl", "Vinyl record"], ["circle", "Circle"], ["square", "Square"]]} />}
      {kind === "cover" && item.look !== "full" && <Range label="Size" unit="%" min={10} max={150} value={item.size} onChange={(v) => set({ size: v })} />}
      {kind === "image" && <Row label="Image"><ImageUpload value={item.url} onChange={(v) => set({ url: v })} testid="item-image" /></Row>}
      {kind === "video" && <Row label="Video"><ImageUpload value={item.url} onChange={(v) => set({ url: v })} testid="item-video" accept="video/*" maxMB={50} /></Row>}
      {(ref || kind === "image" || kind === "video" || (kind === "cover" && item.look === "full")) && (
        <Pick label="When the shape differs" value={item.fit} onChange={(v) => set({ fit: v })} testId="item-fit" options={[["cover", "Fill, cut off the edges"], ["contain", "Show everything"]]} />
      )}
      {kind === "text" && <Row label="Text"><Textarea rows={3} maxLength={2000} value={item.text} onChange={(e) => set({ text: e.target.value })} data-testid="item-text" /></Row>}
      {kind === "clock" && <Toggle label="With seconds" checked={item.seconds_shown} onChange={(v) => set({ seconds_shown: v })} />}
      {text && <>
        {kind !== "clock" && <Toggle label="Run from right to left" checked={item.run} onChange={(v) => set({ run: v })} testId="item-run" />}
        {item.run && kind !== "clock" && <Range label="Speed" min={5} max={100} value={item.speed} onChange={(v) => set({ speed: v })} />}
        <Range label={item.run ? "Size" : "Largest size"} unit="%" min={10} max={100} value={Math.min(100, item.size)} onChange={(v) => set({ size: v })} />
        {!item.run && <Pick label="Align" value={item.align} onChange={(v) => set({ align: v })} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />}
        <Pick label="Font" value={item.font || "default"} onChange={(v) => set({ font: v === "default" ? "" : v })}
          options={[["default", "Standard"], ...FONTS.map((f) => [f, f.split(",")[0].replace(/'/g, "")]), ...fonts.map((f) => [fontValue(f.family), f.family])]} />
        <Toggle label="Capitals" checked={item.upper} onChange={(v) => set({ upper: v })} />
        <Color label="Colour of the text" value={item.color} onChange={(v) => set({ color: v })} />
      </>}
      {kind !== "black" && <>
        <Toggle label="Blurred cover as background" checked={item.backdrop === "cover"} onChange={(v) => set({ backdrop: v ? "cover" : "color" })} testId="item-backdrop" />
        {item.backdrop !== "cover" && <Color label="Background" value={item.background} onChange={(v) => set({ background: v })} />}
      </>}
    </div>
  );
}

/** What is on a screen, or on the whole wall: one thing, or more that take turns. */
export default function ItemsEditor({ items, onChange, lib, fonts }) {
  const [open, setOpen] = useState(null);
  const shown = items.find((i) => i.id === open) || items[0];
  const set = (id, p) => onChange(items.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const swap = (n, by) => { const l = [...items]; [l[n], l[n + by]] = [l[n + by], l[n]]; onChange(l); };
  const add = () => { const item = newItem("cover"); onChange([...items, item]); setOpen(item.id); };

  return (
    <div className="space-y-4">
      {items.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs text-zinc-500">These take turns, on all screens at the same moment.</p>
          {items.map((item, n) => (
            <div key={item.id} className={`flex items-center gap-1 rounded-xl border pl-3 pr-1 py-1 ${shown.id === item.id ? "border-brand-400 bg-brand-50/40" : "border-zinc-200"}`}>
              <button type="button" onClick={() => setOpen(item.id)} className="flex-1 min-w-0 text-left text-[13px] font-medium text-zinc-700 truncate py-1.5">{KIND_LABEL[item.kind]}</button>
              <Input type="number" min="3" max="86400" aria-label="Seconds" key={`${item.id}-${item.seconds}`} defaultValue={item.seconds} className="h-8 w-16 text-sm"
                onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 3 && v <= 86400) set(item.id, { seconds: v }); else e.target.value = item.seconds; }} />
              <span className="text-xs text-zinc-400 pr-1">s</span>
              <button type="button" aria-label="Earlier" disabled={!n} onClick={() => swap(n, -1)} className={small}><ChevronUp className="h-4 w-4" /></button>
              <button type="button" aria-label="Later" disabled={n === items.length - 1} onClick={() => swap(n, 1)} className={small}><ChevronDown className="h-4 w-4" /></button>
              <button type="button" aria-label="Remove" onClick={() => onChange(items.filter((i) => i.id !== item.id))} className={small}><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      )}
      {shown && <ItemFields key={shown.id} item={shown} set={(p) => set(shown.id, p)} lib={lib} fonts={fonts} />}
      {items.length < 30 && <SecondaryButton onClick={add} data-testid="item-add">{items.length ? "Add something that takes turns" : "Choose what to show"}</SecondaryButton>}
    </div>
  );
}
