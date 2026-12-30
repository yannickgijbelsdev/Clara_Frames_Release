import { useState } from "react";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { act, useStudio } from "./connection";
import { Btn, Dialog, Field, Picker, playersOf, Switch } from "./parts";
import { CardPicker } from "./Cards";
import { Maker } from "./Maker";

const NAMES = { "player-a": "Player A", "player-b": "Player B", "player-c": "Player C", "player-d": "Player D", carts: "Carts" };
const KINDS = [["axia", "Axia", "Quasar, iQs and other Axia consoles"], ["dhd", "DHD", "Consoles with software 10.3 or newer"]];

function Address({ kind, console: now, onClose }) {
  const same = now.kind === kind;
  const [form, setForm] = useState({ host: same ? now.host : "", port: same ? now.port : kind === "dhd" ? 80 : 4010, password: "" });
  const [busy, setBusy] = useState(false);
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const { host, port, password } = form;
    if ((await act("save_console", { kind, host, port: Number(port), ...(password ? { password } : {}) })) !== undefined) onClose();
    setBusy(false);
  };
  const remove = async () => { if (window.confirm("Disconnect the console? Nothing changes on the console itself.") && (await act("save_console", { kind: "" })) !== undefined) onClose(); };
  return (
    <Dialog title={KINDS.find(([k]) => k === kind)[1]} sub="On the network of the studio" onClose={onClose}><form onSubmit={save} autoComplete="off">
      <Field label="Address"><input autoFocus value={form.host} placeholder="192.168.1.50" spellCheck={false} onChange={set("host")} /></Field>
      <div className="grid2"><Field label="Port"><input className="n" inputMode="numeric" value={form.port} onChange={set("port")} /></Field>
        <Field label={kind === "dhd" ? "Token" : "Password, if it has one"}><input type="password" autoComplete="new-password" value={form.password} placeholder={same && now.has_password ? "Not changed" : ""} onChange={set("password")} /></Field></div>
      <p className="dim note2">{kind === "dhd" ? "Make the token on the web page of the console." : "Use the address where the console listens for control over LWCP."} Connecting changes nothing on the console.</p>
      <div className="row g10 end">{same && <Btn onClick={remove}>Disconnect</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={busy || !form.host.trim()}>Connect</Btn></div>
    </form></Dialog>
  );
}

function Fader({ fader, feeds, sources }) {
  const [busy, setBusy] = useState(false);
  const mine = feeds.filter((f) => f.source);
  const own = new Set(mine.map((f) => f.source));
  const put = async (source) => {
    const name = mine.find((f) => f.source === source);
    if (fader.on && !window.confirm(`Fader ${fader.n} is open. Put ${name ? NAMES[name.id] : sources.find((s) => s.id === source)?.name} on it now?`)) return;
    setBusy(true); await act("set_fader", { n: fader.n, source }); setBusy(false);
  };
  return (
    <div className={`R fa ${fader.on ? "now" : ""}`}><b className="n">{fader.n}</b>
      <select aria-label={`Fader ${fader.n}`} disabled={busy} value={fader.source || ""} onChange={(e) => put(Number(e.target.value))}>
        {!fader.source && <option value="">Empty</option>}
        {mine.length > 0 && <optgroup label="Clara Studio">{mine.map((f) => <option key={f.id} value={f.source}>{NAMES[f.id]}</option>)}</optgroup>}
        <optgroup label="On the console">{sources.filter((s) => !own.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
      </select>
      <span className="ra dim">{busy ? <LoaderCircle size={17} className="spin" /> : fader.on === null ? "" : fader.on ? <b>Open</b> : "Closed"}</span></div>
  );
}

function Feed({ feed, sources }) {
  const card = (v) => {
    if (!v) { if (feed.output && window.confirm(`Take ${NAMES[feed.id]} off its own sound card?`)) act("remove_output", { id: feed.output }); return; }
    act("set_feed", { id: feed.id, device: v === "default" ? "" : v });
  };
  return <div className="R fe"><b>{NAMES[feed.id]}</b><CardPicker label={`Sound card of ${NAMES[feed.id]}`} value={feed.device === null ? "" : feed.device || "default"} none="Choose a sound card" windows="default" onChange={card} />
    <Picker label={`${NAMES[feed.id]} on the console`} value={feed.source || 0} options={[[0, "Choose its source"], ...(feed.source && !sources.some((s) => s.id === feed.source) ? [[feed.source, `Source ${feed.source}`]] : []), ...sources.map((s) => [s.id, s.name])]} onChange={(v) => act("set_feed", { id: feed.id, source: Number(v) })} /></div>;
}

export default function Console() {
  const state = useStudio();
  const { console: now } = state;
  const [dialog, setDialog] = useState(null); // a kind of console
  const feeds = now.feeds.filter((f) => f.id === "carts" || "abcd".indexOf(f.id.slice(-1)) < playersOf(state).count);
  const close = () => setDialog(null);
  if (!now.kind) return (
    <section className="pane players" aria-label="Mixing console"><div className="H"><h1>Mixing console</h1><span className="dim">Choose here what is on every fader</span></div>
      <div className="makers">{KINDS.map(([id, name, about]) => <button type="button" key={id} onClick={() => setDialog(id)}><Maker id={id} big /><b>{name}</b><span className="dim">{about}</span></button>)}</div>
      {dialog && <Address kind={dialog} console={now} onClose={close} />}</section>
  );
  return (
    <div className="duo con">
      <section className="pane" aria-label="Faders"><div className="H"><h1>Faders</h1><span className="dim el">What you choose goes to the console at once</span></div>
        <div className="rows two-col" style={{ "--rows": Math.ceil(now.faders.length / 2) }}>{now.faders.map((f) => <Fader key={f.n} fader={f} feeds={now.feeds} sources={now.sources} />)}
          {!now.faders.length && <p className="hint">{now.connected ? "Reading the faders" : "The faders show up here when the console is connected."}</p>}</div></section>
      <section className="pane" aria-label="Clara Studio on the console"><div className="H cm"><Maker id={now.kind} big /><span className="r" /><span className={`row g8 el ${now.connected ? "dim" : "warn"}`}>{now.connected ? <Check size={17} /> : <TriangleAlert size={16} />}<span className="el">{now.connected ? now.host : now.error || "Connecting"}</span></span><Btn onClick={() => setDialog(now.kind)}>Change</Btn></div>
        <div className="rows"><div className="R fe dim hd"><span /><span>Goes out on</span><span>Is on the console</span></div>
          {feeds.map((f) => <Feed key={f.id} feed={f} sources={now.sources} />)}
          <div className="R sw2"><div><b>Opening a fader starts its player</b><div className="dim">What played before fades out</div></div><Switch label="Opening a fader starts its player" on={now.starts} onChange={(starts) => act("save_console", { starts })} /></div>
          <div className="R sw2"><div><b>Closing a fader stops its player</b><div className="dim">Also in Auto</div></div><Switch label="Closing a fader stops its player" on={now.stops} onChange={(stops) => act("save_console", { stops })} /></div></div></section>
      {dialog && <Address kind={dialog} console={now} onClose={close} />}
    </div>
  );
}
