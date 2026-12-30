import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { act, connection, inWindow, say, useStudio } from "./connection";
import { Btn, Dialog, Field } from "./parts";

const EVERY = ["settings", "commercials", "news"];
/** What the person here may open. A program from before the accounts lets everybody do everything. */
export const rightsOf = (state) => state.me?.rights || EVERY;
const NAMES = { settings: "Settings and Outputs", commercials: "Commercials", news: "News" };

/** In the place of a page that is not open for who is here. */
export const Closed = ({ title }) => {
  const { me } = useStudio();
  return <div className="page"><div className="shut"><h1>{title}</h1><p className="dim">{me.id ? "Your account may not open this. An administrator can change that under Settings, Accounts." : <>Press <kbd>Ctrl</kbd> <kbd>M</kbd> to sign in with an account that may open this.</>}</p></div></div>;
};

function Who({ me, onClose }) {
  const may = me.admin ? "Everything" : me.rights.map((r) => NAMES[r]).join(", ") || "On air, Carts, Database and Scheduler";
  return <Dialog title={me.name} sub={me.email} onClose={onClose}><p className="note2 dim">{me.admin ? "Administrator. May open everything." : `May open: ${may}`}</p>
    {!connection.away && <div className="row end g10"><Btn onClick={async () => { await connection.signOut(); onClose(); }}>Sign out</Btn></div>}</Dialog>;
}

/** Opens with Ctrl + M. Who signs in uses the account of Clara Frames. */
export default function Login({ onClose }) {
  const { me } = useStudio();
  const [form, setForm] = useState({ email: "", password: "", code: "" });
  const [ticket, setTicket] = useState(null);
  const [busy, setBusy] = useState("");
  const [wrong, setWrong] = useState("");
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); }, [ticket]);
  if (me?.id && !busy) return <Who me={me} onClose={onClose} />;
  const set = (name) => (e) => { setForm({ ...form, [name]: e.target.value }); setWrong(""); };
  const run = async (what, work) => {
    setBusy(what); setWrong("");
    try { await work(); } catch (e) { setWrong(e.message); }
    setBusy("");
  };
  const enter = ({ session, who }) => { connection.remember(session); say(`Signed in as ${who.name}`); onClose(); };
  const submit = (e) => {
    e.preventDefault();
    run("form", async () => {
      if (ticket) enter(await connection.send("sign_in_code", { ticket, code: form.code }));
      else { setTicket((await connection.send("sign_in", { email: form.email, password: form.password })).ticket); setForm((f) => ({ ...f, password: "" })); }
    });
  };
  return (
    <Dialog title={ticket ? "Two-step check" : "Sign in"} sub={ticket ? "The 6 digits of your authenticator app" : "With your account of Clara Frames"} onClose={onClose}>
      <form onSubmit={submit}>
        {ticket ? <input ref={first} className="big n" aria-label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={form.code} onChange={set("code")} />
          : <><Field label="Email"><input ref={first} type="email" autoComplete="username" value={form.email} onChange={set("email")} /></Field>
            <Field label="Password"><input type="password" autoComplete="current-password" value={form.password} onChange={set("password")} /></Field></>}
        {wrong && <p className="note2 bad" role="alert">{/through Noxdock/.test(wrong) && inWindow ? "This account signs in through Noxdock. Press Sign in with the browser" : wrong}</p>}
        {busy === "browser" && <p className="note2 dim">Go on in the browser that opened on this computer.</p>}
        <div className="row end g10">
          {ticket ? <Btn onClick={() => { setTicket(null); setWrong(""); }}>Back</Btn> : inWindow && <Btn disabled={!!busy} onClick={() => run("browser", async () => enter(await connection.send("sign_in_browser")))}>Sign in with the browser</Btn>}
          <span className="r" /><Btn primary type="submit" disabled={!!busy || (ticket ? form.code.trim().length < 6 : !form.email || !form.password)}>{busy === "form" && <LoaderCircle size={17} className="spin" />}{ticket ? "Sign in" : "Next"}</Btn></div>
      </form>
    </Dialog>
  );
}

/** Who may open what, for an administrator. `cloud`: in Clara Frames, where the browser asks it itself. */
export function Accounts({ cloud }) {
  const { me, remote } = useStudio();
  const [people, setPeople] = useState(null);
  const load = () => (cloud ? cloud.accounts() : connection.send("accounts")).then(setPeople, (e) => { setPeople([]); say(e.message, true); });
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = async (p, right) => {
    const rights = EVERY.filter((r) => (r === right ? !p.rights.includes(r) : p.rights.includes(r)));
    setPeople(people.map((x) => (x.id === p.id ? { ...x, rights } : x)));
    try { await (cloud ? cloud.setAccount(p.id, rights) : connection.send("set_account", { account: p.id, rights })); } catch (e) { say(e.message, true); load(); }
  };
  return (
    <section className="pane players" aria-label="Accounts">
      <div className="H"><h1>Accounts</h1><span className="dim el">What everybody may open, here and in the browser</span></div>
      <div className="rows">
        <div className="R ac dim"><span />{EVERY.map((r) => <span key={r}>{NAMES[r]}</span>)}</div>
        {people?.map((p) => (
          <div key={p.id} className="R ac"><div className="el"><b className="el blk">{p.name}{p.id === me.id ? " (you)" : ""}</b><span className="dim el blk">{p.admin ? "Administrator, may do everything" : p.email}</span></div>
            {EVERY.map((r) => <button type="button" key={r} disabled={p.admin} className={`xp ${p.rights.includes(r) ? "on" : ""}`} aria-pressed={p.rights.includes(r)} aria-label={`${NAMES[r]} for ${p.name}`} onClick={() => change(p, r)}>{p.rights.includes(r) && "✓"}</button>)}</div>))}
        {people && people.length < 2 && <p className="hint">Make accounts for your colleagues in Clara Frames. They then show up here.</p>}
        <div className="R pw"><div><b>Open in the browser of another computer</b><div className="dim">{!remote.on ? "Off. This edition only opens on this computer" : remote.ok ? "On. Everybody with an account can open it at frames.koodh.com" : "Connecting with Clara Frames"}</div></div>
          <select aria-label="Open in the browser of another computer" value={remote.on ? "on" : "off"} onChange={(e) => act("set_remote", { on: e.target.value === "on" })}><option value="on">On</option><option value="off">Off</option></select></div>
        <p className="hint">Without signing in, On air, Carts, Database and Scheduler stay open at this computer. The programme never waits for an account or for the internet.</p>
      </div>
    </section>
  );
}
