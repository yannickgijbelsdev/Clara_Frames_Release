import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Image, Square, Trash2, Type, X } from "lucide-react";
import { ImageUpload } from "@/components/ImageUpload";
import { SecondaryButton } from "@/components/PrimaryButton";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NAMES, extraName, partsOf } from "@/lib/nowPlayingParts";
import { blockOf, extraIn, inBox, isExtra, isFixed, isLine, isLoose, listParts, loosen, moveTogether, newExtra, placeAt, placesNow, showPatch, tabOf, together, wordsFor } from "@/lib/nowPlayingEdit";
import { dragTo } from "@/lib/safeArea";

const OPPOSITE = { song: "presenter", presenter: "song" };

/**
 * Click, drag and resize every part of a design in its preview. `view` is a ref to the engine, `set` changes the
 * style, `idle` says that nothing can be edited now because the preview plays.
 */
export function useParts({ design, s, showing, view, preview, safe, set, setLines, idle, onSelect }) {
  const [selected, setSelected] = useState(null);
  const [measured, setMeasured] = useState([]);
  const drag = useRef(null);
  const ready = !!(design && s);

  // The texts depend on the radio, so what is on screen is asked again and again.
  useEffect(() => {
    if (!ready || idle) return undefined;
    const look = () => { const now = view.current?.parts() || []; setMeasured((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now)); };
    const soon = requestAnimationFrame(look), t = setInterval(look, 400);
    return () => { cancelAnimationFrame(soon); clearInterval(t); };
  }, [ready, design, showing, idle, view]);

  const places = ready && !idle ? placesNow(design, s, showing, measured) : [];
  const known = ready && selected && listParts(s, showing).some((p) => p.key === selected) ? selected : null;
  const choose = (key) => { setSelected(key); if (key) onSelect(tabOf(s, key)); };

  // Screen to design, and how many pixels of the design one on the screen is.
  const at = (e) => {
    const r = preview.current.getBoundingClientRect(), px = design.width / r.width;
    return { x: (e.clientX - r.left) * px, y: (e.clientY - r.top) * px, px };
  };
  const holds = ({ item: i }, p) => {
    const a = (-(i.rotation || 0) * Math.PI) / 180, cx = i.x + i.w / 2, cy = i.y + i.h / 2, dx = p.x - cx, dy = p.y - cy;
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= Math.max(i.w / 2, 6 * p.px) && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= Math.max(i.h / 2, 6 * p.px);
  };

  const down = (e) => {
    if (!ready || idle || e.button > 0) return;
    const p = at(e), handle = e.target.dataset?.handle;
    const hit = handle ? places[+e.target.dataset.index] : places.filter((x) => holds(x, p)).sort((a, b) => a.item.w * a.item.h - b.item.w * b.item.h)[0];
    preview.current.focus({ preventScroll: true });
    if (!hit) { setSelected(null); return; }
    e.preventDefault();
    choose(hit.key);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { p, handle, hit, index: places.filter((x) => x.key === hit.key).indexOf(hit), all: e.shiftKey && !handle };
  };

  // Gives the part a place of its own first, when it still stood in a block of the template.
  const start = (key, index = 0) => {
    const now = view.current?.parts(true) || measured, first = loosen(design, s, key, now), base = { ...s, ...first };
    const fresh = placesNow(design, s, showing, now).filter((x) => x.key === key);
    return { first, base, from: fresh[index] || fresh[0] };
  };

  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e), dx = p.x - d.p.x, dy = p.y - d.p.y, { key } = d.hit;
    if (!d.base) {
      if (Math.hypot(dx, dy) < 4 * p.px || isFixed(s, key)) return;
      if (d.all && !inBox(key) && (blockOf(key) || key.startsWith("g"))) Object.assign(d, { first: {}, base: s, from: d.hit });
      else { d.all = false; Object.assign(d, start(key, d.index)); }
      if (!d.from) { drag.current = null; return; }
    }
    const { item: i, box } = d.from;
    if (d.handle) { set({ ...d.first, ...resized(d, dx, dy) }); return; }
    if (d.all && key !== "guide" && key !== "gDots") { set(moveTogether(design, d.base, key, dx, dy)); return; }
    let to = { x: i.x + dx, y: i.y + dy, lines: {} };
    if (box) {
      to.x = Math.min(box.x + box.w - Math.min(i.w, 20), Math.max(box.x - i.w + 20, to.x)); to.y = Math.min(box.y + box.h - i.h / 2, Math.max(box.y - i.h / 2, to.y));
    } else if (safe.on && !e.altKey) to = dragTo(i, to.x, to.y, design, safe, 6 * p.px);
    else if (!e.altKey) {
      if (Math.abs(to.x + i.w / 2 - design.width / 2) < 6 * p.px) to.x = (design.width - i.w) / 2;
      if (Math.abs(to.y + i.h / 2 - design.height / 2) < 6 * p.px) to.y = (design.height - i.h) / 2;
    }
    setLines(to.lines);
    set({ ...d.first, ...placeAt(design, d.base, showing, key, { ...i, x: to.x, y: to.y }, { box }) });
  };

  const resized = ({ base, from: { key, item: i, box }, handle }, dx, dy) => {
    const round = ["cover", "photo", "nPhoto"].includes(key), text = isLine(key) || key === "gDots" || (isExtra(key) && extraIn(base, key).type === "text");
    const limit = (v) => Math.max(8, v);
    if (round) {  // from the middle of the shape, so it stays where it is
      const x = { cover: "coverX", photo: "photoX", nPhoto: "nPhotoX" }[key], size = key === "cover" ? "coverSize" : key === "photo" ? "photoSize" : "nPhotoSize";
      const cy = (base[x.replace("X", "Y")] * design.height) / 100, r = (design.height * base[size]) / 200;
      const k = Math.max(0.1, Math.max((r + dx) / r, (i.y + i.h - cy + dy) / (i.y + i.h - cy)));
      return { [size]: Math.round(Math.min(200, Math.max(5, base[size] * k)) * 10) / 10 };
    }
    const w = handle === "s" ? i.w : limit(i.w + dx), h = handle === "e" ? i.h : limit(i.h + dy);
    if (key === "bar") return placeAt(design, base, showing, key, { ...i, w }, { scale: handle === "e" ? 1 : h / i.h });
    if (!text) return placeAt(design, base, showing, key, { ...i, w, h }, { box });
    if (handle === "e") return placeAt(design, base, showing, key, { ...i, w }, { box });
    // The corner of a text makes the letters larger, with the top left corner in its place.
    const scale = Math.max(0.1, Math.max(w / i.w, h / i.h));
    return placeAt(design, base, showing, key, { ...i, w: i.w * scale, h: i.h * scale }, { box, scale });
  };

  const up = () => { drag.current = null; setLines({}); };

  const change = (key, make) => { const { first, base, from } = start(key); set({ ...first, ...(from ? make(base, from) : {}) }); };
  const remove = (key) => { if (isExtra(key)) { set({ extras: s.extras.filter((x) => `x:${x.id}` !== key) }); setSelected(null); } else if (key !== "guide") { set(showPatch(s, key, false)); setSelected(null); } };
  const onKeyDown = (e) => {
    if (!known || idle) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], far = e.shiftKey ? 10 : 1;
    if (step && !isFixed(s, known)) change(known, (base, { item, box }) => placeAt(design, base, showing, known, { ...item, x: item.x + step[0] * far, y: item.y + step[1] * far }, { box }));
    else if (e.key === "Delete" || e.key === "Backspace") remove(known);
    else if (e.key === "Escape") setSelected(null);
    else return;
    e.preventDefault();
  };

  return { selected: known, choose, places, change, remove, showing, handlers: { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onKeyDown } };
}

