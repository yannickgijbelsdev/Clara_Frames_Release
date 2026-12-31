import { useState } from "react";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { useNow } from "./connection";
import { Btn, Dialog, clock, length } from "./parts";

const WORDS = { good: "Good quality", fair: "Not stable", bad: "Not good", checking: "Checking the quality", off: "" };
const ICONS = { good: Check, fair: TriangleAlert, bad: TriangleAlert, checking: LoaderCircle };

/** The last hour, a line for every minute: grey is good, red is what listeners noticed. */
function Hour({ minutes }) {
  const all = [...Array(Math.max(0, 60 - minutes.length)).fill(null), ...minutes];
  const bad = minutes.filter(([broke, lost]) => broke || lost).length;
  return <div className="mins" role="img" aria-label={bad ? `Something went wrong in ${bad} of the last ${minutes.length} minutes` : "Nothing went wrong"}>{all.map((m, n) => <i key={n} className={!m ? "none" : m[1] > 5 ? "bad" : m[0] || m[1] ? "fair" : ""} title={!m ? undefined : `${60 - n} minutes ago: ${m[0] ? `broke ${m[0]} times` : ""}${m[0] && m[1] ? ", " : ""}${m[1] ? `${m[1]} seconds not heard` : ""}${!m[0] && !m[1] ? "good" : ""}`} />)}</div>;
}

export function QualityDialog({ name, quality: q, own, onClose }) {
  const time = useNow(1000);
  const rows = [
    own && ["Sent now", q.kbps ? `${q.kbps} of ${q.wanted} kbps` : "Measuring"],
    own && ["Waiting to be sent", q.behind > 0.5 ? `${q.behind.toFixed(1)} seconds` : "Nothing"],
    own ? ["Heard back over the internet", q.heard === null ? "Not checked" : q.heard ? "Yes" : q.error || "No, it is silent"] : ["Sound", q.heard ? "Yes" : q.error || "Silent"],
    q.back && [own ? "Received back" : "Received now", `${q.back} kbps${q.format ? ` ${q.format}` : ""}`],
    ["Connected", q.since ? `Since ${clock(q.since)}, ${length(time - q.since)}` : "No"],
    ["Connection lost", q.drops ? `${q.drops} ${q.drops === 1 ? "time" : "times"} since the start` : "Never"],
  ].filter(Boolean);
  return (
    <Dialog title="Quality" sub={name} onClose={onClose}>
      <p className="note qual"><b>{WORDS[q.grade] || "Off"}</b>{q.why && <span className="dim">{q.why}</span>}</p>
      <h2>The last hour</h2><Hour minutes={q.minutes} />
      <dl className="facts">{rows.map(([what, value]) => <div key={what}><dt>{what}</dt><dd className="n">{value}</dd></div>)}</dl>
      <div className="row g10 end"><Btn primary onClick={onClose}>Done</Btn></div>
    </Dialog>
  );
}

/** One quiet line under a stream. */
export default function Quality({ name, quality, own }) {
  const [open, setOpen] = useState(false);
  if (!quality || quality.grade === "off") return null;
  const { grade, why, kbps, back, minutes } = quality;
  const Icon = ICONS[grade] || Check;
  return (
    <div className="proc qline" data-testid="quality"><Icon size={18} className={grade === "checking" ? "spin" : grade === "bad" ? "red" : ""} /><b className="el">{WORDS[grade]}</b>
      <span className="dim el grow">{why || (own ? (quality.heard ? "Heard back over the internet" : quality.heard === null ? "Only the connection is checked" : "") : "")}</span>
      <Hour minutes={minutes} /><span className="n lu">{(own ? kbps : back) ? `${own ? kbps : back} kbps` : ""}</span><Btn onClick={() => setOpen(true)}>Details</Btn>
      {open && <QualityDialog name={name} quality={quality} own={own} onClose={() => setOpen(false)} />}</div>
  );
}
