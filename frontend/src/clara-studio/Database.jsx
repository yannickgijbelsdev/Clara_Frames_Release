import { useRef, useState } from "react";
import { FolderPlus, Headphones, Plus, Search, TriangleAlert } from "lucide-react";
import { act, say, upload, useAnswer, useStudio } from "./connection";
import { Btn, Dialog, Field, Head, KINDS, Picker, Tabs, Wave, length } from "./parts";
import { useSearch } from "./AddDialog";
import Trim from "./Trim";
import { FolderPicker } from "./Folders";

const seconds = (v) => v.toFixed(2);

function MediaDialog({ media, onClose }) {
  const { editions } = useStudio();
  const shared = editions.length > 1 && !editions.find((e) => e.here).own;
  const [form, setForm] = useState(media);
  const [wave] = useAnswer("wave", { media: media.id }, [media.id]);
  const [point, setPoint] = useState("cue_in");
  const box = useRef(null);
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  const points = [["cue_in", "Start"], ["intro", "Singing starts"], ["next", "Next may start"], ["cue_out", "End"]];
  const at = (name) => (name === "intro" ? (form.intro ? Number(form.cue_in) + Number(form.intro) : 0) : Number(form[name]));
  const place = (e) => {
    const area = box.current.getBoundingClientRect();
    const t = Math.min(media.seconds, Math.max(0, ((e.clientX - area.left) / area.width) * media.seconds));
    setForm({ ...form, [point]: point === "intro" ? Math.max(0, t - form.cue_in) : t });
  };
  const save = async () => {
    const changes = Object.fromEntries(["title", "artist", "kind", "category", "cue_in", "cue_out", "next", "intro"].filter((k) => form[k] !== media[k]).map((k) => [k, form[k]]));
    if (await act("update_media", { media: media.id, ...changes })) onClose();
  };
  const remove = async () => { if (window.confirm(`Remove "${media.title}" from the database?${shared ? " Other editions that share it lose it too." : ""}`) && (await act("remove_media", { media: media.id })) !== undefined) onClose(); };
  return (
    <Dialog wide title={media.title} sub={[media.artist, length(media.seconds), media.lufs != null && `${media.lufs} LUFS`].filter(Boolean).join(", ")} onClose={onClose}>
      <div className="wbox" ref={box} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); place(e); }} onPointerMove={(e) => e.buttons && place(e)}>
        <Wave wave={wave} from={0} to={media.seconds} />
        {media.seconds > 0 && points.map(([name]) => at(name) > 0 && <i key={name} className={`cue ${name === point ? "on" : ""}`} style={{ left: `${(at(name) / media.seconds) * 100}%` }} />)}
      </div>
      <div className="cues">{points.map(([name, label]) => (
        <button type="button" key={name} className={name === point ? "on" : ""} aria-pressed={name === point} onClick={() => setPoint(name)}><span>{label}</span><b className="n">{name === "intro" && !at(name) ? "None" : seconds(at(name))}</b></button>))}</div>
      <p className="hint2 dim">Choose a point and click in the sound to move it.</p>
      <div className="grid2">
        <Field label="Title"><input value={form.title} maxLength={200} onChange={set("title")} /></Field><Field label="Artist"><input value={form.artist} maxLength={200} onChange={set("artist")} /></Field>
        <Field label="Kind"><Picker value={form.kind} options={KINDS} onChange={(kind) => setForm({ ...form, kind })} /></Field><Field label="Category"><input value={form.category} maxLength={60} placeholder="Hits, Flemish, Party" onChange={set("category")} /></Field>
      </div>
      {media.state === "ok" && <div className="fld lvls"><span className="dim lvl">Level<br /><small>{media.lufs != null ? `Brought to ${(media.lufs + media.gain - media.trim).toFixed(1)} LUFS by itself` : ""}</small></span><span className="r" /><Trim media={media.id} trim={media.trim} title={media.title} /></div>}
      <div className="row g10 end"><Btn onClick={remove}>Remove</Btn><Btn onClick={() => act("preview", { media: media.id, at: point === "intro" ? 0 : Math.max(0, at(point) - (point === "cue_in" ? 0 : 5)) })}><Headphones size={17} />Listen</Btn><span className="r" />
        <Btn onClick={async () => { if ((await act("add", { media: [media.id] })) !== undefined) say(`${media.title} is in the playlist`); }}>Add to the playlist</Btn><Btn primary onClick={save}>Save</Btn></div>
    </Dialog>
  );
}

export default function Database() {
  const { library } = useStudio();
  const search = useSearch("song", 500);
  const { kind, setKind, text, setText, found } = search;
  const [open, setOpen] = useState(null);
  const [copying, setCopying] = useState(null);
  const [folder, setFolder] = useState(false);
  const input = useRef(null);
  const chosen = found?.rows.find((m) => m.id === open);
  const take = async (files) => {
    const list = [...files];
    let bad = 0;
    for (let i = 0; i < list.length; i += 1) {
      try {
        await upload(list[i], { kind }, (part) => setCopying({ n: i + 1, of: list.length, part }));
      } catch (e) { bad += 1; say(e.message, true); }
    }
    setCopying(null);
    if (!bad && list.length) say(list.length > 1 ? `${list.length} files copied` : `${list[0].name} copied`);
  };
  return (
    <div className="page" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) take(e.dataTransfer.files); }}>
      <Head title="Database" sub={copying ? `Copying ${copying.n} of ${copying.of}, ${Math.round(copying.part * 100)}%` : library.busy ? `Reading ${library.busy} files` : ""}>
        <div className="srch"><Search size={17} /><input placeholder="Search title or artist" aria-label="Search title or artist" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <Btn primary disabled={!!copying} onClick={() => input.current.click()}><Plus size={17} />Import files</Btn>
        <Btn onClick={() => setFolder(true)}><FolderPlus size={17} />Add folder</Btn>
        <input ref={input} type="file" multiple hidden accept="audio/*,video/*,.flac,.opus,.wma,.mkv" data-testid="files" onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
      </Head>
      <Tabs value={kind} onChange={setKind} options={KINDS} />
      <div className="rows scroll">
        {found?.rows.map((m) => (
          <div key={m.id} role="button" tabIndex={0} className="R db" onClick={() => setOpen(m.id)} onKeyDown={(e) => e.key === "Enter" && setOpen(m.id)}>
            <b className="el">{m.title}</b><span className="dim el">{m.artist}</span><span className="dim el">{m.state === "error" ? <span className="row g8"><TriangleAlert size={15} />{m.error}</span> : m.state === "new" ? "Reading" : m.category}</span>
            {m.state === "ok" ? <Trim calm media={m.id} trim={m.trim} title={m.title} /> : <span />}
            <span className="n ra">{m.seconds ? length(m.cue_out - m.cue_in) : ""}</span>
            <button type="button" className="more" aria-label={`Listen to ${m.title}`} onClick={(e) => { e.stopPropagation(); act("preview", { media: m.id }); }}><Headphones size={17} /></button>
          </div>
        ))}
        {found && !found.rows.length && <p className="hint">{text ? "Nothing found." : "Nothing here yet. Import files, or drop them on this page."}</p>}
        {found && found.total > found.rows.length && <p className="hint">{found.total - found.rows.length} more. Search to find them.</p>}
      </div>
      {folder && <FolderPicker kind={kind} onClose={() => setFolder(false)} />}
      {chosen && <MediaDialog key={chosen.id} media={chosen} onClose={() => setOpen(null)} />}
    </div>
  );
}
