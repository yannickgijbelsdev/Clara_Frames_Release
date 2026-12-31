import { useRef, useState } from "react";
import { AudioLines, ChevronLeft, ChevronRight, Clock3, Film, GripVertical, Lock, Plus, RotateCcw, Trash2 } from "lucide-react";
import { act, connection, now, useAnswer, useStudio } from "./connection";
import { Btn, Choice, Dialog, Field, Head, Picker, Tabs, clock, length } from "./parts";
import AddDialog from "./AddDialog";
import { AssetOfSound } from "./Assets";
import { DAYS, long, parse, shift, text, weekday } from "./dates";

const EVERY = [0, 1, 2, 3, 4, 5, 6];
const two = (n) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, h) => [h, `${two(h)}:00`]);
const daysText = (days) => (days.length === 7 ? "Every day" : days.join() === "0,1,2,3,4" ? "Weekdays" : days.join() === "5,6" ? "Weekend" : days.map((d) => DAYS[d]).join(", "));
const short = (day) => `${parse(day).getDate()} ${long(day).split(" ")[1].slice(0, 3)}`;
const PART = { in: "Pub in", between: "In between", out: "Pub out" };

export const Days = ({ value, onChange }) => <div className="days">{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={value.includes(i)} className={value.includes(i) ? "on" : ""} onClick={() => onChange(value.includes(i) ? value.filter((x) => x !== i) : [...value, i].sort())}>{d}</button>)}</div>;

function Sounds({ onClose }) {
  const { ads, library } = useStudio();
  const [found] = useAnswer("search", { kind: "jingle", limit: 500 }, [library.version]);
  const options = [["", "None"], ...(found?.rows || []).map((m) => [m.id, `${m.title}, ${length(m.cue_out - m.cue_in)}`])];
  return (
    <Dialog title="Sounds and video" sub="For every block of commercials" onClose={onClose}>
      {[["in", "Pub in"], ["between", "Between two commercials"], ["out", "Pub out"]].map(([name, label]) => (
        <div key={name} className="with-play"><Field label={label}><Picker label={label} value={ads.sounds[name]} options={options} onChange={(media) => act("save_ad_sounds", { [name]: media })} /></Field>
          <Btn round aria-label={`Listen to ${label}`} disabled={!ads.sounds[name]} onClick={() => act("preview", { media: ads.sounds[name] })}><AudioLines size={17} /></Btn></div>))}
      <p className="dim note2">These are the jingles of the database.</p>
      <AssetOfSound block asset={ads.video} loop={ads.video?.loop} under={ads.video?.under} onChange={({ asset = ads.video, clip_loop: loop, under = !!ads.video?.under }) => act("save_ad_video", { asset: asset?.id || "", under, loop: loop === undefined ? ads.video?.loop ?? true : !!loop })} />
      <div className="row g10 end"><span className="r" /><Btn primary onClick={onClose}>Done</Btn></div>
    </Dialog>
  );
}

export function TimeDialog({ time, onClose, kind = "ad" }) {
  const [form, setForm] = useState(time ? { at: `${two(time.first)}:${two(time.minute)}`, last: time.last, days: time.days, exact: time.exact, every: time.last > time.first } : { at: kind === "news" ? "07:00" : "07:58", last: 18, days: EVERY, exact: true, every: true });
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(form.at.trim());
  const save = async (e) => { e.preventDefault(); const done = await act(`save_${kind}_time`, { id: time?.id, first: Number(m[1]), minute: Number(m[2]), last: form.every ? Number(form.last) : null, days: form.days, ...(kind === "ad" ? { exact: form.exact } : {}) }); if (done) onClose(); };
  const remove = async () => { if (window.confirm("Remove this time?") && (await act(`remove_${kind}_time`, { id: time.id })) !== undefined) onClose(); };
  return (
    <Dialog title={kind === "news" ? "Time of the news" : time ? "Block of commercials" : "New block"} onClose={onClose}><form onSubmit={save}>
      <Choice value={form.every} options={[[false, "One time"], [true, "Every hour"]]} onChange={(every) => setForm({ ...form, every })} />
      <div className="grid2"><Field label={form.every ? "First" : "At"}><input className="n" autoFocus maxLength={5} value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} /></Field>
        {form.every && <Field label="Last"><Picker value={form.last} options={HOURS.filter(([h]) => !m || h >= Number(m[1])).map(([h]) => [h, `${two(h)}:${m ? m[2] : "00"}`])} onChange={(last) => setForm({ ...form, last: Number(last) })} /></Field>}</div>
      <Days value={form.days} onChange={(days) => setForm({ ...form, days })} />
      {kind === "ad" && <><h2>Start</h2><Choice value={form.exact} options={[[true, "Exactly at this time"], [false, "Between two songs"]]} onChange={(exact) => setForm({ ...form, exact })} />
      <p className="dim note">{form.exact ? "The song before it fades out in time." : "As near to this time as possible, no song is cut off."}</p></>}
      <div className="row g10 end">{time && <Btn onClick={remove}><Trash2 size={16} />Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={!m || !form.days.length}>Save</Btn></div>
    </form></Dialog>
  );
}

