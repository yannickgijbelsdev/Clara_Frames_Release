import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Trash2, X } from "lucide-react";
import { Pick, Range, Row, Toggle } from "@/components/fields";
import { ImageUpload } from "@/components/ImageUpload";
import { ItemFields } from "@/components/screens/ItemsEditor";
import { Input } from "@/components/ui/input";
import { elementLabel } from "@/lib/elementDefs";
import { newItem } from "@/lib/screens";
import { WEEK } from "@/lib/flow";
import { BLOCKS } from "@/lib/show";

const Hint = ({ children, tone = "text-zinc-500" }) => <p className={`text-xs ${tone}`}>{children}</p>;
const To = ({ to, children }) => <Link to={to} className="text-brand-600 font-medium">{children}</Link>;

// While typing, the text stays as typed; only numbers within the limits are passed on.
function Num({ value, onChange, unit, min = 0, max = 86400, testId }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((t) => (Number(t) === value && t !== "" ? t : String(value))); }, [value]);
  return (
    <div className="flex items-center gap-2">
      <Input type="number" min={min} max={max} value={text} data-testid={testId} className="w-24" onBlur={() => setText(String(value))}
        onChange={(e) => { setText(e.target.value); const v = parseFloat(e.target.value); if (v >= min && v <= max) onChange(v); }} />
      <span className="text-sm text-zinc-500">{unit}</span>
    </div>
  );
}

const Between = ({ b, set }) => (
  <Row label="Between">
    <div className="flex items-center gap-2">
      <Input type="time" value={b.begin} onChange={(e) => set({ begin: e.target.value })} className="min-w-0 px-2" aria-label="From" />
      <span className="text-sm text-zinc-500">and</span>
      <Input type="time" value={b.end} onChange={(e) => set({ end: e.target.value })} className="min-w-0 px-2" aria-label="To" />
    </div>
  </Row>
);

const chip = (on) => `h-8 px-2.5 rounded-full text-xs font-medium transition-colors ${on ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`;

function Days({ b, set }) {
  const toggle = (id) => { const next = b.days.includes(id) ? b.days.filter((d) => d !== id) : [...b.days, id]; set({ days: next.length === 7 ? [] : next }); };
  return (
    <Row label="Days">
      <div className="flex flex-wrap gap-1">
        <button type="button" aria-pressed={!b.days.length} onClick={() => set({ days: [] })} className={chip(!b.days.length)}>Every day</button>
        {WEEK.map((d) => <button key={d.id} type="button" aria-pressed={b.days.includes(d.id)} onClick={() => toggle(d.id)} className={chip(b.days.includes(d.id))}>{d.label}</button>)}
      </div>
    </Row>
  );
}

function Times({ b, set }) {
  // A half-typed time stays here until it is complete, the server only takes whole ones.
  const [list, setList] = useState(b.times.length ? b.times : [""]);
  const change = (next) => { setList(next); set({ times: next.filter(Boolean) }); };
  return (
    <Row label="Times">
      <div className="space-y-1.5">
        {list.map((t, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <Input type="time" value={t} data-testid={`show-time-${i}`} onChange={(e) => change(list.map((x, k) => (k === i ? e.target.value : x)))} />
            <button type="button" aria-label={`Remove ${t}`} onClick={() => change(list.filter((_, k) => k !== i))} className="w-9 h-9 shrink-0 rounded-full text-zinc-500 hover:bg-rose-50 hover:text-rose-600 flex items-center justify-center"><X className="w-4 h-4" /></button>
          </div>
        ))}
        <button type="button" onClick={() => setList([...list, ""])} className="h-9 px-3 rounded-full border border-dashed border-zinc-300 text-xs font-medium text-zinc-600 hover:bg-zinc-50">+ Add time</button>
      </div>
    </Row>
  );
}

