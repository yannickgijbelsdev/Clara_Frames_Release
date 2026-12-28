import { useMemo, useRef, useState } from "react";
import { Copy, Eye, EyeOff, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { SafeAreaBar, SafeAreaGrid } from "@/components/SafeArea";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { ItemFields } from "@/components/screens/ItemsEditor";
import { ScreenView } from "@/components/screens/WallView";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { uid } from "@/lib/elementDefs";
import { useSafeArea } from "@/lib/safeArea";
import { boxOf, dragPart, fixLayout, layoutProblems, percentOf, resizePart, sizeFor } from "@/lib/screenLayout";
import { KIND_LABEL, MOST_PARTS, PART_KINDS, WHEN, isText, newPart, resolveWall, usesShows } from "@/lib/screens";
import { useBranding } from "@/lib/branding";
import { brandContent, placesOn } from "@/lib/screenTemplates";

const nameOf = (p) => (p.kind === "text" ? p.text.trim().split("\n")[0].slice(0, 26) || "Text" : KIND_LABEL[p.kind]);
const roundButton = "h-9 w-9 inline-flex items-center justify-center rounded-full text-zinc-500 hover:bg-white";
const dot = "absolute h-3.5 w-3.5 rounded-full bg-white border-2 border-brand-500 shadow";
// The shapes that belong in a square: their corner keeps the shape.
const keepsShape = (p) => p.kind === "photo" || p.kind === "cover";
// How wide and high a new part is, in % of a screen.
const FRESH = { text: [60, 14], title: [60, 14], artist: [60, 10], song: [60, 24], clock: [40, 18], bar: [60, 8], programme: [90, 80], image: [40, 40], video: [50, 50], box: [40, 30], now_playing: [60, 60], overlay: [60, 60], scene: [60, 60] };

/** Every part of what one screen shows, or of the picture over all screens, to drag, resize and style. */
export default function LayoutEditor({ engine, wall, screen, item, lib, values, fonts, off, onChange, onTemplates, onDone }) {
  const [selected, setSelected] = useState(null);
  const [safe, setSafe] = useSafeArea();
  const [lines, setLines] = useState({ on: null, lines: {} });
  const [saving, setSaving] = useState(null); // the name of a new template
  const branding = useBranding(wall.workspace_id);
  const stage = useRef(null);
  const drag = useRef(null);

  // Only this item, on the screens that show it.
  const shown = useMemo(() => (screen ? [{ ...screen, x: 0, y: 0, use: "own", items: [item] }] : wall.screens.filter((s) => s.use === "wall").concat(wall.screens.some((s) => s.use === "wall") ? [] : wall.screens.map((s) => ({ ...s, use: "wall" })))), [screen, wall.screens, item]);
  const picture = useMemo(() => resolveWall({ ...wall, off: false, identify: false, items: [item], screens: shown }, lib), [wall, shown, item, lib]);
  const area = engine.areaOf({ screens: shown }, shown[0]), ratio = area.w / area.h;
  const places = screen ? [{ id: screen.id, x: 0, y: 0, w: 100, h: 100 }] : placesOn(engine, shown);
  const size = sizeFor(ratio, places);

  const { parts } = item;
  const part = parts.find((p) => p.id === selected);
  const put = (list) => onChange({ ...item, parts: list });
  const setPart = (id, p) => put(parts.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const problems = layoutProblems(parts, size, places, safe.margin, nameOf);

  // From the mouse to the picture. `px` is how many pixels of the picture one on the screen is.
  const at = (e) => { const r = stage.current.getBoundingClientRect(), px = size.width / r.width; return { x: (e.clientX - r.left) * px, y: (e.clientY - r.top) * px, px }; };
  const holds = (p, m) => {
    const b = boxOf(p, size), a = (-b.rotation * Math.PI) / 180, dx = m.x - b.x - b.w / 2, dy = m.y - b.y - b.h / 2;
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= Math.max(b.w / 2, 6 * m.px) && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= Math.max(b.h / 2, 6 * m.px);
  };
  const down = (e) => {
    if (e.button > 0) return;
    const m = at(e), handle = e.target.dataset?.handle;
    // The one that is chosen already first, so it can be dragged from under another; then what lies on top.
    const hit = handle ? part : [...parts].reverse().filter((p) => !p.hidden && holds(p, m)).sort((a, b) => (b.id === selected) - (a.id === selected) || a.w * a.h - b.w * b.h)[0];
    stage.current.focus({ preventScroll: true });
    if (!hit) { setSelected(null); return; }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { m, handle, id: hit.id, from: boxOf(hit, size), was: selected, moved: false, others: parts.filter((p) => !p.hidden && p.id !== hit.id && holds(p, m)).sort((a, b) => a.w * a.h - b.w * b.h) };
    setSelected(hit.id);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const m = at(e), dx = m.x - d.m.x, dy = m.y - d.m.y, near = e.altKey ? 0 : 6 * m.px, free = { ...safe, on: safe.on && !e.altKey };
    if (!d.moved && Math.hypot(dx, dy) < 4 * m.px) return;
    d.moved = true;
    const me = parts.find((p) => p.id === d.id);
    if (!me) return;
    let to;
    if (!d.handle) to = dragPart(d.from, d.from.x + dx, d.from.y + dy, size, places, free, near);
    else {
      let w = d.handle === "s" ? d.from.w : Math.max(8, d.from.w + dx), h = d.handle === "e" ? d.from.h : Math.max(8, d.from.h + dy);
      if (d.handle === "se" && (keepsShape(me) || e.shiftKey)) { const k = Math.max(w / d.from.w, h / d.from.h); w = d.from.w * k; h = d.from.h * k; to = { box: { ...d.from, w, h }, lines: {}, on: null }; }
      else to = resizePart(d.from, w, h, size, places, free, near);
    }
    setLines(to);
    setPart(d.id, percentOf(to.box, size));
  };
  const up = () => {
    const d = drag.current;
    // A second click on the same place chooses what lies below it.
    if (d && !d.moved && !d.handle && d.was === d.id && d.others.length) setSelected(d.others[0].id);
    drag.current = null;
    setLines({ on: null, lines: {} });
  };

  const add = (kind, extra) => {
    const home = places[0], z = { r: (home.w * ratio) / home.h };
    // Half of a screen in the middle of the first one. A cover or photo is square.
    const [w, h] = keepsShape({ kind }) ? (z.r > 1 ? [50 / z.r, 50] : [50, 50 * z.r]) : FRESH[kind];
    const p = brandContent(newPart(kind, { x: home.x + ((50 - w / 2) * home.w) / 100, y: home.y + ((50 - h / 2) * home.h) / 100, w: (w * home.w) / 100, h: (h * home.h) / 100, ...extra }), branding, item.backdrop === "cover" ? "#222222" : item.background);
    put([...parts, p]);
    setSelected(p.id);
  };
  const copy = (p) => { const c = { ...p, id: uid(), x: p.x + 2, y: p.y + 2 }; put([...parts, c]); setSelected(c.id); };
  const remove = (id) => { put(parts.filter((p) => p.id !== id)); setSelected(null); };
  const layer = (to) => { const rest = parts.filter((p) => p !== part); put(to === "front" ? [...rest, part] : [part, ...rest]); };
  const fill = (place) => setPart(part.id, place ? { x: place.x, y: place.y, w: place.w, h: place.h, turn: 0 } : { x: 0, y: 0, w: 100, h: 100, turn: 0 });
  const onKeyDown = (e) => {
    if (!part) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], far = (e.shiftKey ? 20 : 2);
    if (step) { const b = boxOf(part, size); setPart(part.id, percentOf({ ...b, x: b.x + step[0] * far, y: b.y + step[1] * far }, size)); }
    else if (e.key === "Delete" || e.key === "Backspace") remove(part.id);
    else if (e.key === "Escape") setSelected(null);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") copy(part);
    else return;
    e.preventDefault();
  };
  const saveTemplate = async (e) => {
    e.preventDefault();
    try {
      await api.post("/screen-templates", { name: saving.trim(), wall: !screen, ratio, item, workspace_id: wall.workspace_id });
      toast.success("Template saved. You find it under Templates."); setSaving(null);
    } catch (err) { toast.error(apiErr(err.response?.data?.detail)); }
  };

  const css = (b) => ({ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` });
  const number = (label, key, min) => (
    <Row label={label}><Input type="number" step="0.5" aria-label={label} value={Math.round(part[key] * 10) / 10} data-testid={`part-${key}`}
      onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && Math.abs(v) <= 300 && v >= min) setPart(part.id, { [key]: v }); }} /></Row>
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_350px] gap-4 items-start" data-testid="layout-editor">
      <div className="space-y-4 xl:sticky xl:top-24">
        <div className="clara-card p-4">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">{screen ? screen.name || "This screen" : "Over all screens"}</h2>
            <SecondaryButton onClick={onTemplates} data-testid="layout-templates">Templates</SecondaryButton>
            <SecondaryButton onClick={() => setSaving(saving === null ? "" : null)} data-testid="layout-save">Save as template</SecondaryButton>
            <PrimaryButton onClick={onDone} data-testid="layout-done">Done</PrimaryButton>
          </div>
          {saving !== null && (
            <form onSubmit={saveTemplate} className="flex gap-2 mb-3">
              <Input autoFocus value={saving} maxLength={200} placeholder="Name of the template" aria-label="Name of the template" onChange={(e) => setSaving(e.target.value)} data-testid="layout-save-name" />
              <SecondaryButton type="submit" disabled={!saving.trim()} data-testid="layout-save-ok">Save</SecondaryButton>
            </form>
          )}
          {off && <p className="mb-3 text-sm text-amber-700">The TVs are black now. This is what they show when you turn the picture on.</p>}
          <SafeAreaBar size={{ width: 1920, height: 1080 }} safe={safe} onChange={setSafe} problems={problems} onFix={() => put(fixLayout(parts, size, places, safe.margin))} />
          <div className="rounded-2xl bg-zinc-200 p-3 overflow-hidden">
            <div ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={onKeyDown} tabIndex={0} data-testid="layout-stage"
              aria-label="The picture. Click a part to change it, and move it with the arrow keys." className="relative mx-auto touch-none cursor-move outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              style={{ aspectRatio: `${area.w} / ${area.h}`, width: `min(100%, calc(60vh * ${ratio}))` }}>
              {places.map((b, i) => (
                <div key={b.id} className="absolute overflow-hidden bg-black rounded-[3px] ring-1 ring-black/60" style={css(b)}>
                  <ScreenView engine={engine} wall={picture} id={b.id} values={values} />
                  <SafeAreaGrid size={{ width: (b.w * size.width) / 100, height: (b.h * size.height) / 100 }} safe={safe} lines={lines.on === b.id ? lines.lines : {}} />
                  {places.length > 1 && <span className="absolute left-1 top-1 h-5 min-w-5 px-1 rounded-full bg-black/60 text-white text-[11px] font-semibold flex items-center justify-center pointer-events-none">{wall.screens.findIndex((s) => s.id === shown[i].id) + 1}</span>}
                </div>
              ))}
              {parts.filter((p) => !p.hidden).map((p) => (
                <div key={p.id} data-part-frame={p.kind} style={{ ...css(p), transform: p.turn ? `rotate(${p.turn}deg)` : undefined, zIndex: p.id === selected ? 2 : 1 }}
                  className={`absolute rounded-[2px] ${p.id === selected ? "ring-2 ring-brand-500" : problems.some((x) => x.id === p.id) && safe.on ? "ring-1 ring-amber-400" : (p.kind === "image" || p.kind === "video") && !p.url ? "ring-1 ring-white/50" : "hover:ring-1 hover:ring-white/70"}`}>
                  {(p.kind === "image" || p.kind === "video") && !p.url && <span className="absolute inset-0 flex items-center justify-center text-xs text-white/70">Choose {p.kind === "image" ? "an image" : "a video"}</span>}
                  {p.id === selected && <>
                    <span data-handle="e" className={`${dot} -right-[7px] top-1/2 -mt-[7px] cursor-ew-resize`} />
                    <span data-handle="s" className={`${dot} -bottom-[7px] left-1/2 -ml-[7px] cursor-ns-resize`} />
                    <span data-handle="se" data-testid="layout-handle" className={`${dot} -right-[7px] -bottom-[7px] cursor-nwse-resize`} />
                  </>}
                </div>
              ))}
            </div>
          </div>
          <p className="mt-3 text-xs text-zinc-500">Click a part to change it. Drag it, or pull its corner to resize it; a text becomes as large as its box allows. Click again to choose what lies below it.{usesShows(parts) && " While nobody is live, you see a sample presenter here; the TVs do not."}</p>
        </div>

        <div className="clara-card p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-[13px] font-medium text-zinc-700 mr-auto">Parts</div>
            {parts.length < MOST_PARTS && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><SecondaryButton data-testid="part-add">Add something</SecondaryButton></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
                  <DropdownMenuItem onSelect={() => add("text", { text: "{presenter}" })}>Name of the presenter</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => add("text", { text: "{show}" })}>Name of the show</DropdownMenuItem>
                  {PART_KINDS.map(([kind, label]) => <DropdownMenuItem key={kind} data-testid={`part-add-${kind}`} onSelect={() => add(kind)}>{label}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[...parts].reverse().map((p) => (
              <span key={p.id} className={`inline-flex items-center rounded-full transition-colors ${selected === p.id ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600"} ${p.hidden ? "opacity-60" : ""}`}>
                <button type="button" onClick={() => setSelected(p.id)} className="h-8 pl-3 pr-1.5 text-xs font-medium max-w-[200px] truncate">{nameOf(p)}</button>
                <button type="button" aria-label={p.hidden ? `Show ${nameOf(p)}` : `Hide ${nameOf(p)}`} onClick={() => setPart(p.id, { hidden: !p.hidden })} className="h-8 w-7 inline-flex items-center justify-center">
                  {p.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </span>
            ))}
          </div>
          {!parts.length && <p className="text-xs text-zinc-500">There is nothing on it yet. Add something, or start from a template.</p>}
        </div>
      </div>

      {part ? (
        <div className="clara-card p-4 space-y-4" data-testid="part-fields">
          <div className="flex items-center gap-1">
            <h3 className="text-sm font-semibold text-zinc-900 mr-auto truncate">{nameOf(part)}</h3>
            <button type="button" onClick={() => copy(part)} aria-label="Duplicate" title="Duplicate (Ctrl+D)" className={roundButton} data-testid="part-copy"><Copy className="h-4 w-4" /></button>
            <button type="button" onClick={() => remove(part.id)} aria-label="Delete" title="Delete" className={roundButton} data-testid="part-delete"><Trash2 className="h-4 w-4" /></button>
            <button type="button" onClick={() => setSelected(null)} aria-label="Close" className={roundButton}><X className="h-4 w-4" /></button>
          </div>
          <ItemFields key={part.id} item={part} set={(p) => setPart(part.id, p)} lib={lib} fonts={fonts} part full />
          <div className="pt-4 border-t border-zinc-100 space-y-4">
            <div className="grid grid-cols-2 gap-2">{number("Left, %", "x", -300)}{number("Top, %", "y", -300)}{number("Width, %", "w", 0.2)}{number("Height, %", "h", 0.2)}</div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">Fill
              {places.length > 1 && places.map((b, i) => <button key={b.id} type="button" onClick={() => fill(b)} className="h-8 px-3 rounded-full bg-zinc-100 font-medium text-zinc-600 hover:bg-zinc-200" data-testid={`part-fill-${i + 1}`}>Screen {wall.screens.findIndex((s) => s.id === b.id) + 1}</button>)}
              <button type="button" onClick={() => fill(null)} className="h-8 px-3 rounded-full bg-zinc-100 font-medium text-zinc-600 hover:bg-zinc-200" data-testid="part-fill">{places.length > 1 ? "All screens" : "The screen"}</button>
            </div>
            <Pick label="When" value={part.when} onChange={(when) => setPart(part.id, { when })} options={WHEN} testId="part-when" />
            <Range label="Visibility" min={0} max={1} step={0.01} value={part.opacity} onChange={(opacity) => setPart(part.id, { opacity })} />
            <Range label="Turn" unit="°" min={-180} max={180} value={part.turn} onChange={(turn) => setPart(part.id, { turn })} />
            {(!isText(part.kind) || part.backdrop === "color") && !["photo", "bar", "programme"].includes(part.kind) && !(part.kind === "cover" && part.look !== "full") && <>
              <Range label="Round corners" unit="%" min={0} max={100} value={part.round} onChange={(round) => setPart(part.id, { round })} />
              <Range label="Border" min={0} max={30} step={0.5} value={part.border} onChange={(border) => setPart(part.id, { border })} />
              {part.border > 0 && <Color label="Colour of the border" value={part.border_color} onChange={(border_color) => setPart(part.id, { border_color })} />}
            </>}
            <div className="grid grid-cols-2 gap-2">
              <SecondaryButton onClick={() => layer("front")}>To the front</SecondaryButton>
              <SecondaryButton onClick={() => layer("back")} data-testid="part-back">To the back</SecondaryButton>
            </div>
          </div>
        </div>
      ) : (
        <div className="clara-card p-4 space-y-4">
          <h3 className="text-sm font-semibold text-zinc-900">Background</h3>
          <Toggle label="Blurred cover as background" checked={item.backdrop === "cover"} onChange={(v) => onChange({ ...item, backdrop: v ? "cover" : "color" })} testId="layout-backdrop" />
          {item.backdrop !== "cover" && <Color label="Colour" value={item.background} onChange={(background) => onChange({ ...item, background })} />}
          <p className="text-xs text-zinc-500">For a picture as background, add an image or video, let it fill the screen and put it to the back. Click a part in the picture to change that part.</p>
        </div>
      )}
    </div>
  );
}
