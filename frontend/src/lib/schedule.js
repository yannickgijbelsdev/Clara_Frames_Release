// Clock and countdown texts.

const p2 = (x) => String(x).padStart(2, "0");

export function fmtCountdown(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000), h = Math.floor(s / 3600);
  return `${h > 0 ? `${p2(h)}:` : ""}${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`;
}

export function fmtClock(ms) {
  const d = new Date(ms);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

// 8 -> "8s", 90 -> "1m 30s", 5400 -> "1h 30m"
export function fmtLength(sec) {
  const s = Math.round(sec * 10) / 10;
  if (s < 60) return `${s}s`;
  const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), r = t % 60;
  if (h) return `${h}h${m ? ` ${m}m` : ""}`;
  return `${m}m${r ? ` ${r}s` : ""}`;
}