/** A field of a source, and what to look for in it. */
function DataFields({ b, set, lib, words }) {
  const usable = lib.sources.filter((s) => s.fields?.length);
  const source = usable.find((s) => s.id === b.source_id);
  const now = lib.values[`${b.source_id}:${b.field}`];
  if (!usable.length) return <Hint>There is no data yet. Add a source on the <To to="/sources">API Sources</To> page.</Hint>;
  return (
    <>
      <Pick label="Source" value={b.source_id || undefined} testId="show-source" options={usable.map((s) => [s.id, s.name])}
        onChange={(id) => { const s = usable.find((x) => x.id === id); set({ source_id: id, field: (s.fields.find((f) => f.key === "title") || s.fields[0]).key }); }} />
      {source && <Pick label="Field" value={b.field || undefined} onChange={(field) => set({ field })} testId="show-field" options={source.fields.filter((f) => f.key).map((f) => [f.key, f.label || f.key])} />}
      {source && <Hint>Now: <span className="text-zinc-900">{now === undefined || now === null || now === "" ? "empty" : String(now)}</span></Hint>}
      <Pick label="When it" value={b.match} onChange={(match) => set({ match })} options={[["change", words.change], ["equals", words.equals], ["contains", "contains"]]} />
      {b.match !== "change" && <Row label="Text"><Input value={b.value} maxLength={500} onChange={(e) => set({ value: e.target.value })} data-testid="show-value" /></Row>}
    </>
  );
}

/** Choose an input or output of a studio computer, or of the vMix on it. */
function StudioPick({ b, set, lib, label, which }) {
  const { studios, old } = lib.studio;
  const many = studios.length > 1;
  const key = (computer, vmix, id) => JSON.stringify([computer, vmix, id]);
  const options = [];
  studios.forEach((s) => {
    const add = (vmix, i) => options.push({ key: key(s.computer, vmix, i.id), text: [i.name, vmix && "vMix", many && s.computer].filter(Boolean).join(" · "), patch: { computer: s.computer, vmix, target: i.id, target_name: i.name } });
    if (which === "outputs") {
      s.outputs.forEach((i) => add(false, i));
      if (s.vmix) { add(true, { id: "streaming", name: "Stream" }); add(true, { id: "recording", name: "Recording" }); }
    } else {
      s.inputs.filter((i) => i[which]).forEach((i) => add(false, i));
      (s.vmix || []).filter((i) => i[which]).forEach((i) => add(true, i));
    }
  });
  const value = b.target ? key(b.computer, b.vmix, b.target) : undefined;
  if (value && !options.some((o) => o.key === value)) options.push({ key: value, text: `${b.target_name || "Unknown"} (gone)`, patch: {} });
  return (
    <>
      {options.length > 0 && <Pick label={label} value={value} testId="show-target" options={options.map((o) => [o.key, o.text])} onChange={(v) => set(options.find((o) => o.key === v).patch)} />}
      {old.length > 0 && <Hint tone="text-amber-700">Clara Frames Studio on {old.join(", ")} needs an update before a show can use it. <To to="/studio">Open Studio</To></Hint>}
      {!options.length && !old.length && <Hint>Nothing to choose yet. Start Clara Frames Studio on the studio computer and open the <To to="/studio">Studio</To> page there once. Its cameras, sound and the inputs of vMix then appear here, also when the Studio is off.</Hint>}
    </>
  );
}

function ComputerPick({ b, set, lib }) {
  const { studios } = lib.studio;
  const options = studios.flatMap((s) => [[JSON.stringify([s.computer, false]), `Studio on ${s.computer}`], ...(s.vmix && b.do === "follow" ? [[JSON.stringify([s.computer, true]), `vMix on ${s.computer}`]] : [])]);
  if (!options.length) return <StudioPick b={b} set={set} lib={lib} which="picture" />;
  return <Pick label="Where" value={b.computer ? JSON.stringify([b.computer, b.vmix]) : undefined} options={options} testId="show-computer" onChange={(v) => { const [computer, vmix] = JSON.parse(v); set({ computer, vmix }); }} />;
}

function Stay({ b, set, forever }) {
  return (
    <>
      <Row label="Stays">
        <Num value={b.seconds} onChange={(seconds) => set({ seconds })} unit="seconds" testId="show-seconds" />
      </Row>
      <Hint>{b.seconds ? "Use 0 to let it stay." : forever}</Hint>
      {b.seconds > 0 && <Toggle label="Go on with the next block meanwhile" checked={b.go_on} onChange={(go_on) => set({ go_on })} testId="show-go-on" />}
    </>
  );
}

