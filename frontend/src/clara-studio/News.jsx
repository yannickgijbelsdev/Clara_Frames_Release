import { useEffect, useState } from "react";
import { AudioLines, LoaderCircle, Plus, RefreshCw, Server, TriangleAlert, X } from "lucide-react";
import { act, useAnswer, useNow, useStudio } from "./connection";
import { Btn, Choice, Dialog, Field, Head, Picker, clock, left, length } from "./parts";
import { TimeDialog } from "./Commercials";
import { DAYS } from "./dates";

const two = (n) => String(n).padStart(2, "0");
const daysText = (days) => (days.length === 7 ? "Every day" : days.join() === "0,1,2,3,4" ? "Weekdays" : days.join() === "5,6" ? "Weekend" : days.map((d) => DAYS[d]).join(", "));

function SourceDialog({ source, onClose }) {
  const [form, setForm] = useState({ ...source, kind: source.kind || "sftp", port: String(source.port), password: "" });
  const [busy, setBusy] = useState(false);
  const { web } = useStudio();
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const { kind, host, port, user, password, folder, files } = form;
    const done = (await act("save_news_source", { kind, host, port: Number(port) || 22, user, password, folder, files })) !== undefined;
    if (done) { act("refresh_news"); onClose(); }
    setBusy(false);
  };
  return (
    <Dialog title="Where the news comes from" onClose={onClose}><form onSubmit={save} autoComplete="off">
      {!web && <Choice value={form.kind} options={[["sftp", "SFTP server"], ["folder", "Folder on this computer"]]} onChange={(kind) => setForm({ ...form, kind })} />}
      {form.kind === "sftp" && <div className="grid2"><Field label="Server"><input value={form.host} placeholder="sftp.example.com" spellCheck={false} onChange={set("host")} /></Field><Field label="Port"><input className="n" inputMode="numeric" value={form.port} onChange={set("port")} /></Field>
        <Field label="User"><input value={form.user} autoComplete="off" onChange={set("user")} /></Field><Field label="Password"><input type="password" autoComplete="new-password" value={form.password} placeholder={source.has_password ? "Not changed" : ""} onChange={set("password")} /></Field></div>}
      <div className="grid2"><Field label="Folder"><input value={form.folder} placeholder={form.kind === "sftp" ? "/news" : "D:\\News"} spellCheck={false} onChange={set("folder")} /></Field><Field label="File name"><input value={form.files} placeholder="*" spellCheck={false} onChange={set("files")} /></Field></div>
      <p className="dim note2">With * every sound file counts, and the newest one is used. The date and hour of the bulletin can be in the name: {"news_{yyyy}{mm}{dd}_{hh}.mp3"}.</p>
      <div className="row g10 end"><span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={busy}>Save</Btn></div>
    </form></Dialog>
  );
}

function Range({ label, value, min, max, step, text, onDone }) {
  const [now, setNow] = useState(value);
  useEffect(() => setNow(value), [value]);
  const send = () => now !== value && onDone(now);
  return <span className="sl long"><input type="range" aria-label={label} min={min} max={max} step={step} value={now} style={{ "--v": `${((now - min) / (max - min)) * 100}%` }} onChange={(e) => setNow(Number(e.target.value))} onPointerUp={send} onKeyUp={send} /><span className="n">{text(now)}</span></span>;
}

