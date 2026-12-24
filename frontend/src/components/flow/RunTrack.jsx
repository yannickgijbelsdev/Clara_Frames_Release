import { fmtClock, fmtLength } from "@/lib/schedule";
import { KINDS, WHY } from "./kinds";

const HOUR = 36e5;
const TICKS = [5 * 6e4, 10 * 6e4, 15 * 6e4, 30 * 6e4, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR];

/** Clock marks between two moments, about `count` of them. */
export function clockTicks(from, to, count = 8) {
  const step = TICKS.find((s) => (to - from) / s <= count) || TICKS[TICKS.length - 1];
  const day = new Date(from); day.setHours(0, 0, 0, 0);
  const out = [];
  for (let t = day.getTime() + Math.ceil((from - day.getTime()) / step) * step; t < to; t += step) out.push(t);
  return out;
}

/** Runs that would touch each other on screen become one band. */
export function mergeRuns(runs, from, to) {
  const gap = (to - from) * 0.004;
  const out = [];
  runs.forEach((r) => {
    const last = out[out.length - 1];
    const end = Math.min(r.to, to), start = Math.max(r.from, from);
    if (last && start - last.to < gap) { last.to = Math.max(last.to, end); last.count += 1; }
    else out.push({ ...r, from: start, to: end, start: r.from, endless: r.to === Infinity, count: 1 });
  });
  return out;
}

/** One track: when something is on screen between `from` and `to`. */
export default function RunTrack({ runs, from, to, now, idle, onClick, muted = false, className = "h-11" }) {
  const pos = (t) => ((t - from) / (to - from)) * 100;
  const bands = mergeRuns(runs, from, to);
  return (
    <div className={`relative overflow-hidden ${className}`} data-testid="run-track">
      {clockTicks(from, to).map((t) => <span key={t} className="absolute inset-y-0 w-px bg-zinc-100" style={{ left: `${pos(t)}%` }} />)}
      {bands.map((b) => {
        const kind = KINDS[WHY[b.why]] || KINDS[b.why] || KINDS.manual;
        const text = b.endless ? `On screen since ${fmtClock(b.start)}` : b.count > 1 ? `${b.count} times, ${fmtClock(b.start)} to ${fmtClock(b.to)}` : `${fmtClock(b.start)}, ${fmtLength((b.to - b.from) / 1000)}`;
        return (
          <button key={b.from} type="button" tabIndex={-1} onClick={onClick} title={`${text}${b.approx ? " (depends on when the scene was opened)" : ""}`}
            className={`absolute top-2 bottom-2 rounded-[4px] ${muted ? "bg-zinc-300" : kind.bar} ${b.to < now ? "opacity-30" : b.approx || b.count > 1 ? "opacity-60" : ""}`}
            style={{ left: `${pos(b.from)}%`, width: `max(4px, ${pos(b.to) - pos(b.from)}%)` }} />
        );
      })}
      {idle && bands.length === 0 && (
        <span className="absolute inset-y-0 right-2 flex items-center text-xs text-zinc-500" style={{ left: `calc(${pos(now)}% + 12px)` }}><span className="truncate">{idle}</span></span>
      )}
      <span className="absolute inset-y-0 w-0.5 bg-rose-500 pointer-events-none" style={{ left: `${pos(now)}%` }} />
    </div>
  );
}

export function ClockRuler({ from, to, now }) {
  const pos = (t) => ((t - from) / (to - from)) * 100;
  return (
    <div className="relative h-6 text-[11px] text-zinc-500 tabular-nums" aria-hidden="true">
      {clockTicks(from, to).filter((t) => pos(t) < 95 && Math.abs(pos(t) - pos(now)) > 5).map((t) => <span key={t} className="absolute top-1 -translate-x-1/2" style={{ left: `${pos(t)}%` }}>{fmtClock(t)}</span>)}
      <span className="absolute top-0.5 -translate-x-1/2 px-1.5 rounded-full bg-rose-500 text-white font-medium" style={{ left: `${pos(now)}%` }}>{fmtClock(now)}</span>
    </div>
  );
}