const OverTalk = ({ b, set }) => (
  <>
    <Toggle label="Also while someone speaks" checked={b.over_talk} onChange={(over_talk) => set({ over_talk })} testId="show-over-talk" />
    <Hint>{b.over_talk ? "Comes on screen right away, also just after a cut by hand." : "Waits until nobody speaks, and until five minutes after a cut by hand."}</Hint>
  </>
);

function OnScene({ b, set, lib }) {
  const player = b.type === "player";
  const pan = b.kind === "overlay" && lib.overlays.find((p) => p.id === b.ref);
  const texts = (pan?.elements || []).filter((e) => e.type === "text" && !e.hidden);
  const list = player ? lib.designs : lib.overlays;
  const setUrl = (url) => {
    set({ url });
    if (b.kind !== "video" || !url) return;
    // A video gets its own length to start with.
    const v = document.createElement("video");
    v.preload = "metadata"; v.src = url;
    v.onloadedmetadata = () => { if (Number.isFinite(v.duration)) set({ seconds: Math.round(v.duration * 10) / 10 }); };
  };
  return (
    <>
      <Pick label="What to do" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["show", player ? "Play" : "Show"], ["hide", "Take off"]]} />
      {lib.scenes.length ? <Pick label="In scene" value={b.scene_id || undefined} onChange={(scene_id) => set({ scene_id })} testId="show-scene" options={lib.scenes.map((s) => [s.id, s.name])} />
        : <Hint>Make a <To to="/scenes">scene</To> first and use it in vMix or the Studio.</Hint>}
      {b.do === "hide" ? (
        <Pick label="What" value={b.ref || "all"} onChange={(v) => set({ ref: v === "all" ? "" : v })} options={[["all", "Everything this show put there"], ...list.map((d) => [d.id, d.name || "Untitled"])]} />
      ) : (
        <>
          {player && <Pick label="What plays" value={b.kind} onChange={(kind) => set({ kind, ref: "", url: "" })} testId="show-kind" options={[["now_playing", "Now playing design"], ["video", "Video"], ["image", "Image"]]} />}
          {b.kind === "overlay" && (list.length ? <Pick label="Overlay" value={b.ref || undefined} onChange={(ref) => set({ ref, texts: {} })} testId="show-ref" options={list.map((d) => [d.id, d.name || "Untitled"])} />
            : <Hint>Design one on the <To to="/overlays">Overlays</To> page first.</Hint>)}
          {b.kind === "now_playing" && (list.length ? <Pick label="Design" value={b.ref || undefined} onChange={(ref) => set({ ref })} testId="show-ref" options={list.map((d) => [d.id, d.name || "Untitled"])} />
            : <Hint>Make one on the <To to="/now-playing">Now playing</To> page first.</Hint>)}
          {b.kind === "image" && <Row label="Image"><ImageUpload value={b.url} onChange={setUrl} testid="show-image" /></Row>}
          {b.kind === "video" && <Row label="Video"><ImageUpload value={b.url} onChange={setUrl} testid="show-video" accept="video/*" maxMB={50} /></Row>}
          {(b.kind === "video" || b.kind === "image") && <Pick label="When the shape differs" value={b.fit} onChange={(fit) => set({ fit })} options={[["contain", "Show everything"], ["cover", "Fill, cut off the edges"]]} />}
          {b.kind === "video" && <>
            <Toggle label="With sound" checked={b.sound} onChange={(sound) => set({ sound })} />
            {b.sound && <Hint>You hear it when the scene is a Web Browser input in vMix. Clara Frames Studio takes no sound from overlays.</Hint>}
          </>}
          {texts.length > 0 && <div className="space-y-2">
            <p className="text-[13px] font-medium text-zinc-700">Text this time</p>
            {texts.map((e) => <Input key={e.id} value={b.texts[e.id] || ""} maxLength={1000} placeholder={e.props?.text || elementLabel(e)} aria-label={elementLabel(e)} data-testid={`show-text-${e.id}`}
              onChange={(x) => { const next = { ...b.texts, [e.id]: x.target.value }; if (!x.target.value) delete next[e.id]; set({ texts: next }); }} />)}
            <Hint>Leave a line empty to keep the text of the design.</Hint>
          </div>}
          <Stay b={b} set={set} forever="Stays until a “Take off” block, or until you stop the show." />
          <OverTalk b={b} set={set} />
        </>
      )}
    </>
  );
}

