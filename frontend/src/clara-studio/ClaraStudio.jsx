import { useEffect, useState } from "react";
import { ArrowLeft, Download, Settings2, TriangleAlert } from "lucide-react";
import { act, connection, useConnection, useNotice, useNow, useStudio } from "./connection";
import { clock } from "./parts";
import OnAir from "./OnAir";
import Carts from "./Carts";
import Database from "./Database";
import Scheduler from "./Scheduler";
import Commercials from "./Commercials";
import News from "./News";
import Settings from "./Settings";
import MixEditor from "./MixEditor";
import Outputs from "./Outputs";
import Editions from "./Editions";
import Setup from "./Setup";
import Login, { rightsOf } from "./Login";
import mark from "./mark.png";
import "./style.css";

const PAGES = [["air", "On air"], ["carts", "Carts"], ["database", "Database"], ["scheduler", "Scheduler"], ["commercials", "Commercials"], ["news", "News"], ["mix", "Mix editor"], ["outputs", "Outputs"]];
const NEEDS = { settings: "settings", outputs: "settings", commercials: "commercials", news: "news" };
const MODES = [["auto", "Auto"], ["assist", "Assist"], ["manual", "Manual"]];
const HINTS = { auto: "Everything runs by itself", assist: "Each item waits for start, hard starts go by themselves", manual: "Nothing starts by itself" };

const Clock = () => <div className="clk n" data-testid="clock">{clock(useNow(50))}</div>;

function Studio({ back, cloud }) {
  const state = useStudio();
  const [asked, setPage] = useState("air");
  const [mixed, setMixed] = useState(null);
  const go = (name, item = null) => { setPage(name); setMixed(item); };
  const { sync } = state;
  const [login, setLogin] = useState(false);
  useEffect(() => { // no button for this: who needs it knows the keys
    const key = (e) => { if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "m") { e.preventDefault(); if (connection.view.state?.me) setLogin(true); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // What somebody may not open is not there at all, also when the rights change while it is open.
  const may = (id) => !NEEDS[id] || rightsOf(state).includes(NEEDS[id]);
  const page = may(asked) ? asked : "air";
  const alone = sync?.on && !sync.leading && <>{!sync.following && <TriangleAlert size={16} />}{sync.following ? `${sync.places.find((p) => p.id === sync.leader)?.name || "Another location"} leads` : "Alone, no connection"}</>;
  const unsure = !state.clock.synced;
  return (
    <>
      <header className="top">
        {back && <button type="button" className="ib" aria-label="Back to Clara Frames" onClick={back}><ArrowLeft size={18} /></button>}
        <Editions />
        <nav className="tabs">{PAGES.filter(([id]) => may(id)).map(([id, label]) => <button type="button" key={id} className={id === page ? "on" : ""} aria-current={id === page ? "page" : undefined} onClick={() => go(id)}>{label}</button>)}</nav>
        <span className="r" />
        {alone && (may("settings") ? <button type="button" className={sync.following ? "lead" : "lead warn"} onClick={() => go("settings", "locations")}>{alone}</button> : <span className={sync.following ? "lead" : "lead warn"}>{alone}</span>)}
        {state.claimed === false && !state.me?.id && <span className="lead dim">Administrator: press Ctrl + M to sign in</span>}
        {unsure && <span className="warn" title="The internet time could not be read. Clara Studio follows the clock of this computer."><TriangleAlert size={16} />Clock not checked</span>}
        <select className="auto" aria-label="How it runs" title={HINTS[state.mode]} value={state.mode} onChange={(e) => act("set_mode", { mode: e.target.value })}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <Clock />
        {may("settings") && <button type="button" className={`ib ${page === "settings" ? "pri" : ""}`} aria-label="Settings" title="Settings" aria-current={page === "settings" ? "page" : undefined} onClick={() => go("settings")}><Settings2 size={18} /></button>}
        <div className={state.on_air ? "lamp" : "lamp off"} role="status">{state.on_air ? "On air" : "Off air"}</div>
      </header>
      {login && <Login onClose={() => setLogin(false)} />}
      {page === "air" ? <OnAir go={go} /> : page === "carts" ? <Carts /> : page === "database" ? <Database /> : page === "scheduler" ? <Scheduler /> : page === "commercials" ? <Commercials /> : page === "news" ? <News /> : page === "settings" ? <Settings tab={mixed} cloud={cloud} /> : page === "mix" ? <MixEditor id={mixed} /> : <Outputs />}
    </>
  );
}

/** `cloud`: makes and removes the keys for locations that work together, for somebody who is signed in.
 * `download`: address of the installer, for somebody who opens this in the browser. */
export default function ClaraStudio({ back, download, cloud }) {
  connection.cloud = cloud || null;
  const { status, state } = useConnection();
  const notice = useNotice();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 2500); return () => clearTimeout(t); }, []);
  useEffect(() => { // files that miss the page do not open in the window
    const stop = (e) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    window.addEventListener("dragover", stop); window.addEventListener("drop", stop);
    return () => { window.removeEventListener("dragover", stop); window.removeEventListener("drop", stop); };
  }, []);
  return (
    <div className="cs">
      {state ? !state.ready ? <Setup key={state.edition} /> : <Studio key={state.edition} back={back} cloud={cloud} /> : slow && (
        <div className="hello"><img src={mark} alt="" /><h1>{download ? "Clara Studio runs on your computer" : "Clara Studio starts"}</h1>
          {download && <><p className="dim">Open the program on this computer. This page then connects by itself. It plays on when you close the browser.</p>
            <div className="row g10">{back && <button type="button" className="btn" onClick={back}>Back</button>}<a className="btn pri" href={download}><Download size={17} />Download for Windows</a></div></>}</div>)}
      {state && status === "offline" && <div className="veil"><div className="dlg"><h1>Connecting again</h1><p className="dim note2">The connection with Clara Studio is gone. The watchdog starts it again if it stopped.</p></div></div>}
      {notice && <div className={`toast ${notice.bad ? "bad" : ""}`} role={notice.bad ? "alert" : "status"}>{notice.bad && <TriangleAlert size={17} />}{notice.text}</div>}
    </div>
  );
}
