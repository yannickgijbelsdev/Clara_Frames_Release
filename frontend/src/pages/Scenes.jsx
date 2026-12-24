import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { EmptyState } from "@/components/shell/Overview";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import SceneCanvas from "@/components/SceneCanvas";
import { useWorkspace } from "@/context/WorkspaceContext";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, MonitorPlay, Radio, Layers, Check } from "lucide-react";
import LiveViewDialog from "@/components/LiveViewDialog";

export default function Scenes() {
  const nav = useNavigate();
  const { current } = useWorkspace();
  const [scenes, setScenes] = useState([]);
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get("new") === "1"); // opened from the dashboard

  const [name, setName] = useState("");
  const [liveScene, setLiveScene] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameVal, setRenameVal] = useState("");

  const load = () => { if (current) api.get(`/scenes?workspace_id=${current}`).then(({ data }) => setScenes(data)).catch(() => {}); };
  useEffect(() => { load(); }, [current]);
  useEffect(() => { if (params.has("new")) setParams({}, { replace: true }); }, [params, setParams]);

  const create = async () => {
    if (!name.trim()) return;
    const { data } = await api.post("/scenes", {
      name: name.trim(), width: 1920, height: 1080, background: { color: "#0b1020" }, workspace_id: current,
      elements: [
        { id: crypto.randomUUID(), type: "text", x: 120, y: 120, w: 900, h: 120, rotation: 0, opacity: 1,
          props: { name: "title", text: "LIVE NOW" }, style: { color: "#ffffff", fontSize: 84, fontWeight: 800, fontFamily: "'Outfit', sans-serif" } },
      ],
    });
    setOpen(false); setName("");
    nav(`/scenes/${data.id}`);
  };

  const remove = async (id) => {
    await api.delete(`/scenes/${id}`);
    toast.success("Scene deleted");
    load();
  };

  const startRename = (s) => { setRenamingId(s.id); setRenameVal(s.name || ""); };
  const saveRename = async (s) => {
    const nm = renameVal.trim();
    setRenamingId(null);
    if (!nm || nm === s.name) return;
    setScenes((xs) => xs.map((x) => x.id === s.id ? { ...x, name: nm } : x));
    try { await api.post(`/scenes/${s.id}/rename`, { name: nm }); toast.success("Renamed"); }
    catch (e) { toast.error("Rename failed"); load(); }
  };

  return (
    <AppLayout title="Scenes" subtitle={`${scenes.length} overlay scene(s)`}
      actions={<PrimaryButton icon={Plus} data-testid="new-scene-btn" onClick={() => setOpen(true)}>New scene</PrimaryButton>}>

      {scenes.length === 0 ? (
        <EmptyState title="No scenes yet" hint="Create your first vMix overlay." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {scenes.map((s, i) => (
            <motion.div key={s.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
              data-testid={`scene-card-${s.id}`}
              className="clara-card clara-lift overflow-hidden">
              <div className="p-3 bg-zinc-100">
                <div className="rounded-2xl overflow-hidden ring-1 ring-zinc-200">
                  <SceneCanvas scene={s} />
                </div>
              </div>
              <div className="p-4 flex flex-wrap items-center gap-x-1.5 gap-y-2">
                <div className="basis-full min-w-0 px-1">
                  {renamingId === s.id ? (
                    <input autoFocus value={renameVal} onChange={(e) => setRenameVal(e.target.value)}
                      onBlur={() => saveRename(s)}
                      onKeyDown={(e) => { if (e.key === "Enter") saveRename(s); if (e.key === "Escape") setRenamingId(null); }}
                      data-testid={`rename-scene-input-${s.id}`}
                      className="w-full font-semibold text-zinc-900 border-b-2 border-brand-400 outline-none bg-transparent" />
                  ) : (
                    <button onClick={() => startRename(s)} title="Click to rename" data-testid={`scene-title-${s.id}`}
                      className="font-semibold text-zinc-900 truncate hover:text-brand-600 text-left block w-full">{s.name}</button>
                  )}
                  <div className="text-xs text-zinc-400">{(s.elements || []).length} element(s) · {(s.flows || []).length} sequence(s)</div>
                </div>
                <button data-testid={`rename-scene-${s.id}`} onClick={() => (renamingId === s.id ? saveRename(s) : startRename(s))} title="Rename"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 transition-colors">
                  {renamingId === s.id ? <Check className="h-4 w-4 text-brand-600" /> : <Pencil className="h-4 w-4" />}
                </button>
                <button data-testid={`overview-scene-${s.id}`} onClick={() => nav(`/scenes/${s.id}/overview`)} title="Overview"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-brand-50 hover:text-brand-600 transition-colors"><Layers className="h-4 w-4" /></button>
                <button data-testid={`live-scene-${s.id}`} onClick={() => setLiveScene(s)} title="Live view"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-brand-50 hover:text-brand-600 transition-colors"><Radio className="h-4 w-4" /></button>
                <SecondaryButton className="ml-auto" icon={MonitorPlay} data-testid={`edit-scene-${s.id}`} onClick={() => nav(`/scenes/${s.id}`)}>Open</SecondaryButton>
                <button data-testid={`del-scene-${s.id}`} onClick={() => remove(s.id)} className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"><Trash2 className="h-4 w-4" /></button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create scene</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Scene name</Label>
              <Input data-testid="scene-name-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lower Third" autoFocus onKeyDown={(e) => e.key === "Enter" && create()} /></div>
            <div className="flex justify-end gap-2 pt-1">
              <SecondaryButton onClick={() => setOpen(false)}>Cancel</SecondaryButton>
              <PrimaryButton data-testid="create-scene-confirm" onClick={create}>Create</PrimaryButton>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <LiveViewDialog open={!!liveScene} onOpenChange={(o) => !o && setLiveScene(null)}
        token={liveScene?.public_token} name={liveScene?.name} />
    </AppLayout>
  );
}
