import { useRef, useState } from "react";
import { Check, FolderPlus, Upload, Volume2 } from "lucide-react";
import { act, say, upload, useAnswer, useStudio, useVersion } from "./connection";
import { Btn, Field } from "./parts";
import { CardPicker } from "./Cards";
import { FolderPicker } from "./Folders";
import { NeedsProgram } from "./Browser";
import mark from "./mark.png";

const PROGRAM = "Clara Studio";

function Card({ title, value, onChange, none, windows }) {
  const [busy, setBusy] = useState(false);
  const test = async () => { setBusy(true); await act("test_card", { device: value === "default" ? "" : value }); setBusy(false); };
  return <div className="fld"><span>{title}</span><div className="row g8 scard"><CardPicker label={title} value={value} none={none} windows={windows} onChange={onChange} /><Btn disabled={busy || (none && !value)} onClick={test}><Volume2 size={17} />{busy ? "Playing" : "Test"}</Btn></div></div>;
}

const Count = ({ n, one, more }) => (n > 0 ? <p className="done row g8"><Check size={18} />{n.toLocaleString("en")} {n === 1 ? one : more}</p> : null);

/** The first start of an edition. Clara Studio opens when this is finished. */
export default function Setup() {
  const { editions, library, web } = useStudio();
  const version = useVersion();
  const given = editions.find((e) => e.here)?.name;
  const [at, setAt] = useState(0);
  const [name, setName] = useState(given === PROGRAM ? "" : given);
  const [device, setDevice] = useState("");
  const [headphones, setHeadphones] = useState("");
  const [folder, setFolder] = useState(false);
  const [busy, setBusy] = useState("");
  const input = useRef(null);
  const music = useRef(null);
  const [songs] = useAnswer("search", { kind: "song", limit: 1 }, [library.version]);
  const [emergency] = useAnswer("search", { kind: "emergency", limit: 1 }, [library.version]);

  const take = async (files, kind = "emergency") => {
    for (const [i, file] of [...files].entries()) {
      try { await upload(file, { kind }, (part) => setBusy(`Copying ${i + 1} of ${files.length}, ${Math.round(part * 100)}%`)); } catch (e) { say(e.message, true); }
    }
    setBusy("");
  };
  const steps = [
    { title: "What is the name of your station?", text: web ? "It is at the top of the page." : "It is at the top of the window. With several editions on this computer you keep them apart by their name.", ready: !!name.trim(),
      body: <Field label="Name"><input value={name} maxLength={40} autoFocus placeholder="GRK" onChange={(e) => setName(e.target.value)} /></Field> },
    web ? { title: "You hear it in this browser", text: "The browser plays what is on air. You can add streams later: they go on when you close the browser.", ready: true, body: <NeedsProgram /> }
      : { title: "Which sound card is on air?", text: "Press Test and listen if the tone comes out of the right place. Streams and more outputs can be added later.", ready: true,
      body: <><Card title="On air" value={device} onChange={setDevice} /><Card title="Headphones, to listen before it is on air" value={headphones} onChange={setHeadphones} none="Off" windows="default" /></> },
    web ? { title: "Where is your music?", text: "Choose songs on this computer. They are copied to the storage of Clara Frames.", ready: !busy, later: !songs?.total,
      body: <><Btn disabled={!!busy} onClick={() => music.current.click()}><Upload size={17} />{busy || "Choose songs"}</Btn>
        <input ref={music} type="file" multiple hidden accept="audio/*,.flac,.opus,.wma" data-testid="music" onChange={(e) => { take([...e.target.files], "song"); e.target.value = ""; }} /><Count n={songs?.total} one="song in the database" more="songs in the database" /></> }
      : { title: "Where is your music?", text: "Choose the folder with your music. The files stay where they are. Clara Studio reads them while you go on.", ready: true, later: !songs?.total,
      body: <><Btn onClick={() => setFolder(true)}><FolderPlus size={18} />Choose a folder</Btn><Count n={songs?.total} one="song in the database" more="songs in the database" /></> },
    { title: "What plays when it goes silent?", text: "The watchdog plays this emergency music by itself, until the playlist goes on. A long, quiet mix works best. Without it, the watchdog follows a template.", ready: !busy, later: !emergency?.total,
      body: <><Btn disabled={!!busy} onClick={() => input.current.click()}><Upload size={17} />{busy || "Choose emergency music"}</Btn>
        <input ref={input} type="file" multiple hidden accept="audio/*,.flac,.opus,.wma" data-testid="emergency" onChange={(e) => { take([...e.target.files]); e.target.value = ""; }} /><Count n={emergency?.total} one="file is ready" more="files are ready" /></> },
  ];
  const step = steps[at];
  const last = at === steps.length - 1;
  const next = (e) => {
    e.preventDefault();
    if (!step.ready) return;
    if (last) act("finish_setup", { name, device, headphones }); // the page opens by itself
    else setAt(at + 1);
  };
  return (
    <div className="setup">
      <header><img src={mark} alt="" /><div><h1>{PROGRAM}</h1><p className="dim">The first settings, {at + 1} of {steps.length}</p></div><span className="r dim">Version {version}</span></header>
      <form className="pane" onSubmit={next}>
        <h2>{step.title}</h2><p className="dim">{step.text}</p>
        <div className="what" key={at}>{step.body}</div>
        <div className="row g10">{at > 0 && <Btn onClick={() => setAt(at - 1)}>Back</Btn>}<span className="r" /><button type="submit" className="btn pri" disabled={!step.ready}>{last ? (step.later ? "Do this later and open" : "Open Clara Studio") : step.later ? "Do this later" : "Next"}</button></div>
      </form>
      <ol className="bars" aria-hidden="true">{steps.map((s, i) => <li key={s.title} className={i <= at ? "on" : ""} />)}</ol>
      {folder && <FolderPicker onClose={() => setFolder(false)} />}
    </div>
  );
}
