import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import { useMode } from "@/lib/modes";
import SceneCanvas from "@/components/SceneCanvas";
import StreamMonitor from "@/components/StreamMonitor";
import { PageTabs } from "@/components/shell/PageHeader";
import { SecondaryButton } from "@/components/PrimaryButton";
import { Input } from "@/components/ui/input";

function ScenePreview({ scene, sourceValues, flowsData }) {
  const nav = useNavigate();
  const { can } = useMode();
  return (
    <div data-testid={`live-scene-${scene.id}`} className="rounded-2xl border border-zinc-200 overflow-hidden">
      <div className="bg-zinc-900"><SceneCanvas scene={scene} sourceValues={sourceValues} flowsData={flowsData} /></div>
      <div className="px-3 py-2.5 flex items-center gap-2">
        <span className="text-sm font-medium text-zinc-900 truncate mr-auto">{scene.name}</span>
        {can("edit") && <button type="button" onClick={() => nav(`/scenes/${scene.id}`)} className="text-xs text-brand-600 font-medium shrink-0">Edit</button>}
      </div>
    </div>
  );
}

/** Your own streams and a preview of every scene, to keep an eye on things. */
export default function LiveMonitor({ workspaceId, scenes, flowsData, sourceValues }) {
  const [streams, setStreams] = useState([]);
  const [view, setView] = useState("grid");
  const [audioOn, setAudioOn] = useState(false);
  const audioCtx = useRef(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (workspaceId) api.get(`/streams?workspace_id=${workspaceId}`).then(({ data }) => setStreams(data)).catch(() => {});
  }, [workspaceId]);

  const shown = useMemo(() => scenes.filter((s) => (s.elements || []).length || (s.flows || []).some((p) => p.flow_id)), [scenes]);

  const enableAudio = async () => {
    try {
      if (!audioCtx.current) audioCtx.current = new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.current.resume();
      setAudioOn(true);
    } catch (e) { toast.error("Could not start audio"); }
  };
  const add = async (e) => {
    e.preventDefault();
    if (!url.trim()) { toast.error("Enter a stream URL"); return; }
    try {
      const { data } = await api.post("/streams", { name: name.trim() || "Stream", url: url.trim(), workspace_id: workspaceId });
      setStreams((s) => [...s, data]);
      setName(""); setUrl("");
    } catch (err) { toast.error("Could not add stream"); }
  };
  const remove = async (id) => {
    try { await api.delete(`/streams/${id}`); setStreams((s) => s.filter((x) => x.id !== id)); }
    catch (e) { toast.error("Delete failed"); }
  };

  const big = view === "streams";
  const streamGrid = streams.length > 0 && (
    <div className={`grid gap-4 ${big ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-2 lg:grid-cols-4"}`} data-testid={big ? "streams-big" : "streams-small"}>
      {streams.map((s) => <StreamMonitor key={s.id} stream={s} large={big} audioCtx={audioOn ? audioCtx.current : null} onRemove={() => remove(s.id)} />)}
    </div>
  );
  const sceneGrid = shown.length > 0 && (
    <div className={`grid gap-4 ${big ? "grid-cols-2 lg:grid-cols-4" : "grid-cols-1 lg:grid-cols-2 xl:grid-cols-3"}`} data-testid="scene-previews-grid">
      {shown.map((s) => <ScenePreview key={s.id} scene={s} sourceValues={sourceValues} flowsData={flowsData} />)}
    </div>
  );

  return (
    <div className="clara-card p-5" data-testid="timeline-monitor">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">Previews and streams</h2>
        {streams.some((s) => s.kind !== "vimeo") && !audioOn && <SecondaryButton data-testid="enable-audio-btn" onClick={enableAudio}>Turn on sound meters</SecondaryButton>}
        <PageTabs size="sm" value={view} onChange={setView} tabs={[{ id: "grid", label: "Scenes first", testId: "view-grid" }, { id: "streams", label: "Streams first", testId: "view-streams" }]} />
      </div>
      <div className="space-y-4">
        {big ? <>{streamGrid}{sceneGrid}</> : <>{sceneGrid}{streamGrid}</>}
        <form onSubmit={add} className="flex flex-wrap items-center gap-2" data-testid="add-stream-form">
          <Input data-testid="stream-name-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Stream name" className="w-40" />
          <Input data-testid="stream-url-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="HLS (.m3u8) or Vimeo link" className="flex-1 min-w-[220px]" />
          <SecondaryButton type="submit" data-testid="add-stream-btn">Add stream</SecondaryButton>
        </form>
      </div>
    </div>
  );
}
