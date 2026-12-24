import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import LoadingSkeleton from "@/components/shell/LoadingSkeleton";
import { EmptyState } from "@/components/shell/Overview";
import { toast } from "sonner";
import { Copy, Trash2, Film, Image as ImageIcon, Search } from "lucide-react";

export default function MediaLibrary() {
  const [media, setMedia] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");

  const load = () => api.get("/media").then(({ data }) => setMedia(data)).catch(() => {}).finally(() => setLoading(false));
  useEffect(() => { load(); }, []);

  const remove = async (m) => {
    try { await api.delete(`/media/${m.id}`); setMedia((l) => l.filter((x) => x.id !== m.id)); toast.success("Deleted from storage"); }
    catch (e) { toast.error("Delete failed"); }
  };
  const copy = (url) => { navigator.clipboard.writeText(url); toast.success("URL copied"); };
  const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

  const photoCount = media.filter((m) => !m.is_video).length;
  const videoCount = media.filter((m) => m.is_video).length;
  const tabs = [
    { id: "all", label: `All ${media.length}` },
    { id: "image", label: `Photos ${photoCount}` },
    { id: "video", label: `Videos ${videoCount}` },
  ];
  const filtered = media.filter((m) =>
    (filter === "all" || (filter === "video" ? m.is_video : !m.is_video)) &&
    (m.name || "").toLowerCase().includes(q.toLowerCase()));

  return (
    <AppLayout title="Media Library" subtitle={`${media.length} upload(s) on your storage — reuse or delete`}>
      {loading ? (
        <LoadingSkeleton variant="cards" rows={6} />
      ) : media.length === 0 ? (
        <EmptyState title="No uploads yet" hint="Add logos, photos or background videos from the scene editor." />
      ) : (
        <>
          <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              {tabs.map((t) => (
                <button key={t.id} data-testid={`media-filter-${t.id}`} onClick={() => setFilter(t.id)}
                  className={`px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors ${filter === t.id ? "bg-zinc-900 text-white" : "bg-white clara-soft text-zinc-600 hover:text-zinc-900"}`}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="relative flex-1 max-w-xs ml-auto min-w-[180px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
              <input data-testid="media-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name…"
                className="w-full pl-9 pr-3 py-2 rounded-full border border-zinc-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-400/40 focus:border-brand-300 transition" />
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState title="No media found" hint="Nothing matches your search or filter." />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {filtered.map((m, i) => (
            <motion.div key={m.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}
              data-testid={`media-${m.id}`} className="clara-card clara-lift overflow-hidden">
              <div className="aspect-video bg-zinc-100 flex items-center justify-center overflow-hidden">
                {m.is_video
                  ? <video src={m.url} muted loop autoPlay playsInline className="w-full h-full object-cover" />
                  : <img src={m.url} alt={m.name} className="w-full h-full object-cover" />}
              </div>
              <div className="p-3">
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="text-zinc-400">{m.is_video ? <Film className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}</span>
                  <span className="text-sm font-medium text-zinc-900 truncate flex-1">{m.name}</span>
                </div>
                <div className="text-[11px] text-zinc-400 mb-2">{fmtSize(m.size || 0)}</div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => copy(m.url)} data-testid={`media-copy-${m.id}`} className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs border border-zinc-200 rounded-full py-1.5 hover:bg-zinc-50 text-zinc-700"><Copy className="h-3.5 w-3.5" />Copy URL</button>
                  <button onClick={() => remove(m)} data-testid={`media-del-${m.id}`} className="h-8 w-8 shrink-0 flex items-center justify-center rounded-full text-zinc-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
            </motion.div>
              ))}
            </div>
          )}
        </>
      )}
    </AppLayout>
  );
}
