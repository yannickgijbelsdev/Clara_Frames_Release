import { useEffect, useMemo, useRef, useState } from "react";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import LiveCamera from "@/components/LiveCamera";
import { FieldValue } from "@/components/MessageValue";
import { EmptyState, Pill } from "@/components/shell/Overview";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useWorkspace } from "@/context/WorkspaceContext";

const LOOK_MS = 4000;
const time = (iso) => {
  const d = new Date(iso);
  const clock = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? clock : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${clock}`;
};

/** For on air: the live camera and the messages, to read only. */
export default function Presenter() {
  const { current } = useWorkspace();
  const [forms, setForms] = useState([]);
  const [messages, setMessages] = useState(null);
  const [filter, setFilter] = useState("all");
  const [fresh, setFresh] = useState(new Set()); // came in while this page was open
  const known = useRef(null);

  useEffect(() => {
    if (!current) return undefined;
    let alive = true, timer;
    known.current = null;
    setMessages(null); setFresh(new Set()); setFilter("all");
    const look = async () => {
      try {
        const [{ data: f }, { data: m }] = await Promise.all([
          api.get(`/forms?workspace_id=${current}`), api.get(`/submissions?workspace_id=${current}&limit=100`)]);
        if (!alive) return;
        const before = known.current;
        if (before) {
          const added = m.filter((x) => !before.has(x.id)).map((x) => x.id);
          if (added.length) setFresh((s) => new Set([...s, ...added]));
        }
        known.current = new Set([...(before || []), ...m.map((x) => x.id)]);
        setForms(f); setMessages(m);
      } catch (e) { /* the next look tries again */ }
      if (alive) timer = setTimeout(look, LOOK_MS);
    };
    look();
    return () => { alive = false; clearTimeout(timer); };
  }, [current]);

  const byId = useMemo(() => Object.fromEntries(forms.map((f) => [f.id, f])), [forms]);
  const shown = (messages || []).filter((m) => filter === "all" || m.form_id === filter);
  const seen = (id) => setFresh((s) => { const n = new Set(s); n.delete(id); return n; });

  return (
    <AppLayout>
      <div className="mx-auto max-w-[860px]" data-testid="presenter-page">
        <h1 className="sr-only">Presenter</h1>
        <LiveCamera className="mb-6 [@media(min-height:640px)]:sticky top-0 z-10" />
        <div className="mb-3 flex items-center gap-3">
          <h2 className="mr-auto text-[17px] font-semibold text-zinc-900">Messages</h2>
          {fresh.size > 0 && <button type="button" onClick={() => setFresh(new Set())} className="text-[13px] font-medium text-zinc-500 hover:text-zinc-900">Mark {fresh.size} as seen</button>}
          {forms.length > 1 && (
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-44 rounded-full" aria-label="Form"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All forms</SelectItem>
                {forms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
        {messages && shown.length === 0 && <EmptyState title="No messages yet" hint="New messages show up here by themselves." />}
        <div className="space-y-3">
          {shown.map((m) => {
            const form = byId[m.form_id];
            const fields = form?.fields || [];
            const extra = Object.keys(m.data || {}).filter((k) => !fields.some((f) => f.key === k)).map((k) => ({ key: k, label: k }));
            const filled = [...fields, ...extra].filter((f) => { const v = m.data?.[f.key]; return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length); });
            const isNew = fresh.has(m.id);
            return (
              <article key={m.id} data-testid={`presenter-message-${m.id}`} onClick={() => isNew && seen(m.id)}
                className={`clara-card p-5 ${isNew ? "ring-2 ring-brand-500" : ""}`}>
                <div className="mb-3 flex items-center gap-2 text-[13px] text-zinc-500">
                  <span className="truncate">{form?.name || "Message"}</span><span className="tabular-nums">{time(m.created_at)}</span>
                  {isNew && <Pill tone="brand" className="ml-auto">New</Pill>}
                </div>
                <dl className="space-y-3">
                  {filled.map((f) => (
                    <div key={f.key}>
                      <dt className="text-[12px] font-medium text-zinc-500">{f.label || f.key}</dt>
                      <dd><FieldValue field={f} value={m.data[f.key]} className="text-[18px] leading-relaxed" /></dd>
                    </div>
                  ))}
                </dl>
              </article>
            );
          })}
        </div>
      </div>
    </AppLayout>
  );
}
