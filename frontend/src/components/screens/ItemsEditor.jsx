import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { ImageUpload } from "@/components/ImageUpload";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FONTS } from "@/lib/elementDefs";
import { fontValue } from "@/lib/fonts";
import { KINDS, KIND_LABEL, PART_KINDS, WORDS, isText, newItem, newPart, toFree } from "@/lib/screens";

const small = "h-8 w-8 flex items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-30 transition-colors";
const REFS = { now_playing: ["Design", "/now-playing", "Now playing"], overlay: ["Overlay", "/overlays", "Overlays"], scene: ["Scene", "/scenes", "Scenes"] };

const LOOKS = [["full", "Fills the screen"], ["rings", "In the GRK rings"], ["vinyl", "Vinyl record"], ["circle", "Circle"], ["square", "Square"]];
const PHOTO_LOOKS = [["rings", "In the GRK ring"], ["circle", "Circle"], ["square", "Square"], ["full", "Cut out, without a shape"]];
const plain = ["free", "programme"];

/**
 * The settings of what a screen shows. `part` is for a part of a free layout, which has other kinds and a place of its
 * own. Without `full` there are only the kinds that need nothing but the song, for a show that takes over the screens.
 */
export function ItemFields({ item, set, lib, fonts, part = false, full = false }) {
  const { kind } = item;
  const ref = REFS[kind];
  const text = isText(kind);
  const kinds = part ? PART_KINDS : full ? KINDS : KINDS.filter(([k]) => !plain.includes(k));
  const change = (v) => {
    if (v === "free") { set(toFree(item)); return; }
    const n = part ? newPart(v) : newItem(v);
    // What was saved before a setting existed gets its standard value.
    set({ ...n, ...item, kind: v, ref: "", size: n.size, fit: n.fit, look: n.look, text: item.text || n.text, ...(!part && { parts: [], backdrop: item.backdrop }), ...(v === "box" && { background: n.background }) });
  };
  return (
    <div className="space-y-4">
      <Pick label="What to show" value={kind} testId={part ? "part-kind" : "item-kind"} options={kinds} onChange={change} />
      {ref && (lib[kind].length
        ? <>
          <Pick label={ref[0]} value={item.ref || undefined} onChange={(v) => set({ ref: v })} testId="item-ref" options={lib[kind].map((d) => [d.id, d.name || "Untitled"])} />
          {item.ref && <Link to={`${ref[1]}/${item.ref}`} className="inline-block text-xs text-brand-600 font-medium">Change this {ref[0].toLowerCase()}</Link>}
        </>
        : <p className="text-xs text-zinc-500">There is nothing to choose yet. Make one on the <Link to={ref[1]} className="text-brand-600 font-medium">{ref[2]}</Link> page.</p>)}
      {kind === "cover" && <Pick label="Shape" value={item.look} onChange={(v) => set({ look: v })} testId="item-look" options={part ? [["full", "The whole box"], ...LOOKS.slice(1)] : LOOKS} />}
      {kind === "cover" && item.look !== "full" && <Range label="Size" unit="%" min={5} max={150} value={item.size} onChange={(v) => set({ size: v })} />}
      {kind === "cover" && item.look === "rings" && part && <Color label="Colour of the rings" value={item.color} onChange={(v) => set({ color: v })} />}
      {kind === "photo" && <>
        <Pick label="Who" value={item.who} onChange={(v) => set({ who: v })} testId="part-who" options={[["now", "The presenter who is live"], ["next", "The presenter who comes next"]]} />
        <Pick label="Shape" value={item.look} onChange={(v) => set({ look: v })} options={PHOTO_LOOKS} />
        {item.look !== "full" && <Color label="Colour behind the person" value={item.accent} onChange={(v) => set({ accent: v })} />}
        {item.look === "rings" && <Color label="Colour of the rings" value={item.color} onChange={(v) => set({ color: v })} />}
      </>}
      {kind === "bar" && <>
        <Pick label="Times" value={item.times} onChange={(v) => set({ times: v })} options={[["ends", "Start and end"], ["now", "Start, end and the time now"], ["left", "Time left"], ["none", "No times"]]} />
        <Range label="Thickness" unit="%" min={5} max={100} value={item.size} onChange={(v) => set({ size: v })} />
        <Color label="Colour of the bar" value={item.accent} onChange={(v) => set({ accent: v })} />
        <Color label="Colour of the times" value={item.color} onChange={(v) => set({ color: v })} />
      </>}
      {kind === "programme" && <>
        <Pick label="How" value={item.layout} onChange={(v) => set({ layout: v, span: v === "week" ? "week" : item.span, ...(v === "cards" && item.rows > 6 && { rows: 4 }) })} testId="item-layout" options={[["list", "List, page after page"], ["cards", "Cards with large photos"], ["week", "All days on one page"]]} />
        {item.layout !== "week" && <>
          <Pick label="Which shows" value={item.span} onChange={(v) => set({ span: v })} options={[["today", "Today"], ["tomorrow", "Tomorrow"], ["week", "Seven days, from today"]]} />
          <Range label="Shows on a page" min={1} max={12} value={item.rows} onChange={(v) => set({ rows: v })} />
          <Toggle label="Day and date above it" checked={item.heading} onChange={(v) => set({ heading: v })} />
          <Toggle label="Photos of the presenters" checked={item.photos} onChange={(v) => set({ photos: v })} />
        </>}
        <Range label="Size of the letters" unit="%" min={40} max={160} value={item.size} onChange={(v) => set({ size: v })} />
        <Color label="Colour of the text and boxes" value={item.color} onChange={(v) => set({ color: v })} />
        <Color label="Colour of the times" value={item.accent} onChange={(v) => set({ accent: v })} />
      </>}
      {kind === "image" && <Row label="Image"><ImageUpload value={item.url} onChange={(v) => set({ url: v })} testid="item-image" /></Row>}
      {kind === "video" && <Row label="Video"><ImageUpload value={item.url} onChange={(v) => set({ url: v })} testid="item-video" accept="video/*" maxMB={50} /></Row>}
      {(ref || kind === "image" || kind === "video" || (kind === "cover" && item.look === "full")) && (
        <Pick label="When the shape differs" value={item.fit} onChange={(v) => set({ fit: v })} testId="item-fit" options={[["cover", "Fill, cut off the edges"], ["contain", "Show everything"]]} />
      )}
      {kind === "text" && <div className="space-y-2">
        <Row label="Text"><Textarea rows={3} maxLength={2000} value={item.text} onChange={(e) => set({ text: e.target.value })} data-testid="item-text" /></Row>
        {full && <>
          <div className="flex flex-wrap gap-1">
            {WORDS.map((w) => <button key={w} type="button" onClick={() => set({ text: `${item.text}{${w}}` })} className="h-7 px-2 rounded-full bg-zinc-100 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200">{w}</button>)}
          </div>
          <p className="text-xs text-zinc-500">These words fill themselves in.</p>
        </>}
      </div>}
      {kind === "clock" && <Toggle label="With seconds" checked={item.seconds_shown} onChange={(v) => set({ seconds_shown: v })} />}
      {text && <>
        {kind !== "clock" && <Toggle label="Run from right to left" checked={item.run} onChange={(v) => set({ run: v })} testId="item-run" />}
        {item.run && kind !== "clock" && <Range label="Speed" min={5} max={100} value={item.speed} onChange={(v) => set({ speed: v })} />}
        <Range label={item.run ? "Size" : "Largest size"} unit="%" min={10} max={100} value={Math.min(100, item.size)} onChange={(v) => set({ size: v })} />
        {!item.run && <div className="grid grid-cols-2 gap-2">
          <Pick label="Align" value={item.align} onChange={(v) => set({ align: v })} testId="item-align" options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />
          <Pick label="Height" value={item.valign || "middle"} onChange={(v) => set({ valign: v })} options={[["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]]} />
        </div>}
        <Pick label="Font" value={item.font || "default"} onChange={(v) => set({ font: v === "default" ? "" : v })}
          options={[["default", "Standard"], ...FONTS.map((f) => [f, f.split(",")[0].replace(/'/g, "")]), ...fonts.map((f) => [fontValue(f.family), f.family])]} />
        <Range label="Weight" min={300} max={800} step={100} value={item.weight || 700} onChange={(v) => set({ weight: v })} />
        <Toggle label="Capitals" checked={item.upper} onChange={(v) => set({ upper: v })} />
        <Color label="Colour of the text" value={item.color} onChange={(v) => set({ color: v })} />
      </>}
      {part ? <>
        {kind === "box" ? <Color label="Colour" value={item.background} onChange={(v) => set({ background: v })} /> : <>
          <Toggle label="Colour behind it" checked={item.backdrop === "color"} onChange={(v) => set({ backdrop: v ? "color" : "none" })} testId="part-backdrop" />
          {item.backdrop === "color" && <Color label="Which colour" value={item.background} onChange={(v) => set({ background: v })} />}
        </>}
        {!["photo", "bar", "programme", "now_playing", "overlay", "scene"].includes(kind) && <Toggle label="Shadow" checked={item.shadow} onChange={(v) => set({ shadow: v })} />}
      </> : kind !== "black" && <>
        <Toggle label="Blurred cover as background" checked={item.backdrop === "cover"} onChange={(v) => set({ backdrop: v ? "cover" : "color" })} testId="item-backdrop" />
        {item.backdrop !== "cover" && <Color label="Background" value={item.background} onChange={(v) => set({ background: v })} />}
      </>}
    </div>
  );
}

/** What is on a screen, or on the whole wall: one thing, or more that take turns. `onEdit` opens one as a free layout. */
export default function ItemsEditor({ items, onChange, lib, fonts, onTemplates, onEdit }) {
  const [open, setOpen] = useState(null);
  const shown = items.find((i) => i.id === open) || items[0];
  const set = (id, p) => onChange(items.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const swap = (n, by) => { const l = [...items]; [l[n], l[n + by]] = [l[n + by], l[n]]; onChange(l); };
  const add = () => { const item = newItem("cover"); onChange([...items, item]); setOpen(item.id); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={onTemplates} data-testid="templates-open">Templates</SecondaryButton>
        {shown && <PrimaryButton onClick={() => onEdit(shown)} data-testid="item-free">{shown.kind === "free" ? "Edit the layout" : "Edit freely"}</PrimaryButton>}
      </div>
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
      {shown && <ItemFields key={shown.id} item={shown} set={(p) => set(shown.id, p)} lib={lib} fonts={fonts} full />}
      {items.length < 30 && <SecondaryButton onClick={add} data-testid="item-add">{items.length ? "Add something that takes turns" : "Choose what to show"}</SecondaryButton>}
    </div>
  );
}
