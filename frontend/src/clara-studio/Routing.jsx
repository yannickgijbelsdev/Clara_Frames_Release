import { useState } from "react";
import { Mic, Plus, Settings2, Trash2, Volume2 } from "lucide-react";
import { BLUE, useBallistics } from "@/components/VUMeter";
import { act, useMeters, useStudio } from "./connection";
import { Btn, Choice, Dialog, Field, LETTERS, playersOf, Switch } from "./parts";
import { CardPicker } from "./Cards";

const loud = (v) => `${v > 0 ? "+" : ""}${Math.round(v)} dB`;

function InputDialog({ input, onClose }) {
  const [form, setForm] = useState(input || { name: "", device: "", when: "live", on: true });
  const save = async (e) => { e.preventDefault(); const { id, name, device, when, on } = form; if (await act("save_input", { id, name, device, when, on })) onClose(); };
  const remove = async () => { if (window.confirm(`Remove ${input.name}?`) && (await act("remove_input", { id: input.id })) !== undefined) onClose(); };
  return (
    <Dialog title={input ? input.name : "Add an input"} onClose={onClose}><form onSubmit={save}>
      <Field label="Name"><input autoFocus value={form.name} maxLength={40} placeholder="Studio microphone" onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="Sound card"><CardPicker source value={form.device} onChange={(device) => setForm({ ...form, device })} /></Field>
      <h2>Opens</h2><Choice value={form.when} options={[["live", "During a Live item"], ["always", "Always"]]} onChange={(when) => setForm({ ...form, when })} />
      <p className="dim note">Live sound comes out 0.4 seconds later. Outputs that it is linked to do not start earlier.</p>
      <div className="row g10 end">{input && <Btn onClick={remove}><Trash2 size={16} />Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={!form.name.trim()}>Save</Btn></div>
    </form></Dialog>
  );
}

function BusDialog({ bus, onClose }) {
  const [name, setName] = useState(bus?.name || "");
  const save = async (e) => { e.preventDefault(); if (await act("save_bus", { id: bus?.id, name })) onClose(); };
  const remove = async () => { if (window.confirm(`Remove ${bus.name}? Its links go too.`) && (await act("remove_bus", { id: bus.id })) !== undefined) onClose(); };
  return (
    <Dialog title={bus ? bus.name : "Add a virtual output"} onClose={onClose}><form onSubmit={save}>
      <Field label="Name"><input autoFocus value={name} maxLength={40} placeholder="Studio" onChange={(e) => setName(e.target.value)} /></Field>
      <p className="dim note2">A virtual output collects sound. Link it to a real output, or to another virtual one.</p>
      <div className="row g10 end">{bus && <Btn onClick={remove}><Trash2 size={16} />Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={!name.trim()}>Save</Btn></div>
    </form></Dialog>
  );
}

function LinkDialog({ from, to, level, onClose }) {
  const [value, setValue] = useState(level);
  const send = (v = value) => act("set_link", { source: from.id, target: to.id, level: v });
  return (
    <Dialog title={`${from.name} to ${to.name}`} onClose={onClose}>
      <Field label="Volume"><span className="sl long"><input type="range" autoFocus aria-label="Volume" min={-40} max={10} step={1} value={value} style={{ "--v": `${((value + 40) / 50) * 100}%` }} onChange={(e) => setValue(Number(e.target.value))} onPointerUp={() => send()} onKeyUp={() => send()} /><span className="n">{loud(value)}</span></span></Field>
      <div className="row g10 end"><Btn onClick={async () => { if ((await act("set_link", { source: from.id, target: to.id, on: false })) !== undefined) onClose(); }}>Unlink</Btn><span className="r" /><Btn primary onClick={onClose}>Done</Btn></div>
    </Dialog>
  );
}

function Level({ id }) {
  const m = useMeters(id);
  const size = useBallistics(Math.min(1, Math.max(0, ((m?.in ?? -90) + 60) / 60))) * 100;
  return <div className="mt lv"><i style={{ left: 0, width: `${size}%`, background: BLUE }} /></div>;
}

export default function Routing() {
  const state = useStudio();
  const { outputs, routing } = state;
  const { inputs, buses, links } = routing;
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);
  const sources = [{ id: "playlist", name: "Playlist" }, ...LETTERS.slice(0, playersOf(state).count).map((l) => ({ id: `player-${l.toLowerCase()}`, name: `Player ${l}` })).filter((p) => Object.values(links).some((l) => p.id in l)), { id: "carts", name: "Carts" }, ...inputs.map((i) => ({ ...i, input: i })), ...buses.map((b) => ({ ...b, bus: b }))];
  const targets = [...outputs.filter((o) => o.goes !== "screen"), ...buses.map((b) => ({ ...b, bus: b }))];
  const press = async (from, to, on) => (on ? setDialog(["link", from, to]) : act("set_link", { source: from.id, target: to.id }));
  return (
    <div className="scroll">
      <div className="row g10 rt-top"><p className="dim">Sound goes from the left to the outputs at the top. Press a circle to link them.</p><span className="r" />{!state.web && <Btn onClick={() => setDialog(["input"])}><Plus size={17} />Input</Btn>}<Btn onClick={() => setDialog(["bus"])}><Plus size={17} />Virtual output</Btn></div>
      <div className="pane rtb"><table><thead><tr><td />{targets.map((t) => <th key={t.id} scope="col"><span className="el">{t.name}</span><span className="dim">{t.bus ? "Virtual" : t.kind === "video" ? "Video" : t.kind === "browser" ? "Browser" : t.kind === "icecast" ? "Stream" : "Sound card"}</span></th>)}</tr></thead>
        <tbody>{sources.map((s) => (
          <tr key={s.id}><th scope="row"><div className="row g10">{s.input ? <Mic size={18} className={s.open ? "" : "faint"} /> : s.bus ? <Volume2 size={18} /> : null}<span className="el"><span className="el blk">{s.name}</span>
            {s.input && <span className="dim el blk">{s.state === "running" ? (!s.on ? "Off" : s.open ? "Open" : "Waits for a Live item") : s.error || "Connecting"}</span>}{s.bus && <span className="dim blk">Virtual</span>}</span>
            <span className="r" />{s.input && <><Level id={s.id} /><Switch label={`${s.name} on`} on={s.on} onChange={(on) => act("save_input", { id: s.id, on })} /></>}
            {(s.input || s.bus) && <Btn round aria-label={`Settings of ${s.name}`} onClick={() => setDialog([s.input ? "input" : "bus", s.input || s.bus])}><Settings2 size={16} /></Btn>}</div></th>
            {targets.map((t) => { const level = links[t.id]?.[s.id]; const on = level !== undefined; return <td key={t.id}>{s.id !== t.id && <button type="button" className={`xp ${on ? "on" : ""}`} aria-pressed={on} aria-label={`${s.name} to ${t.name}${on ? `, ${loud(level)}` : ""}`} onClick={() => press(s, t, on)}>{on ? Math.round(level) : ""}</button>}</td>; })}</tr>))}
        </tbody></table></div>
      {!targets.length && <p className="hint">Add an output first.</p>}
      {dialog?.[0] === "input" && <InputDialog input={dialog[1]} onClose={close} />}
      {dialog?.[0] === "bus" && <BusDialog bus={dialog[1]} onClose={close} />}
      {dialog?.[0] === "link" && <LinkDialog from={dialog[1]} to={dialog[2]} level={links[dialog[2].id]?.[dialog[1].id] ?? 0} onClose={close} />}
    </div>
  );
}
