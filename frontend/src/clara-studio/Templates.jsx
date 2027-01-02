import { useEffect, useState } from "react";
import { Lock, Pencil, Trash2 } from "lucide-react";
import { act, now, say, useAnswer, useStudio } from "./connection";
import { Btn, Choice, Dialog, Field, Switch, clock, dayTime, kindName, length } from "./parts";
import { long, shift, text as dateText } from "./dates";

const many = (n) => `${n} item${n === 1 ? "" : "s"}`;
/** For a field with a day and a time, in the time of this computer. */
export const toField = (t) => { const d = new Date(t * 1000); return `${dateText(d)}T${clock(t)}`; };
export const fromField = (value) => { const t = new Date(value).getTime() / 1000; return Number.isFinite(t) ? t : null; };
/** The first day on which a playlist that begins at this second of the day can still start. */
export const firstDay = (seconds, at = now()) => { const d = new Date(at * 1000); const today = dateText(d); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() < seconds ? today : shift(today, 1); };
const about = (p) => [many(p.count), length(p.seconds), p.first && `from ${dayTime(p.first[1])}`].filter(Boolean).join(", ");

function Save({ have, onBack, onClose }) {
  const { items } = useStudio();
  const waits = items.filter((i) => !i.dog && !["emergency", "news"].includes(i.kind));
  const [name, setName] = useState("");
  const [from, setFrom] = useState(waits.length ? "now" : "played");
  const [times, setTimes] = useState(null); // {first, last} as fields
  const [busy, setBusy] = useState(false);
  const first = times && fromField(times.first);
  const last = times && fromField(times.last);
  const [found] = useAnswer("played_playlist", first && last ? (last > first ? { first, last } : null) : {}, [from, first, last]);
  useEffect(() => { if (found?.first && !times) setTimes({ first: toField(Math.floor(found.first)), last: toField(Math.ceil(found.last)) }); }, [found, times]);
  const played = from === "played";
  const rows = (played && found?.items) || [];
  const save = async (e) => {
    e.preventDefault();
    const old = have.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    if (old && !window.confirm(`Replace the template ${old.name}?`)) return;
    setBusy(true);
    const done = await act("save_playlist", { name, replace: !!old, ...(played ? { first, last } : {}) });
    setBusy(false);
    if (done) { say(`${name.trim()} is saved with ${many(done.count)}`); onBack(); }
  };
  return (
    <Dialog title="Save as template" wide={played} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Name"><input value={name} maxLength={80} required autoFocus onChange={(e) => setName(e.target.value)} /></Field>
        <h2>What to save</h2>
        <Choice value={from} onChange={setFrom} options={[["now", "The playlist now"], ["played", "What was played"]]} />
        {!played && <p className="dim note2">{waits.length ? `${many(waits.length)}, with the links, start times, mixes and commercials. What was played already is not in the playlist any more.` : "The playlist is empty."} News is left out, it comes by itself.</p>}
        {played && <>
          {times && <div className="grid2"><Field label="From"><input type="datetime-local" step="1" value={times.first} onChange={(e) => setTimes({ ...times, first: e.target.value })} /></Field>
            <Field label="Until"><input type="datetime-local" step="1" value={times.last} onChange={(e) => setTimes({ ...times, last: e.target.value })} /></Field></div>}
          <div className="rows pls" data-testid="played">{rows.map((i, n) => (
            <div key={`${i.at} ${n}`} className={`R pl ${i.there ? "" : "skip"}`}><span className="n dim">{clock(i.at)}</span><span className="el"><b className="el blk">{i.title}</b><span className="dim el blk small">{i.there ? i.artist || kindName[i.kind] : "No longer in the database"}</span></span>
              <span className="dim">{i.hard || i.ends ? <span className="hs"><Lock size={14} />{i.ends ? "Countdown" : "Hard start"}</span> : !i.linked ? "Stops after this" : ""}</span><span className="n ra">{length(i.seconds)}</span></div>))}
            {found && !rows.length && <p className="hint">Nothing was played between these times.</p>}</div>
          {rows.length > 0 && <p className="dim note2">{many(rows.length)}. Look at the start times and the links after you load it.</p>}</>}
        <div className="row g10 end"><Btn onClick={onBack}>Back</Btn><Btn primary type="submit" disabled={busy || !name.trim() || !(played ? rows.length : waits.length)}>Save</Btn></div>
      </form>
    </Dialog>
  );
}

