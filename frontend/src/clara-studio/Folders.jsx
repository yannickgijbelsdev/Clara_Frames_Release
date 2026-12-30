import { useEffect, useState } from "react";
import { CornerLeftUp, Folder } from "lucide-react";
import { connection, say } from "./connection";
import { Btn, Dialog } from "./parts";

const files = (n) => `${n.toLocaleString("en")} ${n === 1 ? "file" : "files"}`;

/** Chooses a folder on the computer where Clara Studio runs. Its files stay where they are. */
export function FolderPicker({ kind = "song", category = "", onClose, onDone }) {
  const [here, setHere] = useState(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (path) => connection.send("folders", { path }).then((a) => { setHere(a); setTyped(a.path); }, (e) => say(e.message, true));
  useEffect(() => { go(""); }, []);
  const add = async () => {
    setBusy(true);
    try {
      const { found, new: added } = await connection.send("add_folder", { path: here.path, kind, category });
      if (!found) say("There is no sound in this folder", true);
      else { say(added ? `${files(added)} added` : "These files are in the database already"); onDone?.(added); onClose(); }
    } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  return (
    <Dialog title="Add a folder" sub={category ? `Everything in it goes in ${category}. The files stay where they are` : "With everything in it. The files stay where they are"} onClose={onClose}>
      <form className="row g8 fpath" onSubmit={(e) => { e.preventDefault(); go(typed); }}><input className="grow" aria-label="Folder" placeholder="D:\Music" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Btn round aria-label="Up" disabled={!here?.path} onClick={() => go(here.up)}><CornerLeftUp size={17} /></Btn></form>
      <div className="rows list folders">{here?.folders.map((f) => <button type="button" key={f.path} className="R fo" onClick={() => go(f.path)}><Folder size={18} /><span className="el">{f.name}</span></button>)}
        {here?.path && !here.folders.length && <p className="hint">{here.files ? `${files(here.files)} in this folder.` : "This folder is empty."}</p>}</div>
      <div className="row end g10"><span className="dim">{here?.files > 0 && here.folders.length > 0 ? `${files(here.files)} here, and what is in the folders` : ""}</span><span className="r" /><Btn primary disabled={!here?.path || busy} onClick={add}>{busy ? "Looking" : "Add this folder"}</Btn></div>
    </Dialog>
  );
}
