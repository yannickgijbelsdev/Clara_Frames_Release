import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Pill } from "@/components/shell/Overview";

/** What the Studio says is live, also on other devices than the studio computer. null: not known yet. */
export function useLiveCamera() {
  const [studios, setStudios] = useState(null);
  useEffect(() => {
    let alive = true, timer;
    const look = async () => {
      try { const { data } = await api.get("/studio/live", { timeout: 5000 }); if (alive) setStudios(data); }
      catch (e) { if (alive) setStudios((s) => (s === null ? s : false)); }
      if (alive) timer = setTimeout(look, 1000);
    };
    look();
    return () => { alive = false; clearTimeout(timer); };
  }, []);
  return studios;
}

/** Short: which camera is live right now, and which one is ready. */
export default function LiveCamera({ className = "" }) {
  const studios = useLiveCamera();
  if (studios === null) return null;
  if (!studios || !studios.length) {
    return (
      <div className={`clara-card px-5 py-4 ${className}`} data-testid="live-camera-unknown">
        <p className="text-[15px] font-semibold text-zinc-900">{studios ? "The Studio is not running" : "No connection"}</p>
        <p className="mt-0.5 text-[13px] text-zinc-500">{studios ? "The live camera shows up here when it starts." : "Trying again. The live camera is not known right now."}</p>
      </div>
    );
  }
  return (
    <div className={`space-y-3 ${className}`}>
      {studios.map((s) => (
        <div key={s.computer} data-testid="live-camera" role="status"
          className={`clara-card flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-4 ${s.camera ? "ring-2 ring-rose-500" : ""}`}>
          <div className="mr-auto min-w-0">
            <p className="text-[12px] font-medium text-zinc-500">Live camera{studios.length > 1 ? `, ${s.computer}` : ""}</p>
            <p className="truncate text-[28px] font-semibold leading-tight text-zinc-900" data-testid="live-camera-name">{s.camera || "Black"}</p>
            {s.next && <p className="truncate text-[13px] text-zinc-500">Ready: {s.next}</p>}
          </div>
          {s.on_air ? <Pill tone="red" live>On air</Pill> : <Pill>Not broadcasting</Pill>}
        </div>
      ))}
    </div>
  );
}