function SpotDialog({ spot, onClose }) {
  const today = text(new Date(now() * 1000));
  const [form, setForm] = useState({ first: today, last: shift(today, 29), days: EVERY, hours: [0, 23], per_day: 0, ...spot });
  const save = async (e) => { e.preventDefault(); const { id, media, first, last, days, hours, per_day } = form; if (await act("save_ad_spot", { id, media, first, last, days, hours, per_day: Number(per_day) })) onClose(); };
  const remove = async () => { if (window.confirm(`Take ${spot.title} out of the planning? The file stays in the database.`) && (await act("remove_ad_spot", { id: spot.id })) !== undefined) onClose(); };
  return (
    <Dialog title={spot.title} sub={[spot.artist, length(spot.seconds)].filter(Boolean).join(", ")} onClose={onClose}><form onSubmit={save}>
      <div className="grid2"><Field label="First day"><input type="date" value={form.first} onChange={(e) => setForm({ ...form, first: e.target.value })} /></Field><Field label="Last day"><input type="date" value={form.last} onChange={(e) => setForm({ ...form, last: e.target.value })} /></Field></div>
      <Days value={form.days} onChange={(days) => setForm({ ...form, days })} />
      <div className="grid2"><Field label="From"><Picker value={form.hours[0]} options={HOURS} onChange={(h) => setForm({ ...form, hours: [Number(h), Math.max(Number(h), form.hours[1])] })} /></Field>
        <Field label="Until"><Picker value={form.hours[1]} options={HOURS.filter(([h]) => h >= form.hours[0]).map(([h]) => [h, `${two(h)}:59`])} onChange={(h) => setForm({ ...form, hours: [form.hours[0], Number(h)] })} /></Field></div>
      <Field label="How often"><Picker value={form.per_day} options={[[0, "In every block"], ...Array.from({ length: 24 }, (_, n) => [n + 1, `${n + 1} ${n ? "times" : "time"} a day`])]} onChange={(per_day) => setForm({ ...form, per_day })} /></Field>
      <div className="row g10 end">{spot.id && <Btn onClick={remove}><Trash2 size={16} />Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={!form.days.length}>Save</Btn></div>
    </form></Dialog>
  );
}

function Blocks({ onVideo }) {
  const { ads, items, library } = useStudio();
  const today = text(new Date(now() * 1000));
  const [day, setDay] = useState(today);
  const [blocks, again] = useAnswer("ads", { day }, [day, JSON.stringify(ads), library.version, items.filter((i) => i.ad).map((i) => i.id + i.state).join()]);
  const shown = useRef(null);
  const [key, setKey] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [drag, setDrag] = useState(null);
  const list = blocks || [];
  const chosen = list.find((b) => b.key === key) || list.find((b) => !b.over) || list[0];
  const spots = chosen?.items.filter((i) => i.part === "spot") || [];
  const locked = chosen?.over || items.some((i) => i.ad === chosen?.key && i.state !== "waiting");
  const save = async (media) => { if ((await act("save_ad_block", { key: chosen.key, spots: media })) !== undefined) again(); };
  const drop = (n) => { if (drag === null) return; const l = spots.map((s) => s.media); const [x] = l.splice(drag, 1); l.splice(n, 0, x); setDrag(null); save(l); };
  let count = -1;
  return (
    <div className="duo ads">
      <section className="pane" aria-label="Blocks"><div className="H"><h1>{DAYS[weekday(day)]} {long(day)}</h1><span className="r" /><Btn round aria-label="A day earlier" onClick={() => { setDay(shift(day, -1)); setKey(null); }}><ChevronLeft size={18} /></Btn>{day !== today && <Btn onClick={() => setDay(today)}>Today</Btn>}<Btn round aria-label="A day later" onClick={() => { setDay(shift(day, 1)); setKey(null); }}><ChevronRight size={18} /></Btn></div>
        <div className="rows">{blocks && !list.length && <p className="hint">No blocks on this day. Press New block to choose when commercials are on air.</p>}
          {list.map((b) => { const n = b.items.filter((i) => i.part === "spot"); return (
            <button type="button" key={b.key} className={`R bk ${b === chosen ? "now" : ""} ${b.over ? "past" : ""}`} ref={b === chosen ? (el) => { if (el && shown.current !== day) { shown.current = day; el.scrollIntoView({ block: "center" }); } } : null} onClick={() => setKey(b.key)}><span className="n strong">{clock(b.start).slice(0, 5)}</span><span className={`el ${n.length ? "" : "dim"}`}>{n.length ? n.map((i) => i.title).join(", ") : "Empty"}</span><span className="dim">{b.exact ? <Lock size={14} aria-label="Exactly at this time" /> : null}</span><span className="n ra">{n.length ? length(b.seconds) : ""}</span></button>); })}</div>
      </section>
      <section className="pane" aria-label="Block">{chosen && <>
        <div className="H"><h1 className="n">{clock(chosen.start).slice(0, 5)}</h1><span className="dim el">{chosen.items.length ? length(chosen.seconds) : "Empty"}</span><span className="r" />
          {chosen.own && !locked && <Btn round aria-label="Follow the planning again" title="Follow the planning again" onClick={() => save(null)}><RotateCcw size={17} /></Btn>}
          <Btn round aria-label="Time of this block" title="Time of this block" onClick={() => setDialog("time")}><Clock3 size={17} /></Btn><Btn disabled={locked} onClick={() => setDialog("add")}><Plus size={17} />Add</Btn></div>
        <div className="rows adb">{!chosen.items.length && <p className="hint">No commercial is planned at this time.</p>}
          {ads.video && chosen.items.length > 0 && <button type="button" className="R ab snd" onClick={onVideo}><Film size={15} className="faint" /><span className="dim el">Over the whole block</span><span className="dim el">{ads.video.name}</span><span /><span /></button>}
          {chosen.items.map((i, k) => { const spot = i.part === "spot"; if (spot) count += 1; const n = count; return (
            <div key={`${k}-${i.media}`} className={`R ab ${spot ? "" : "snd"}`} draggable={spot && !locked} onDragStart={(e) => { e.dataTransfer.setData("text/plain", i.title); setDrag(n); }} onDragOver={(e) => spot && e.preventDefault()} onDrop={() => spot && drop(n)}>
              {spot ? <GripVertical size={16} className="faint" /> : <AudioLines size={15} className="faint" />}<span className="el">{spot ? <b>{i.title}</b> : <span className="dim">{PART[i.part]}</span>}</span><span className="dim el">{spot ? i.artist : i.title}</span><span className="n ra dim">{length(i.seconds)}</span>
              {spot ? <button type="button" className="more" disabled={locked} aria-label={`Take ${i.title} out of this block`} onClick={() => save(spots.filter((_, x) => x !== n).map((s) => s.media))}><Trash2 size={16} /></button> : <span />}</div>); })}
          {locked && <p className="hint">This block was already on air.</p>}</div></>}
      </section>
      {dialog === "add" && <AddDialog first="commercial" title={`Add at ${clock(chosen.start).slice(0, 5)}`} onClose={() => setDialog(null)} onAdd={(media) => save([...spots.map((s) => s.media), ...media])} />}
      {dialog === "time" && <TimeDialog time={ads.times.find((t) => t.id === chosen.rule)} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Spots({ onEdit }) {
  const { ads, library } = useStudio();
  const [spots] = useAnswer("ad_spots", {}, [JSON.stringify(ads.spots), library.version]);
  const today = text(new Date(now() * 1000));
  return (
    <div className="rows scroll">{spots && !spots.length && <p className="hint">No commercials are planned. Import them on the page Database under Commercials, then press Plan a commercial.</p>}
      {spots?.map((s) => (
        <button type="button" key={s.id} className={`R sp ${s.last < today ? "past" : ""}`} onClick={() => onEdit(s)}><b className="el">{s.title}</b><span className="dim el">{s.artist}</span><span className="n">{short(s.first)} to {short(s.last)}</span><span className="dim el">{daysText(s.days)}{s.hours[0] || s.hours[1] < 23 ? `, ${two(s.hours[0])} to ${two(s.hours[1] + 1)} h` : ""}</span>
          <span className="dim">{s.per_day ? `${s.per_day}× a day` : "Every block"}</span><span className="n dim">{s.last < today ? "Over" : `Played ${s.played}×`}</span><span className="n ra">{length(s.seconds)}</span></button>))}
    </div>
  );
}

export default function Commercials() {
  const [tab, setTab] = useState("blocks");
  const [dialog, setDialog] = useState(null);
  const [spot, setSpot] = useState(null);
  const choose = async (media) => { setDialog(null); const { rows } = await connection.send("search", { kind: "commercial", limit: 500 }); const m = rows.find((r) => r.id === media); if (m) setSpot({ media, title: m.title, artist: m.artist, seconds: m.cue_out - m.cue_in }); };
  return (
    <div className="page">
      <Head title="Commercials"><Tabs value={tab} onChange={setTab} options={[["blocks", "Blocks"], ["spots", "Planning"]]} /><Btn onClick={() => setDialog("sounds")}><AudioLines size={17} />Sounds and video</Btn>
        {tab === "blocks" ? <Btn primary onClick={() => setDialog("time")}><Plus size={17} />New block</Btn> : <Btn primary onClick={() => setDialog("spot")}><Plus size={17} />Plan a commercial</Btn>}</Head>
      {tab === "blocks" ? <Blocks onVideo={() => setDialog("sounds")} /> : <Spots onEdit={setSpot} />}
      {dialog === "sounds" && <Sounds onClose={() => setDialog(null)} />}
      {dialog === "time" && <TimeDialog onClose={() => setDialog(null)} />}
      {dialog === "spot" && <AddDialog only="commercial" title="Plan a commercial" onClose={() => setDialog(null)} onPick={choose} />}
      {spot && <SpotDialog key={spot.id || spot.media} spot={spot} onClose={() => setSpot(null)} />}
    </div>
  );
}
