import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, Play, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { ListCard, ListRow, Pill, RowButton, Section } from "@/components/shell/Overview";
import { BLOCKS, describeBlock } from "@/lib/show";
import { useShowControls } from "@/lib/useShow";

export function useShows(workspace) {
  const [shows, setShows] = useState(null);
  const reload = useCallback(() => {
    if (workspace) api.get(`/shows?workspace_id=${workspace}`).then(({ data }) => setShows(data)).catch(() => setShows((s) => s || []));
  }, [workspace]);
  useEffect(() => { setShows(null); reload(); const t = setInterval(reload, 3000); return () => clearInterval(t); }, [reload]);
  return { shows, reload };
}

/** The drawn shows of an environment. With `onRemove` they can also be copied and deleted. */
export default function ShowList({ shows, reload, onRemove }) {
  const nav = useNavigate();
  const controls = useShowControls(() => setTimeout(reload, 600));
  const duplicate = async (s) => {
    try { await api.post(`/shows/${s.id}/duplicate`); toast.success("Show copied"); reload(); } catch (e) { toast.error("Could not copy the show"); }
  };
  return (
    <Section title="Shows" hint="Drawn from start to end: cameras, overlays, player, screens and sound together.">
      <ListCard>
        {shows.map((s) => {
          const own = s.starts.filter((b) => b.do !== "hand");
          return (
            <ListRow key={s.id} testId={`show-row-${s.id}`}
              title={<button type="button" className="hover:text-brand-600 truncate max-w-full" onClick={() => nav(`/shows/${s.id}`)} data-testid={`show-open-${s.id}`}>{s.name}</button>}
              meta={own.length ? `${s.on ? "Starts by itself" : "Off"}: ${own.map((b) => describeBlock(b).title).join(", ")}` : "Starts by hand"}
              lead={<span className="hidden sm:flex -space-x-2">{[...new Set(s.types)].filter((t) => t !== "start").slice(0, 4).map((t) => { const K = BLOCKS[t]; return <span key={t} title={K.label} className={`w-8 h-8 rounded-full ring-2 ring-white flex items-center justify-center ${K.tint}`}><K.icon className="w-3.5 h-3.5" /></span>; })}</span>}>
              {s.running && <Pill tone={s.rehearsal ? "blue" : "green"} live>{s.rehearsal ? "Trying it out" : "Running"}</Pill>}
              <RowButton icon={Play} disabled={s.running} aria-label={`Start ${s.name}`} title="Start" onClick={() => controls.start(s)} data-testid={`show-play-${s.id}`} />
              <RowButton icon={Square} aria-label={`Stop ${s.name}`} title="Stop" onClick={() => controls.stop(s)} />
              {onRemove && <RowButton icon={Copy} aria-label={`Copy ${s.name}`} title="Copy" onClick={() => duplicate(s)} />}
              {onRemove && <RowButton icon={Trash2} danger aria-label={`Delete ${s.name}`} title="Delete" onClick={() => onRemove(s)} />}
              <RowButton onClick={() => nav(`/shows/${s.id}`)}>Open</RowButton>
            </ListRow>
          );
        })}
      </ListCard>
    </Section>
  );
}
