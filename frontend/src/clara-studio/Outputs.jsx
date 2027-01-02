import { useEffect, useRef, useState } from "react";
import { Check, Globe, Headphones, LoaderCircle, Mic, Plus, Settings2, ShieldAlert, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { BANDS, LOUDNESS, PRESETS, preset } from "@/lib/processing";
import { act, say, useAnswer, useNow, useStudio, useVersion } from "./connection";
import { newer } from "./Update";
import { Btn, Choice, Dialog, Field, Head, Picker, Switch, Tabs, clock } from "./parts";
import { CardPicker, cardName } from "./Cards";
import { NeedsProgram } from "./Browser";
import Routing from "./Routing";
import Quality from "./Quality";
import Guard from "./Guard";
import { TemplateDialog } from "./Scheduler";
import { Live, Shows, VideoFields, videoText } from "./Video";
import { LargeMeters, SmallMeters } from "./Meters";

const signed = (v) => `${v > 0 ? "+" : ""}${v} dB`;
const presetName = (name) => PRESETS[name]?.label || (name === "custom" ? "Own settings" : name);

function Slide({ label, value, text, onChange, onDone, ...rest }) {
  return <label className="sl"><input type="range" aria-label={label} value={value} style={{ "--v": `${((value - rest.min) / (rest.max - rest.min)) * 100}%` }} {...rest} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onDone} onKeyUp={onDone} /><span className="n">{text}</span></label>;
}

function Processing({ output, onClose }) {
  const { presets } = useStudio();
  const [form, setForm] = useState(output.processing);
  const last = useRef(form);
  const [naming, setNaming] = useState(null);
  const show = (next) => { last.current = next; setForm(next); };
  const send = () => act("set_processing", { id: output.id, ...last.current });
  const save = (next) => { show(next); send(); };
  const own = (changes) => ({ ...form, ...changes, preset: "custom" });
  const band = (i, change) => show(own({ bands: form.bands.map((b, n) => (n === i ? { ...b, ...change } : b)) }));
  const names = [...Object.keys(PRESETS), ...Object.keys(presets)];
  const choose = (name) => save({ ...(PRESETS[name] ? preset(name) : { ...presets[name], preset: name }), on: form.on });
  const keep = async (e) => {
    e.preventDefault();
    const name = naming.trim();
    if (PRESETS[name.toLowerCase()] || name === "custom") { say("This name is taken", true); return; }
    if ((await act("save_preset", { name, settings: form })) !== undefined) { save({ ...form, preset: name }); setNaming(null); }
  };
  return (
    <Dialog wide title="Audio processing" sub={output.name} onClose={onClose} extra={<Switch label="Audio processing" on={form.on} onChange={(on) => save({ ...form, on })} />}>
      <LargeMeters id={output.id} on={form.on && output.state === "running"} />
      <div className={form.on ? "" : "quiet"}>
        <div className="grid2 top0">
          <Field label="Preset"><Picker value={names.includes(form.preset) ? form.preset : "custom"} options={[...names.map((n) => [n, presetName(n)]), ...(names.includes(form.preset) ? [] : [["custom", "Own settings"]])]} onChange={(n) => names.includes(n) && choose(n)} /></Field>
          <Field label="Loudness"><Picker value={String(form.loudness)} options={LOUDNESS.map(([v, t]) => [String(v), t])} onChange={(v) => save(own({ loudness: v === "null" ? null : Number(v) }))} /></Field>
        </div>
        <div className="bs"><div className="dim"><span /><span>Compression</span><span>Volume</span><span>Limiter</span></div>
          {BANDS.map(([name], i) => { const b = form.bands[i]; return <div key={name}><b>{name}</b>
            <Slide label={`Compression of ${name}`} min={0} max={100} step={1} value={b.amount} text={`${Math.round(b.amount)}%`} onChange={(amount) => band(i, { amount })} onDone={send} />
            <Slide label={`Volume of ${name}`} min={-9} max={9} step={0.5} value={b.gain} text={signed(b.gain)} onChange={(gain) => band(i, { gain })} onDone={send} />
            <Slide label={`Limiter of ${name}`} min={-30} max={0} step={0.5} value={b.limit} text={b.limit ? `${b.limit} dB` : "Off"} onChange={(limit) => band(i, { limit })} onDone={send} /></div>; })}</div>
        <div className="row opts"><span className="row g10"><Switch label="Even out the volume" on={form.level} onChange={(level) => save(own({ level }))} />Even out the volume</span><span className="row g10"><Switch label="Remove rumble" on={form.rumble} onChange={(rumble) => save(own({ rumble }))} />Remove rumble</span>
          <span className="row g10 r">Stereo width<span className="wd"><Slide label="Stereo width" min={0} max={150} step={5} value={form.width} text={form.width ? `${form.width}%` : "Mono"} onChange={(width) => show(own({ width }))} onDone={send} /></span></span></div>
      </div>
      {naming === null ? <div className="row g10 end"><Btn onClick={() => setNaming("")}>Save as preset</Btn>{presets[form.preset] && <Btn round aria-label={`Remove the preset ${form.preset}`} onClick={() => window.confirm(`Remove the preset ${form.preset}?`) && act("save_preset", { name: form.preset })}><Trash2 size={16} /></Btn>}<span className="r" /><Btn primary onClick={onClose}>Done</Btn></div>
        : <form className="row g10 end" onSubmit={keep}><input autoFocus aria-label="Name of the preset" placeholder="Name of the preset" maxLength={30} value={naming} onChange={(e) => setNaming(e.target.value)} /><Btn onClick={() => setNaming(null)}>Cancel</Btn><Btn primary type="submit" disabled={!naming.trim()}>Save</Btn></form>}
    </Dialog>
  );
}

