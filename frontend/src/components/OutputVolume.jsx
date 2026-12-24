import { useEffect, useState } from "react";
import { RowButton } from "@/components/shell/Overview";
import { Slider } from "@/components/ui/slider";
import { Volume2, VolumeX } from "lucide-react";

/** How loud a whole broadcast goes out. `onChange` gets {volume} or {muted} and returns a promise. */
export default function OutputVolume({ volume, muted, name, onChange, className = "", testId }) {
  const [shown, setShown] = useState(volume);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { if (!dragging) setShown(volume); }, [volume, dragging]);
  return (
    <div className={`flex items-center gap-3 ${className}`} data-testid={testId}>
      <RowButton icon={muted ? VolumeX : Volume2} danger={muted} aria-label={muted ? `Unmute ${name}` : `Mute ${name}`} aria-pressed={muted}
        className={muted ? "bg-rose-50 !text-rose-600" : ""} onClick={() => onChange({ muted: !muted })} />
      <Slider className="flex-1" min={0} max={1.5} step={0.01} value={[shown]} aria-label={`Output volume of ${name}`}
        onValueChange={([v]) => { setDragging(true); setShown(v); }}
        onValueCommit={([v]) => onChange({ volume: v }).finally(() => setDragging(false))} />
      <span className="w-14 text-right text-[12px] tabular-nums text-zinc-500">{muted ? "Muted" : `${Math.round(shown * 100)}%`}</span>
    </div>
  );
}