function Screens({ b, set, lib }) {
  const wall = lib.walls.find((w) => w.id === b.wall_id);
  if (!lib.walls.length) return <Hint>Add your TVs on the <To to="/screens">Screens</To> page first.</Hint>;
  const item = b.item || newItem("now_playing");
  return (
    <>
      <Pick label="What to do" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["show", "Show something"], ["back", "Back to what they normally show"]]} />
      <Pick label="Screens" value={b.wall_id || undefined} onChange={(wall_id) => set({ wall_id, screen_id: "" })} testId="show-wall" options={lib.walls.map((w) => [w.id, w.name])} />
      {wall && wall.screens.length > 1 && <Pick label="Which" value={b.screen_id || "all"} onChange={(v) => set({ screen_id: v === "all" ? "" : v })} testId="show-screen" options={[["all", "One picture over all of them"], ...wall.screens.map((s, i) => [s.id, s.name || `Screen ${i + 1}`])]} />}
      {b.do === "show" && <>
        <ItemFields item={item} set={(p) => set({ item: { ...item, ...p } })} lib={{ now_playing: lib.designs, overlay: lib.overlays, scene: lib.scenes }} fonts={lib.fonts} />
        <Stay b={b} set={set} forever="Stays until another Screens block, or until you stop the show." />
      </>}
    </>
  );
}

