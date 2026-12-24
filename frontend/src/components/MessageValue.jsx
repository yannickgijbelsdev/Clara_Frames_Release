import { SongList } from "@/components/SongPicker";

export function renderValue(field, value) {
  if (value === undefined || value === null || value === "") return "—";
  if (field?.type === "checkbox") return (value === true || value === "true" || value === "on" || value === 1) ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function toSongs(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    const t = v.trim();
    if (t.startsWith("[") || t.startsWith("{")) { try { const p = JSON.parse(t); return Array.isArray(p) ? p : [p]; } catch (e) {} }
    return t ? [t] : [];
  }
  if (v && typeof v === "object") return [v];
  return [];
}

/** One answer in a message. */
export function FieldValue({ field, value, onLive, className = "text-sm" }) {
  if (field?.type === "song_pick") return <SongList songs={toSongs(value)} onLive={onLive} />;
  return <span className={`${className} text-zinc-800 break-words whitespace-pre-line`}>{renderValue(field, value)}</span>;
}
