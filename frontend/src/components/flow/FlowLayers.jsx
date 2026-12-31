import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import api from "@/lib/api";
import LayerPick from "@/components/flow/LayerPick";

/** Keeps the layer of a flow in one scene. The scene as it is now, somebody can have changed it since the page was opened. */
async function saveLayer(sceneId, flowId, over) {
  const { data: s } = await api.get(`/scenes/${sceneId}`);
  await api.put(`/scenes/${sceneId}`, { name: s.name, width: s.width, height: s.height, background: s.background, elements: s.elements,
    flows: (s.flows || []).map((pl) => (pl.flow_id === flowId ? { ...pl, over } : pl)) });
}

function SceneLayer({ scene, flowId, named, onSaved }) {
  const stored = (scene.flows || []).find((pl) => pl.flow_id === flowId)?.over;
  const [mine, setMine] = useState(undefined); // undefined: as it is stored
  const waiting = useRef(null);
  // A click on an arrow is often followed by another, and an open scene draws itself again after each change.
  const flush = useRef(null);
  flush.current = async () => {
    if (!waiting.current) return;
    const { timer, over } = waiting.current;
    clearTimeout(timer);
    waiting.current = null;
    try { await saveLayer(scene.id, flowId, over); await onSaved?.(); } catch (e) { toast.error("Could not save the layer"); }
    if (!waiting.current) setMine(undefined);
  };
  useEffect(() => () => { flush.current(); }, []);
  const change = (over) => {
    setMine(over);
    clearTimeout(waiting.current?.timer);
    waiting.current = { over, timer: setTimeout(() => flush.current(), 800) };
  };
  return (
    <div className="space-y-1.5">
      {named && <p className="truncate text-xs text-zinc-500">{scene.name}</p>}
      <LayerPick scene={scene} over={mine === undefined ? stored : mine} onChange={change} />
    </div>
  );
}

/** In front of or behind the elements, for every scene that has this flow. */
export default function FlowLayers({ flowId, scenes, onSaved }) {
  const placed = scenes.filter((s) => (s.flows || []).some((pl) => pl.flow_id === flowId));
  if (!placed.length) return <p className="text-xs text-zinc-500">Add this flow to a scene first.</p>;
  return <div className="space-y-3">{placed.map((s) => <SceneLayer key={s.id} scene={s} flowId={flowId} named={placed.length > 1} onSaved={onSaved} />)}</div>;
}
