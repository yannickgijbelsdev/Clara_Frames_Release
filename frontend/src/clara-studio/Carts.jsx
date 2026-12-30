import { useState } from "react";
import { Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { act, useNow, useStudio } from "./connection";
import { Btn, Dialog, Field, Tabs, left, length } from "./parts";
import AddDialog from "./AddDialog";

/** The carts beside the playlist: press one and it plays at once. */
export default function Carts({ tabs }) {
  const { carts, carts_now: playing } = useStudio();
  const time = useNow();
  const [bank, setBank] = useState(0);
  const [edit, setEdit] = useState(false);
  const [slot, setSlot] = useState(null);
  const [naming, setNaming] = useState(null);
  const at = Math.min(bank, carts.length - 1);
  const page = carts[at];
  const press = (n) => (edit || !page.slots[n] ? setSlot(n) : act("cart", { bank: at, slot: n }));
  const name = async (e) => { e.preventDefault(); await act("save_bank", naming.isNew ? { name: naming.text } : { bank: at, name: naming.text }); if (naming.isNew) setBank(carts.length); setNaming(null); };
  return (
    <aside className="pane lib carts" aria-label="Carts">
      <div className="H">{tabs()}</div>
      <div className="row g8 banks">
        {carts.length > 1 && <Tabs value={at} onChange={setBank} options={carts.map((b, i) => [i, b.name])} />}
        {edit && <><Btn onClick={() => setNaming({ text: page.name })}>Rename</Btn><Btn round aria-label="Add a page of carts" onClick={() => setNaming({ text: "", isNew: true })}><Plus size={18} /></Btn>
          {carts.length > 1 && <Btn round aria-label="Remove this page" onClick={() => window.confirm(`Remove the page ${page.name}?`) && act("save_bank", { bank: at })}><Trash2 size={17} /></Btn>}</>}
        <span className="r" /><Btn primary={edit} onClick={() => setEdit(!edit)}><Pencil size={16} />{edit ? "Done" : "Edit"}</Btn>
      </div>
      <div className="pads">
        {page.slots.map((s, n) => {
          const on = playing[`${at}-${n}`];
          const part = on && on.end ? Math.min(100, ((time - on.start) / (on.end - on.start)) * 100) : on ? 100 : 0;
          return (
            <div key={n} className={`pad ${on ? "go" : ""} ${s ? "" : "none"}`} style={on ? { "--part": `${part}%` } : undefined}>
              <button type="button" className="hit" aria-label={s ? s.title : `Empty cart ${n + 1}`} data-testid={`cart-${n}`} onClick={() => press(n)} />
              <span className="dim n">{n + 1}</span><b className="el">{s ? s.title : edit ? "Choose" : ""}</b><span className="dim n">{s && (on?.end ? left(on.end - time) : s.loop ? "Loop" : length(s.seconds))}</span>
              {edit && s && <span className="tools"><Btn round aria-label="Play in a loop" className={s.loop ? "pri" : ""} onClick={() => act("save_cart", { bank: at, slot: n, media: s.media, loop: !s.loop })}><Repeat size={16} /></Btn>
                <Btn round aria-label={`Remove ${s.title}`} onClick={() => act("save_cart", { bank: at, slot: n })}><Trash2 size={16} /></Btn></span>}
            </div>
          );
        })}
      </div>
      {slot !== null && <AddDialog title={`Cart ${slot + 1}`} first="jingle" onClose={() => setSlot(null)} onPick={(media) => { act("save_cart", { bank: at, slot, media }); setSlot(null); }} />}
      {naming && <Dialog title={naming.isNew ? "New page of carts" : "Rename"} onClose={() => setNaming(null)}><form onSubmit={name}><Field label="Name"><input autoFocus value={naming.text} maxLength={40} onChange={(e) => setNaming({ ...naming, text: e.target.value })} /></Field>
        <div className="row g10 end"><Btn onClick={() => setNaming(null)}>Cancel</Btn><Btn primary type="submit" disabled={!naming.text.trim()}>Save</Btn></div></form></Dialog>}
    </aside>
  );
}
