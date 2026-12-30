import { useEffect, useRef, useState } from "react";
import { Image as Still } from "lucide-react";
import { connection, say, useAnswer } from "./connection";
import { Btn, Field, Picker } from "./parts";

const SIZES = [["1080", "1920 x 1080"], ["720", "1280 x 720"]];
const jpeg = (data) => `data:image/jpeg;base64,${data}`;

/** What is seen now, small. Of one output (id), or of a file that is on air (media). */
export function Live({ id, media, label }) {
  const [picture, setPicture] = useState("");
  useEffect(() => {
    let timer;
    let gone = false;
    const look = async () => {
      const found = document.hidden ? null : await connection.send("picture", id ? { id } : { media }).catch(() => "");
      if (gone) return;
      if (found !== null) setPicture(found);
      timer = setTimeout(look, connection.away ? 3000 : found ? 200 : 700);
    };
    look();
    return () => { gone = true; clearTimeout(timer); };
  }, [id, media]);
  if (!picture) return id ? <span className="vpic" /> : null;
  return <img className="vpic" src={jpeg(picture)} alt={label} />;
}

/** A picture from this computer as a jpeg that fits in Full HD, small enough to send. */
async function shrink(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1920 / image.width, 1080 / image.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round((image.width * scale) / 2) * 2);
  canvas.height = Math.max(2, Math.round((image.height * scale) / 2) * 2);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  for (let quality = 0.92; quality > 0.3; quality -= 0.12) {
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1];
    if (data.length < 700000) return data;
  }
  throw new Error("too large");
}

const shown = (s) => `${s.name}, ${s.width} x ${s.height}${s.main ? ", main screen" : ""}`;

/** The settings of a video output. form.still: undefined as it was, "" black, else a jpeg. */
export function VideoFields({ form, setForm, output }) {
  const [screens] = useAnswer("screens", {}, []);
  const [kept] = useAnswer("still", output?.still ? { id: output.id } : null, [output?.id]);
  const file = useRef(null);
  const set = (name) => (e) => setForm({ ...form, [name]: e?.target ? e.target.value : e });
  const stream = form.goes === "stream";
  const still = form.still ?? kept ?? "";
  const known = !form.screen || screens?.some((s) => s.id === form.screen);
  const first = screens && !form.screen ? (screens.find((s) => !s.main) || screens[0])?.id : null;
  useEffect(() => { if (first) setForm((f) => ({ ...f, screen: first })); }, [first]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = async (e) => {
    const chosen = e.target.files[0];
    e.target.value = "";
    if (!chosen) return;
    try { const data = await shrink(chosen); setForm((f) => ({ ...f, still: data })); } catch { say(`${chosen.name} cannot be used. Choose a JPG or PNG`, true); }
  };
  const goes = <Field label="Goes to"><Picker value={form.goes} options={[["screen", "A screen of this computer"], ["stream", "A stream server"]]} onChange={set("goes")} /></Field>;
  return (
    <>
      {stream ? <>
        <div className="grid2">{goes}<Field label="Picture"><Picker value={form.size} options={SIZES} onChange={set("size")} /></Field></div>
        <div className="grid2"><Field label="Address of the server"><input value={form.url} placeholder="rtmp://live.example.com/app" spellCheck={false} onChange={set("url")} /></Field>
        <Field label="Stream key"><input type="password" autoComplete="new-password" value={form.password} placeholder={output?.has_password ? "Not changed" : ""} onChange={set("password")} /></Field></div>
        <div className="grid2"><Field label="Pictures a second"><Picker value={form.fps} options={[25, 30, 50, 60].map((n) => [n, n])} onChange={set("fps")} /></Field>
          <Field label="Quality"><Picker value={form.video_bitrate} options={[...new Set([2500, 4000, 6000, 8000, 12000, Number(form.video_bitrate)])].sort((a, b) => a - b).map((n) => [n, `${n / 1000} Mbit/s`])} onChange={set("video_bitrate")} /></Field></div>
      </> : <>
        <div className="grid2">{goes}<Field label="Screen"><select value={form.screen} onChange={set("screen")}>
          {!screens?.length && !form.screen && <option value="">{screens ? "No screen found" : "Looking"}</option>}
          {!known && <option value={form.screen}>{output?.screen_name || "This screen"}{screens ? ", not connected" : ""}</option>}
          {(screens || []).map((s) => <option key={s.id} value={s.id}>{shown(s)}</option>)}</select></Field></div>
        {screens?.find((s) => s.id === form.screen)?.main && <p className="dim note2">The picture fills this screen completely, also over Clara Studio. Escape closes it.</p>}
      </>}
      <div className="fld"><span>When there is only sound</span><div className="row g10">
        <span className="vpic still">{still ? <img src={jpeg(still)} alt="" /> : <Still size={18} />}</span>
        <select className="grow" aria-label="When there is only sound" value={still ? "picture" : "black"} onChange={(e) => (e.target.value === "black" ? setForm({ ...form, still: "" }) : file.current.click())}><option value="black">Black</option><option value="picture">Show a picture</option></select>
        <Btn onClick={() => file.current.click()}>Choose</Btn><input ref={file} type="file" accept="image/*" hidden onChange={choose} data-testid="still" /></div></div>
    </>
  );
}

const mbit = (kbps) => `${kbps / 1000} Mbit/s`;
export const videoText = (o) => (o.goes === "stream" ? `Video stream, ${o.pixels.join(" x ")}, ${mbit(o.video_bitrate)}`
  : o.pixels ? `${o.screen_name}, ${o.pixels.join(" x ")}, ${o.fps} fps` : "A screen of this computer");
