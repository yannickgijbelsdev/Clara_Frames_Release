import { useEffect, useRef, useState, useMemo } from "react";
import { motion } from "framer-motion";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { EmptyState } from "@/components/shell/Overview";
import { SecondaryButton } from "@/components/PrimaryButton";
import { useWorkspace } from "@/context/WorkspaceContext";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FieldValue, renderValue } from "@/components/MessageValue";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Trash2, Check, Mail, Radio, X, ScrollText, Pencil, Save, MessageCircle, RotateCcw } from "lucide-react";

export default function Messages() {
  const { current } = useWorkspace();
  const [forms, setForms] = useState([]);
  const [subs, setSubs] = useState([]);
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState({});
  const [live, setLive] = useState(null);
  const [editing, setEditing] = useState(null); // submission id
  const [draft, setDraft] = useState({});

  const changes = useRef(0); // goes up with every change here, so an older list can't undo it

  const loadLive = () => {
    if (!current) return;
    api.get(`/sources/live?workspace_id=${current}`)
      .then(({ data }) => { const l = data?.live; setLive(l && (l.title || l.text) ? l : null); })
      .catch(() => {});
  };
  const load = () => {
    if (!current) return;
    api.get(`/forms?workspace_id=${current}`).then(({ data }) => setForms(data)).catch(() => {});
    api.get(`/submissions?workspace_id=${current}`).then(({ data }) => setSubs(data)).catch(() => {});
    loadLive();
  };
  useEffect(() => { load(); }, [current]);
  // New messages come in by themselves, so they can be approved during a show.
  useEffect(() => {
    if (!current) return undefined;
    let alive = true;
    const t = setInterval(() => {
      const asked = changes.current;
      api.get(`/submissions?workspace_id=${current}`)
        .then(({ data }) => { if (alive && asked === changes.current) setSubs(data); }).catch(() => {});
    }, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [current]);

  const sendLive = async (song) => {
    try {
      const { data } = await api.post(`/sources/live`, {
        workspace_id: current, title: song.title || "", artist: song.artist || "",
        artwork: song.artwork || "", preview: song.preview || "",
      });
      setLive(data.live);
      toast.success("Set live in the overlay");
    } catch (e) { toast.error("Failed to set live"); }
  };
  const clearLive = async () => {
    try { await api.delete(`/sources/live?workspace_id=${current}`); setLive(null); toast.success("Live cleared"); }
    catch (e) { toast.error("Failed to clear"); }
  };

  const formsById = useMemo(() => Object.fromEntries(forms.map((f) => [f.id, f])), [forms]);
  const visibleSubs = filter === "all" ? subs : subs.filter((s) => s.form_id === filter);

  const markRead = async (s) => {
    if (s.read) return;
    changes.current += 1;
    setSubs((arr) => arr.map((x) => x.id === s.id ? { ...x, read: true } : x));
    try { await api.post(`/submissions/${s.id}/read`); window.dispatchEvent(new Event("submissions-changed")); } catch (e) {}
  };
  const toggle = (s) => {
    setExpanded((e) => ({ ...e, [s.id]: !e[s.id] }));
    if (!expanded[s.id]) markRead(s);
  };
  const remove = async (s) => {
    changes.current += 1;
    setSubs((arr) => arr.filter((x) => x.id !== s.id));
    try { await api.delete(`/submissions/${s.id}`); window.dispatchEvent(new Event("submissions-changed")); toast.success("Message deleted"); } catch (e) { toast.error("Delete failed"); }
  };

  const toggleTicker = async (s) => {
    const on = !s.ticker;
    changes.current += 1;
    setSubs((arr) => arr.map((x) => x.id === s.id ? { ...x, ticker: on } : x));
    try { await api.post(`/submissions/${s.id}/ticker`, { on }); toast.success(on ? "Live in ticker" : "Removed from ticker"); }
    catch (e) { toast.error("Failed"); setSubs((arr) => arr.map((x) => x.id === s.id ? { ...x, ticker: !on } : x)); }
  };

  // Approve a message for the bubbles, show it again, or take it off.
  const setBubble = async (s, on) => {
    changes.current += 1;
    try {
      const { data } = await api.post(`/submissions/${s.id}/bubble`, { on });
      setSubs((arr) => arr.map((x) => x.id === s.id ? { ...x, bubble_at: data.bubble_at } : x));
      toast.success(on ? "Approved for the bubbles" : "Taken off the bubbles");
    } catch (e) { toast.error("Failed"); }
    changes.current += 1;
  };

  const startEdit = (s) => { setEditing(s.id); setDraft({ ...(s.data || {}) }); setExpanded((e) => ({ ...e, [s.id]: true })); };
  const cancelEdit = () => { setEditing(null); setDraft({}); };
  const saveEdit = async (s) => {
    changes.current += 1;
    try {
      const { data } = await api.put(`/submissions/${s.id}`, { data: draft });
      setSubs((arr) => arr.map((x) => x.id === s.id ? { ...x, data: data.data } : x));
      toast.success("Message updated");
      setEditing(null); setDraft({});
    } catch (e) { toast.error("Save failed"); }
  };
  const setDraftVal = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  const unreadTotal = subs.filter((s) => !s.read).length;

  return (
    <AppLayout title="Messages" subtitle={`${subs.length} message(s)${unreadTotal ? ` · ${unreadTotal} unread` : ""}`}
      actions={
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger className="rounded-full w-52" data-testid="messages-form-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All forms</SelectItem>
            {forms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
          </SelectContent>
        </Select>}>

      {live && (
        <div data-testid="live-now-banner" className="bg-zinc-900 text-white rounded-3xl p-4 mb-4 flex items-center gap-4">
          <span className="h-10 w-10 rounded-2xl bg-brand-600/20 text-brand-300 flex items-center justify-center shrink-0">
            <Radio className="h-5 w-5" />
          </span>
          {live.artwork && <img src={live.artwork} alt="" className="h-12 w-12 rounded-lg object-cover shrink-0" />}
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium text-brand-300">Nu live in de overlay</div>
            <div className="text-sm font-semibold truncate">{live.text || [live.artist, live.title].filter(Boolean).join(" - ") || "—"}</div>
          </div>
          <button data-testid="live-clear-btn" onClick={clearLive}
            className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 transition-colors">
            <X className="h-3.5 w-3.5" />Wis
          </button>
        </div>
      )}

      {visibleSubs.length === 0 ? (
        <EmptyState testId="messages-empty" title="No messages yet" hint="Answers submitted through your forms will show up here." />
      ) : (
        <div className="space-y-3">
          {visibleSubs.map((s, i) => {
            const form = formsById[s.form_id];
            const fields = form?.fields || [];
            const listFields = fields.filter((f) => f.showInList !== false);
            const detailFields = fields.filter((f) => f.showInList === false);
            const knownKeys = new Set(fields.map((f) => f.key));
            const extraKeys = Object.keys(s.data || {}).filter((k) => !knownKeys.has(k));
            const isOpen = !!expanded[s.id];
            const isEditing = editing === s.id;
            const hasDetails = detailFields.length > 0 || extraKeys.length > 0;
            return (
              <motion.div key={s.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}
                data-testid={`message-card-${s.id}`}
                className={`clara-card p-5 border ${s.read ? "border-transparent" : "border-brand-200 ring-1 ring-brand-100"}`}>
                <div className="flex items-start gap-3">
                  <span className={`h-10 w-10 rounded-2xl flex items-center justify-center shrink-0 ${s.read ? "bg-zinc-100 text-zinc-400" : "bg-brand-50 text-brand-600"}`}>
                    {s.read ? <Mail className="h-5 w-5" /> : <span className="relative"><Mail className="h-5 w-5" /><span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-brand-500" /></span>}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500">{form?.name || "Unknown form"}</span>
                      <span className="text-xs text-zinc-400">{new Date(s.created_at).toLocaleString()}</span>
                      {!s.read && <span className="text-[11px] font-medium text-brand-600">New</span>}
                    </div>
                    {isEditing ? (
                      <div className="mt-3 space-y-2.5" data-testid={`message-edit-${s.id}`}>
                        {[...fields, ...extraKeys.map((k) => ({ key: k, label: k }))].map((f) => {
                          const val = draft[f.key];
                          if (f.type === "song_pick") return <div key={f.key} className="text-xs text-zinc-400">{f.label}: songs cannot be edited here.</div>;
                          if (f.type === "checkbox") return (
                            <label key={f.key} className="flex items-center gap-2 text-sm text-zinc-700">
                              <input type="checkbox" checked={val === true || val === "true" || val === "on"} onChange={(e) => setDraftVal(f.key, e.target.checked)} className="h-4 w-4 accent-brand-600" data-testid={`edit-field-${f.key}`} />{f.label}
                            </label>
                          );
                          return (
                            <div key={f.key} className="space-y-1">
                              <div className="text-[12px] font-medium text-zinc-500">{f.label}</div>
                              <Input value={val == null ? "" : (typeof val === "object" ? JSON.stringify(val) : String(val))}
                                onChange={(e) => setDraftVal(f.key, e.target.value)} className="text-sm" data-testid={`edit-field-${f.key}`} />
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                    <>
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                      {listFields.length === 0 ? (
                        <div className="text-sm text-zinc-400">No preview fields configured — open details.</div>
                      ) : listFields.map((f) => (
                        <div key={f.key} className="min-w-0">
                          <div className="text-[12px] font-medium text-zinc-500">{f.label}</div>
                          <FieldValue field={f} value={s.data?.[f.key]} onLive={f.type === "song_pick" ? sendLive : undefined} />
                        </div>
                      ))}
                    </div>

                    {isOpen && hasDetails && (
                      <div data-testid={`message-details-${s.id}`} className="mt-4 pt-4 border-t border-zinc-100 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                        {detailFields.map((f) => (
                          <div key={f.key} className="min-w-0">
                            <div className="text-[12px] font-medium text-zinc-500">{f.label}</div>
                            <FieldValue field={f} value={s.data?.[f.key]} onLive={f.type === "song_pick" ? sendLive : undefined} />
                          </div>
                        ))}
                        {extraKeys.map((k) => (
                          <div key={k} className="min-w-0">
                            <div className="text-[12px] font-medium text-zinc-500">{k}</div>
                            <div className="text-sm text-zinc-800 break-words">{renderValue(null, s.data?.[k])}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    </>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {isEditing ? (
                        <>
                          <button data-testid={`message-save-${s.id}`} onClick={() => saveEdit(s)} className="text-xs font-semibold inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-brand-500 text-white hover:bg-brand-600 transition-colors"><Save className="h-3.5 w-3.5" />Save</button>
                          <button data-testid={`message-cancel-${s.id}`} onClick={cancelEdit} className="text-xs font-medium text-zinc-500 hover:text-zinc-800 inline-flex items-center gap-1"><X className="h-3.5 w-3.5" />Cancel</button>
                        </>
                      ) : (
                        <>
                          {hasDetails && (
                            <SecondaryButton data-testid={`message-more-${s.id}`} onClick={() => toggle(s)} icon={isOpen ? ChevronUp : ChevronDown} className="text-xs py-1.5">
                              {isOpen ? "Hide details" : "More details"}
                            </SecondaryButton>
                          )}
                          <button data-testid={`message-edit-btn-${s.id}`} onClick={() => startEdit(s)} className="text-xs font-medium text-zinc-500 hover:text-brand-600 inline-flex items-center gap-1"><Pencil className="h-3.5 w-3.5" />Edit</button>
                          {!s.read && (
                            <button data-testid={`message-markread-${s.id}`} onClick={() => markRead(s)} className="text-xs font-medium text-zinc-500 hover:text-brand-600 inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" />Mark read</button>
                          )}
                          <button data-testid={`message-ticker-${s.id}`} onClick={() => toggleTicker(s)}
                            className={`text-xs font-semibold inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full transition-colors ${s.ticker ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}>
                            <ScrollText className="h-3.5 w-3.5" />{s.ticker ? "Live in ticker" : "Live"}
                          </button>
                          <button data-testid={`message-bubble-${s.id}`} onClick={() => setBubble(s, !s.bubble_at)} aria-pressed={!!s.bubble_at}
                            title={s.bubble_at ? "Take it off the message bubbles" : "Show it in the message bubbles"}
                            className={`text-xs font-semibold inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full transition-colors ${s.bubble_at ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}>
                            <MessageCircle className="h-3.5 w-3.5" />{s.bubble_at ? "Bubble on" : "Bubble"}
                          </button>
                          {s.bubble_at && (
                            <button data-testid={`message-bubble-again-${s.id}`} onClick={() => setBubble(s, true)} className="text-xs font-medium text-zinc-500 hover:text-brand-600 inline-flex items-center gap-1"><RotateCcw className="h-3.5 w-3.5" />Show again</button>
                          )}
                        </>
                      )}
                      <button data-testid={`message-delete-${s.id}`} onClick={() => remove(s)} className="ml-auto h-8 w-8 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"><Trash2 className="h-4 w-4" /></button>
                    </div>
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
