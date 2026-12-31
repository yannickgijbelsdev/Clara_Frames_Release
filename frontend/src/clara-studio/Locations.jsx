import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, LoaderCircle, Trash2, TriangleAlert } from "lucide-react";
import { act, connection, inWindow, say, useStudio } from "./connection";
import { Btn, Choice, Field, Switch } from "./parts";

const hex = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** A key that is made here. Clara Frames only gets the part that lets the locations in, not the part that reads the music. */
async function makeKey() {
  const key = `clarasync-${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "")}`;
  return [key, await hex(await hex(`clara-sync auth ${key}`))];
}
const copy = (text) => navigator.clipboard.writeText(text).then(() => say("The key is copied. Keep it as safe as a password"), () => say("Copying did not work. Select the key and copy it yourself", true));

function Join({ cloud }) {
  const { editions, edition } = useStudio();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [first, setFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    try {
      const [made, hash] = await makeKey();
      await cloud.add(editions.find((e) => e.id === edition)?.name || "Clara Studio", hash);
      setKey(made); setFirst(true);
    } catch (e) { say(e.response?.data?.detail || "The key could not be made", true); }
  };
  const join = async (e) => { e.preventDefault(); setBusy(true); await act("join_sync", { key, name, first }); setBusy(false); };
  return (
    <form className="joins" onSubmit={join}>
      <p className="dim">Two or more locations play the same at the same moment, each from its own computer. When one stops, another goes on and takes over the streams.</p>
      <Field label="Key"><div className="row g8"><input value={key} placeholder="clarasync-..." autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} />
        {key && <Btn onClick={() => copy(key)}><Copy size={16} />Copy</Btn>}{cloud && !key && <Btn onClick={make}><KeyRound size={16} />Make a key</Btn>}</div></Field>
      {!cloud && <p className="dim small">{inWindow ? "Make the key at frames.koodh.com, on the page Clara Studio, under Settings and Locations. Use the same key at every location." : ""}</p>}
      <Field label="Name of this location"><input value={name} maxLength={40} placeholder="Hasselt" onChange={(e) => setName(e.target.value)} /></Field>
      <div className="fld"><span>This location</span><Choice value={first} options={[[true, "Is the main location"], [false, "Plays along"]]} onChange={setFirst} /></div>
      <p className="dim small">{first ? "The playlist, planning and settings of this location go to the others." : "The playlist, planning, commercials and news settings here are replaced by those of the main location. Your music stays and is added. Sound cards and outputs stay as they are."}</p>
      <Btn primary type="submit" disabled={busy || !key.trim() || !name.trim()}>{busy && <LoaderCircle size={17} className="spin" />}Connect</Btn>
    </form>
  );
}

function Keys({ cloud }) {
  const [keys, setKeys] = useState(null);
  const load = () => cloud.list().then(setKeys, () => setKeys([]));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!keys?.length) return null;
  const remove = (k) => window.confirm(`Remove the key of ${k.name}? The locations stop working together and the copies of the music in the cloud are deleted. Every location keeps its own music.`) && cloud.remove(k.id).then(load, () => say("The key could not be removed", true));
  return <><div className="H sub"><h1>Keys</h1></div>{keys.map((k) => <div key={k.id} className="R kk"><b className="el">{k.name}</b><span className="dim el">{k.places.length ? k.places.join(", ") : "No location is connected"}</span><Btn round aria-label={`Remove the key of ${k.name}`} onClick={() => remove(k)}><Trash2 size={17} /></Btn></div>)}</>;
}