function OutputDialog({ output, onClose }) {
  const { video: pictures, web } = useStudio();
  const [form, setForm] = useState(output ? { goes: "screen", ...output, password: "", still: undefined, lead: String(output.lead) } : { goes: "screen", screen: "", size: "1080", fps: 50, video_bitrate: 6000, name: "", kind: "icecast", device: "", url: "", user: "source", password: "", format: "mp3", bitrate: 192, lead: "0", server: "icecast", sid: 1, listen: "", check: true });
  const [busy, setBusy] = useState(false);
  const set = (name) => (e) => setForm({ ...form, [name]: e?.target ? e.target.value : e });
  const card = form.kind === "soundcard";
  const video = form.kind === "video";
  const browser = form.kind === "browser";
  const shout = form.server !== "icecast";
  const version = useVersion();
  const old = form.kind === "icecast" && form.server === "shoutcast2" && !!version && newer("1.11.0", version); // the page on the site can be newer than the program that it steers
  const screen = video && form.goes === "screen";
  const save = async (e) => {
    e.preventDefault();
    const lead = Number(String(form.lead).replace(",", "."));
    if (!Number.isFinite(lead)) { say("Write the delay in seconds, like 9.5", true); return; }
    setBusy(true);
    const { name, kind, device, url, user, password, format, bitrate, goes, size, fps, still, idle, server, sid, listen, check } = form;
    const picture = { goes, still, idle: idle || null, ...(screen ? { screen: form.screen } : goes === "frames" ? { size, fps: Number(fps) } : { url, password, size, fps: Number(fps), video_bitrate: Number(form.video_bitrate) }) };
    const done = await act("save_output", { id: output?.id, name: name || (card ? "Radio" : screen ? "Studio screen" : form.goes === "frames" ? "Clara Frames Studio" : video ? "Online TV" : "Stream"), kind, lead, ...(video ? picture : card ? { device } : browser ? {} : { url, user, password, format, bitrate: Number(bitrate), server, ...(shout ? { sid: Number(sid) || 1 } : {}), listen, check }) });
    setBusy(false);
    if (done) onClose();
  };
  const remove = async () => { if (window.confirm(`Remove ${output.name}? It stops at once.`) && (await act("remove_output", { id: output.id })) !== undefined) onClose(); };
  return (
    <Dialog title={output ? output.name : "Add an output"} onClose={onClose}><form onSubmit={save} autoComplete="off">
      {!output && !web && <Choice value={form.kind} options={[["icecast", "Stream"], ["soundcard", "Sound card"], ...(pictures ? [["video", "Video"]] : [])]} onChange={set("kind")} />}
      <Field label="Name"><input value={form.name} maxLength={60} placeholder={card ? "Radio" : screen ? "Studio screen" : form.goes === "frames" ? "Clara Frames Studio" : video ? "Online TV" : "Webstream"} onChange={set("name")} /></Field>
      {video ? <VideoFields form={form} setForm={setForm} output={output} /> : card ? <Field label="Sound card"><CardPicker value={form.device} onChange={set("device")} /></Field> : !browser && <>
        <div className="grid2"><Field label="Server"><Picker value={form.server} options={[["icecast", "Icecast"], ["shoutcast2", "SHOUTcast 2"], ["shoutcast", "SHOUTcast 1"]]} onChange={set("server")} /></Field>
          <Field label={shout ? "Server and port" : "Link of the server"}><input value={form.url} placeholder={shout ? "stream.example.com:8000" : "https://stream.example.com:8000/radio"} spellCheck={false} onChange={set("url")} /></Field>
          {shout && <Field label="Stream number (SID)"><input className="n" value={form.sid ?? 1} inputMode="numeric" onChange={set("sid")} /></Field>}
          <Field label={form.server === "shoutcast" ? "User, not needed" : shout ? "User, only for a DJ account" : "User"}><input value={form.user} autoComplete="off" onChange={set("user")} /></Field><Field label="Password"><input type="password" autoComplete="new-password" value={form.password} placeholder={output?.has_password ? "Not changed" : ""} onChange={set("password")} /></Field>
          <Field label="Sound"><Picker value={form.format} options={[["mp3", "MP3"], ["aac", "AAC"]]} onChange={set("format")} /></Field><Field label="Quality"><Picker value={form.bitrate} options={[64, 96, 128, 160, 192, 256, 320].map((b) => [b, `${b} kbps`])} onChange={set("bitrate")} /></Field></div>
        {old && <p className="note" role="status"><b>SHOUTcast 2 needs Clara Studio 1.11 or newer.</b> <span className="dim">The computer of the studio still has version {version}. Install the update there first.</span></p>}
        <div className="row g10 chk"><Switch label="Watch the quality" on={form.check} onChange={set("check")} /><span><b>Watch the quality</b><span className="dim blk">Clara Studio listens to the stream itself, and warns you when nobody can hear it</span></span></div>
        {form.check && <Field label={shout ? "Link where people listen" : "Link where people listen, if it is another one"}><input value={form.listen} placeholder={shout ? "Without it Clara Studio only watches what it sends" : form.url || "https://stream.example.com/radio.mp3"} spellCheck={false} onChange={set("listen")} /></Field>}</>}
      {!browser && <><Field label={`Delay until people ${video ? "see" : "hear"} it, in seconds`}><input className="n" value={form.lead} inputMode="decimal" onChange={set("lead")} /></Field>
      <p className="dim note2">{form.goes === "frames" ? "Picture and sound start so much earlier there. Use 0 when Clara Frames Studio is heard at the same time." : screen ? "The picture starts so much earlier. Its sound comes from the other outputs." : video ? "Picture and sound start so much earlier, together. With Measure delay a microphone finds it for you." : web ? "This output starts so much earlier." : "This output starts so much earlier. With Measure delay a microphone finds it for you."}</p></>}
      <div className="row g10 end">{output && !browser && <Btn onClick={remove}><Trash2 size={16} />Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={busy || old}>Save</Btn></div>
    </form></Dialog>
  );
}

function MeasureDialog({ output, onClose }) {
  const [device, setDevice] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState(null);
  const start = async () => { setBusy(true); setFound((await act("measure", { id: output.id, device })) || null); setBusy(false); };
  return (
    <Dialog title="Measure delay" sub={output.name} onClose={onClose}>
      <p className="note2">Play {output.name} on a radio or phone, the way people hear it. Hold it next to the microphone of this computer while a song is on air.</p>
      <Field label="Microphone"><CardPicker source value={device} onChange={setDevice} /></Field>
      {found && <p className="note"><b>{found.lead.toFixed(2)} seconds.</b> <span className="dim">{output.name} now starts that much earlier.</span></p>}
      <div className="row g10 end"><Btn onClick={onClose}>{found ? "Done" : "Cancel"}</Btn><Btn primary disabled={busy} onClick={start}>{busy ? <><LoaderCircle size={17} className="spin" />Listening for 15 seconds</> : <><Mic size={17} />{found ? "Again" : "Measure"}</>}</Btn></div>
    </Dialog>
  );
}

const STATES = { running: ["Running", Check], starting: ["Connecting", LoaderCircle], stopped: ["Off", null], retrying: ["Connecting again", TriangleAlert], standby: ["Stands by", null] };

function Streams() {
  const { outputs, headphones, web } = useStudio();
  const [dialog, setDialog] = useState(null); // [kind, id]
  const [cards] = useAnswer("devices", {}, []);
  const chosen = outputs.find((o) => o.id === dialog?.[1]);
  const close = () => setDialog(null);
  return (
    <>
      <div className="outs scroll">
        {!outputs.length && <p className="hint">Nothing goes out yet. Add the sound card to the transmitter, or a stream.</p>}
        {outputs.map((o) => {
          const [label, Icon] = STATES[o.state] || STATES.starting;
          return (
            <section key={o.id} className="outb" aria-label={o.name}><div className="out">
              {o.kind === "browser" ? <Globe size={24} /> : <Switch label={`${o.name} on air`} on={o.on} onChange={(on) => (on || window.confirm(`Stop ${o.name}? ${o.goes === "screen" ? "The screen goes back to Windows." : "Listeners hear nothing."}`)) && act("switch_output", { id: o.id, on })} />}
              <div className="el on0"><b className="on1 el blk">{o.name}</b><div className="dim el">{o.kind === "video" ? videoText(o) : o.kind === "browser" ? "Everybody who has this page open" : o.kind === "soundcard" ? cardName(o.device, cards) : `${{ shoutcast: "SHOUTcast 1", shoutcast2: `SHOUTcast 2, SID ${o.sid}` }[o.server] || "Icecast"}, ${o.format.toUpperCase()} ${o.bitrate} kbps`}</div></div>
              {o.kind !== "browser" && <div className="early"><span className="cn n">{o.lead.toFixed(o.lead && o.lead < 10 ? 2 : 1).replace(/(\.\d)0$/, "$1")} s</span><span className="dim" title={o.with_live ? "Live sound can go to this output, so it does not start earlier" : o.catching_up ? "Somebody pressed a button, so this stream waits for the next song that starts by itself to be earlier again" : "This output starts so much earlier, so people hear it on time"}>{o.with_live ? "not used, live" : o.catching_up ? "catching up" : "earlier"}</span>
                {o.catching_up && !o.with_live && <Btn title="The delay counts at once. Listeners miss a few seconds of what plays now" onClick={() => act("catch_up", { id: o.id })}>Now</Btn>}</div>}
              {o.kind === "video" && o.state === "running" && <Live id={o.id} label={`The picture of ${o.name}`} />}
              {o.kind === "video" && <Shows output={o} />}
              {o.goes !== "screen" && <span className="row g10 ap"><Switch label={`Audio processing of ${o.name}`} on={o.processing.on} onChange={(on) => act("set_processing", { id: o.id, on })} /><b>Audio processing</b></span>}
              <span className={`ok ${["running", "standby"].includes(o.state) ? "" : "strong"}`} title={o.error || ""}>{Icon && <Icon size={17} className={o.state === "starting" ? "spin" : ""} />}<span className="el">{o.backup ? "On the backup" : o.error && o.state !== "running" ? o.error : label}</span></span>
              {!web && !["screen", "frames"].includes(o.goes) && <Btn disabled={o.state !== "running"} onClick={() => setDialog(["measure", o.id])}>Measure delay</Btn>}<Btn round aria-label={`Settings of ${o.name}`} onClick={() => setDialog(["edit", o.id])}><Settings2 size={18} /></Btn></div>
              {o.processing.on && o.goes !== "screen" && <div className="proc"><b className="el">{presetName(o.processing.preset)}</b><SmallMeters id={o.id} /><Btn onClick={() => setDialog(["processing", o.id])}>Edit</Btn></div>}
              {o.on && <Quality own name={o.name} quality={o.quality} />}
            </section>
          );
        })}
        {web ? <NeedsProgram /> : <div className="phones"><Headphones size={18} /><span>Headphones, for listening before it is on air</span><CardPicker label="Headphones" value={headphones} none="Off" windows="default" onChange={(device) => act("set_headphones", { device })} /></div>}
      </div>
      {dialog?.[0] === "processing" && chosen && <Processing output={chosen} onClose={close} />}
      {dialog?.[0] === "edit" && chosen && <OutputDialog output={chosen} onClose={close} />}
      {dialog?.[0] === "measure" && chosen && <MeasureDialog output={chosen} onClose={close} />}
    </>
  );
}

const lasting = (s) => { const d = Math.floor(s / 86400); const h = Math.floor(s / 3600) % 24; const m = Math.floor(s / 60) % 60; return d ? `${d} ${d > 1 ? "days" : "day"} and ${h} hours` : h ? `${h} hours and ${m} minutes` : m ? `${m} minutes` : "less than a minute"; };

function Watchdog() {
  const state = useStudio();
  const time = useNow(1000);
  const { watchdog: dog, events, outputs } = state;
  const [editing, setEditing] = useState(false);
  const template = dog.plays === "template";
  const active = dog.on.silence || dog.on.empty;
  const broken = (o) => o.on && !["running", "standby"].includes(o.state);
  const wrong = state.guard?.over ? "Clara Studio took over" : state.emergency ? "The watchdog is playing" : outputs.find(broken) ? `${outputs.find(broken).name} is not running` : active && !state.emergency_ready ? "There is no music yet" : "";
  const Shield = wrong ? ShieldAlert : ShieldCheck;
  const rows = [
    ["silence", "No sound for", <Picker key="s" label="Seconds without sound" value={dog.silence} options={[...new Set([3, 5, 8, 10, 15, 30, dog.silence])].sort((a, b) => a - b).map((s) => [s, `${s} seconds`])} onChange={(silence) => act("set_watchdog", { silence: Number(silence) })} />, template ? "The template starts" : "Emergency music starts"],
    ["empty", "Nothing is left to play", `After ${dog.silence} seconds of silence`, template ? "The template starts" : "Emergency music starts"],
    ["player", "A player stops by itself", "At once", "The next item starts"],
    [null, "Clara Studio crashes", "At once", "Restarts and goes on at the right place"],
    ["stream", "A stream drops", "At once", "Warns you, and connects again until it works"],
    ["file", "A file is missing or broken", "Before it plays", "Skips it and warns you"],
    ["device", "The sound card disappears", "At once", dog.on.device ? <CardPicker key="b" label="Backup sound card" value={dog.backup} onChange={(backup) => act("set_watchdog", { backup })} /> : "Switches to the backup sound card"]].slice(0, state.web ? -1 : undefined);
  return (
    <div className="scroll">
      <section className="outb"><div className="out"><Shield size={34} color={wrong ? "#e5453a" : undefined} /><div className="grow"><b className="on1">{wrong || (active ? "Everything is running" : "The watchdog is off")}</b>
        <div className="dim">{!active ? "Nothing starts by itself when it goes silent or when the playlist is empty" : !state.emergency_ready ? "Import music on the page Database" : state.since ? `Clara Studio runs for ${lasting(time - state.since)}` : ""}</div></div>
        <Btn disabled={!active || !state.emergency_ready || !!state.emergency} onClick={() => window.confirm("The watchdog starts for real, on every output. Go on?") && act("test_watchdog")}>Test the watchdog</Btn>
        <Switch label="Watchdog" on={active} onChange={(on) => act("set_watchdog", { on: { silence: on, empty: on } })} /></div>
        {active && dog.plays && <div className="out dogs"><div className="grow"><b>What the watchdog plays</b><div className="dim">{template ? "Chosen from the database with your template, until there is something to play again" : "The files under Emergency, until the playlist goes on"}</div></div>
          {template && <Btn onClick={() => setEditing(true)}>Edit template</Btn>}
          <Choice value={template} options={[[false, "Emergency music"], [true, "Template"]]} onChange={(on) => (on && !dog.template.length ? setEditing(true) : act("set_watchdog", { plays: on ? "template" : "music" }))} /></div>}</section>
      <Guard />
      <div className="rows">{rows.map(([key, what, when, then]) => <div key={what} className="R dg"><b>{what}</b><span className="dim">{when}</span><span>{then}</span>{key ? <Switch label={what} on={dog.on[key]} onChange={(on) => act("set_watchdog", { on: { [key]: on } })} /> : <span className="dim">Always</span>}</div>)}</div>
      <div className="H sub"><h1>Last events</h1></div>
      <div className="rows">{!events.length && <p className="hint">Nothing happened yet.</p>}
        {events.map((e, n) => <div key={`${e.at}-${n}`} className="R ev"><span className="dim n">{new Date(e.at * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long" })} {clock(e.at)}</span><b className="el">{e.what}</b><span className="dim el">{e.then}</span></div>)}</div>
      {editing && <TemplateDialog watchdog onClose={() => setEditing(false)} />}
    </div>
  );
}

export default function Outputs({ first }) {
  const [tab, setTab] = useState(first || "streams");
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (first) setTab(first); }, [first]);
  return (
    <div className="page">
      <Head title="Outputs"><Tabs value={tab} onChange={setTab} options={[["streams", "Streams"], ["routing", "Routing"], ["watchdog", "Watchdog"]]} />{tab === "streams" && <Btn primary onClick={() => setAdding(true)}><Plus size={17} />Add output</Btn>}</Head>
      {tab === "streams" ? <Streams /> : tab === "routing" ? <Routing /> : <Watchdog />}
      {adding && <OutputDialog onClose={() => setAdding(false)} />}
    </div>
  );
}
