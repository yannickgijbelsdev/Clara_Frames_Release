import { Grid3x3, TriangleAlert } from "lucide-react";
import { Range, Toggle } from "@/components/fields";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { COLS, ROWS, areaOf, isScreen } from "@/lib/safeArea";

/** The grid over a canvas. Only editors draw it, so it is never on air. `problems` get a dashed frame. */
export function SafeAreaGrid({ size, safe, problems = [], lines = {} }) {
  if (!safe?.on) return null;
  const { width: W, height: H } = size, a = areaOf(size, safe.margin);
  const thin = { fill: "none", vectorEffect: "non-scaling-stroke" };
  const inner = (n) => Array.from({ length: n - 1 }, (_, i) => i + 1);
  const grid = inner(COLS).map((i) => `M${a.x + (a.w * i) / COLS} ${a.y}V${a.y + a.h}`).join("") + inner(ROWS).map((i) => `M${a.x} ${a.y + (a.h * i) / ROWS}H${a.x + a.w}`).join("");
  const middle = `M${W / 2} ${a.y}V${a.y + a.h}M${a.x} ${H / 2}H${a.x + a.w}`;
  const frame = `M${a.x} ${a.y}H${a.x + a.w}V${a.y + a.h}H${a.x}Z`;
  return (
    <svg data-testid="safe-area-grid" aria-hidden="true" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", overflow: "hidden" }}>
      <path d={`M0 0H${W}V${H}H0Z${frame}`} fill="rgba(225,29,72,.16)" fillRule="evenodd" />
      {/* Dark under light, so the lines show on every picture. */}
      <path d={grid} {...thin} stroke="rgba(0,0,0,.18)" strokeWidth="2" />
      <path d={grid} {...thin} stroke="rgba(255,255,255,.22)" strokeWidth="1" />
      <path d={middle} {...thin} stroke="rgba(0,0,0,.25)" strokeWidth="2.5" />
      <path d={middle} {...thin} stroke="rgba(255,255,255,.5)" strokeWidth="1" />
      <path d={frame} {...thin} stroke="rgba(0,0,0,.45)" strokeWidth="3" />
      <path d={frame} {...thin} stroke="#fb7185" strokeWidth="1.5" />
      {problems.map(({ id, item: i }) => (
        <rect key={id} x={i.x} y={i.y} width={i.w} height={i.h} transform={i.rotation ? `rotate(${i.rotation} ${i.x + i.w / 2} ${i.y + i.h / 2})` : undefined}
          {...thin} stroke="#fbbf24" strokeWidth="2" strokeDasharray="6 4" />
      ))}
      {lines.x != null && <path d={`M${lines.x} 0V${H}`} {...thin} stroke="#38bdf8" strokeWidth="1.5" />}
      {lines.y != null && <path d={`M0 ${lines.y}H${W}`} {...thin} stroke="#38bdf8" strokeWidth="1.5" />}
    </svg>
  );
}

/** Above a canvas: the settings of the safe area, and what lies outside it. */
export function SafeAreaBar({ size, safe, onChange, problems, onFix, children }) {
  const off = problems.some((p) => p.problem === "screen");
  const where = off ? "off the screen" : "outside the safe area";
  const listed = off ? problems.filter((p) => p.problem === "screen") : problems;
  return (
    <div className="flex flex-wrap items-center gap-2 mb-2" data-testid="safe-area-bar">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" data-testid="safe-area-btn" className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium transition-colors hover:bg-white ${safe.on ? "text-brand-600" : "text-zinc-600"}`}>
            <Grid3x3 className="h-4 w-4" />{safe.on ? "Safe area" : "Safe area off"}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="rounded-2xl space-y-4">
          <Toggle label="Show the safe area" checked={safe.on} onChange={(on) => onChange({ on })} testId="safe-area-on" />
          {safe.on && <>
            <Toggle label="Keep elements inside" checked={safe.keep} onChange={(keep) => onChange({ keep })} testId="safe-area-keep" />
            {isScreen(size)
              ? <Range label="Margin" unit="%" min={0} max={15} step={0.5} value={safe.margin} onChange={(margin) => onChange({ margin })} testId="safe-area-margin" />
              : <p className="text-xs text-zinc-500">This is smaller than a screen, so only its own edge counts.</p>}
            <p className="text-xs text-zinc-500">Only here in the editor, never on air. Hold Alt while dragging to place something freely.</p>
          </>}
        </PopoverContent>
      </Popover>
      {safe.on && problems.length > 0 && (
        <span className="inline-flex items-center gap-2 min-h-9 pl-3 pr-1 rounded-full bg-amber-50 text-xs text-amber-800" role="status" data-testid="safe-area-warning">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          <span className="truncate max-w-[240px]">{listed.length === 1 ? `${listed[0].label} is partly ${where}` : `${listed.length} parts are ${where}`}</span>
          <button type="button" data-testid="safe-area-fix" onClick={onFix} className="h-7 px-2.5 rounded-full bg-white font-medium text-amber-900 hover:bg-amber-100 transition-colors">Bring inside</button>
        </span>
      )}
      {children && <span className="ml-auto">{children}</span>}
    </div>
  );
}
