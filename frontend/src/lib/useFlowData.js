import { useCallback, useEffect, useMemo, useState } from "react";
import api from "@/lib/api";

/** Everything around flows in one environment: flows, scenes, overlays, sources and their live values. */
export function useFlowData(workspaceId) {
  const [lists, setLists] = useState({ flows: [], scenes: [], pancartes: [], sources: [] });
  const [loaded, setLoaded] = useState(false);
  const [sourceValues, setSourceValues] = useState({});

  const reload = useCallback(async () => {
    if (!workspaceId) return;
    const get = (path) => api.get(`${path}?workspace_id=${workspaceId}`).then(({ data }) => data).catch(() => []);
    const [flows, scenes, pancartes, sources] = await Promise.all(["/flows", "/scenes", "/pancartes", "/sources"].map(get));
    setLists({ flows, scenes, pancartes, sources });
    setLoaded(true);
  }, [workspaceId]);

  useEffect(() => { setLoaded(false); reload(); }, [reload]);
  useEffect(() => {
    if (!workspaceId) return undefined;
    const pull = () => api.get(`/sources/values?workspace_id=${workspaceId}`).then(({ data }) => setSourceValues(data)).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => clearInterval(t);
  }, [workspaceId]);

  const patchFlow = useCallback((id, patch) => setLists((l) => ({ ...l, flows: l.flows.map((f) => (f.id === id ? { ...f, ...patch } : f)) })), []);
  const maps = useMemo(() => {
    const by = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
    return { panById: by(lists.pancartes), ctx: { flows: by(lists.flows), sources: by(lists.sources) } };
  }, [lists]);

  return { ...lists, ...maps, sourceValues, loaded, reload, patchFlow };
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
