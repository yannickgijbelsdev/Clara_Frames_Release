import { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } from "react";
import { GripVertical } from "lucide-react";
import { elBoxStyle, ElementContent, animStyle, entranceStyle, flowEntranceStyle, BackgroundLayer } from "@/lib/elementRender";
import { flowSteps, stepsSeconds } from "@/lib/flow";
import { spotOf } from "@/lib/layers";
import { dragTo, itemOf, resizeTo, sceneProblems } from "@/lib/safeArea";
import PancarteView from "@/components/PancarteView";
import { SafeAreaGrid } from "@/components/SafeArea";

export function OverlaySurface({ ov }) {
  if (!ov?.url) return null;
  const fit = ov.fit || "contain";
  const common = { width: "100%", height: "100%", border: 0, pointerEvents: "none" };
  if (ov.kind === "html") return <iframe title="overlay" src={ov.url} scrolling="no" style={{ ...common, background: "transparent" }} />;
  if (ov.kind === "video") return <video src={ov.url} autoPlay loop muted playsInline style={{ ...common, objectFit: fit }} />;
  return <img src={ov.url} alt="" style={{ ...common, objectFit: fit }} />;
}

// The canvas is drawn small, so what you grab is made bigger to stay the same size on screen.
const cornerStyle = (scale) => ({ position: "absolute", right: 0, bottom: 0, width: 14 / scale, height: 14 / scale, pointerEvents: "auto", background: "#5f6da6", borderRadius: 4 / scale, cursor: "nwse-resize", border: `${2 / scale}px solid #fff` });

const PREVIEW_GAP = 1.5; // compact pause between timed cycles in the editor preview

function FlowRegion({ placement, flowData, editable, selected, onPointerDownRegion, sourceValues, showFlowPreview = true, scale = 1 }) {
  const flow = flowData?.flow || null;
  const sc = placement.schedule || {};
  const disabled = new Set(placement.disabledPancartes || []);
  const allPancartes = flowData?.pancartes || [];
  const pancartes = allPancartes.filter((p) => p && !disabled.has(p.id));
  const flowOff = placement.enabled === false;
  const timed = sc.mode === "everyX";
  const per = Math.max(1, flow?.interval || 5);
  const introSec = timed && sc.intro?.url ? Math.max(0, sc.intro.leadSeconds ?? 5) : 0;
  const outroSec = timed && sc.outro?.url ? Math.max(0, sc.outro.seconds ?? 5) : 0;
  const showDur = timed ? Math.max(1, sc.showSeconds ?? 20) : 0;

  const steps = useMemo(() => (flow ? flowSteps(flow, placement.disabledPancartes || []).filter((s) => s.kind === "overlay") : []), [flow, placement.disabledPancartes]);
  const cycleLen = timed ? showDur + PREVIEW_GAP : stepsSeconds(steps);

  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (cycleLen <= 0) return;
    const t = setInterval(() => setClock((c) => c + 0.25), 250);
    return () => clearInterval(t);
  }, [cycleLen]);

  let pan = null, showIntro = false, showOutro = false, closed = false, label = "";
  if (!flowOff && pancartes.length) {
    if (timed) {
      const t = clock % cycleLen;
      if (t < showDur) {
        const idx = Math.floor(t / per) % pancartes.length;
        pan = pancartes[idx];
        showIntro = t < introSec;
        showOutro = t >= showDur - outroSec;
        label = `Pancarte ${idx + 1}/${pancartes.length}`;
      } else { closed = true; label = "Closed"; }
    } else {
      let t = clock % (cycleLen || 1);
      const step = steps.find((s) => (t -= s.sec) < 0) || steps[0];
      pan = allPancartes.find((p) => step?.ids.includes(p.id)) || pancartes[0];
    }
  }
  const showingSomething = !flowOff && (pan || showIntro || showOutro);
  const flowName = flow?.name || "Flow";
  // When preview is OFF and the flow isn't selected, render NOTHING in the edit field
  // (fully transparent, non-interactive) so it never gets in the way of editing base elements.
  const showChrome = editable && (showFlowPreview || selected);

  return (
    <div data-testid={`canvas-flow-${placement.id}`}
      style={{ position: "absolute", left: placement.x, top: placement.y, width: placement.w, height: placement.h, overflow: "hidden",
        pointerEvents: "none",
        outline: selected ? `${2 / scale}px dashed #5f6da6` : "none", outlineOffset: 3,
        opacity: flowOff ? 0.4 : 1,
        background: showFlowPreview ? (showingSomething ? "transparent" : "rgba(148,163,184,.12)") : (selected ? "rgba(95,109,166,.06)" : "transparent") }}>

      {showFlowPreview ? (
        !flow ? (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8",
            border: "2px dashed rgba(148,163,184,.5)", borderRadius: 12, fontSize: 14, textAlign: "center", padding: 8 }}>
            Choose a flow in the panel
          </div>
        ) : flowOff ? (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8",
            border: "2px dashed rgba(148,163,184,.5)", borderRadius: 12, fontSize: 14, textAlign: "center", padding: 8 }}>
            Flow disabled in this scene
          </div>
        ) : (!pancartes.length ? (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8",
            border: "2px dashed rgba(148,163,184,.5)", borderRadius: 12, fontSize: 14, textAlign: "center", padding: 8 }}>
            {allPancartes.length ? "All overlays turned off" : "Flow has no overlays yet"}
          </div>
        ) : (
          <div style={{ position: "absolute", inset: 0 }}>
            {pan && (
              <div key={pan.id} style={{ position: "absolute", inset: 0, ...flowEntranceStyle(flow) }}>
                <PancarteView pancarte={pan} sourceValues={sourceValues} />
              </div>
            )}
            {showIntro && <div style={{ position: "absolute", inset: 0, animation: "clara-in-fade .4s ease-out both" }}><OverlaySurface ov={sc.intro} /></div>}
            {showOutro && <div style={{ position: "absolute", inset: 0, animation: "clara-in-fade .4s ease-out both" }}><OverlaySurface ov={sc.outro} /></div>}
          </div>
        ))
      ) : null}

      {showChrome && (
        <div data-testid={`flow-handle-${placement.id}`}
          onPointerDown={(e) => onPointerDownRegion(e, placement, "move")}
          title="Drag to move flow"
          style={{ position: "absolute", top: 4, left: 4, pointerEvents: "auto", cursor: "move", maxWidth: `calc(${100 * scale}% - 8px)`, transform: `scale(${1 / scale})`, transformOrigin: "top left",
            display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700, letterSpacing: ".02em",
            color: "#fff", background: selected ? "#5f6da6" : "rgba(15,23,42,.75)", padding: "3px 8px 3px 5px", borderRadius: 999 }}>
          <GripVertical size={12} style={{ flexShrink: 0, opacity: .8 }} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{flowName}</span>
        </div>
      )}

      {timed && showFlowPreview && !flowOff && showingSomething && (
        <span data-testid={`flow-phase-${placement.id}`}
          style={{ position: "absolute", top: 6, right: 6, fontSize: 11, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase",
            color: "#fff", background: "rgba(15,23,42,.72)", padding: "2px 8px", borderRadius: 999, pointerEvents: "none" }}>
          {showIntro ? "Intro + " : ""}{showOutro ? "End + " : ""}{label}
        </span>
      )}
      {selected && editable && (
        <div onPointerDown={(e) => onPointerDownRegion(e, placement, "resize")}
          style={cornerStyle(scale)} />
      )}
    </div>
  );
}

