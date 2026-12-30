import { useState } from "react";
import { Check, LoaderCircle, Volume2 } from "lucide-react";
import { act, useAnswer, useStudio, useVersion } from "./connection";
import { Btn, Choice, Head, LETTERS, Picker, playersOf, Switch, Tabs, USES } from "./parts";
import { CardPicker, MAKES } from "./Cards";
import Locations from "./Locations";
import { NeedsProgram } from "./Browser";
import Console from "./Console";
import { SourceIcon, aboutSource } from "./Sources";
import { Maker } from "./Maker";
import { Accounts } from "./Login";

const HELP = {
  axia: "Install the Axia IP-Audio Driver on this computer. Its channels then show up here, through Windows Audio and ASIO.",
  windows: "Windows shows no sound card.",
  dhd: "Install the driver of DHD, or Dante Virtual Soundcard, on this computer.",
  lawo: "Install Lawo R3LAY VSC on this computer. It offers Windows Audio and ASIO.",
};

function Card({ name, about, value, onChange, none, windows, test }) {
  const [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); await act("test_card", { device: value === "default" ? "" : value }); setBusy(false); };
  return <div className="R sc"><div className="el"><b className="el">{name}</b><div className="dim el">{about}</div></div><CardPicker label={name} value={value} none={none} windows={windows} onChange={onChange} />
    {test ? <Btn disabled={busy || (none && !value)} onClick={run}>{busy ? <LoaderCircle size={17} className="spin" /> : <Volume2 size={17} />}Test</Btn> : <span className="dim ra">On air</span>}</div>;
}

function Players() {
  const state = useStudio();
  const { count, use } = playersOf(state);
  const all = use.slice(0, count).every((u) => u.length === USES.length);
  const change = (n, id) => act("set_players", { use: use.map((u, i) => (i !== n ? u : u.includes(id) ? u.filter((x) => x !== id) : [...u, id])) });
  return (
    <section className="pane players" aria-label="Players">
      <div className="H"><h1>Players</h1><span className="r" /><Choice value={count} options={[[2, "2 players"], [4, "4 players"]]} onChange={(n) => act("set_players", { count: n })} /></div>
      <div className="rows">
        <div className="R pu dim"><span />{USES.map(([id, label]) => <span key={id}>{label}</span>)}</div>
        {LETTERS.slice(0, count).map((l, n) => <div key={l} className="R pu"><span className="row g8"><span className="B">{l}</span><b>Player {l}</b></span>
          {USES.map(([id, label]) => <button type="button" key={id} className={`xp ${use[n].includes(id) ? "on" : ""}`} aria-pressed={use[n].includes(id)} aria-label={`${label} on player ${l}`} onClick={() => change(n, id)}>{use[n].includes(id) && <Check size={18} />}</button>)}</div>)}
        <div className="R pw"><div><b>Commercials and news light up</b><div className="dim">In red in the playlist, before they start</div></div>
          <Picker label="Commercials and news light up" value={state.warn ?? 3} options={[[0, "Never"], ...[1, 2, 3, 4, 5, 10, 15].map((m) => [m, m === 1 ? "1 minute before" : `${m} minutes before`])]} onChange={(m) => act("set_warning", { minutes: Number(m) })} /></div>
        <p className="hint">{all ? "Every player plays everything, in turns." : "What is ticked on several players takes turns."} A block of commercials or news stays on its players, with its jingles. One player can fade from one item into the next.</p>
      </div>
    </section>
  );
}

function Video() {
  const { video, sources, outputs } = useStudio();
  const busy = outputs.some((o) => o.kind === "video" && o.on);
  const change = (on) => (on || !busy || window.confirm("Screens and video streams stop at once. The radio plays on. Go on?")) && act("set_video", { on });
  return (
    <section className="pane players" aria-label="Video">
      <div className="H"><h1>Video</h1><span className="r" /><Switch label="Video" on={video} onChange={change} /></div>
      <p className="hint">{video ? "Add a video output on the page Outputs. The sources of Clara Frames Studio are in the database on the page On air." : "Video is off. Turn it on to play films, show cameras and send pictures to a screen, a stream or Clara Frames Studio."}</p>
      {video && <><div className="H sub"><h1>Clara Frames Studio</h1><span className="r" /><span className="dim">{sources.there ? "Open on this computer" : "Not open on this computer"}</span></div>
        <div className="rows vs">{sources.rows.map((s) => <div key={`${s.computer}|${s.id}`} className="R"><SourceIcon kind={s.kind} /><b className="el">{s.name}</b><span className="dim el">{aboutSource(s)}</span></div>)}
          {!sources.there && <p className="hint">Open Clara Frames Studio to use its cameras, NDI, SDI, streams and overlays. The radio never depends on it.</p>}</div></>}
    </section>
  );
}

export default function Settings({ tab = null, cloud }) {
  const [page, setPage] = useState(tab || "cards");
  const { outputs, headphones, watchdog, me, video, console: desk, web } = useStudio();
  const [cards, again] = useAnswer("devices", {}, []);
  const radio = outputs.filter((o) => o.kind === "soundcard");
  const change = (o) => (device) => (o.state === "stopped" || window.confirm(`${o.name} is silent for a moment while it changes. Go on?`)) && act("save_output", { id: o.id, device });
  return (
    <div className="page">
      <Head title="Settings" sub={`Version ${useVersion()}`}>{page === "cards" && !web && <Btn onClick={again}>Look for sound cards again</Btn>}</Head>
      <Tabs value={page} options={[["cards", "Sound cards"], ["players", "Players"], ...(video === undefined || web ? [] : [["video", "Video"]]), ...(desk ? [["console", "Mixing console"]] : []), ...(web ? [] : [["locations", "Locations"]]), ...(me?.admin ? [["accounts", "Accounts"]] : [])]} onChange={setPage} />
      {page === "players" ? <Players /> : page === "video" ? <Video /> : page === "locations" ? <Locations cloud={cloud} /> : page === "console" && desk && !web ? <Console /> : page === "accounts" && me?.admin ? <Accounts cloud={cloud} /> : web ? <NeedsProgram /> :
      <div className="duo set2">
        <section className="pane" aria-label="Sound cards"><div className="H"><h1>Sound cards</h1></div><div className="rows">
          {radio.map((o) => <Card key={o.id} name={o.name} about="Output on air" value={o.device} onChange={change(o)} test={o.state === "stopped"} />)}
          {!radio.length && <p className="hint">Add a sound card on the page Outputs first.</p>}
          <Card name="Headphones" about="Listening before it is on air" value={headphones} none="Off" windows="default" onChange={(device) => act("set_headphones", { device })} test />
          <Card name="Backup" about="Plays when the sound card on air disappears" value={watchdog.backup} onChange={(backup) => act("set_watchdog", { backup })} test />
        </div></section>
        <section className="pane" aria-label="Drivers"><div className="H"><h1>Drivers on this computer</h1></div><div className="rows">
          {MAKES.filter(([id]) => HELP[id] || cards?.some((c) => (c.make || c.driver) === id)).map(([id, name]) => {
            const own = (cards || []).filter((c) => (c.make || c.driver) === id);
            return <div key={id} className="R dv"><span className="mkn"><Maker id={id} /><b>{name}</b></span><span className="dim">{own.length ? own.map((c) => `${c.name}${c.driver === "asio" ? " (ASIO)" : ""}`).join(", ") : cards ? HELP[id] : ""}</span><span className="ra">{own.length ? <Check size={18} aria-label="Found" /> : <span className="dim">{cards ? "Not found" : ""}</span>}</span></div>;
          })}</div></section>
      </div>}
    </div>
  );
}