function Fields({ b, set, lib }) {
  const { type } = b;
  if (type === "start") return (
    <>
      <Pick label="Starts" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["hand", "When I press Start"], ["times", "At fixed times"], ["every", "Every few minutes"], ["data", "When data changes, like a new song"]]} />
      {b.do === "times" && <><Times key={b.id} b={b} set={set} /><Days b={b} set={set} /></>}
      {b.do === "every" && <><Row label="Every"><Num value={b.minutes} min={1} max={1440} onChange={(v) => set({ minutes: Math.round(v) })} unit="minutes" /></Row><Hint>Counted from midnight, so 15 means :00, :15, :30 and :45.</Hint><Between b={b} set={set} /><Days b={b} set={set} /></>}
      {b.do === "data" && <DataFields b={b} set={set} lib={lib} words={{ change: "changes", equals: "becomes exactly" }} />}
      {b.do !== "hand" && <Hint>Only when “Starts by itself” is on, at the top of the page.</Hint>}
    </>
  );
  if (type === "camera") return (
    <>
      <Pick label="What to do" value={b.do} onChange={(v) => set({ do: v, ...(v === "black" && { vmix: false }) })} testId="show-do" options={[["cut", "Go to a camera"], ["follow", "Follow who speaks"], ["black", "Black"]]} />
      {b.do === "cut" ? <StudioPick b={b} set={set} lib={lib} label="Camera" which="picture" /> : <ComputerPick b={b} set={set} lib={lib} />}
      {b.do !== "follow" && <Toggle label="With a fade" checked={b.fade} onChange={(fade) => set({ fade })} />}
      <Hint>{b.do === "follow" ? "Turns the automatic cuts on, with the microphones and cameras you linked on the Studio page." : b.do === "cut" ? "The automatic cuts stop, so this camera stays. Use “Follow who speaks” to turn them on again." : "The broadcast goes on, without a picture."} When you cut by hand, the show leaves the cameras alone for five minutes.</Hint>
    </>
  );
  if (type === "overlay" || type === "player") return <OnScene b={b} set={set} lib={lib} />;
  if (type === "screens") return <Screens b={b} set={set} lib={lib} />;
  if (type === "flow") return (
    <>
      {lib.flows.length ? <Pick label="Flow" value={b.flow_id || undefined} onChange={(flow_id) => set({ flow_id })} testId="show-flow" options={lib.flows.map((f) => [f.id, f.name])} /> : <Hint>There is no overlay flow yet. Make one on the <To to="/flows">Flows</To> page.</Hint>}
      <Pick label="What to do" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["play", "Play it"], ["stop", "Stop it"]]} />
      {b.do === "play" ? <><Toggle label="Go on with the next block meanwhile" checked={b.go_on} onChange={(go_on) => set({ go_on })} /><OverTalk b={b} set={set} /></>
        : <Hint>It stays off, also for its own triggers, until it is played or resumed.</Hint>}
    </>
  );
  if (type === "sound") return (
    <>
      <StudioPick b={b} set={set} lib={lib} label="Sound of" which="sound" />
      <Pick label="What to do" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["on", "Turn on"], ["off", "Turn off"], ["volume", "Set the volume"]]} />
      {b.do === "volume" && <Range label="Volume" unit="%" min={0} max={100} value={b.volume} onChange={(volume) => set({ volume })} />}
    </>
  );
  if (type === "broadcast") return (
    <>
      <StudioPick b={b} set={set} lib={lib} label="Which" which="outputs" />
      <Pick label="What to do" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["on", "Start"], ["off", "Stop"]]} />
      <Hint>This really goes live, or ends it, without asking again.</Hint>
    </>
  );
  if (type === "wait") return (
    <>
      <Pick label="Wait" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["seconds", "Some seconds"], ["hand", "Until I press Next"], ["time", "Until a time"], ["data", "For data, like a new song"], ["quiet", "Until nobody speaks"]]} />
      {b.do === "seconds" && <Row label="How long"><Num value={b.seconds} onChange={(seconds) => set({ seconds })} unit="seconds" testId="show-seconds" /></Row>}
      {b.do === "time" && <Row label="Until"><Input type="time" value={b.begin} onChange={(e) => set({ begin: e.target.value })} data-testid="show-until" /></Row>}
      {b.do === "data" && <DataFields b={b} set={set} lib={lib} words={{ change: "changes", equals: "is exactly" }} />}
      {b.do === "quiet" && <Hint>Needs Clara Frames Studio, which listens to the microphones.</Hint>}
    </>
  );
  return (
    <>
      <Pick label="Question" value={b.do} onChange={(v) => set({ do: v })} testId="show-do" options={[["data", "What does the data say?"], ["talking", "Is someone speaking?"], ["time", "What time is it?"]]} />
      {b.do === "data" && <DataFields b={b} set={set} lib={lib} words={{ change: "is not empty", equals: "is exactly" }} />}
      {b.do === "time" && <Between b={b} set={set} />}
      <Hint>The show goes on along the line at Yes or at No.</Hint>
    </>
  );
}

/** The settings of one block. */
export default function BlockForm({ block, set, lib, problem, onCopy, onRemove }) {
  const kind = BLOCKS[block.type];
  const small = "w-9 h-9 rounded-full text-zinc-600 flex items-center justify-center";
  return (
    <div className="clara-card p-5" data-testid="block-form">
      <div className="flex items-center gap-3 mb-4">
        <span className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center ${kind.tint}`}><kind.icon className="w-4 h-4" /></span>
        <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">{kind.label}</h2>
        <button type="button" aria-label="Copy this block" title="Copy" onClick={onCopy} className={`${small} hover:bg-zinc-100`} data-testid="block-copy"><Copy className="w-4 h-4" /></button>
        <button type="button" aria-label="Remove this block" title="Remove" onClick={onRemove} className={`${small} hover:bg-rose-50 hover:text-rose-600`} data-testid="block-remove"><Trash2 className="w-4 h-4" /></button>
      </div>
      <div className="space-y-4">
        {problem && <p className="rounded-xl bg-rose-50 p-2.5 text-xs text-rose-700" data-testid="block-problem">{problem}</p>}
        <Fields b={block} set={set} lib={lib} />
        <Row label="Own name (optional)"><Input value={block.name} maxLength={100} placeholder="For example Name of the guest" onChange={(e) => set({ name: e.target.value })} data-testid="block-name" /></Row>
      </div>
    </div>
  );
}
