import { AppWindow, Cable, Camera, Layers, Mic, MonitorPlay, Radio, Tv } from "lucide-react";
import { useStudio } from "./connection";

// Everything that Clara Frames Studio can show or let hear.
const KINDS = { program: ["What is on air there", Tv], camera: ["Camera", Camera], sdi: ["SDI", Cable], ndi: ["NDI", MonitorPlay], url: ["Stream", Radio], audio: ["Sound input", Mic], overlay: ["Overlay or scene", Layers], clara: ["Clara Studio", AppWindow], test: ["Test picture", Tv] };

export const keyOf = (s) => `${s.computer}|${s.id}`;
export const aboutSource = (s) => [KINDS[s.kind]?.[0], s.computer].filter(Boolean).join(", ");
export const SourceIcon = ({ kind }) => { const Icon = KINDS[kind]?.[1] || Tv; return <Icon size={18} />; };
export const sourcesLike = (rows, text) => rows.filter((s) => `${s.name} ${aboutSource(s)}`.toLowerCase().includes(text.trim().toLowerCase()));

/** Options of a list, per computer. Only what has a picture. A chosen source that is gone stays in the list. */
export function SourceOptions({ chosen }) {
  const { sources } = useStudio();
  const rows = (sources?.rows || []).filter((s) => s.picture);
  const gone = chosen && !rows.some((s) => keyOf(s) === keyOf(chosen));
  const computers = [...new Set(rows.map((s) => s.computer))];
  return <>
    {gone && <option value={keyOf(chosen)}>{chosen.name}, not there now</option>}
    {computers.map((c) => <optgroup key={c} label={c || "Clara Frames Studio"}>{rows.filter((s) => s.computer === c).map((s) => <option key={keyOf(s)} value={keyOf(s)}>{s.name}</option>)}</optgroup>)}
  </>;
}
