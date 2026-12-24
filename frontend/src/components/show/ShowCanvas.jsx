import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Background, BaseEdge, Controls, Handle, NodeChangeset, Position, ReactFlow, ReactFlowProvider, getBezierPath, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Plus, TriangleAlert } from "lucide-react";
import { BLOCKS, HAND, HEIGHT, WIDTH, describeBlock, describePath, portsOf } from "@/lib/show";
import { fmtLength } from "@/lib/schedule";
import { useNow } from "@/lib/useFlowData";
import "@/styles/show.css";

const Shared = createContext({});

function Progress({ path, block, skew }) {
  const now = useNow(250) + skew;
  const d = describePath(path, block, now);
  return (
    <>
      <span className="block text-[11px] font-medium text-emerald-700 truncate">{d.left !== undefined ? `${fmtLength(Math.ceil(d.left / 1000))} left` : d.text}</span>
      {d.left !== undefined && <span className="absolute left-0 bottom-0 h-1 bg-emerald-500 transition-[width] duration-300 ease-linear" style={{ width: `${d.part * 100}%` }} />}
    </>
  );
}

const BlockNode = memo(function BlockNode({ id, data, selected }) {
  const { ctx, canEdit, skew, openMenu } = useContext(Shared);
  const { block, problem, path, done } = data;
  const kind = BLOCKS[block.type];
  const Icon = block.type === "start" && block.do === "hand" ? HAND : kind.icon;
  const { title, detail } = describeBlock(block, ctx);
  const ports = portsOf(block);
  return (
    <div style={{ width: WIDTH }} data-testid={`block-${block.type}`} data-running={path ? "yes" : undefined}
      className={`group relative rounded-2xl border bg-white text-left shadow-sm transition-[border-color,box-shadow] ${path ? "border-emerald-500 ring-4 ring-emerald-500/20" : selected ? "border-brand-500 ring-4 ring-brand-500/15" : problem ? "border-rose-300" : "border-zinc-200"}`}>
      {block.type !== "start" && <Handle type="target" position={Position.Left} isConnectable={canEdit} />}
      <div className="relative flex items-center gap-3 p-3 overflow-hidden rounded-2xl">
        <span className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center ${kind.tint}`}><Icon className="w-4 h-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-zinc-900 truncate">{title}</span>
          {path ? <Progress path={path} block={block} skew={skew} />
            : problem ? <span className="flex items-center gap-1 text-[11px] text-rose-600"><TriangleAlert className="w-3 h-3 shrink-0" /><span className="truncate" title={problem}>{problem}</span></span>
              : <span className="block text-[11px] text-zinc-500 truncate">{detail || kind.label}</span>}
        </span>
        {done && !path && <span className="absolute right-2.5 top-2.5 w-1.5 h-1.5 rounded-full bg-emerald-500" title="Done in this run" />}
      </div>
      {ports.map((port, i) => (
        <Handle key={port} id={port} type="source" position={Position.Right} isConnectable={canEdit} style={ports.length > 1 ? { top: `${30 + i * 40}%` } : undefined}>
          {ports.length > 1 && <span className="pointer-events-none absolute left-3.5 -top-1.5 rounded-full bg-white px-1.5 text-[11px] leading-[18px] font-medium text-zinc-500">{port === "yes" ? "Yes" : "No"}</span>}
        </Handle>
      ))}
      {canEdit && ports.map((port, i) => (
        <button key={port} type="button" aria-label={`Add a block after ${title}${ports.length > 1 ? ` (${port})` : ""}`} data-testid={`add-after-${port}`}
          onClick={(e) => { e.stopPropagation(); openMenu(e, { from: id, port }); }}
          style={{ top: ports.length > 1 ? `${30 + i * 40}%` : "50%", left: WIDTH + (ports.length > 1 ? 40 : 16) }}
          className={`nodrag absolute -translate-y-1/2 h-6 w-6 rounded-full border border-zinc-200 bg-white text-zinc-500 shadow-sm flex items-center justify-center hover:text-brand-600 hover:border-brand-500 focus-visible:opacity-100 ${selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
          <Plus className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
});

function LineEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, markerEnd }) {
  const [d] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  return <BaseEdge path={d} markerEnd={markerEnd} interactionWidth={24} className={selected ? "show-line is-selected" : "show-line"} />;
}

