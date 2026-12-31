import { useEffect, useRef, useState } from "react";
import { Check, Film, FolderPlus, Headphones, Pencil, Plus, Search, TriangleAlert, Upload } from "lucide-react";
import { act, say, upload, useAnswer, useStudio } from "./connection";
import { Btn, Dialog, Field, Head, KINDS, Picker, kindsOf, Switch, Tabs, Wave, length } from "./parts";
import { LOOSE, useSearch } from "./AddDialog";
import Trim from "./Trim";
import { FolderPicker } from "./Folders";

const seconds = (v) => v.toFixed(2);

/** The video that is seen while this sounds, on the outputs with a picture. */
function Clip({ value, loop, seconds, onChange }) {
  const { library } = useStudio();
  const [videos] = useAnswer("search", { kind: "video", limit: 500 }, [value, library.version]);
  const [part, setPart] = useState(null);
  const input = useRef(null);
  const take = async (file) => {
    if (!file) return;
    setPart(0);
    try { onChange({ clip: await upload(file, { kind: "video" }, setPart) }); } catch (e) { say(e.message, true); }
    setPart(null);
  };
  const chosen = videos?.rows.find((v) => v.id === value);
  const about = !value ? "Seen while this sounds, on every video output" : !chosen || chosen.state !== "ok" ? "Reading the video" : loop ? "Starts again until the sound ends" : chosen.seconds + 2 < seconds ? `${length(chosen.seconds)} long, then the picture for music comes back` : "The sound of the video is not heard";
  return (
    <div className="vclip"><div className="row g10"><Film size={20} /><div className="grow el"><b>Video with this sound</b><div className="dim el">{about}</div></div>
      <Picker label="Video with this sound" value={value} options={[["", "None"], ...(videos?.rows || []).map((v) => [v.id, v.title]), ...(value && !chosen ? [[value, "New video"]] : [])]} onChange={(clip) => onChange({ clip })} />
      <Btn disabled={part !== null} onClick={() => input.current.click()}><Upload size={16} />{part === null ? "Import" : `${Math.round(part * 100)}%`}</Btn>
      <input ref={input} type="file" hidden accept="video/*,.mkv" data-testid="clip" onChange={(e) => { take(e.target.files[0]); e.target.value = ""; }} /></div>
      {value && <div className="row g10 rep"><Switch label="Repeat the video" on={!!loop} onChange={(on) => onChange({ clip_loop: on ? 1 : 0 })} /><span>Repeat until the sound ends</span></div>}</div>
  );
}

function MediaDialog({ media, onClose }) {
  const { editions, video } = useStudio();
  const shared = editions.length > 1 && !editions.find((e) => e.here).own;
  const [form, setForm] = useState(media);
  const [there] = useAnswer("search", { kind: form.kind, limit: 1 }, [form.kind]);
  const names = [...new Set([...(there?.categories || []).map((c) => c.name), ...(form.category ? [form.category] : [])])];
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
    const changes = Object.fromEntries(["title", "artist", "kind", "category", "cue_in", "cue_out", "next", "intro", "clip", "clip_loop"].filter((k) => form[k] !== media[k]).map((k) => [k, form[k]]));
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
        <Field label="Kind"><Picker value={form.kind} options={KINDS} onChange={(kind) => setForm({ ...form, kind, category: "" })} /></Field><Field label="Category"><Picker value={form.category} options={[["", "None"], ...names.map((n) => [n, n])]} onChange={(category) => setForm({ ...form, category })} /></Field>
      </div>
      {video && !["video", "news"].includes(media.kind) && <Clip value={form.clip || ""} loop={form.clip_loop} seconds={media.seconds} onChange={(change) => setForm((f) => ({ ...f, ...change }))} />}
      {media.state === "ok" && <div className="fld lvls"><span className="dim lvl">Level<br /><small>{media.lufs != null ? `Brought to ${(media.lufs + media.gain - media.trim).toFixed(1)} LUFS by itself` : ""}</small></span><span className="r" /><Trim media={media.id} trim={media.trim} title={media.title} /></div>}
      <div className="row g10 end"><Btn onClick={remove}>Remove</Btn><Btn onClick={() => act("preview", { media: media.id, at: point === "intro" ? 0 : Math.max(0, at(point) - (point === "cue_in" ? 0 : 5)) })}><Headphones size={17} />Listen</Btn><span className="r" />
        <Btn onClick={async () => { if ((await act("add", { media: [media.id] })) !== undefined) say(`${media.title} is in the playlist`); }}>Add to the playlist</Btn><Btn primary onClick={save}>Save</Btn></div>
    </Dialog>
  );
}

