import { useEffect, useState } from "react";
import { ArrowLeft, Download, Globe, LoaderCircle, Settings2, TriangleAlert } from "lucide-react";
import { act, connection, useConnection, useNotice, useNow, useStudio } from "./connection";
import { clock } from "./parts";
import OnAir from "./OnAir";
import Database from "./Database";
import Scheduler from "./Scheduler";
import Commercials from "./Commercials";
import News from "./News";
import Settings from "./Settings";
import Update from "./Update";
import Outputs from "./Outputs";
import Editions from "./Editions";
import Setup from "./Setup";
import Login, { rightsOf } from "./Login";
import { Listen } from "./Browser";
import mark from "./mark.png";
import "./style.css";

const PAGES = [["air", "On air"], ["database", "Database"], ["scheduler", "Scheduler"], ["commercials", "Commercials"], ["news", "News"], ["outputs", "Outputs"]];
const NEEDS = { settings: "settings", outputs: "settings", commercials: "commercials", news: "news" };
const WATCHES = ["air", "scheduler", "outputs", "settings"]; // what is left on a computer that only monitors and records
const MODES = [["auto", "Auto"], ["assist", "Live"], ["manual", "Manual"]];
const HINTS = { auto: "Everything runs by itself", assist: "Each item waits for start, unless you link it. Commercials and hard starts go by themselves", manual: "Nothing starts by itself" };

const Clock = () => <div className="clk n" data-testid="clock">{clock(useNow(50))}</div>;

function Studio({ back, cloud, download, latest }) {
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
  const watch = !!sync?.watch;
  const may = (id) => (!watch || WATCHES.includes(id)) && (!NEEDS[id] || rightsOf(state).includes(NEEDS[id]));
  const page = may(asked) ? asked : "air";
  const alone = sync?.on && !watch && !sync.solo && !sync.leading && <>{!sync.following && <TriangleAlert size={16} />}{sync.following ? `${sync.places.find((p) => p.id === sync.leader)?.name || "Another location"} leads` : "Alone, no connection"}</>;
  const unsure = !state.clock.synced;
  return (
    <>
      <header className="top">
        {back && <button type="button" className="ib" aria-label="Back to Clara Frames" onClick={back}><ArrowLeft size={18} /></button>}
        <Editions />
        <nav className="tabs">{PAGES.filter(([id]) => may(id)).map(([id, label]) => <button type="button" key={id} className={id === page ? "on" : ""} aria-current={id === page ? "page" : undefined} onClick={() => go(id)}>{label}</button>)}</nav>
        <span className="r" />
        {alone && (may("settings") ? <button type="button" className={sync.following ? "lead" : "lead warn"} onClick={() => go("settings", "locations")}>{alone}</button> : <span className={sync.following ? "lead" : "lead warn"}>{alone}</span>)}
        {watch && (sync.contact && sync.allowed ? <span className="lead dim">Only monitoring and recording</span> : <span className="lead warn"><TriangleAlert size={16} />{sync.allowed ? "No connection" : "Not allowed any more"}</span>)}
        {unsure && <span className="warn" title="The internet time could not be read. Clara Studio follows the clock of this computer."><TriangleAlert size={16} />Clock not checked</span>}
        {!watch && <select className="auto" aria-label="How it runs" title={HINTS[state.mode]} value={state.mode} onChange={(e) => act("set_mode", { mode: e.target.value })}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
        {state.web && <Listen />}
        <Clock />
        {may("settings") && <button type="button" className={`ib ${page === "settings" ? "pri" : ""}`} aria-label="Settings" title="Settings" aria-current={page === "settings" ? "page" : undefined} onClick={() => go("settings")}><Settings2 size={18} /></button>}
        <div className={state.on_air && !watch ? "lamp" : "lamp off"} role="status">{watch ? "Monitor" : state.on_air ? "On air" : "Off air"}</div>
      </header>
      {login && <Login onClose={() => setLogin(false)} />}
      {page === "air" ? <OnAir go={go} /> : page === "database" ? <Database /> : page === "scheduler" ? <Scheduler /> : page === "commercials" ? <Commercials /> : page === "news" ? <News /> : page === "settings" ? <Settings tab={mixed} cloud={cloud} /> : <Outputs />}
      <Update may={may("settings") && !state.web} download={download} latest={latest} />
    </>
  );
}

const STARTS = { installing: "The server gets ready for Clara Studio. This takes a minute or two, only the first time and after an update.", starting: "Clara Studio starts in the browser. Your music and playlist come from the storage." };

/** In the browser, until it runs. */
function Starting({ now, back, download }) {
  const wrong = now?.state === "wrong";
  return (
    <div className="hello"><img src={mark} alt="" /><h1>{wrong ? "Clara Studio does not open" : "Clara Studio starts"}</h1>
      <p className="dim" role="status">{wrong ? now.error : now?.error || STARTS[now?.state] || STARTS.starting}</p>
      {wrong ? <div className="row g10">{back && <button type="button" className="btn" onClick={back}>Back</button>}<a className="btn" href={download}><Download size={17} />Download for Windows</a></div> : <LoaderCircle size={22} className="spin" />}
      <button type="button" className="btn more-ways" onClick={() => connection.use(connection.port)}>Use the program on this computer</button></div>
  );
}

/** `cloud`: makes and removes the keys for locations that work together, for somebody who is signed in.
 * `download`: address of the installer, for somebody who opens this in the browser. `latest`: asks for the newest version. */
export default function ClaraStudio({ back, download, cloud, latest }) {
  connection.cloud = cloud || null;
  const { status, state, starting } = useConnection();
  const notice = useNotice();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 2500); return () => clearTimeout(t); }, []);
  useEffect(() => { // files that miss the page do not open in the window
    const stop = (e) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    window.addEventListener("dragover", stop); window.addEventListener("drop", stop);
    return () => { window.removeEventListener("dragover", stop); window.removeEventListener("drop", stop); };
  }, []);
  return (
    <div className={state?.sync?.watch ? "cs watching" : "cs"}>
      {state ? !state.ready ? <Setup key={state.edition} /> : <Studio key={state.edition} back={back} cloud={cloud} download={download} latest={latest} /> : connection.web ? <Starting now={starting} back={back} download={download} /> : slow && (
        <div className="hello"><img src={mark} alt="" /><h1>{download ? "Open Clara Studio" : "Clara Studio starts"}</h1>
          {download && <><p className="dim">Use it in this browser, without installing anything. You cannot add sound cards or a mixing console there: for that you need the program on a Windows computer. When the program is open on this computer, this page connects by itself.</p>
            <div className="row g10"><button type="button" className="btn pri" onClick={() => connection.useWeb()}><Globe size={17} />Use it in this browser</button><a className="btn" href={download}><Download size={17} />Download for Windows</a></div>
            {back && <button type="button" className="btn more-ways" onClick={back}>Back to Clara Frames</button>}</>}</div>)}
      {state && status === "offline" && !state.update?.busy && <div className="veil"><div className="dlg"><h1>Connecting again</h1><p className="dim note2">The connection with Clara Studio is gone. {state.web ? "It comes back by itself. After an update of the server this takes a minute or two." : "The watchdog starts it again if it stopped."}</p></div></div>}
      {notice && <div className={`toast ${notice.bad ? "bad" : ""}`} role={notice.bad ? "alert" : "status"}>{notice.bad && <TriangleAlert size={17} />}{notice.text}</div>}
    </div>
  );
}
