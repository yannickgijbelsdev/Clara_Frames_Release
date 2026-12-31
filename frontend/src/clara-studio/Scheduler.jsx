import { useState } from "react";
import { ChevronLeft, ChevronRight, GripVertical, ListPlus, Mic, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { act, connection, now, say, useAnswer, useStudio } from "./connection";
import { Badge, Btn, Choice, Dialog, Field, Head, Picker, clock, dayTime, kindName, kindsOf, length } from "./parts";
import AddDialog from "./AddDialog";
import { RecordDialog } from "./Recorder";
import { PushDialog } from "./ShowBar";
import { nextTime } from "./StartDialog";
import { DAYS, long, parse, shift, text, weekday } from "./dates";

const HOUR = 36;

function ShowDialog({ show, day, onClose, onDone }) {
  const [form, setForm] = useState(show ? { title: show.title, start: dayTime(show.from), end: dayTime(show.to), every: !show.date, days: show.days || [weekday(day)] } : { title: "", start: "20:00", end: "22:00", every: false, days: [weekday(day)] });
  const [date, setDate] = useState(show?.date || day);
  const save = async (e) => {
    e.preventDefault();
    const done = await act("save_show", { id: show?.show, title: form.title, start: form.start, end: form.end, ...(form.every ? { days: form.days } : { date }) });
    if (done) { onDone(); onClose(); }
  };
  const remove = async () => { if (window.confirm(`Remove ${show.title}?`) && (await act("remove_show", { id: show.show })) !== undefined) { onDone(true); onClose(); } };
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  return (
    <Dialog title={show ? show.title : "New show"} onClose={onClose}><form onSubmit={save}>
      <Field label="Name"><input autoFocus value={form.title} maxLength={100} onChange={set("title")} /></Field>
      <div className="grid2"><Field label="From"><input className="n" value={form.start} maxLength={5} onChange={set("start")} /></Field><Field label="To"><input className="n" value={form.end} maxLength={5} onChange={set("end")} /></Field></div>
      <h2>When</h2><Choice value={form.every} options={[[false, "One day"], [true, "Every week"]]} onChange={(every) => setForm({ ...form, every })} />
      {form.every ? <div className="days">{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={form.days.includes(i)} className={form.days.includes(i) ? "on" : ""} onClick={() => setForm({ ...form, days: form.days.includes(i) ? form.days.filter((x) => x !== i) : [...form.days, i] })}>{d}</button>)}</div>
        : <Field label="Day"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
      <div className="row g10 end">{show && <Btn onClick={remove}><Trash2 size={16} />Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit">Save</Btn></div>
    </form></Dialog>
  );
}

/** What a show is filled with, or what the watchdog plays: an endless circle of kinds of music. */
export function TemplateDialog({ title, watchdog, onClose }) {
  const state = useStudio();
  const { templates } = state;
  const kinds = kindsOf(state).filter(([k]) => k !== "filler" && k !== "emergency");
  const [slots, setSlots] = useState((watchdog ? state.watchdog.template.length && state.watchdog.template : templates[title]) || templates[""]);
  const [drag, setDrag] = useState(null);
  const set = (n, change) => setSlots(slots.map((s, i) => (i === n ? { ...s, ...change } : s)));
  const save = async (value) => { if ((await (watchdog ? act("set_watchdog", { plays: "template", template: value }) : act("save_template", { title, slots: value }))) !== undefined) onClose(); };
  const drop = (n) => { const l = [...slots]; const [x] = l.splice(drag, 1); l.splice(n, 0, x); setSlots(l); setDrag(null); };
  return (
    <Dialog title="Template" sub={watchdog ? "For the watchdog" : title ? `For ${title}` : "For every show without its own template"} onClose={onClose}>
      <p className="dim note2">{watchdog ? "This order is repeated until there is something to play again." : "This order is repeated until the show is full."}</p>
      <div className="slots">{slots.map((s, n) => (
        <div key={n} className="slot" onDragOver={(e) => e.preventDefault()} onDrop={() => drag !== null && drop(n)}>
          <span className="grip" draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", ""); setDrag(n); }}><GripVertical size={16} /></span>
          <Picker label={`Kind ${n + 1}`} value={s.kind} options={kinds} onChange={(kind) => set(n, { kind, category: "" })} /><Category slot={s} onChange={(category) => set(n, { category })} />
          <Btn round aria-label="Remove" disabled={slots.length < 2} onClick={() => setSlots(slots.filter((_, i) => i !== n))}><Trash2 size={16} /></Btn></div>))}</div>
      <Btn onClick={() => setSlots([...slots, { kind: "song", category: "" }])}><Plus size={16} />Add</Btn>
      <div className="row g10 end">{title && templates[title] && <Btn onClick={() => save(null)}>Same as other shows</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary onClick={() => save(slots)}>Save</Btn></div>
    </Dialog>
  );
}
function Category({ slot, onChange }) {
  const [found] = useAnswer("search", { kind: slot.kind, limit: 1 }, [slot.kind]);
  const names = [...new Set([...(found?.categories || []).map((c) => c.name), ...(slot.category ? [slot.category] : [])])];
  return <Picker label="Category" value={slot.category} options={[["", "Every category"], ...names.map((c) => [c, c])]} onChange={onChange} />;
}

function RulesDialog({ onClose, onTemplate }) {
  const { rules } = useStudio();
  const [form, setForm] = useState(rules);
  const save = async (e) => { e.preventDefault(); if ((await act("set_rules", form)) !== undefined) onClose(); };
  return (
    <Dialog title="Rules" onClose={onClose}><form onSubmit={save}>
      <Field label="Minutes before the same artist plays again"><input type="number" min="0" max="1440" value={form.artist_minutes} onChange={(e) => setForm({ ...form, artist_minutes: e.target.value })} /></Field>
      <Field label="Hours before the same song plays again"><input type="number" min="0" max="168" step="0.5" value={form.song_hours} onChange={(e) => setForm({ ...form, song_hours: e.target.value })} /></Field>
      <p className="dim note2">With few songs in the database, the song that was played longest ago is taken.</p>
      <div className="row g10 end"><Btn onClick={onTemplate}>Template</Btn><span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit">Save</Btn></div>
    </form></Dialog>
  );
}

function Show({ block, onBack }) {
  const { library, sync } = useStudio();
  const [show, again] = useAnswer("hour", { key: block.key }, [block.key, library.version]); // also what comes from another computer
  const [dialog, setDialog] = useState(null);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [time, setTime] = useState(null); // {n, text}
  const [record, setRecord] = useState(null); // {n}: a voice track before this item
  const watch = !!sync?.watch;
  const mic = !connection.away; // that is on the computer where the page is
  if (!show) return <div className="page" />;
  const items = show.items;
  const load = async () => { if (await act("load_hour", { key: block.key })) { say(`${show.title} is in the playlist`); again(); } };
  const save = async (list) => { if ((await act("save_hour", { key: block.key, items: list.map(({ media, linked, hard }) => ({ media, linked, hard })) })) !== undefined) again(); };
  const drop = (n) => { if (drag === null) return; const l = [...items]; const [x] = l.splice(drag, 1); l.splice(n > drag ? n - 1 : n, 0, x); setDrag(null); setOver(null); save(l); };
  const fill = async () => { if (items.length && !window.confirm("Replace everything in this show?")) return; if (await act("fill", { key: block.key })) again(); };
  const end = items.length ? items[items.length - 1].end : show.start;
  const short = Math.round(show.end - end);
  const pin = async (e) => {
    e.preventDefault();
    const at = time.text.trim() ? nextTime(time.text, show.start - 1) : null;
    if (time.text.trim() && (!at || at >= show.end)) { say("Write a time in this show, like 19:57:00", true); return; }
    await save(items.map((i, n) => (n === time.n ? { ...i, hard: at } : i)));
    setTime(null);
  };
  return (
    <div className="page">
      <Head title={show.title} sub={`${long(show.key.split("/")[0])}, ${dayTime(show.from)} to ${dayTime(show.to)}. ${!items.length ? "Empty" : Math.abs(short) < 30 ? "Full" : short > 0 ? `${length(short)} left to fill` : `${length(-short)} too long, the next show starts on time`}`}>
        <Btn onClick={onBack}><ChevronLeft size={17} />Week</Btn>{mic && <Btn disabled={show.fed} onClick={() => setRecord({ n: items.length })}><Mic size={17} />{items.length ? "Record at the end" : "Record"}</Btn>}{!watch && <>{show.own && <Btn onClick={() => setDialog("show")}>Times</Btn>}<Btn onClick={() => setDialog("template")}>Template</Btn><Btn disabled={show.fed} onClick={fill}>Fill</Btn>
        <Btn primary={!show.live} disabled={show.fed} onClick={() => setDialog("add")}><Plus size={17} />Add</Btn>
        {show.live && <Btn primary disabled={!items.length} title={items.length ? undefined : "Fill this show first"} onClick={() => { again(); setDialog("push"); }}><ListPlus size={17} />Send to playlist</Btn>}
        {!show.live && !show.fed && items.length > 0 && show.start > now() && show.start < now() + 86400 && <Btn title="It goes there by itself 10 minutes before it starts" onClick={load}><ListPlus size={17} />Send to playlist</Btn>}</>}</Head>
      {show.fed && <p className="hint">This show is already in the playlist. Change it on the page On air.</p>}
      <div className="rows scroll">
        {!items.length && !show.fed && <p className="hint">Nothing in this show yet. Fill it with the template, or add music yourself.</p>}
        {items.map((i, n) => (
          <div key={`${n}-${i.media}`} className="R hr" data-over={over === n || undefined} draggable={!show.fed && !watch} onDragStart={(e) => { e.dataTransfer.setData("text/plain", i.title); setDrag(n); }} onDragEnd={() => { setDrag(null); setOver(null); }}
            onDragOver={(e) => { e.preventDefault(); if (over !== n) setOver(n); }} onDrop={() => drop(n)}>
            <button type="button" className={`n tm ${i.hard ? "strong" : "dim"}`} disabled={show.fed || watch} title="Hard start" onClick={() => setTime({ n, text: i.hard ? clock(i.hard) : "" })}>{clock(i.at)}</button>
            <Badge item={{ ...i, letter: "ABCD"[n % 4], state: "waiting" }} onLink={n < items.length - 1 && !show.fed && !watch ? (linked) => save(items.map((x, k) => (k === n ? { ...x, linked } : x))) : null} />
            <b className="el">{i.title}</b><span className="el dim">{i.artist || kindName[i.kind]}</span><span className={i.hard ? "" : "dim"}>{i.hard ? "Hard start" : n === 0 ? "Starts on time" : i.linked ? "" : "Stops after this"}</span>
            <span className="n ra">{length(i.seconds)}</span>{mic ? <button type="button" className="more" disabled={show.fed} aria-label={`Record before ${i.title}`} title="Record a voice track before this" onClick={() => setRecord({ n })}><Mic size={16} /></button> : <span />}
            {!watch && <button type="button" className="more" disabled={show.fed} aria-label={`Remove ${i.title}`} onClick={() => save(items.filter((_, k) => k !== n))}><Trash2 size={16} /></button>}
          </div>))}
        {items.length > 0 && drag !== null && <div className="tail" onDragOver={(e) => e.preventDefault()} onDrop={() => drop(items.length)} />}
      </div>
      {record && <RecordDialog sub={!items.length ? show.title : record.n >= items.length ? `After ${items[items.length - 1].title}` : record.n ? `Between ${items[record.n - 1].title} and ${items[record.n].title}` : `Before ${items[0].title}`} onClose={() => setRecord(null)}
        put={async (media) => { await connection.send("record_in_hour", { key: block.key, media, ...(record.n < items.length ? { before: items[record.n].n, next: items[record.n].media } : {}) }); again(); }} />}
      {dialog === "push" && <PushDialog show={show} onClose={() => setDialog(null)} onDone={again} />}
      {dialog === "add" && <AddDialog title={`Add to ${show.title}`} onClose={() => setDialog(null)} onAdd={(media) => save([...items, ...media.map((m) => ({ media: m, linked: true }))])} />}
      {dialog === "template" && <TemplateDialog title={show.title} onClose={() => setDialog(null)} />}
      {dialog === "show" && <ShowDialog show={{ ...block, ...show, days: block.days, date: block.date }} day={show.key.split("/")[0]} onClose={() => setDialog(null)} onDone={onBack} />}
      {time && <Dialog title={items[time.n].title} sub="Hard start" onClose={() => setTime(null)}><form onSubmit={pin}><input className="big n" autoFocus aria-label="Starts at" placeholder="19:57:00" maxLength={8} value={time.text} onChange={(e) => setTime({ ...time, text: e.target.value })} />
        <p className="note dim">Leave it empty to start after the one before.</p><div className="row g10 end"><Btn onClick={() => setTime(null)}>Cancel</Btn><Btn primary type="submit">Save</Btn></div></form></Dialog>}
    </div>
  );
}

export default function Scheduler() {
  const { library, sync } = useStudio();
  const today = text(new Date(now() * 1000));
  const [first, setFirst] = useState(today);
  const [open, setOpen] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [week, again] = useAnswer("week", { first }, [first, open, library.version]);
  const d0 = new Date(now() * 1000), second = d0.getHours() * 3600 + d0.getMinutes() * 60 + d0.getSeconds();
  if (open) return <Show block={open} onBack={() => setOpen(null)} />;
  const fill = async () => { setBusy(true); const done = await act("fill", { first }); setBusy(false); if (done) { say(done.filled ? `${done.filled} shows filled` : "Every show already has music"); again(); } };
  return (
    <div className="page">
      <Head title={`${long(first)} to ${long(shift(first, 6))}`} sub={week?.error}>
        <Btn round aria-label="A week earlier" onClick={() => setFirst(shift(first, -7))}><ChevronLeft size={18} /></Btn>{first !== today && <Btn onClick={() => setFirst(today)}>Today</Btn>}<Btn round aria-label="A week later" onClick={() => setFirst(shift(first, 7))}><ChevronRight size={18} /></Btn>
        {!sync?.watch && <><Btn onClick={() => setDialog("rules")}><SlidersHorizontal size={16} />Rules</Btn><Btn onClick={() => setDialog("show")}><Plus size={17} />New show</Btn><Btn primary disabled={busy} onClick={fill}>{busy ? "Filling" : "Fill the week"}</Btn></>}</Head>
      <div className="wk scroll">
        <span className="day" />{week?.days.map((d) => <span key={d.date} className={`day ${d.date === today ? "strong" : ""}`}>{DAYS[weekday(d.date)]} {parse(d.date).getDate()}</span>)}
        <div className="col" style={{ height: HOUR * 24 }}>{[0, 3, 6, 9, 12, 15, 18, 21].map((h) => <span key={h} className="n dim hour" style={{ top: h * HOUR }}>{dayTime(h * 3600)}</span>)}</div>
        {week?.days.map((d) => <div key={d.date} className="col">{d.shows.map((s) => (
          <button type="button" key={s.key} className={`sh ${s.count ? "full" : ""} ${d.date === today && s.from <= second && second < s.to ? "live" : ""}`} title={`${s.title}, ${dayTime(s.from)} to ${dayTime(s.to)}${s.count ? `, ${s.count} items` : ", empty"}`} style={{ top: (s.from / 3600) * HOUR + 2, height: Math.max(14, ((s.to - s.from) / 3600) * HOUR - 4) }} onClick={() => setOpen(s)}><span className="el">{s.title}</span></button>))}</div>)}
      </div>
      {dialog === "rules" && <RulesDialog onClose={() => setDialog(null)} onTemplate={() => setDialog("template")} />}
      {dialog === "template" && <TemplateDialog title="" onClose={() => setDialog(null)} />}
      {dialog === "show" && <ShowDialog day={first} onClose={() => setDialog(null)} onDone={again} />}
    </div>
  );
}
