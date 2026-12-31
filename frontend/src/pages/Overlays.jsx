import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import LoadingSkeleton from "@/components/shell/LoadingSkeleton";
import { EmptyState } from "@/components/shell/Overview";
import { AssetFlow, NewEmptyAsset } from "@/components/EmptyAsset";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { useWorkspace } from "@/context/WorkspaceContext";
import { BIG_VIDEO, uploadError, uploadFile, uploadLabel } from "@/lib/upload";
import { toast } from "sonner";
import { Copy, Trash2, Film, Code2, Image as ImageIcon, UploadCloud, Loader2, Plus, Workflow } from "lucide-react";

const KIND_META = {
  empty: { label: "Flow", icon: Workflow },
  html: { label: "HTML", icon: Code2 },
  video: { label: "Video", icon: Film },
  image: { label: "Image", icon: ImageIcon },
};

function Preview({ o }) {
  if (o.empty && !o.flow_id) return <span className="rounded-full bg-white px-3 py-1 text-xs text-zinc-500">Empty, no flow yet</span>;
  if (o.kind === "html") {
    return (
      <div className="relative w-full h-full">
        <iframe key={o.updated_at} title={o.name} src={o.url} scrolling="no"
          style={{ width: "100%", height: "100%", border: 0, background: "transparent", pointerEvents: "none" }} />
      </div>
    );
  }
  if (o.kind === "video") return <video src={o.url} muted loop autoPlay={o.size <= BIG_VIDEO} preload="metadata" playsInline className="w-full h-full object-contain" />;
  return <img src={o.url} alt={o.name} className="w-full h-full object-contain" />;
}

export default function Overlays() {
  const { current } = useWorkspace();
  const fileRef = useRef(null);
  const [overlays, setOverlays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [percent, setPercent] = useState(0);

  const [flows, setFlows] = useState([]);
  const [making, setMaking] = useState(false);
  useEffect(() => {
    if (current) api.get(`/flows?workspace_id=${current}`).then(({ data }) => setFlows(data)).catch(() => {});
  }, [current]);
  const link = async (o, flow_id) => {
    const put = (x) => setOverlays((l) => l.map((a) => (a.id === o.id ? x : a)));
    put({ ...o, flow_id });
    try { put((await api.put(`/overlays/${o.id}`, { name: o.name, flow_id })).data); }
    catch (e) { put(o); toast.error("Could not link the flow"); }
  };

  const load = () => {
    if (!current) return;
    setLoading(true);
    api.get(`/overlays?workspace_id=${current}`).then(({ data }) => setOverlays(data)).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [current]);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setPercent(0);
    setUploading(true);
    try {
      const data = await uploadFile(f, { into: "overlays", workspace: current, onProgress: setPercent });
      setOverlays((l) => [data, ...l]);
      toast.success("Asset uploaded");
    } catch (err) {
      toast.error(uploadError(err));
    }
    setUploading(false);
    e.target.value = "";
  };

  const remove = async (o) => {
    try { await api.delete(`/overlays/${o.id}`); setOverlays((l) => l.filter((x) => x.id !== o.id)); toast.success("Asset deleted"); }
    catch (e) { toast.error("Delete failed"); }
  };
  const copy = (url) => { navigator.clipboard.writeText(url); toast.success("URL copied"); };
  const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

  return (
    <AppLayout title="Assets" subtitle="HTML, video and image files, and empty assets that show a flow"
      actions={<>
        <SecondaryButton icon={Plus} data-testid="new-empty-asset" onClick={() => setMaking(true)}>New empty asset</SecondaryButton>
        <PrimaryButton icon={uploading ? Loader2 : UploadCloud} data-testid="upload-overlay-btn"
          onClick={() => !uploading && fileRef.current?.click()}>
          {uploading ? uploadLabel(percent) : "Upload asset"}
        </PrimaryButton>
      </>}>
      {making && <NewEmptyAsset workspace={current} flows={flows} onClose={() => setMaking(false)} onMade={(a) => { setOverlays((l) => [a, ...l]); setMaking(false); toast.success("Asset made"); }} />}
      <input ref={fileRef} type="file" className="hidden" data-testid="overlay-file-input"
        accept=".html,.htm,text/html,video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp,image/gif"
        onChange={onFile} />

      {loading ? (
        <LoadingSkeleton variant="cards" rows={6} />
      ) : overlays.length === 0 ? (
        <EmptyState testId="overlays-empty" title="No assets yet" hint="Upload an .html, .mp4 or image to use as an intro/outro." />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {overlays.map((o, i) => {
            const Meta = KIND_META[o.empty ? "empty" : o.kind] || KIND_META.image;
            return (
              <motion.div key={o.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}
                data-testid={`overlay-${o.id}`} className="clara-card clara-lift overflow-hidden">
                <div className="aspect-video bg-[repeating-conic-gradient(#e2e8f0_0_25%,transparent_0_50%)] bg-[length:20px_20px] flex items-center justify-center overflow-hidden">
                  <Preview o={o} />
                </div>
                <div className="p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="text-brand-600"><Meta.icon className="h-3.5 w-3.5" /></span>
                    <span className="text-sm font-medium text-zinc-900 truncate flex-1">{o.name}</span>
                    <span className="text-[11px] font-medium text-zinc-400">{Meta.label}</span>
                  </div>
                  {o.empty ? <div className="mb-2"><AssetFlow value={o.flow_id} flows={flows} onChange={(id) => link(o, id)} data-testid={`asset-flow-${o.id}`} /></div>
                    : <div className="text-[11px] text-zinc-400 mb-2">{fmtSize(o.size || 0)}</div>}
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => copy(o.url)} data-testid={`overlay-copy-${o.id}`} className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs border border-zinc-200 rounded-full py-1.5 hover:bg-zinc-50 text-zinc-700"><Copy className="h-3.5 w-3.5" />Copy URL</button>
                    <button onClick={() => remove(o)} data-testid={`overlay-del-${o.id}`} className="h-8 w-8 shrink-0 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </AppLayout>
  );
}
