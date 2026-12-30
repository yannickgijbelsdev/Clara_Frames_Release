import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { act, connection, inWindow, say, useStudio } from "./connection";
import { Btn, Dialog } from "./parts";

const EVERY = ["settings", "commercials", "news"];
/** What the person here may open. A program from before the accounts lets everybody do everything. */
export const rightsOf = (state) => state.me?.rights || EVERY;
const NAMES = { settings: "Settings and Outputs", commercials: "Commercials", news: "News" };

function Who({ me, onClose }) {
  const may = me.admin ? "Everything" : ["On air, Carts, Database, Scheduler", ...me.rights.map((r) => NAMES[r])].join(", ");
  return <Dialog title={me.name} sub={me.email} onClose={onClose}><p className="note2 dim">{me.admin ? "Administrator. May open everything." : `May open: ${may}`}</p>
    {!connection.away && <div className="row end g10"><Btn onClick={async () => { await connection.signOut(); onClose(); }}>Sign out</Btn></div>}</Dialog>;
}

/** Opens with Ctrl + M. The browser goes to Clara Frames, and whoever signed in there comes back here. */
export default function Login({ onClose }) {
  const { me } = useStudio();
  const [url, setUrl] = useState("");
  const [wrong, setWrong] = useState("");
  const [turn, setTurn] = useState(0);
  const [known] = useState(me?.id);
  useEffect(() => {
    if (known) return undefined;
    let here = true;
    const enter = ({ session, who }) => { connection.remember(session); say(`Signed in as ${who.name}`); onClose(); };
    const go = async () => {
      setWrong("");
      if (!inWindow) return enter(await connection.send("sign_in_key", { key: await connection.cloud.session() })); // this page is in Clara Frames itself
      const asked = await connection.send("sign_in_browser");
      if (!here) return undefined;
      setUrl(asked.url);
      window.open(asked.url, "_blank", "noopener");
      while (here) {
        const found = await connection.send("sign_in_done", { code: asked.code });
        if (found && here) return enter(found);
        await new Promise((done) => { setTimeout(done, 700); });
      }
      return undefined;
    };
    go().catch((e) => here && setWrong(e.message));
    return () => { here = false; };
  }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps
  if (known && me?.id) return <Who me={me} onClose={onClose} />;
  return (
    <Dialog title="Sign in" onClose={onClose}>
      {wrong ? <p className="note2 bad" role="alert">{wrong}</p> : <p className="note2 dim row g10"><LoaderCircle size={17} className="spin" />{inWindow ? "Go on in the browser. After that you come back here." : "One moment"}</p>}
      <div className="row end g10"><Btn onClick={onClose}>Cancel</Btn>{(url || wrong) && <Btn primary onClick={() => setTurn(turn + 1)}>{inWindow ? "Open the browser again" : "Try again"}</Btn>}</div>
    </Dialog>
  );
}

/** Who may open what, for an administrator. `cloud`: in Clara Frames, where the browser asks it itself. */
export function Accounts({ cloud }) {
  const { me, remote, web } = useStudio();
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
        {!web && <div className="R pw"><div><b>Open in the browser of another computer</b><div className="dim">{!remote.on ? "Off. This edition only opens on this computer" : remote.ok ? "On. Everybody with an account can open it at frames.koodh.com" : "Connecting with Clara Frames"}</div></div>
          <select aria-label="Open in the browser of another computer" value={remote.on ? "on" : "off"} onChange={(e) => act("set_remote", { on: e.target.value === "on" })}><option value="on">On</option><option value="off">Off</option></select></div>}
        <p className="hint">Without signing in, On air, Carts, Database and Scheduler {web ? "stay open for everybody with access to the Studio" : "stay open at this computer"}. The programme never waits for an account or for the internet.</p>
      </div>
    </section>
  );
}
