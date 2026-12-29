import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, Link2, Pencil, Radio, Trash2 } from "lucide-react";
import { toast } from "sonner";
import api, { BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { EmptyState } from "@/components/shell/Overview";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import LiveViewDialog from "@/components/LiveViewDialog";
import NowPlayingView from "@/components/NowPlayingView";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useWorkspace } from "@/context/WorkspaceContext";
import { injectFontFaces } from "@/lib/fonts";
import { useBranded } from "@/lib/branding";
import { PRESETS, ensureShowSource, firstSongSource, guideIn, previewShow, sampleSong, useEngine, withoutSong } from "@/lib/nowPlaying";

const iconButton = "h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 transition-colors";
const stage = { background: "#0f172a" };

export default function NowPlaying() {
  const nav = useNavigate();
  const engine = useEngine();
  const { current } = useWorkspace();
  const presets = useBranded(PRESETS);
  const [items, setItems] = useState(null);
  const [values, setValues] = useState(null); // null: not known yet who is live
  const [choosing, setChoosing] = useState(false);
  const [live, setLive] = useState(null);

  const load = () => { if (current) api.get(`/now-playing?workspace_id=${current}`).then(({ data }) => setItems(data)).catch(() => toast.error("The designs could not be loaded")); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [current]);
  useEffect(() => {
    if (!current) return undefined;
    api.get(`/fonts?workspace_id=${current}`).then(({ data }) => injectFontFaces(data)).catch(() => {});
    const pull = () => api.get(`/sources/values?workspace_id=${current}`).then(({ data }) => setValues(data)).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => clearInterval(t);
  }, [current]);

  const songFor = (design) => {
    const song = engine?.songOf(design, values);
    const show = withoutSong(design) && values ? previewShow(design, song?.onAir, guideIn(values, design.show_source_id)) : song?.onAir;
    return { ...(song?.title || song?.artist ? song : sampleSong(0)), onAir: show };
  };

  const create = async (preset) => {
    try {
      const { data: sources } = await api.get(`/sources?workspace_id=${current}`);
      const show_source_id = preset.style.content ? (await ensureShowSource(current)).id : "";
      const { data } = await api.post("/now-playing", { show_source_id, name: preset.name, width: preset.width, height: preset.height, style: preset.style, source_id: firstSongSource(sources)?.id || "", workspace_id: current });
      nav(`/now-playing/${data.id}`);
    } catch (e) { toast.error("Could not create the design"); }
  };
  const duplicate = async (d) => {
    try {
      await api.post("/now-playing", { name: `${d.name} copy`, width: d.width, height: d.height, style: d.style, fields: d.fields, source_id: d.source_id, show_source_id: d.show_source_id || "", workspace_id: current });
      toast.success("Design duplicated"); load();
    } catch (e) { toast.error("Could not duplicate the design"); }
  };
  const remove = async (d) => {
    if (!window.confirm(`Delete "${d.name}"? It also disappears from the overlays and scenes that use it.`)) return;
    try { await api.delete(`/now-playing/${d.id}`); toast.success("Design deleted"); load(); } catch (e) { toast.error("Could not delete the design"); }
  };
  const copyLink = (d) => navigator.clipboard.writeText(`${BACKEND}/api/public/now-playing/${d.public_token}/overlay`)
    .then(() => toast.success("vMix link copied")).catch(() => toast.error("Could not copy"));

  if (!items) return <AppLayout loading />;

  return (
    <AppLayout title="Now playing" subtitle="Designs for the song on air, the presenters and the programme. Use them on their own in vMix, or as an element in overlays and scenes."
      actions={<PrimaryButton data-testid="new-now-playing" onClick={() => setChoosing(true)}>New design</PrimaryButton>}>
      {items.length === 0 ? (
        <EmptyState title="No designs yet" hint="Start from the GRK rings, a record or a lower third, and style it your way." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {items.map((d) => (
            <div key={d.id} data-testid={`now-playing-${d.id}`} className="clara-card clara-lift overflow-hidden">
              <div className="p-3 bg-zinc-100">
                <div className="relative w-full aspect-video rounded-2xl overflow-hidden ring-1 ring-zinc-200" style={stage}>
                  <NowPlayingView design={d} song={songFor(d)} />
                </div>
              </div>
              <div className="p-4 flex flex-wrap items-center gap-x-1.5 gap-y-2">
                <div className="basis-full min-w-0 px-1">
                  <div className="font-semibold text-zinc-900 truncate">{d.name}</div>
                  <div className="text-xs text-zinc-400">{d.width}×{d.height}</div>
                </div>
                <button type="button" title="Live view (vMix)" aria-label="Live view" onClick={() => setLive(d)} className={`${iconButton} hover:bg-brand-50 hover:text-brand-600`}><Radio className="h-4 w-4" /></button>
                <button type="button" title="Copy vMix link" aria-label="Copy vMix link" onClick={() => copyLink(d)} className={`${iconButton} hover:bg-zinc-100 hover:text-zinc-700`}><Link2 className="h-4 w-4" /></button>
                <button type="button" title="Duplicate" aria-label="Duplicate" onClick={() => duplicate(d)} className={`${iconButton} hover:bg-zinc-100 hover:text-zinc-700`}><Copy className="h-4 w-4" /></button>
                <SecondaryButton className="ml-auto" icon={Pencil} onClick={() => nav(`/now-playing/${d.id}`)}>Edit</SecondaryButton>
                <button type="button" title="Delete" aria-label="Delete" onClick={() => remove(d)} className={`${iconButton} hover:bg-rose-50 hover:text-rose-600`}><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Start from</DialogTitle></DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {presets.map((p) => (
              <button key={p.id} type="button" data-testid={`preset-${p.id}`} onClick={() => create(p)}
                className="flex flex-col justify-start items-stretch text-left rounded-2xl border border-zinc-200 p-2 hover:border-brand-400 hover:bg-brand-50/40 transition-colors">
                <div className="relative aspect-video rounded-xl overflow-hidden" style={stage}><NowPlayingView design={p} song={{ ...sampleSong(0), onAir: withoutSong(p) ? previewShow(p, { guide: guideIn(values) }, guideIn(values)) : null }} /></div>
                <div className="px-1.5 pt-2 pb-1">
                  <div className="text-sm font-semibold text-zinc-900">{p.name}</div>
                  <div className="text-xs text-zinc-500">{p.hint}</div>
                </div>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <LiveViewDialog open={!!live} onOpenChange={(o) => !o && setLive(null)} token={live?.public_token} name={live?.name} kind="now-playing" />
    </AppLayout>
  );
}
