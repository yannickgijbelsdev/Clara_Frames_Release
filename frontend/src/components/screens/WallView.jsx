import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sampleSong } from "@/lib/nowPlaying";
import { resolveWall, useScreensEngine } from "@/lib/screens";

/** What one TV shows, drawn by the same engine. */
function ScreenView({ engine, wall, id, values }) {
  const host = useRef(null);
  const view = useRef(null);
  useEffect(() => {
    view.current = engine.mount(host.current);
    return () => { view.current.destroy(); view.current = null; };
  }, [engine]);
  useEffect(() => { view.current?.show(wall, id, values, sampleSong(0)); }, [engine, wall, id, values]);
  return <div ref={host} className="overlay-surface absolute inset-0 overflow-hidden bg-black pointer-events-none" />;
}

const SNAP = 9; // pixels

/** The screens as they hang, to scale. With `onMove` they can be dragged. */
export default function WallView({ wall, lib, values, selected, onSelect, onMove, className = "" }) {
  const engine = useScreensEngine();
  const box = useRef(null);
  const drag = useRef(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [frozen, setFrozen] = useState(null); // the scale stays the same while dragging

  useLayoutEffect(() => {
    const measure = () => setRoom({ w: box.current.clientWidth, h: box.current.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const resolved = useMemo(() => resolveWall(wall, lib), [wall, lib]);
  const pad = onMove ? 28 : 12;
  let fit = frozen;
  if (engine && !fit) {
    const b = engine.boundsOf(wall.screens);
    const k = Math.max(0, Math.min((room.w - 2 * pad) / b.w, (room.h - 2 * pad) / b.h));
    fit = { k, left: (room.w - b.w * k) / 2 - b.x * k, top: (room.h - b.h * k) / 2 - b.y * k };
  }

  const grab = (e, s) => {
    onSelect?.(s.id);
    if (!onMove) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: s.id, px: e.clientX, py: e.clientY, x: s.x, y: s.y };
    setFrozen(fit);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const me = wall.screens.find((s) => s.id === d.id);
    const z = engine.sizeOf(me);
    // Sticks to the edges and the middle of the other screens.
    const stick = (v, size, axis, side) => {
      let best = v, near = SNAP / fit.k;
      wall.screens.forEach((o) => {
        if (o.id === d.id) return;
        const len = engine.sizeOf(o)[side];
        [o[axis], o[axis] + len, o[axis] - size, o[axis] + len - size, o[axis] + (len - size) / 2].forEach((c) => { if (Math.abs(c - v) < near) { near = Math.abs(c - v); best = c; } });
      });
      return Math.round(best * 10) / 10;
    };
    onMove(d.id, { x: stick(d.x + (e.clientX - d.px) / fit.k, z.w, "x", "w"), y: stick(d.y + (e.clientY - d.py) / fit.k, z.h, "y", "h") });
  };
  const drop = () => { drag.current = null; setFrozen(null); };
  const nudge = (e, s) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (by) { e.preventDefault(); onMove(s.id, { x: s.x + by[0], y: s.y + by[1] }); }
  };

  return (
    <div ref={box} className={`relative overflow-hidden ${className}`}>
      {engine && fit.k > 0 && wall.screens.map((s, i) => {
        const z = engine.sizeOf(s);
        const Tag = onSelect ? "button" : "div";
        return (
          <Tag key={s.id} data-testid={`wall-screen-${i + 1}`}
            {...(onSelect ? { type: "button", "aria-label": `${i + 1}. ${s.name}`, "aria-pressed": selected === s.id, onPointerDown: (e) => grab(e, s), onPointerMove: move, onPointerUp: drop, onPointerCancel: drop, onClick: () => onSelect(s.id), onKeyDown: (e) => onMove && nudge(e, s) } : {})}
            className={`absolute block p-0 bg-black rounded-[3px] ${onMove ? "cursor-move touch-none" : ""} ${selected === s.id ? "z-10 ring-[3px] ring-brand-500" : "ring-1 ring-black/60"}`}
            style={{ left: fit.left + s.x * fit.k, top: fit.top + s.y * fit.k, width: z.w * fit.k, height: z.h * fit.k }}>
            <ScreenView engine={engine} wall={resolved} id={s.id} values={values} />
            {onSelect && <span className="absolute left-1 top-1 h-5 min-w-5 px-1 rounded-full bg-black/60 text-white text-[11px] font-semibold flex items-center justify-center pointer-events-none">{i + 1}</span>}
          </Tag>
        );
      })}
    </div>
  );
}