export default function SceneCanvas({ scene, editable = false, selectedId, onSelect, onUpdate, sourceValues, selectedFlowId, onSelectFlow, onUpdateFlow, flowsData = {}, showFlowPreview = true, safe }) {
  const wrapRef = useRef(null);
  const [scale, setScale] = useState(0.3);
  const [, force] = useState(0);
  const drag = useRef(null);
  const [lines, setLines] = useState({}); // of the grid, that the dragged element sits on

  useLayoutEffect(() => {
    const measure = () => { if (wrapRef.current) setScale(wrapRef.current.clientWidth / scene.width); };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [scene.width]);

  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // A layer as big as the screen would catch every click; what lies under it goes first.
  const under = (e, el) => {
    if (el.x > 0 || el.y > 0 || el.x + el.w < scene.width || el.y + el.h < scene.height) return el;
    const box = wrapRef.current.getBoundingClientRect();
    const x = (e.clientX - box.left) / scale, y = (e.clientY - box.top) / scale;
    return [...scene.elements].reverse().find((o) => !o.hidden && (o.w < scene.width || o.h < scene.height)
      && x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) || el;
  };

  const onPointerDown = useCallback((e, item, mode, kind = "el") => {
    if (!editable) return;
    e.stopPropagation();
    e.target.setPointerCapture?.(e.pointerId);
    drag.current = { id: item.id, mode, kind, startX: e.clientX, startY: e.clientY, ox: item.x, oy: item.y, ow: item.w, oh: item.h, item: itemOf(item) };
    if (kind === "flow") onSelectFlow?.(item.id); else onSelect?.(item.id);
  }, [editable, onSelect, onSelectFlow]);

  const onPointerMove = useCallback((e) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / scale;
    const dy = (e.clientY - d.startY) / scale;
    const upd = d.kind === "flow" ? onUpdateFlow : onUpdate;
    if (safe?.on && !e.altKey) {
      // A click with a trembling hand is no move, and must not pull the element to a line.
      if (!d.going && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3) return;
      d.going = true;
      const near = 6 / scale;
      if (d.mode === "move") {
        const to = dragTo(d.item, d.ox + dx, d.oy + dy, scene, safe, near);
        upd?.(d.id, { x: Math.round(to.x), y: Math.round(to.y) });
        setLines(to.lines);
      } else {
        const to = resizeTo(d.item, d.ow + dx, d.oh + dy, scene, safe, near);
        upd?.(d.id, { w: Math.max(20, Math.round(to.w)), h: Math.max(20, Math.round(to.h)) });
        setLines(to.lines);
      }
      return;
    }
    setLines({});
    if (d.mode === "move") {
      upd?.(d.id, { x: Math.round(d.ox + dx), y: Math.round(d.oy + dy) });
    } else {
      upd?.(d.id, { w: Math.max(20, Math.round(d.ow + dx)), h: Math.max(20, Math.round(d.oh + dy)) });
    }
  }, [scale, onUpdate, onUpdateFlow, safe, scene]);

  const onPointerUp = useCallback(() => { drag.current = null; setLines({}); }, []);

  const selectedEl = editable ? (scene.elements || []).find((e) => e.id === selectedId) : null;
  const _bg = scene.background || {};
  const _bgMode = _bg.mode || (_bg.type === "stream" ? "stream" : (_bg.src && _bg.type !== "color" ? "media" : (_bg.type === "color" ? "color" : "transparent")));
  const stageBg = _bgMode === "color" && _bg.color
    ? { background: _bg.color }
    : { backgroundColor: "#0f172a", backgroundImage: "linear-gradient(45deg,#1e293b 25%,transparent 25%),linear-gradient(-45deg,#1e293b 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#1e293b 75%),linear-gradient(-45deg,transparent 75%,#1e293b 75%)", backgroundSize: "24px 24px", backgroundPosition: "0 0,0 12px,12px -12px,-12px 0" };

  const region = (pl) => (
    <FlowRegion key={pl.id} scale={scale} placement={pl} flowData={flowsData[pl.flow_id]} editable={editable}
      selected={editable && pl.id === selectedFlowId} sourceValues={sourceValues} showFlowPreview={showFlowPreview}
      onPointerDownRegion={(e, item, mode) => onPointerDown(e, item, mode, "flow")} />
  );
  // From back to front, every flow at its own place between the elements.
  const all = scene.elements || [], at = (n) => (scene.flows || []).filter((pl) => spotOf(all, pl.over) === n).map((pl) => ({ pl }));
  const layers = [...all.flatMap((el, i) => [...at(i), { el }]), ...at(all.length)];

  return (
    <div ref={wrapRef} className="overlay-surface relative w-full" style={{ aspectRatio: `${scene.width} / ${scene.height}` }}>
      <div data-stage=""
        onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerLeave={onPointerUp}
        onClick={(e) => { if (editable && e.target === e.currentTarget) { onSelect?.(null); onSelectFlow?.(null); } }}
        style={{
          position: "absolute", top: 0, left: 0,
          width: scene.width, height: scene.height,
          transform: `scale(${scale})`, transformOrigin: "top left",
          ...stageBg,
          overflow: "hidden",
        }}
      >
        <BackgroundLayer background={scene.background} />
        {scene.background?.overlayColor && (scene.background?.overlayOpacity ?? 0) > 0 && (
          <div style={{ position: "absolute", inset: 0, background: scene.background.overlayColor, opacity: scene.background.overlayOpacity, pointerEvents: "none" }} />
        )}
        {layers.map((layer) => {
          if (layer.pl) return region(layer.pl);
          const el = layer.el;
          if (el.hidden && !editable) return null;
          const selected = editable && el.id === selectedId;
          return (
            <div key={el.id}
              data-testid={`canvas-el-${el.id}`}
              onPointerDown={(e) => editable && onPointerDown(e, under(e, el), "move")}
              onClick={(e) => e.stopPropagation()}
              style={{ ...elBoxStyle(el), opacity: el.hidden ? 0.3 : (el.opacity != null ? el.opacity : 1), cursor: editable ? "move" : "default", pointerEvents: el.hidden && !selected ? "none" : undefined }}>
              <div style={{ width: "100%", height: "100%", display: "flex", justifyContent: "inherit", alignItems: "inherit", ...entranceStyle(el) }}>
                <div style={{ width: "100%", height: "100%", display: "flex", justifyContent: "inherit", alignItems: "inherit", ...animStyle(el) }}>
                  <ElementContent el={el} sourceValues={sourceValues} />
                </div>
              </div>
            </div>
          );
        })}
        {/* Drawn last, so another layer never covers the corner you want to grab. */}
        {selectedEl && (
          <div style={{ position: "absolute", left: selectedEl.x, top: selectedEl.y, width: selectedEl.w, height: selectedEl.h, transform: selectedEl.rotation ? `rotate(${selectedEl.rotation}deg)` : undefined, outline: `${2 / scale}px solid #5f6da6`, pointerEvents: "none" }}>
            <div data-testid="resize-corner" onPointerDown={(e) => onPointerDown(e, selectedEl, "resize")} onClick={(e) => e.stopPropagation()} style={cornerStyle(scale)} />
          </div>
        )}
      </div>
      {editable && safe?.on && <SafeAreaGrid size={scene} safe={safe} problems={sceneProblems(scene, safe.margin)} lines={lines} />}
    </div>
  );
}