/** Makes a category for one kind of files, or changes it. */
function CategoryDialog({ kind, old, onDone, onClose }) {
  const [name, setName] = useState(old?.name || "");
  const save = async (e) => { e.preventDefault(); const made = await act("save_category", { kind, name, old: old?.name || "" }); if (made) { onDone(made); onClose(); } };
  const remove = async () => {
    const files = old.count ? ` Its ${old.count === 1 ? "file stays" : `${old.count.toLocaleString("en")} files stay`} in the database, without a category.` : "";
    if (window.confirm(`Remove the category ${old.name}?${files} Templates that use it then take every category.`) && (await act("remove_category", { kind, name: old.name })) !== undefined) { onDone(""); onClose(); }
  };
  return (
    <Dialog title={old ? old.name : "New category"} sub={`For ${KINDS.find(([k]) => k === kind)[1].toLowerCase()}`} onClose={onClose}><form onSubmit={save}>
      <Field label="Name"><input autoFocus value={name} maxLength={60} placeholder="Hits, Flemish, Party" onChange={(e) => setName(e.target.value)} /></Field>
      <div className="row g10 end">{old && <Btn onClick={remove}>Remove</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary type="submit" disabled={!name.trim()}>Save</Btn></div>
    </form></Dialog>
  );
}

export default function Database() {
  const state = useStudio();
  const { library } = state;
  const search = useSearch("song", 500);
  const { kind, setKind, text, setText, category, setCategory, found } = search;
  const own = category && category !== LOOSE ? category : "";
  const [open, setOpen] = useState(null);
  const [copying, setCopying] = useState(null);
  const [folder, setFolder] = useState(false);
  const [dialog, setDialog] = useState(null); // a category, or "new"
  const [picked, setPicked] = useState([]);
  const [over, setOver] = useState(null);
  const last = useRef(null);
  useEffect(() => { setPicked([]); last.current = null; }, [kind, category, text]);
  const tick = (id, range) => { // with Shift: everything in between
    const ids = found.rows.map((m) => m.id), from = ids.indexOf(last.current), to = ids.indexOf(id);
    const more = range && from >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
    setPicked((l) => (range ? [...new Set([...l, ...more])] : l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
    last.current = id;
  };
  const put = async (ids, name) => {
    const n = await act("set_category", { media: ids, category: name });
    if (n === undefined) return;
    say(name ? `${n === 1 ? "1 file is" : `${n} files are`} in ${name}` : `${n === 1 ? "1 file has" : `${n} files have`} no category now`);
    setPicked([]);
  };
  const files = (e) => e.dataTransfer.types.includes("Files");
  const chip = (id, label, onto) => <button type="button" key={id} className={`${id === category ? "on" : ""} ${over === id ? "over" : ""}`} aria-pressed={id === category} onClick={() => setCategory(id)}
    onDragOver={(e) => { if (onto !== undefined && !files(e)) { e.preventDefault(); setOver(id); } }} onDragLeave={() => setOver(null)}
    onDrop={(e) => { if (onto === undefined || files(e)) return; e.preventDefault(); e.stopPropagation(); setOver(null); put(JSON.parse(e.dataTransfer.getData("text/clara-media") || "[]"), onto); }}>{label}</button>;
  const input = useRef(null);
  const chosen = found?.rows.find((m) => m.id === open);
  const take = async (files) => {
    const list = [...files];
    let bad = 0;
    for (let i = 0; i < list.length; i += 1) {
      try {
        await upload(list[i], { kind, ...(own ? { category: own } : {}) }, (part) => setCopying({ n: i + 1, of: list.length, part }));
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
        {!state.web && <Btn onClick={() => setFolder(true)}><FolderPlus size={17} />Add folder</Btn>}
        <input ref={input} type="file" multiple hidden accept="audio/*,video/*,.flac,.opus,.wma,.mkv" data-testid="files" onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
      </Head>
      <Tabs value={kind} onChange={setKind} options={kindsOf(state)} />
      {picked.length > 0 ? <div className="cats row g10"><b>{picked.length} chosen</b>
        <Picker label="Put in a category" value="-" options={[["-", "Put in a category"], ...(found?.categories || []).map((c) => [c.name, c.name]), ["", "No category"]]} onChange={(name) => name !== "-" && put(picked, name)} />
        {found?.rows.length > picked.length && <Btn onClick={() => setPicked(found.rows.map((m) => m.id))}>Choose all {found.rows.length}</Btn>}<Btn onClick={() => setPicked([])}>Cancel</Btn></div>
        : <div className="cats row">{found?.categories.length > 0 && <>{chip("", "All")}{found.categories.map((c) => chip(c.name, <>{c.name}<span className="dim n">{c.count.toLocaleString("en")}</span></>, c.name))}{chip(LOOSE, "No category", "")}</>}
          {own && <button type="button" className="ib" aria-label={`Change ${own}`} title="Change this category" onClick={() => setDialog(found.categories.find((c) => c.name === own))}><Pencil size={15} /></button>}
          <button type="button" onClick={() => setDialog("new")}><Plus size={16} />Category</button></div>}
      <div className="rows scroll">
        {found?.rows.map((m) => (
          <div key={m.id} role="button" tabIndex={0} className={`R db ${picked.includes(m.id) ? "now" : ""}`} draggable onDragStart={(e) => { const ids = picked.includes(m.id) ? picked : [m.id]; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/clara-media", JSON.stringify(ids)); }}
            onClick={() => setOpen(m.id)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && setOpen(m.id)}>
            <button type="button" className="ck" aria-pressed={picked.includes(m.id)} aria-label={`Choose ${m.title}`} onClick={(e) => { e.stopPropagation(); tick(m.id, e.shiftKey); }}>{picked.includes(m.id) && <Check size={15} />}</button>
            <b className="el">{m.title}{m.clip && <Film className="hasclip" size={15} aria-label="Has a video" />}</b><span className="dim el">{m.artist}</span><span className="dim el">{m.state === "error" ? <span className="row g8"><TriangleAlert size={15} />{m.error}</span> : m.state === "new" ? "Reading" : m.category}</span>
            {m.state === "ok" ? <Trim calm media={m.id} trim={m.trim} title={m.title} /> : <span />}
            <span className="n ra">{m.seconds ? length(m.cue_out - m.cue_in) : ""}</span>
            <button type="button" className="more" aria-label={`Listen to ${m.title}`} onClick={(e) => { e.stopPropagation(); act("preview", { media: m.id }); }}><Headphones size={17} /></button>
          </div>
        ))}
        {found && !found.rows.length && <p className="hint">{text ? "Nothing found." : category ? "Nothing in here yet. Drag files to a category, or tick them and choose one." : "Nothing here yet. Import files, or drop them on this page."}</p>}
        {found && found.total > found.rows.length && <p className="hint">{found.total - found.rows.length} more. Search to find them.</p>}
      </div>
      {folder && <FolderPicker kind={kind} category={own} onClose={() => setFolder(false)} />}
      {dialog && <CategoryDialog kind={kind} old={dialog === "new" ? null : dialog} onDone={(name) => setCategory(name)} onClose={() => setDialog(null)} />}
      {chosen && <MediaDialog key={chosen.id} media={chosen} onClose={() => setOpen(null)} />}
    </div>
  );
}