/** Other computers may open the same edition, only to listen along and to record voice tracks. */
function Many() {
  const { many, sync, web } = useStudio();
  const [busy, setBusy] = useState(false);
  if (web) return null;
  const there = (sync?.places || []).filter((p) => p.watch && p.id !== sync.me);
  const change = async (on) => {
    if (!on && there.some((p) => p.here) && !window.confirm("The other computers stop at once. What is on air here goes on. Go on?")) return;
    setBusy(true); await act("set_many", { on }); setBusy(false);
  };
  return (
    <section className="pane players" aria-label="Other computers">
      <div className="H many"><h1>Allow to run Clara Studio on multiple PC's, only for monitoring or records</h1><span className="r" />{busy && <LoaderCircle size={17} className="spin" />}<Switch label="Allow to run Clara Studio on multiple PC's, only for monitoring or records" on={!!many} onChange={(on) => !busy && change(on)} /></div>
      <p className="hint">{connection.away ? "Change this at the computer of Clara Studio itself." : many ? "Open this edition on the other computer: click on the name at the top left and press Open here. Voice tracks from there come in this playlist. Streams only leave from here." : "Listen along on another computer and record voice tracks there, for the playlist here. Nothing goes on air from there."}</p>
      {many && there.length > 0 && <div className="rows">{there.map((p) => <div key={p.id} className="R lo"><b className="el">{p.name}</b><span /><span className="dim">Only monitors</span><span className={`ra row g8 ${p.here ? "" : "dim"}`}>{p.here ? <><Check size={17} />Open</> : "Closed"}</span></div>)}</div>}
    </section>
  );
}

export default function Locations({ cloud }) {
  const { sync } = useStudio();
  if (sync?.watch) return <section className="pane players" aria-label="Locations"><div className="H"><h1>Only monitoring and recording</h1></div><p className="hint">{sync.error || (sync.allowed ? "This computer listens along with the one that is on air. Streams and pictures only leave from there. Your voice tracks go to its playlist." : "The other computer does not allow this any more. You can remove this edition from the list of editions of another edition.")}</p></section>;
  return <div className="stack"><Many />{!sync?.solo && <Together cloud={cloud} />}</div>;
}

function Together({ cloud }) {
  const { sync = { on: false } } = useStudio();
  if (!sync.on) return <section className="pane players" aria-label="Locations"><div className="H"><h1>Locations</h1></div><div className="rows"><Join cloud={cloud} />{cloud && <Keys cloud={cloud} />}</div></section>;
  const { files } = sync;
  const leader = sync.places.find((p) => p.id === sync.leader);
  const status = !sync.contact ? sync.error || "Connecting" : sync.leading ? "This location leads" : sync.following ? `${leader?.name || "Another location"} leads, this location plays along` : "Waiting for the other location";
  return (
    <section className="pane players" aria-label="Locations">
      <div className="H"><h1>Locations</h1><span className={`el ${sync.contact ? "dim" : "warn"}`}>{!sync.contact && <TriangleAlert size={16} />}{status}</span><span className="r" />
        <Btn onClick={() => connection.send("sync_key").then(copy, (e) => say(e.message, true))}><Copy size={16} />Copy the key</Btn>
        {!sync.leading && <Btn disabled={!sync.contact} onClick={() => window.confirm("Let this location lead? The programme goes on, listeners hear nothing of it.") && act("take_lead")}>Lead from here</Btn>}
        <Btn onClick={() => window.confirm("Work alone from now on? This location keeps the playlist and the music that it has.") && act("leave_sync")}>Disconnect</Btn></div>
      <div className="rows">
        {sync.places.map((p) => (
          <div key={p.id} className="R lo"><div className="el"><b className="el blk">{p.name}{p.id === sync.me ? " (here)" : ""}</b><div className="dim el">{p.watch ? "Only monitors and records" : p.first ? "Main location" : "Plays along"}</div></div>
            <span>{p.id === sync.leader ? "Leads" : ""}</span><span className="dim">{p.sending ? "Sends the stream" : ""}</span>
            <span className={`ra row g8 ${p.here ? "" : "warn"}`}>{p.here ? <><Check size={17} />Connected</> : <><TriangleAlert size={16} />Not connected</>}</span></div>))}
        <p className="hint">{files.error ? files.error : files.up ? `${files.up} files still go to the cloud, now ${files.now}` : files.down ? `${files.down} files still have to come, now ${files.now || "waiting"}` : "All music is at this location"}</p>
        <p className="hint">Without internet every location plays on from its own disk. A stream leaves from one location at a time. Microphones and other live sound stay at their own location.</p>
      </div>
    </section>
  );
}
