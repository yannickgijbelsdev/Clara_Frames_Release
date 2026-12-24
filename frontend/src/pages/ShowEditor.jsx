import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Redo2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import BlockForm from "@/components/show/BlockForm";
import RunPanel from "@/components/show/RunPanel";
import ShowCanvas from "@/components/show/ShowCanvas";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { uid } from "@/lib/elementDefs";
import { injectFontFaces } from "@/lib/fonts";
import { useMode } from "@/lib/modes";
import { newItem } from "@/lib/screens";
import { BLOCKS, newBlock, placeAfter } from "@/lib/show";
import { AutoSaveBadge, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";
import { useShowControls, useShowLibrary, useShowRun } from "@/lib/useShow";

const NONE = [];
const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
const drawingOf = (show) => ({ name: show.name, blocks: show.blocks, lines: show.lines });
const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;

// A fresh editor per show, so an unsaved change is saved before the next one opens.
export default function ShowEditor() {
  const { id } = useParams();
  return <Editor key={id} id={id} />;
}

function Editor({ id }) {
  const nav = useNavigate();
  const { can, id: mode } = useMode();
  const canEdit = can("edit"), canRun = can("air");
  const [show, setShow] = useState(null); // what the server knows, besides the drawing
  const { value: drawing, set: setDrawing, reset, undo, redo, canUndo, canRedo } = useHistory();
  const [selected, setSelected] = useState(null);
  const panel = useRef(null);
  const lib = useShowLibrary(show?.workspace_id);
  const { run, last, on, skew, refresh } = useShowRun(id);
  const controls = useShowControls(refresh);

  useEffect(() => {
    api.get(`/shows/${id}`).then(({ data }) => { reset(drawingOf(data)); setShow(data); }).catch(() => { toast.error("Show not found"); nav("/flows"); });
  }, [id, nav, reset]);
  useEffect(() => { injectFontFaces(lib.fonts); }, [lib.fonts]);

  const save = async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Brussels";
    const { data } = await api.put(`/shows/${id}`, { ...drawing, name: drawing.name.trim() || "Show", zone });
    if (on && !data.on) toast.warning("The show no longer starts by itself after this change. Turn it on again when it is ready.");
    setShow(data);
    refresh();
  };
  const status = useAutoSave(drawing, save, 700);

  useEffect(() => {
    if (!canEdit) return undefined;
    const key = (e) => {
      if (!(e.ctrlKey || e.metaKey) || typing(e)) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [canEdit, undo, redo]);

  const ctx = useMemo(() => ({ scenes: byId(lib.scenes), overlays: byId(lib.overlays), designs: byId(lib.designs), walls: byId(lib.walls), flows: byId(lib.flows), sources: byId(lib.sources) }), [lib.scenes, lib.overlays, lib.designs, lib.walls, lib.flows, lib.sources]);
  const doneIds = useMemo(() => (run ? run.log.filter((x) => !x.error).map((x) => x.block) : NONE), [run]);

  const patch = useCallback((bid, p) => setDrawing((d) => ({ ...d, blocks: d.blocks.map((b) => (b.id === bid ? { ...b, ...p } : b)) })), [setDrawing]);
  const connect = useCallback((line) => setDrawing((d) => {
    const to = d.blocks.find((b) => b.id === line.to);
    if (!to || to.type === "start" || line.from === line.to || d.lines.some((l) => l.from === line.from && l.port === line.port && l.to === line.to)) return d;
    return { ...d, lines: [...d.lines, line] };
  }), [setDrawing]);
  const remove = useCallback((blockIds, lineIds, lineId) => {
    setDrawing((d) => ({
      ...d, blocks: d.blocks.filter((b) => !blockIds.includes(b.id)),
      lines: d.lines.filter((l) => !blockIds.includes(l.from) && !blockIds.includes(l.to) && !lineIds.includes(lineId?.(l))),
    }));
    if (blockIds.length) setSelected(null);
  }, [setDrawing]);

  if (!show || !drawing) return <AppLayout loading />;

  const block = drawing.blocks.find((b) => b.id === selected);
  const select = (bid) => {
    setSelected(bid);
    if (bid && canEdit && window.innerWidth < 1280 && bid !== selected) requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };
  const add = (type, at = {}) => {
    // From the row at the top a block comes after the chosen one, or after the last one.
    const from = type === "start" ? null : drawing.blocks.find((b) => b.id === (at.from || selected)) || drawing.blocks[drawing.blocks.length - 1];
    const place = at.x !== undefined ? { x: at.x, y: at.y } : placeAfter(drawing.blocks, from);
    // What the show already uses is the best guess for the next block.
    const like = [...drawing.blocks].reverse();
    const used = (key) => like.find((b) => b[key])?.[key];
    const b = newBlock(type, {
      ...place,
      ...((type === "overlay" || type === "player") && { scene_id: used("scene_id") || lib.scenes[0]?.id || "" }),
      ...(type === "player" && { ref: lib.designs[0]?.id || "" }),
      ...(type === "screens" && { wall_id: used("wall_id") || lib.walls[0]?.id || "", item: newItem("now_playing", { ref: lib.designs[0]?.id || "" }) }),
      ...(["camera", "sound", "broadcast"].includes(type) && lib.studio.studios.length === 1 && { computer: lib.studio.studios[0].computer }),
    });
    const taken = from && at.port === undefined ? drawing.lines.filter((l) => l.from === from.id).map((l) => l.port) : [];
    const port = at.port || (from?.type === "check" ? (taken.includes("yes") ? "no" : "yes") : "out");
    setDrawing((d) => ({ ...d, blocks: [...d.blocks, b], lines: from ? [...d.lines, { from: from.id, port, to: b.id }] : d.lines }));
    setSelected(b.id);
  };
  const copy = () => {
    const b = { ...block, id: uid(), ...placeAfter(drawing.blocks, { x: block.x, y: block.y }) };
    setDrawing((d) => ({ ...d, blocks: [...d.blocks, b] }));
    setSelected(b.id);
  };
  const saved = async (then) => { if (canEdit) await save().catch(() => {}); return then(show); };

  const problems = show.problems;
  const count = drawing.blocks.filter((b) => problems[b.id]).length;
  const automatic = drawing.blocks.some((b) => b.type === "start" && b.do !== "hand");
  const icon = "h-9 w-9 rounded-full text-zinc-600 hover:bg-zinc-100 disabled:opacity-30 flex items-center justify-center";

  return (
    <AppLayout title={drawing.name || "Show"} subtitle="Draw what happens, from left to right. Then it runs by itself."
      actions={<>
        {canEdit && <AutoSaveBadge status={status} saved={run && !run.rehearsal ? "Saved · from the next run" : "Saved"} />}
        <SecondaryButton onClick={() => nav(mode === "operator" ? "/operator" : "/flows")}>Back</SecondaryButton>
        {canRun && <>
          {(automatic || on) && <label className="flex items-center gap-2 h-10 px-4 rounded-full bg-white border border-black/[0.08] text-sm font-medium text-zinc-700">
            Starts by itself<Switch checked={on} onCheckedChange={(v) => saved((s) => controls.turn(s, v))} data-testid="show-on" />
          </label>}
          {!run && <SecondaryButton data-testid="show-rehearse" title="Walks through the show without touching anything" onClick={() => saved(controls.rehearse)}>Try it out</SecondaryButton>}
          <SecondaryButton data-testid="show-stop" onClick={() => controls.stop(show)}>Stop</SecondaryButton>
          <PrimaryButton data-testid="show-start" disabled={!!run && !run.rehearsal} onClick={() => saved(controls.start)}>Start</PrimaryButton>
        </>}
      </>}>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_330px] gap-5 items-start">
        <div className="clara-card overflow-hidden">
          {canEdit && (
            <div className="flex flex-wrap items-center gap-0.5 p-2.5 border-b border-zinc-100" role="toolbar" aria-label="Add a block">
              {Object.entries(BLOCKS).map(([type, k]) => (
                <button key={type} type="button" title={k.hint} data-testid={`add-${type}`} onClick={() => add(type)}
                  className="h-9 pl-1 pr-2 rounded-full text-[13px] font-medium text-zinc-700 hover:bg-zinc-100 inline-flex items-center gap-1.5">
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center ${k.tint}`}><k.icon className="w-3.5 h-3.5" /></span>{k.label}
                </button>
              ))}
            </div>
          )}
          <div className="relative h-[62vh] min-h-[420px]" data-testid="show-canvas">
            {canEdit && (
              <span className="absolute right-3 top-3 z-10 flex rounded-full border border-zinc-100 bg-white">
                <button type="button" className={icon} title="Undo" aria-label="Undo" onClick={undo} disabled={!canUndo} data-testid="show-undo"><Undo2 className="h-4 w-4" /></button>
                <button type="button" className={icon} title="Redo" aria-label="Redo" onClick={redo} disabled={!canRedo} data-testid="show-redo"><Redo2 className="h-4 w-4" /></button>
              </span>
            )}
            <ShowCanvas blocks={drawing.blocks} lines={drawing.lines} problems={problems} paths={run?.paths || NONE} doneIds={doneIds} ctx={ctx} skew={skew} canEdit={canEdit}
              selected={selected} onSelect={select} onMove={patch} onConnect={connect} onRemove={remove} onAdd={add} />
          </div>
        </div>
        <div ref={panel} className="space-y-5 xl:sticky xl:top-[88px]">
          <RunPanel run={run} last={last} blocks={drawing.blocks} ctx={ctx} skew={skew} onNext={canRun ? (path) => controls.next(show, path) : null} />
          {canEdit && (block ? (
            <BlockForm key={block.id} block={block} set={(p) => patch(block.id, p)} lib={lib} problem={status === "saved" ? problems[block.id] : null} onCopy={copy} onRemove={() => remove([block.id], [])} />
          ) : (
            <div className="clara-card p-5 space-y-4" data-testid="show-settings">
              <div className="space-y-1.5"><Label htmlFor="show-name" className="text-[13px]">Name</Label>
                <Input id="show-name" value={drawing.name} maxLength={200} onChange={(e) => setDrawing((d) => ({ ...d, name: e.target.value }))} data-testid="show-name" /></div>
              {count > 0 && <p className="text-[13px] text-rose-600" data-testid="show-problems">{count === 1 ? "1 block still needs something." : `${count} blocks still need something.`} The show skips {count === 1 ? "it" : "them"} until then.</p>}
              <ul className="space-y-2 text-[13px] text-zinc-600">
                <li>Drag from the dot on the right of a block to the next one. Let go on an empty spot to choose a new block.</li>
                <li>Two lines from one block run at the same time. Where lines come together, the show waits for both.</li>
                <li>Click a block to change it. Press Delete to remove a block or a line.</li>
                <li>A line back to an earlier block repeats that part.</li>
              </ul>
            </div>
          ))}
        </div>
      </div>
    </AppLayout>
  );
}
