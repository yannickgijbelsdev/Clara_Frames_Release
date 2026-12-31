import { useEffect, useState } from "react";
import { ChevronDown, Pencil, Plus } from "lucide-react";
import { act, connection, inWindow, useStudio } from "./connection";
import { Btn, Choice, Dialog, Field, Switch } from "./parts";
import { rightsOf } from "./Login";
import mark from "./mark.png";

const says = (e) => (e.on_air ? "On air" : e.open ? "Open" : "Closed");

function Form({ edition, onBack, onClose }) {
  const [form, setForm] = useState(edition || { name: "", own: false, start: true });
  const set = (change) => setForm({ ...form, ...change });
  const first = edition?.id === "main";
  const save = async (e) => {
    e.preventDefault();
    if ((await act("save_edition", { id: edition?.id || "", name: form.name, own: form.own, start: form.start })) !== undefined) onBack();
  };
  const remove = async () => {
    const what = edition.own ? "its playlist, planning, settings and database" : "its playlist, planning and settings";
    if (window.confirm(`Remove ${edition.name}, with ${what}? This cannot be undone.`) && (await act("remove_edition", { id: edition.id })) !== undefined) onBack();
  };
  return (
    <Dialog title={edition ? edition.name : "New edition"} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Name"><input value={form.name} maxLength={40} required autoFocus onChange={(e) => set({ name: e.target.value })} /></Field>
        {!edition && <><h2>Database</h2><Choice value={form.own} options={[[false, "Shared"], [true, "Its own"]]} onChange={(own) => set({ own })} />
          <p className="dim hint2">{form.own ? "It starts empty and other editions do not see its music." : "The same music, jingles and commercials as the first edition."} This cannot change later.</p></>}
        {!first && <div className="row sw-h ed-sw"><span>Open together with the first edition</span><span className="r" /><Switch label="Open together with the first edition" on={form.start} onChange={(start) => set({ start })} /></div>}
        <div className="row g10 end">{edition && !first && <Btn disabled={edition.open} title={edition.open ? "Close it first" : undefined} onClick={remove}>Remove</Btn>}<span className="r" /><Btn onClick={onBack}>Back</Btn><button type="submit" className="btn pri">Save</button></div>
      </form>
    </Dialog>
  );
}

function List({ onClose }) {
  const state = useStudio();
  const { editions, on_air } = state;
  const may = rightsOf(state).includes("settings");
  const [others, setOthers] = useState([]); // on other computers
  const here = connection.away || state.remote?.id;
  const program = !connection.away && !connection.web; // on this computer, so it can open them here too
  useEffect(() => {
    if (connection.cloud) connection.cloud.programs().then((all) => setOthers(all.filter((p) => p.id !== here)), () => {});
    else if (may) connection.send("computers").then(setOthers, () => {});
  }, [here, may]);
  const [busy, setBusy] = useState("");
  const openHere = async (p) => {
    setBusy(p.id);
    const made = await act("open_here", { id: p.id });
    setBusy("");
    if (!made) return;
    onClose();
    if (!inWindow) connection.use(made.port);
  };
  const [form, setForm] = useState(null); // an edition, or "new"
  if (form) return <Form edition={form === "new" ? null : editions.find((e) => e.id === form)} onBack={() => setForm(null)} onClose={onClose} />;
  const open = async (e) => {
    if ((inWindow || !e.open) && (await act("open_edition", { id: e.id })) === undefined) return;
    onClose();
    if (!inWindow) connection.use(e.port);
  };
  return (
    <Dialog title="Editions" sub="Each one plays on its own, with its own playlist and outputs" onClose={onClose}>
      <div className="rows eds">{editions.map((e) => (
        <div key={e.id} className={`R ed ${e.here ? "now" : ""}`}>
          <i className={(e.here ? on_air : e.on_air) ? "dot red" : e.open ? "dot on" : "dot"} />
          <div className="el"><b className="el blk">{e.name}</b><span className="dim el blk">{e.here ? `${connection.web ? "In the browser" : "This one"}${on_air ? ", on air" : ""}` : says(e)}{e.watches ? ", only monitors and records" : e.own ? ", its own database" : ""}</span></div>
          {!e.here && !connection.away && <Btn onClick={() => open(e)}>{e.open ? "Show" : "Open"}</Btn>}
          {may && !connection.away && <Btn round aria-label={`Change ${e.name}`} onClick={() => setForm(e.id)}><Pencil size={16} /></Btn>}
        </div>))}
        {connection.cloud?.line && !connection.web && <div className="R ed"><i className="dot" /><div className="el"><b className="el blk">In the browser</b><span className="dim el blk">Without the program, with its own database</span></div><Btn onClick={() => { onClose(); connection.useWeb(); }}>Open</Btn></div>}
        {others.map((p) => (
          <div key={p.id} className="R ed"><i className={p.here ? "dot on" : "dot"} /><div className="el"><b className="el blk">{p.name}</b><span className="dim el blk">{p.here ? "On another computer" : "On another computer, not connected"}</span></div>
            {p.here && program && may && <Btn disabled={!!busy} title="To listen along and record voice tracks" onClick={() => openHere(p)}>{busy === p.id ? "Opening" : "Open here"}</Btn>}
            {p.here && !inWindow && <Btn onClick={() => { onClose(); connection.useAway(p.id); }}>Show</Btn>}</div>))}</div>
      {may && !connection.away && !connection.web && <div className="row end"><Btn primary onClick={() => setForm("new")}><Plus size={17} />New edition</Btn></div>}
      {(connection.away || connection.web) && <div className="row end"><Btn onClick={() => { onClose(); connection.use(connection.port); }}>Look on this computer</Btn></div>}
    </Dialog>
  );
}

/** The name of this edition, and the way to the others. */
export default function Editions() {
  const { editions, edition } = useStudio();
  const [open, setOpen] = useState(false);
  const name = editions.find((e) => e.id === edition)?.name || "Clara Studio";
  useEffect(() => { if (inWindow) document.title = name; }, [name]);
  return <><button type="button" className="logo" aria-label={`${name}, editions`} title="Editions" onClick={() => setOpen(true)}><img src={mark} alt="" /><span className="el">{name}</span><ChevronDown size={16} className="dim" /></button>
    {open && <List onClose={() => setOpen(false)} />}</>;
}