export default function News() {
  const { news, library, items } = useStudio();
  const time = useNow(1000);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [jingles] = useAnswer("search", { kind: "jingle", limit: 500 }, [library.version]);
  const [fillers] = useAnswer("search", { kind: "filler", limit: 500 }, [library.version]);
  const files = [...(jingles?.rows || []), ...(fillers?.rows || [])];
  const name = (id) => files.find((m) => m.id === id)?.title || "";
  const options = (none, rows = files) => [["", none], ...rows.map((m) => [m.id, `${m.title}, ${length(m.cue_out - m.cue_in)}`])];
  const { source, status, sounds, parts, times } = news;
  const get = async () => { setBusy(true); await act("refresh_news"); setBusy(false); };
  const save = async (args) => { if ((await act("save_news", args)) !== undefined && source.kind) get(); };
  const beds = (part, list) => save({ parts: parts.map((p) => (p.id === part.id ? { ...p, beds: list.filter(Boolean) } : p)) });
  const there = status.media && items.some((i) => i.media === status.media);
  return (
    <div className="page">
      <Head title="News"><Btn onClick={() => setDialog("source")}><Server size={17} />Server</Btn><Btn primary disabled={busy || !source.kind} onClick={get}>{busy ? <LoaderCircle size={17} className="spin" /> : <RefreshCw size={17} />}Get it now</Btn></Head>
      <div className="duo news">
        <section className="pane" aria-label="Next bulletin"><div className="H"><h1 className="n">{status.start ? clock(status.start).slice(0, 5) : "Bulletin"}</h1><span className="dim el">{[status.seconds ? length(status.seconds) : "", there && status.start ? `in the playlist, starts in ${left(status.start - time)}` : ""].filter(Boolean).join(", ")}</span><span className="r" />
          <Btn round aria-label="Listen to the bulletin" title="Listen to the bulletin" disabled={!status.media} onClick={() => act("preview", { media: status.media })}><AudioLines size={17} /></Btn></div>
          <div className="rows">
            {!source.kind && <p className="hint">Fill in the server that has the news. Clara Studio then gets the newest recording, finds the items by the silence between them and puts your music under it.</p>}
            {status.error && <p className="hint row g10"><TriangleAlert size={18} />{status.error}</p>}
            {status.error.includes("differently") && <div className="hint"><Btn onClick={() => window.confirm("Only do this when the owner of the server says that it changed. Trust it?") && act("trust_news_server").then(get)}>Trust this server again</Btn></div>}
            {status.items.map((i, n) => (<div key={`${n}-${i.file}`}>{n > 0 && sounds.between && <div className="R nw snd"><span /><span className="dim">{name(sounds.between)}</span></div>}
              <div className="R nw"><b className="n dim">{n + 1}</b><b className="el">{i.part}</b><span className="dim el">{i.problem || (i.bed ? name(i.bed) : "No music")}</span><span className="n ra">{length(i.seconds)}</span></div></div>))}
          </div>
          {status.items.length > 0 && <p className="dim foot2 el">{status.items[0].file}{status.checked ? `, checked at ${clock(status.checked).slice(0, 5)}` : ""}</p>}
        </section>
        <section className="pane scroll nset" aria-label="Settings of the news">
          <h2>On air</h2><div className="chips">{times.map((t) => <button type="button" key={t.id} className="btn" onClick={() => setDialog(t)}><span className="n">{two(t.first)}:{two(t.minute)}{t.last > t.first ? ` to ${two(t.last)}:${two(t.minute)}, every hour` : ""}</span><span className="dim">{daysText(t.days)}</span></button>)}<Btn onClick={() => setDialog("time")}><Plus size={17} />Time</Btn></div>
          <h2>Music</h2>
          {parts.map((p) => <Field key={p.id} label={`Under ${p.name.toLowerCase()}`}><span className="beds">{(p.beds.length ? p.beds : [""]).map((b, n) => <span key={n} className="row g10"><Picker label={`Music ${n + 1} under ${p.name}`} value={b} options={options("None")} onChange={(m) => beds(p, p.beds.length ? p.beds.map((x, k) => (k === n ? m : x)) : [m])} />
            {n > 0 && <Btn round aria-label={`Remove music ${n + 1}`} onClick={() => beds(p, p.beds.filter((_, k) => k !== n))}><X size={16} /></Btn>}{n === Math.max(0, p.beds.length - 1) && b && <Btn round aria-label={`Other music for the next item of ${p.name}`} title="Other music for the next item" onClick={() => beds(p, [...p.beds, b])}><Plus size={16} /></Btn>}</span>)}</span></Field>)}
          <Field label="Volume under the voice"><Range label="Volume of the music" value={news.bed} min={-30} max={-6} step={1} text={(v) => `${v} dB`} onDone={(bed) => save({ bed })} /></Field>
          <h2>Sounds</h2>
          <div className="grid3">{[["open", "Before"], ["between", "Between items"], ["close", "After"]].map(([k, label]) => <Field key={k} label={label}><Picker label={label} value={sounds[k]} options={options("None", jingles?.rows || [])} onChange={(m) => save({ sounds: { [k]: m } })} /></Field>)}</div>
          <h2>Items</h2>
          <Choice value={news.one} options={[[true, "One recording"], [false, "A file for every item"]]} onChange={(one) => save({ one })} />
          {news.one ? <div className="grid2"><Field label="A new item after this silence"><Range label="Silence between items" value={news.silence} min={0.3} max={3} step={0.1} text={(v) => `${v.toFixed(1)} s`} onDone={(silence) => save({ silence })} /></Field>
            <Field label="The last item is"><Picker value={news.last} options={[...parts.filter((p) => p.words).map((p) => [p.id, p.name]), ["", parts.find((p) => !p.words).name]]} onChange={(last) => save({ last })} /></Field></div>
            : <p className="dim note">The files are used in the order of their names. A file with {parts.filter((p) => p.words).map((p) => p.words.split(",").map((w) => w.trim()).join(" or ")).join(", ")} in its name is the weather.</p>}
          <Field label="Never older than"><Picker value={news.hours} options={[...new Set([1, 2, 3, 6, 12, 24, news.hours])].sort((a, b) => a - b).map((h) => [h, `${h} hour${h === 1 ? "" : "s"}`])} onChange={(hours) => save({ hours: Number(hours) })} /></Field>
        </section>
      </div>
      {dialog === "source" && <SourceDialog source={source} onClose={() => setDialog(null)} />}
      {dialog && dialog !== "source" && <TimeDialog kind="news" time={dialog === "time" ? null : dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
