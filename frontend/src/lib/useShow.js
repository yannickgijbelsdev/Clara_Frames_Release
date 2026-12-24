import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";

const EMPTY = { scenes: [], overlays: [], designs: [], walls: [], flows: [], sources: [], fonts: [], studio: { studios: [], old: [] }, values: {} };
const LISTS = { scenes: "/scenes", overlays: "/pancartes", designs: "/now-playing", walls: "/screens", flows: "/flows", sources: "/sources", fonts: "/fonts" };

/** Everything a block can use in this environment, kept fresh. */
export function useShowLibrary(workspace) {
  const [lib, setLib] = useState(EMPTY);
  useEffect(() => {
    if (!workspace) return undefined;
    let alive = true;
    const get = (key, url) => api.get(url).then(({ data }) => { if (alive) setLib((l) => ({ ...l, [key]: data })); }).catch(() => {});
    const lists = () => Object.entries(LISTS).forEach(([key, url]) => get(key, `${url}?workspace_id=${workspace}`));
    const news = () => { get("studio", "/studio/inputs"); get("values", `/sources/values?workspace_id=${workspace}`); };
    lists(); news();
    const t = setInterval(news, 5000);
    window.addEventListener("focus", lists); // something may have been made in another tab
    return () => { alive = false; clearInterval(t); window.removeEventListener("focus", lists); };
  }, [workspace]);
  return lib;
}

/** Follows the run of a show: every second while it runs, otherwise now and then. */
export function useShowRun(id) {
  const [state, setState] = useState({ run: null, last: null, on: false, skew: 0 });
  const [soon, setSoon] = useState(0);
  const running = !!state.run;
  useEffect(() => {
    let alive = true, timer;
    const look = async () => {
      try {
        const sent = Date.now();
        const { data } = await api.get(`/shows/${id}/run`, { timeout: 8000 });
        // The countdown follows the clock of the server, not that of this computer.
        if (alive) setState({ run: data.run, last: data.last, on: data.on, skew: data.now - (sent + Date.now()) / 2 });
      } catch (e) { /* the next look tries again */ }
      if (alive) timer = setTimeout(look, running || Date.now() - soon < 3000 ? 500 : 2500);
    };
    look();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, running, soon]);
  const refresh = useCallback(() => setSoon(Date.now()), []);
  return { ...state, refresh };
}

/** Start, try, stop, next and "starts by itself" of a show. */
export function useShowControls(done) {
  const call = async (show, action, body = {}, said) => {
    try { await api.post(`/shows/${show.id}/${action}`, body); if (said) toast.success(said); done?.(); return true; }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); return false; }
  };
  return {
    start: (s) => call(s, "start", {}, `${s.name} starts`),
    rehearse: (s) => call(s, "start", { rehearsal: true }),
    stop: (s) => call(s, "stop", {}, `${s.name} stopped, and what it put on screen goes away`),
    next: (s, path) => call(s, "next", { path }),
    turn: (s, on) => call(s, "on", { on }, on ? `${s.name} now starts by itself` : `${s.name} only starts by hand now`),
  };
}