/** The frames over the preview: thin around every part, with handles around the chosen one. */
export function PartsFrames({ design, s, parts }) {
  const { places, selected } = parts;
  const pos = (i) => ({ left: `${(i.x / design.width) * 100}%`, top: `${(i.y / design.height) * 100}%`, width: `${(i.w / design.width) * 100}%`, height: `${(i.h / design.height) * 100}%`, transform: i.rotation ? `rotate(${i.rotation}deg)` : undefined });
  const first = places.findIndex((p) => p.key === selected);
  const round = ["cover", "photo", "nPhoto"].includes(selected);
  const dot = "absolute h-3.5 w-3.5 rounded-full bg-white border-2 border-brand-500 shadow";
  return (
    <div className="absolute inset-0 group/parts" data-testid="np-parts">
      {places.map((p, i) => (
        <div key={`${p.key}-${i}`} data-part-frame={p.key} style={pos(p.item)}
          className={`absolute rounded-[3px] ${p.key === selected ? "ring-2 ring-brand-500" : "hover:ring-1 hover:ring-white/70"}`}>
          {i === first && !isFixed(s, selected) && <>
            {!round && selected !== "gBadge" && selected !== "gDots" && <span data-handle="e" data-index={i} className={`${dot} -right-[7px] top-1/2 -mt-[7px] cursor-ew-resize`} />}
            {!round && !isLine(selected) && !["bar", "gDots"].includes(selected) && !(isExtra(selected) && extraIn(s, selected).type === "text") && <span data-handle="s" data-index={i} className={`${dot} -bottom-[7px] left-1/2 -ml-[7px] cursor-ns-resize`} />}
            <span data-handle="se" data-index={i} data-testid="np-handle" className={`${dot} -right-[7px] -bottom-[7px] cursor-nwse-resize`} />
          </>}
        </div>
      ))}
    </div>
  );
}

