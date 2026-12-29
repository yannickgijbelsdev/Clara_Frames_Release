import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ChevronRight, Database, Inbox, MonitorPlay, Pause } from "lucide-react";
import api from "@/lib/api";
import { flowWindows, nextOnMs } from "@/lib/flow";
import { fmtClock, fmtCountdown } from "@/lib/schedule";
import AppLayout from "@/components/AppLayout";
import SceneCanvas from "@/components/SceneCanvas";
import LoadingSkeleton from "@/components/shell/LoadingSkeleton";
import { SkyAmbience, SkyIcon } from "@/components/shell/SkyScene";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { useAuth } from "@/context/AuthContext";
import { useWorkspace } from "@/context/WorkspaceContext";

const rise = (i = 0) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay: 0.04 * i, ease: [0.2, 0.8, 0.2, 1] },
});

const plural = (n, word) => `${word}${n === 1 ? "" : "s"}`;

function Card({ title, action, onAction, children, i = 0, testId }) {
  return (
    <motion.section {...rise(i)} className="rounded-[28px] bg-white clara-soft p-6" data-testid={testId}>
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-[15px] font-semibold text-zinc-900">{title}</h2>
        <button type="button" onClick={onAction} className="inline-flex items-center gap-1 text-[13px] font-medium text-zinc-500 hover:text-zinc-900">
          {action} <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      {children}
    </motion.section>
  );
}

const rowClass = "w-full flex items-center gap-3 py-2.5 border-b border-zinc-100 last:border-0 text-left hover:opacity-80";

function NextUp({ flows, values, now, onOpen, onAll }) {
  const next = flows.filter((f) => !f.paused)
    .map((f) => ({ flow: f, at: nextOnMs(f, now, flowWindows(f, values)) })).filter((x) => x.at !== null).sort((a, b) => a.at - b.at).slice(0, 5);
  return (
    <Card title="Next up" action="Timeline" onAction={onAll} i={5} testId="dashboard-nextup">
      {next.length === 0 ? <p className="text-sm text-zinc-500">No flows on the clock.</p> : next.map(({ flow, at }) => (
        <button key={flow.id} type="button" onClick={() => onOpen(flow)} className={rowClass}>
          <span className="w-12 shrink-0 text-sm font-semibold text-zinc-900 tabular-nums">{fmtClock(at)}</span>
          <span className="min-w-0 flex-1 text-sm text-zinc-900 truncate">{flow.name}</span>
          <span className="shrink-0 h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center bg-brand-50 text-brand-600 tabular-nums">{fmtCountdown(at - now)}</span>
        </button>
      ))}
    </Card>
  );
}

export default function Dashboard() {
  const nav = useNavigate();
  const { user } = useAuth();
  const { current, currentWs, currentCustomer } = useWorkspace();
  const [data, setData] = useState(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!current) return undefined;
    let alive = true;
    setData(null);
    const list = (path) => api.get(`${path}?workspace_id=${current}`).then(({ data: d }) => d).catch(() => []);
    Promise.all([list("/scenes"), list("/sources"), list("/flows"), list("/submissions"), list("/sources/values")])
      .then(([scenes, sources, flows, messages, values]) => { if (alive) setData({ scenes, sources, flows, messages, values }); });
    return () => { alive = false; };
  }, [current]);

  const date = new Date(now);
  const hour = date.getHours();
  const greeting = hour < 5 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = user?.name?.split(" ")[0] || "";

  const facts = useMemo(() => {
    if (!data) return [];
    const unread = data.messages.filter((m) => !m.read).length;
    const paused = data.flows.filter((f) => f.paused).length;
    return [
      unread > 0 && { id: "messages", icon: Inbox, tint: "bg-sky-50 text-sky-600", value: unread, label: `unread ${plural(unread, "message")}`, to: "/messages" },
      paused > 0 && { id: "paused", icon: Pause, tint: "bg-amber-50 text-amber-700", value: paused, label: `paused ${plural(paused, "flow")}`, to: "/timeline" },
      { id: "scenes", icon: MonitorPlay, tint: "bg-brand-50 text-brand-600", value: data.scenes.length, label: plural(data.scenes.length, "scene"), to: "/scenes" },
      { id: "sources", icon: Database, tint: "bg-emerald-50 text-emerald-600", value: data.sources.length, label: `API ${plural(data.sources.length, "source")}`, to: "/sources" },
    ].filter(Boolean);
  }, [data]);

  return (
    <AppLayout>
      <div className="max-w-[1080px] mx-auto pt-4 flex flex-col gap-8" data-testid="dashboard-home">
        <motion.header {...rise(0)} className="relative flex flex-wrap items-end gap-5 px-1">
          <SkyAmbience now={date} className="-inset-x-6 -top-6 -bottom-2" />
          <div className="relative min-w-0">
            <p className="text-[13px] font-medium text-zinc-500">{[currentCustomer?.name, currentWs?.name].filter(Boolean).join(", ")}</p>
            <h1 className="mt-1 text-[34px] sm:text-[40px] leading-tight font-bold tracking-tight text-zinc-900"><SkyIcon now={date} />{greeting}{firstName ? `, ${firstName}` : ""}</h1>
            <p className="mt-1 text-[15px] text-zinc-500">{date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })} · {fmtClock(now)}</p>
          </div>
          <div className="relative sm:ml-auto flex items-center gap-2">
            <SecondaryButton onClick={() => nav("/timeline")} className="h-11">Timeline</SecondaryButton>
            <PrimaryButton data-testid="dash-new-scene" onClick={() => nav("/scenes?new=1")} className="h-11">New scene</PrimaryButton>
          </div>
        </motion.header>

        {!data ? <LoadingSkeleton variant="cards" rows={3} /> : (
          <>
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              {facts.map((f, i) => (
                <motion.button key={f.id} {...rise(i + 1)} type="button" onClick={() => nav(f.to)} data-testid={`dash-${f.id}`}
                  className="flex items-center gap-3.5 p-4 rounded-[22px] bg-white clara-soft clara-hover text-left">
                  <span className={`w-11 h-11 shrink-0 rounded-2xl hidden sm:flex items-center justify-center ${f.tint}`}><f.icon className="w-5 h-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[22px] leading-none font-bold text-zinc-900 tabular-nums">{f.value}</span>
                    <span className="block mt-1 text-[12.5px] text-zinc-500 truncate">{f.label}</span>
                  </span>
                </motion.button>
              ))}
            </div>

            <div className="grid gap-4 grid-cols-1 lg:grid-cols-2 items-start">
              <Card title="Scenes" action={data.scenes.length > 5 ? `All ${data.scenes.length}` : "Scenes"} onAction={() => nav("/scenes")} i={5} testId="dashboard-scenes">
                {data.scenes.length === 0 ? <p className="text-sm text-zinc-500">No scenes in this project yet.</p> : data.scenes.slice(0, 5).map((s) => (
                  <button key={s.id} type="button" onClick={() => nav(`/scenes/${s.id}`)} className={rowClass} data-testid={`dash-scene-${s.id}`}>
                    <span className="w-[72px] shrink-0 rounded-lg overflow-hidden bg-zinc-900 pointer-events-none"><SceneCanvas scene={s} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-zinc-900 truncate">{s.name}</span>
                      <span className="block text-xs text-zinc-500">{(s.elements || []).length} {plural((s.elements || []).length, "element")} · {s.width}×{s.height}</span>
                    </span>
                  </button>
                ))}
              </Card>
              <NextUp flows={data.flows} values={data.values} now={now} onOpen={(f) => nav(`/flows/${f.id}`)} onAll={() => nav("/timeline")} />
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