const nodeTypes = { block: BlockNode };
const edgeTypes = { line: LineEdge };
const lineId = (l) => `${l.from}:${l.port}:${l.to}`;

/** The blocks to choose from, at the place where somebody let go of a line or pressed +. */
function BlockMenu({ at, onPick, onClose }) {
  const box = useRef(null);
  useEffect(() => {
    box.current.querySelector("button")?.focus();
    const away = (e) => { if (!box.current?.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === "Escape") onClose(); };
    // Not at once: the click that opened it still has to end.
    const t = setTimeout(() => window.addEventListener("pointerdown", away, true), 0);
    window.addEventListener("keydown", key);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); };
  }, [onClose]);
  return (
    <div ref={box} role="menu" style={{ left: at.left, top: at.top }} data-testid="block-menu"
      className="absolute z-20 w-64 max-h-[340px] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl">
      {Object.entries(BLOCKS).filter(([type]) => type !== "start").map(([type, k]) => (
        <button key={type} type="button" role="menuitem" data-testid={`menu-${type}`} onClick={() => onPick(type)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-zinc-50 focus-visible:bg-zinc-50 outline-none">
          <span className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ${k.tint}`}><k.icon className="w-4 h-4" /></span>
          <span className="min-w-0"><span className="block text-[13px] font-medium text-zinc-900">{k.label}</span><span className="block text-[11px] text-zinc-500 truncate">{k.hint}</span></span>
        </button>
      ))}
    </div>
  );
}

function Canvas({ blocks, lines, problems, paths, doneIds, ctx, skew, canEdit, selected, onSelect, onMove, onConnect, onRemove, onAdd }) {
  const flow = useReactFlow();
  const box = useRef(null);
  const [menu, setMenu] = useState(null); // { left, top, from, port, x, y }
  const [edge, setEdge] = useState(null);
  const [nodes, setNodes] = useState([]);

  // The canvas keeps its own sizes and the place while dragging; the drawing itself is in `blocks`.
  useEffect(() => {
    setNodes((old) => {
      const before = Object.fromEntries(old.map((n) => [n.id, n]));
      return blocks.map((b) => ({
        ...before[b.id], id: b.id, type: "block", selected: b.id === selected, deletable: canEdit,
        position: before[b.id]?.dragging ? before[b.id].position : { x: b.x, y: b.y },
        data: { block: b, problem: problems[b.id], path: paths.find((p) => p.block === b.id), done: doneIds.includes(b.id) },
      }));
    });
  }, [blocks, problems, paths, doneIds, selected, canEdit]);

  const running = useMemo(() => paths.map((p) => p.block), [paths]);
  const edges = useMemo(() => lines.map((l) => ({
    id: lineId(l), source: l.from, sourceHandle: l.port, target: l.to, type: "line", selected: edge === lineId(l), deletable: canEdit,
    className: running.includes(l.to) && doneIds.includes(l.from) ? "is-running" : "",
  })), [lines, edge, canEdit, running, doneIds]);

  // Only places and sizes: which block is chosen and what is removed is decided by the editor.
  const nodesChange = useCallback((changes) => {
    const own = new NodeChangeset([...changes.getByType("position"), ...changes.getByType("dimensions")]);
    setNodes((n) => own.applyTo(n));
  }, []);

  // Large enough to read, from the start of the show. The button at the bottom shows all of it.
  const first = () => {
    if (!blocks.length) return;
    const xs = blocks.map((b) => b.x), ys = blocks.map((b) => b.y), { clientWidth: w, clientHeight: h } = box.current;
    const left = Math.min(...xs), top = Math.min(...ys), width = Math.max(...xs) + WIDTH - left, height = Math.max(...ys) + HEIGHT - top;
    const zoom = Math.min(1, Math.max(0.75, Math.min((w - 96) / width, (h - 96) / height)));
    const start = (size, room) => Math.max(48, (room - size * zoom) / 2);
    flow.setViewport({ x: start(width, w) - left * zoom, y: start(height, h) - top * zoom, zoom });
  };

  const inView = useCallback((b) => {
    const { x, y, zoom } = flow.getViewport(), { clientWidth: w, clientHeight: h } = box.current;
    const left = b.x * zoom + x, top = b.y * zoom + y;
    return left >= 0 && top >= 0 && left + WIDTH * zoom <= w && top + HEIGHT * zoom <= h;
  }, [flow]);
  const goTo = useCallback((b) => flow.setCenter(b.x + WIDTH / 2, b.y + HEIGHT / 2, { zoom: flow.getViewport().zoom, duration: 300 }), [flow]);

  // The view follows a running show, unless one of its blocks can be seen already.
  const at = paths.map((p) => p.block).join(" ");
  const followed = useRef("");
  useEffect(() => {
    if (followed.current === at) return;
    followed.current = at;
    const now = blocks.filter((b) => at.split(" ").includes(b.id));
    if (now.length && !now.some(inView)) goTo(now[0]);
  }, [at, blocks, inView, goTo]);

  // A block that was just added or chosen comes into view.
  const shown = useRef(null);
  useEffect(() => {
    const b = blocks.find((x) => x.id === selected);
    if (!b || shown.current === selected) { if (!b) shown.current = null; return; }
    shown.current = selected;
    if (!inView(b)) goTo(b);
  }, [blocks, selected, inView, goTo]);

  const place = useCallback((x, y) => {
    const r = box.current.getBoundingClientRect();
    return { left: Math.max(8, Math.min(x - r.left, r.width - 264)), top: Math.max(8, Math.min(y - r.top, r.height - 348)) };
  }, []);
  const openMenu = useCallback((e, from) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ ...place(r.right + 6, r.top), ...from });
  }, [place]);
  const close = useCallback(() => setMenu(null), []);

  // A line that ends on nothing asks which block should come there.
  const connectEnd = (e, state) => {
    if (!canEdit || state.toNode || !state.fromNode || state.fromHandle?.type !== "source") return;
    const p = e.changedTouches?.[0] || e;
    const at = flow.screenToFlowPosition({ x: p.clientX, y: p.clientY });
    setMenu({ ...place(p.clientX, p.clientY), from: state.fromNode.id, port: state.fromHandle.id || "out", x: Math.round(at.x), y: Math.round(at.y - 30) });
  };

  const shared = useMemo(() => ({ ctx, canEdit, skew, openMenu }), [ctx, canEdit, skew, openMenu]);
  return (
    <Shared.Provider value={shared}>
      <div ref={box} className="show-canvas relative h-full w-full">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={nodesChange}
          onNodeDragStop={(_, node) => onMove(node.id, { x: Math.round(node.position.x), y: Math.round(node.position.y) })}
          onNodeClick={(_, node) => { setEdge(null); onSelect(node.id); }}
          onNodeDragStart={(_, node) => { setEdge(null); onSelect(node.id); }}
          onEdgeClick={(_, x) => { onSelect(null); setEdge(x.id); }}
          onPaneClick={() => { setEdge(null); onSelect(null); }}
          onConnect={(c) => onConnect({ from: c.source, port: c.sourceHandle || "out", to: c.target })}
          onConnectEnd={connectEnd}
          isValidConnection={(c) => c.source !== c.target}
          deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
          onBeforeDelete={async ({ nodes: n, edges: x }) => { onRemove(n.map((y) => y.id), x.map((y) => y.id), lineId); setEdge(null); return false; }}
          nodesDraggable={canEdit} nodesConnectable={canEdit} multiSelectionKeyCode={null} selectionKeyCode={null}
          onInit={first} attributionPosition="bottom-center" fitViewOptions={{ padding: 0.2, maxZoom: 1 }} minZoom={0.2} maxZoom={1.6} defaultEdgeOptions={{ type: "line" }}>
          <Background gap={22} size={1.4} />
          <Controls showInteractive={false} />
        </ReactFlow>
        {menu && <BlockMenu at={menu} onClose={close} onPick={(type) => { onAdd(type, menu); setMenu(null); }} />}
      </div>
    </Shared.Provider>
  );
}

/** The drawing of a show. What changes goes out through the callbacks. */
export default function ShowCanvas(props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