/** Everything in the design, to choose it, hide it or add something of your own. */
export function PartsCard({ design, s, set, parts, both, onShowing }) {
  const add = (type) => { const x = newExtra(type, design); set({ extras: [...s.extras, x] }); parts.choose(`x:${x.id}`); };
  return (
    <div className="clara-card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-medium text-zinc-700 mr-auto">Parts</div>
        {both && parts.showing !== "intro" && <button type="button" onClick={() => onShowing(OPPOSITE[parts.showing])} className="h-8 px-3 rounded-full text-xs font-medium text-brand-600 hover:bg-white">{parts.showing === "song" ? "To the presenter" : "To the song"}</button>}
        {[["text", "Text", Type], ["image", "Image", Image], ["box", "Box", Square]].map(([type, name, Icon]) => (
          <SecondaryButton key={type} data-testid={`np-add-${type}`} onClick={() => add(type)}><Icon className="h-4 w-4 mr-1.5" />{name}</SecondaryButton>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {listParts(s, parts.showing).map((p) => (
          <span key={p.key} className={`inline-flex items-center rounded-full transition-colors ${parts.selected === p.key ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600"} ${p.shown ? "" : "opacity-60"}`}>
            <button type="button" data-testid={`np-part-${p.key}`} onClick={() => { if (!p.shown) set(showPatch(s, p.key, true)); parts.choose(p.key); }} className="h-8 pl-3 pr-1.5 text-xs font-medium">{p.name}</button>
            {p.key === "guide" ? <span className="w-1.5" /> : (
              <button type="button" aria-label={p.shown ? `Hide ${p.name}` : `Show ${p.name}`} data-testid={`np-eye-${p.key}`} onClick={() => set(showPatch(s, p.key, !p.shown))} className="h-8 w-7 inline-flex items-center justify-center">
                {p.shown ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              </button>
            )}
          </span>
        ))}
      </div>
      <p className="text-xs text-zinc-500">Click a part to change only that part. Drag it, or pull its corner to resize it. Hold Shift to move the lines of a block together. Delete hides it.</p>
    </div>
  );
}

function TextStyle({ l, change, fontOptions, badge }) {
  return <>
    <Range label="Size" unit=" px" min={8} max={300} value={l.size} onChange={(size) => change({ size })} testId="np-sel-size" />
    <Range label="Weight" min={300} max={800} step={100} value={l.weight} onChange={(weight) => change({ weight })} />
    <Pick label="Font" value={l.font || "default"} onChange={(v) => change({ font: v === "default" ? "" : v })} options={fontOptions} />
    {!badge && <Pick label="Align" value={l.align || "left"} onChange={(align) => change({ align })} testId="np-sel-align" options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />}
    <Toggle label="In the accent colour" checked={l.accent} onChange={(accent) => change({ accent })} />
    {!l.accent && <Color label="Colour" value={l.color} onChange={(color) => change({ color })} />}
    <Toggle label="Capitals" checked={l.upper} onChange={(upper) => change({ upper })} />
    <Toggle label="Italic" checked={l.italic} onChange={(italic) => change({ italic })} />
    <Range label="Space between the letters" unit=" em" min={-0.1} max={0.5} step={0.01} value={l.spacing} onChange={(spacing) => change({ spacing })} />
    <Range label="Visibility" min={0} max={1} step={0.01} value={l.opacity} onChange={(opacity) => change({ opacity })} />
  </>;
}

/** The settings of the chosen part. */
export function PartFields({ design, s, set, parts, fontOptions }) {
  const { selected: key, places } = parts;
  if (!key) return null;
  const extra = isExtra(key) ? extraIn(s, key) : null, line = isLine(key), here = places.find((p) => p.key === key), fixed = isFixed(s, key);
  const setLine = (p) => set({ [key]: { ...s[key], ...p } });
  const setExtra = (p) => set({ extras: s.extras.map((x) => (x === extra ? { ...x, ...p } : x)) });
  const base = here?.box || { x: 0, y: 0, w: design.width, h: design.height }, i = here?.item;
  const place = (p) => parts.change(key, (now, { item, box }) => placeAt(design, now, parts.showing, key, { ...item, ...p }, { box }));
  const number = (label, value, make) => (
    <Row label={label}><Input type="number" value={Math.round(value)} aria-label={label} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) place(make(v)); }} /></Row>
  );
  const group = !extra && key !== "intro" && (line || key === "gPhoto" || key === "gDots") && !fixed && isLoose(s, key);
  const ownWords = { intro: 1, label: 1, pLabel: 1, nLabel: 1, gLabel: 1 }[key];
  const round = ["cover", "photo", "nPhoto"].includes(key);
  const layer = (to) => { const rest = s.extras.filter((x) => x !== extra); set({ extras: to === "front" ? [...rest, { ...extra, behind: false }] : [{ ...extra, behind: true }, ...rest] }); };
  return (
    <div className="clara-card p-4 space-y-4" data-testid="np-selected">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold text-zinc-900 mr-auto truncate">{extra ? extraName(extra) : NAMES[key]}</h3>
        {key !== "guide" && <button type="button" onClick={() => parts.remove(key)} aria-label={extra ? "Delete" : "Hide"} title={extra ? "Delete" : "Hide"} data-testid="np-sel-remove" className="h-9 w-9 inline-flex items-center justify-center rounded-full text-zinc-500 hover:bg-white">{extra ? <Trash2 className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}</button>}
        <button type="button" onClick={() => parts.choose(null)} aria-label="Close" className="h-9 w-9 inline-flex items-center justify-center rounded-full text-zinc-500 hover:bg-white"><X className="h-4 w-4" /></button>
      </div>
      {inBox(key) && <p className="text-xs text-zinc-500">What you change here changes for every show.</p>}
      {fixed && <p className="text-xs text-zinc-500">This stands above every day, so it moves along with the programme.</p>}

      {extra?.type === "text" && <>
        <Row label="Text"><Textarea rows={2} value={extra.text} maxLength={500} onChange={(e) => setExtra({ text: e.target.value })} data-testid="np-sel-text" /></Row>
        <div className="flex flex-wrap gap-1">
          {wordsFor(s).map((w) => <button key={w} type="button" onClick={() => setExtra({ text: `${extra.text}{${w}}` })} className="h-7 px-2 rounded-full bg-zinc-100 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200">{w}</button>)}
        </div>
        <p className="text-xs text-zinc-500">These words fill themselves in on air.</p>
      </>}
      {extra?.type === "image" && <>
        <Row label="Image"><ImageUpload value={extra.src} onChange={(src) => setExtra({ src })} testid="np-sel-image" /></Row>
        <Pick label="Fit" value={extra.fit} onChange={(fit) => setExtra({ fit })} options={[["contain", "Show all of it"], ["cover", "Fill the frame"]]} />
      </>}
      {line && !fixed && (ownWords
        ? <Row label="Text"><Input value={s[key].text} maxLength={200} onChange={(e) => setLine({ text: e.target.value })} data-testid="np-sel-words" /></Row>
        : key === "gBadge" ? <Row label="Text"><Input value={s.gNowText} maxLength={40} onChange={(e) => set({ gNowText: e.target.value })} /></Row>
          : <div className="grid grid-cols-2 gap-2">
            <Row label="Words before"><Input value={s[key].before} maxLength={80} onChange={(e) => setLine({ before: e.target.value })} data-testid="np-sel-before" /></Row>
            <Row label="Words after"><Input value={s[key].after} maxLength={80} onChange={(e) => setLine({ after: e.target.value })} /></Row>
          </div>)}

      {i && !fixed && !round && (
        <div className="grid grid-cols-3 gap-2">
          {number("Left", i.x - base.x, (v) => ({ x: base.x + v }))}
          {number("Top", i.y - base.y, (v) => ({ y: base.y + v }))}
          {!["gBadge", "gDots"].includes(key) && number("Width", i.w, (v) => ({ w: Math.max(8, v) }))}
          {!line && !["bar", "gDots"].includes(key) && extra?.type !== "text" && number("Height", i.h, (v) => ({ h: Math.max(4, v) }))}
        </div>
      )}
      {!here && !extra && <p className="text-xs text-zinc-500">{key === "gBadge" ? "This shows as soon as a show in the programme is live." : "There is nothing to show here right now."}</p>}

      {line && <TextStyle l={{ ...s[key], align: s[key].align || (blockOf(key) ? s[blockOf(key).align] : "left") }} change={setLine} fontOptions={fontOptions} badge={key === "gBadge"} />}
      {line && !inBox(key) && !fixed && <Range label="Turn" unit="°" min={-180} max={180} value={s[key].turn} onChange={(turn) => setLine({ turn })} />}
      {key === "gBadge" && <>
        <Toggle label="Accent colour behind it" checked={s.gBadgeAccent} onChange={(v) => set({ gBadgeAccent: v })} />
        {!s.gBadgeAccent && <Color label="Colour behind it" value={s.gBadgeBg} onChange={(v) => set({ gBadgeBg: v })} />}
      </>}
      {key === "gDots" && <>
        <Range label="Size" unit=" px" min={2} max={60} value={s.gDotsSize} onChange={(v) => set({ gDotsSize: v })} />
        <Toggle label="In the accent colour" checked={s.gDotsAccent} onChange={(v) => set({ gDotsAccent: v })} />
        {!s.gDotsAccent && <Color label="Colour" value={s.gDotsColor} onChange={(v) => set({ gDotsColor: v })} />}
      </>}

      {extra && <>
        {extra.type === "text" && <TextStyle l={extra} change={setExtra} fontOptions={fontOptions} />}
        {extra.type === "box" && <>
          <Toggle label="In the accent colour" checked={extra.accent} onChange={(accent) => setExtra({ accent })} />
          {!extra.accent && <Color label="Colour" value={extra.color} onChange={(color) => setExtra({ color })} />}
        </>}
        {extra.type !== "text" && <>
          <Range label="Round corners" unit=" px" min={0} max={300} value={extra.round} onChange={(v) => setExtra({ round: v })} />
          <Range label="Border" unit=" px" min={0} max={40} value={extra.border} onChange={(border) => setExtra({ border })} />
          {extra.border > 0 && <Color label="Colour of the border" value={extra.borderColor} onChange={(borderColor) => setExtra({ borderColor })} />}
          <Range label="Visibility" min={0} max={1} step={0.01} value={extra.opacity} onChange={(opacity) => setExtra({ opacity })} />
        </>}
        <Toggle label="Shadow" checked={extra.shadow} onChange={(shadow) => setExtra({ shadow })} />
        <Range label="Turn" unit="°" min={-180} max={180} value={extra.turn} onChange={(turn) => setExtra({ turn })} />
        {(s.content === "both" || s.introOn) && <Pick label="When" value={extra.on} onChange={(on) => setExtra({ on })} testId="np-sel-on" options={[["always", "Always"], ...(s.introOn || extra.on === "intro" ? [["intro", "Only in the intro"]] : []), ["main", "After the intro"], ...(s.content === "both" ? [["song", "With the song"], ["presenter", "With the presenter"]] : [])]} />}
        <div className="grid grid-cols-2 gap-2">
          <SecondaryButton onClick={() => layer("front")}>To the front</SecondaryButton>
          <SecondaryButton data-testid="np-sel-back" onClick={() => layer("back")}>To the back</SecondaryButton>
        </div>
      </>}
      {group && <SecondaryButton data-testid="np-sel-together" onClick={() => set(together(design, s, key))}>{inBox(key) ? "Back to the standard layout" : key === "gDots" ? "Back below the shows" : "Put the lines back together"}</SecondaryButton>}
    </div>
  );
}