function Load({ playlist, onBack, onClose }) {
  const { items } = useStudio();
  const waiting = items.filter((i) => i.state === "waiting").length;
  const [day, setDay] = useState(playlist.first ? firstDay(playlist.first[1]) : "");
  const [times, setTimes] = useState(!!playlist.timed);
  const [ads, setAds] = useState(true);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = async (e) => {
    e.preventDefault();
    setBusy(true);
    const done = await act("use_playlist", { id: playlist.id, ...(times ? { day } : {}), times, ads, replace: replace && waiting > 0 });
    setBusy(false);
    if (!done) return;
    say(`${playlist.name} is in the playlist${done.gone.length ? `, without ${done.gone.length === 1 ? done.gone[0] : `${done.gone.length} files that are gone`}` : ""}`);
    onClose();
  };
  return (
    <Dialog title={playlist.name} sub={about(playlist)} onClose={onClose}>
      <form onSubmit={load}>
        {playlist.timed > 0 && <div className="row sw-h ed-sw"><span>Start at the same times again</span><span className="r" /><Switch label="Start at the same times again" on={times} onChange={setTimes} /></div>}
        {times && <Field label="On"><input type="date" value={day} required onChange={(e) => setDay(e.target.value)} /></Field>}
        {times && day && <p className="dim note2">The first start time is {long(shift(day, playlist.first[0]))} at {dayTime(playlist.first[1])}.</p>}
        {playlist.ads > 0 && <><div className="row sw-h ed-sw"><span>With its commercials</span><span className="r" /><Switch label="With its commercials" on={ads} onChange={setAds} /></div>
          <p className="dim note2">What is planned for that day at Commercials comes by itself too.</p></>}
        {waiting > 0 && <><h2>{many(waiting)} already wait{waiting === 1 ? "s" : ""} in the playlist</h2><Choice value={replace} onChange={setReplace} options={[[false, "Keep"], [true, "Replace"]]} /></>}
        {playlist.gone.length > 0 && <p className="note">No longer in the database: {playlist.gone.join(", ")}</p>}
        <div className="row g10 end"><Btn onClick={onBack}>Back</Btn><Btn primary type="submit" disabled={busy || (times && !day)}>Load</Btn></div>
      </form>
    </Dialog>
  );
}

function Rename({ playlist, onBack, onClose }) {
  const [name, setName] = useState(playlist.name);
  const save = async (e) => { e.preventDefault(); if ((await act("rename_playlist", { id: playlist.id, name })) !== undefined) onBack(); };
  return (
    <Dialog title="Rename" onClose={onClose}><form onSubmit={save}><Field label="Name"><input value={name} maxLength={80} required autoFocus onChange={(e) => setName(e.target.value)} /></Field>
      <div className="row g10 end"><Btn onClick={onBack}>Back</Btn><Btn primary type="submit">Save</Btn></div></form></Dialog>
  );
}

/** Whole playlists with a name, to use again on another day. The template of a show in the scheduler is something else. */
export default function Templates({ onClose }) {
  const { library } = useStudio();
  const [form, setForm] = useState(null); // {what, playlist}
  const [found] = useAnswer("playlists", {}, [library.version, form]);
  const back = () => setForm(null);
  if (form?.what === "save") return <Save have={found || []} onBack={back} onClose={onClose} />;
  if (form?.what === "load") return <Load playlist={form.playlist} onBack={back} onClose={onClose} />;
  if (form) return <Rename playlist={form.playlist} onBack={back} onClose={onClose} />;
  const remove = (p) => window.confirm(`Remove the template ${p.name}? This cannot be undone. The music stays in the database.`) && act("remove_playlist", { id: p.id });
  return (
    <Dialog title="Playlist templates" sub="Keep a whole playlist and use it again on another day" onClose={onClose}>
      <div className="rows eds">
        {found?.map((p) => (
          <div key={p.id} className="R ed tpl"><div className="el"><b className="el blk">{p.name}</b><span className="dim el blk">{about(p)}</span></div>
            <Btn onClick={() => setForm({ what: "load", playlist: p })}>Load</Btn>
            <Btn round aria-label={`Rename ${p.name}`} title="Rename" onClick={() => setForm({ what: "rename", playlist: p })}><Pencil size={16} /></Btn>
            <Btn round aria-label={`Remove ${p.name}`} title="Remove" onClick={() => remove(p)}><Trash2 size={16} /></Btn></div>))}
        {found && !found.length && <p className="hint">No templates yet. Save the playlist of now, or what was played on an evening.</p>}
      </div>
      <div className="row g10 end"><Btn primary disabled={!found} onClick={() => setForm({ what: "save" })}>Save as template</Btn></div>
    </Dialog>
  );
}
