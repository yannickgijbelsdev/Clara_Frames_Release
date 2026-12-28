import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api, { BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { ImageUpload } from "@/components/ImageUpload";
import LiveViewDialog from "@/components/LiveViewDialog";
import { SafeAreaBar, SafeAreaGrid } from "@/components/SafeArea";
import NowPlayingView from "@/components/NowPlayingView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import UndoRedo from "@/components/UndoRedo";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { Input } from "@/components/ui/input";
import { FONTS } from "@/lib/elementDefs";
import { fontValue, injectFontFaces } from "@/lib/fonts";
import { PRESETS, SONG_SOURCES, ensureShowSource, presenterStart, previewShow, sampleSong, useEngine, withoutSong } from "@/lib/nowPlaying";
import { moveWithTemplate } from "@/lib/nowNext";
import { designProblems, fixDesign, partsOf } from "@/lib/nowPlayingParts";
import { dragTo, useSafeArea } from "@/lib/safeArea";
import { SaveState, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";

const TABS = ["Cover", "Movement", "Effects", "Text", "Song", "Presenter", "Next", "Programme"];
const FOR_SONG = ["Cover", "Text", "Song"];
/** The tabs with something to set for what a design shows. */
const tabsFor = (content) => TABS.filter((t) => {
  if (content === "schedule") return ["Effects", "Programme"].includes(t);
  return t !== "Programme" && (t !== "Next" || content === "next") && (!FOR_SONG.includes(t) || !["presenter", "next"].includes(content));
});
const firstTab = (content) => (content === "schedule" ? "Programme" : "Presenter");

/** One line of text: on or off, and how it looks. */
function LineFields({ k, name, s, setLine, fontOptions, withText = false, fixed = false }) {
  return (
    <div className="pt-4 border-t border-zinc-100 space-y-3">
      {fixed ? <div className="text-[13px] font-medium text-zinc-700">{name}</div> : <Toggle label={name} checked={s[k].show} onChange={(v) => setLine(k, { show: v })} testId={`np-${k}-show`} />}
      {(fixed || s[k].show) && <>
        {withText && <Input value={s[k].text} onChange={(e) => setLine(k, { text: e.target.value })} aria-label="Text of the line above" />}
        <Range label="Size" unit=" px" min={10} max={300} value={s[k].size} onChange={(v) => setLine(k, { size: v })} />
        <Range label="Weight" min={300} max={800} step={100} value={s[k].weight} onChange={(v) => setLine(k, { weight: v })} />
        <Pick label="Font" value={s[k].font || "default"} onChange={(v) => setLine(k, { font: v === "default" ? "" : v })} options={fontOptions} />
        {!fixed && <Toggle label="Capitals" checked={s[k].upper} onChange={(v) => setLine(k, { upper: v })} />}
        <Toggle label="In the accent colour" checked={s[k].accent} onChange={(v) => setLine(k, { accent: v })} />
        {!s[k].accent && <Color label="Colour" value={s[k].color} onChange={(v) => setLine(k, { color: v })} />}
      </>}
    </div>
  );
}

const Heading = ({ children }) => <h3 className="pt-4 border-t border-zinc-100 text-sm font-semibold text-zinc-900">{children}</h3>;

/** The presenter who comes after. Shape, rings and movement are those of the one who is live. */
function NextFields({ s, set, setLine, range, fontOptions }) {
  return (
    <div className="space-y-4">
      <Toggle label="Show the photo" checked={s.nShowPhoto} onChange={(v) => set({ nShowPhoto: v })} testId="np-nShowPhoto" />
      {s.nShowPhoto && <>
        {range("nPhotoSize", "Size", "%", 1)}
        {s.photoShape !== "free" && <Color label="Colour behind the person" value={s.nPhotoBg} onChange={(v) => set({ nPhotoBg: v })} />}
      </>}
      <Heading>Text</Heading>
      {range("nTextW", "Width", "%", 1)}
      <Pick label="Align" value={s.nAlign} onChange={(v) => set({ nAlign: v })} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />
      {[["nLabel", "Line above"], ["nName", "Presenter"], ["nShow", "Show"], ["nTime", "Start and end"]].map(([k, name]) => <LineFields key={k} k={k} name={name} withText={k === "nLabel"} s={s} setLine={setLine} fontOptions={fontOptions} />)}
      <Row label="Word for tomorrow, before the times"><Input value={s.nextDay} maxLength={40} onChange={(e) => set({ nextDay: e.target.value })} data-testid="np-nextDay" /></Row>
      <p className="text-xs text-zinc-500">When nobody is live, the next presenter takes the place of the first. The shape, the size of the person and the rings are on the Presenter tab.</p>
    </div>
  );
}

/** The programme of a day or a week. */
function GuideFields({ s, set, setLine, range, fontOptions, design, sources, patch }) {
  const week = s.gLook === "week";
  return (
    <div className="space-y-4">
      <Pick label="Which shows" value={s.gSpan} onChange={(v) => set({ gSpan: v })} testId="np-gSpan" options={[["today", "Today"], ["tomorrow", "Tomorrow"], ["week", "Seven days, from today"]]} />
      <Pick label="How" value={s.gLook} onChange={(v) => set({ gLook: v, ...(v === "week" && { gSpan: "week" }) })} testId="np-gLook" options={[["list", "List, page after page"], ["cards", "Cards with large photos"], ["week", "All days on one page"]]} />
      {!week && range("gRows", "Shows on a page", "", 1)}
      {range("gSec", "A page stays", " s", 1)}
      <Toggle label="Also shows that are over" checked={s.gPast} onChange={(v) => set({ gPast: v })} testId="np-gPast" />
      <Toggle label="Mark the show that is live" checked={s.gNow} onChange={(v) => set({ gNow: v })} />
      {s.gNow && !week && <Row label="Word for live"><Input value={s.gNowText} maxLength={40} onChange={(e) => set({ gNowText: e.target.value })} /></Row>}
      {!week && <Toggle label="Dots for the pages" checked={s.gDots} onChange={(v) => set({ gDots: v })} />}
      <Pick label="Schedule" value={design.show_source_id || undefined} onChange={(v) => patch({ show_source_id: v })} options={sources.filter((x) => x.type === "builtin_onair").map((x) => [x.id, x.name])} />
      <Pick label="How a page appears" value={s.textAnim} onChange={(v) => set({ textAnim: v })} options={[["slide-up", "Slide up"], ["slide-left", "Slide in"], ["zoom", "Zoom"], ["wipe", "From the left"], ["fade", "Fade"], ["none", "Cut"]]} />

      <Heading>Boxes and photos</Heading>
      <Color label="Colour of the boxes" value={s.gBox} onChange={(v) => set({ gBox: v })} />
      {range("gBoxOpacity", "Strength of the boxes", "", 0.01)}
      {range("gRound", "Round corners", " px", 1, 80)}
      {range("gGap", "Space between them", " px", 1)}
      {!week && <Toggle label="Show the photos" checked={s.gPhoto} onChange={(v) => set({ gPhoto: v })} testId="np-gPhoto" />}
      {!week && s.gPhoto && <Color label="Colour behind the person" value={s.gPhotoBg} onChange={(v) => set({ gPhotoBg: v })} />}
      {!week && s.gPhoto && <Row label="Image when there is no photo"><ImageUpload value={s.fallbackPhoto} onChange={(v) => set({ fallbackPhoto: v })} testid="np-guide-fallback" /></Row>}
      <Toggle label="GRK rings behind it" checked={s.gRings} onChange={(v) => set({ gRings: v })} testId="np-gRings" />
      {s.gRings && <>
        {range("coverX", "Rings, left to right", "%", 1, 100)}
        {range("coverY", "Rings, top to bottom", "%", 1, 100)}
        {range("coverSize", "Size of the rings", "%", 1)}
        {range("ringLine", "Strength of the lines", "", 0.01)}
        <Color label="Colour of the lines" value={s.ringColor} onChange={(v) => set({ ringColor: v })} />
      </>}

      <Heading>Place</Heading>
      {range("gX", "From the left", "%", 0.5)}
      {range("gY", "From the top", "%", 0.5)}
      {range("gW", "Width", "%", 0.5)}
      {range("gH", "Height", "%", 0.5)}

      <Heading>Text</Heading>
      {[["gLabel", "Line above"], ["gDay", "Day"], ["gDate", "Date"], ["gTime", "Times"], ["gShow", "Show"], ["gWho", "Presenter"]].map(([k, name]) => <LineFields key={k} k={k} name={name} withText={k === "gLabel"} s={s} setLine={setLine} fontOptions={fontOptions} />)}
      <Row label="Word for today"><Input value={s.gToday} maxLength={40} onChange={(e) => set({ gToday: e.target.value })} data-testid="np-gToday" /></Row>
      <Row label="Word for tomorrow"><Input value={s.nextDay} maxLength={40} onChange={(e) => set({ nextDay: e.target.value })} /></Row>
      <Toggle label="Text shadow" checked={s.textShadow} onChange={(v) => set({ textShadow: v })} />
      <p className="text-xs text-zinc-500">Shows, times and photos come from the schedule in Clara. When nothing is left today, the programme of tomorrow comes on.</p>
    </div>
  );
}

function PresenterFields({ s, set, setLine, range, fontOptions, design, sources, patch, textStyle }) {
  const shows = sources.filter((x) => x.type === "builtin_onair");
  return (
    <div className="space-y-4">
      {s.content === "both" && range("songSec", "The song stays", " s", 1, 180)}
      {s.content !== "next" && <Pick label="When the show has no presenter" value={s.noPresenter} onChange={(v) => set({ noPresenter: v })} testId="np-noPresenter"
        options={[["song", s.content === "both" ? "Keep the song on screen" : "Hide everything"], ["show", "Show the name of the show"]]} />}
      <Pick label="Schedule" value={design.show_source_id || undefined} onChange={(v) => patch({ show_source_id: v })} testId="np-show-source" options={shows.map((x) => [x.id, x.name])} />

      <Heading>Photo</Heading>
      <Toggle label="Show the photo" checked={s.showPhoto} onChange={(v) => set({ showPhoto: v })} testId="np-showPhoto" />
      {s.showPhoto && <>
        <Pick label="Shape" value={s.photoShape} onChange={(v) => set({ photoShape: v })} testId="np-photoShape" options={[["rings", "In the GRK ring"], ["circle", "Circle"], ["square", "Square"], ["free", "Cut out, without a shape"]]} />
        {range("photoSize", "Size", "%", 1)}
        {range("photoZoom", "Size of the person", "×", 0.05)}
        {s.photoShape !== "free" && <>
          <Toggle label="Head comes out of the shape" checked={s.photoPop} onChange={(v) => set({ photoPop: v })} testId="np-photoPop" />
          <Color label="Colour behind the person" value={s.photoBg} onChange={(v) => set({ photoBg: v })} />
        </>}
        {s.content !== "both" && <>
          {range("ringCount", "Number of rings", "", 1)}
          {s.ringCount > 1 && range("ringSpread", "Space between the rings", "×", 0.05)}
          {range("ringLine", "Strength of the lines", "", 0.01)}
          {range("ringWidth", "Thickness of the lines", " px", 0.5)}
          <Color label="Colour of the lines" value={s.ringColor} onChange={(v) => set({ ringColor: v })} />
        </>}
        <Row label="Image when there is no photo"><ImageUpload value={s.fallbackPhoto} onChange={(v) => set({ fallbackPhoto: v })} testid="np-fallbackPhoto" /></Row>
      </>}

      <Heading>Bar</Heading>
      <Toggle label="Show how far the show is" checked={s.showBar} onChange={(v) => set({ showBar: v })} testId="np-showBar" />
      {s.showBar && <>
        <Pick label="Times" value={s.barTimes} onChange={(v) => set({ barTimes: v })} testId="np-barTimes"
          options={[["ends", "Start and end"], ["now", "Start, end and the time now"], ["left", "Time left"], ["none", "No times"]]} />
        {s.barTimes !== "none" && <Pick label="Place of the times" value={s.barPlace} onChange={(v) => set({ barPlace: v })} options={[["side", "Beside the bar"], ["below", "Below the bar"]]} />}
        <Pick label="Marker at this moment" value={s.barMarker} onChange={(v) => set({ barMarker: v })} testId="np-barMarker" options={[["dot", "Dot"], ["line", "Line"], ["none", "None"]]} />
        {range("barW", "Length", "%", 1, 100)}
        {range("barH", "Thickness", " px", 1)}
        <Toggle label="Rounded" checked={s.barRound} onChange={(v) => set({ barRound: v })} />
        <Toggle label="Light runs through the bar" checked={s.barShine} onChange={(v) => set({ barShine: v })} />
        <Toggle label="In the accent colour" checked={s.barAccent} onChange={(v) => set({ barAccent: v })} />
        {!s.barAccent && <Color label="Colour of the bar" value={s.barColor} onChange={(v) => set({ barColor: v })} />}
        <Color label="Colour of the part to come" value={s.barTrack} onChange={(v) => set({ barTrack: v })} />
        {range("barTrackOpacity", "Strength of the part to come", "", 0.01)}
        {s.barTimes !== "none" && <LineFields fixed k="barTime" name="Times" s={s} setLine={setLine} fontOptions={fontOptions} />}
      </>}

      <Heading>Text</Heading>
      {range("pTextW", "Width", "%", 1)}
      <div className="grid grid-cols-2 gap-2">
        <Pick label="Align" value={s.pAlign} onChange={(v) => set({ pAlign: v })} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />
        <Pick label="First" value={s.pOrder} onChange={(v) => set({ pOrder: v })} options={[["name", "Presenter"], ["show", "Show"]]} />
      </div>
      {[["pName", "Presenter"], ["pShow", "Show"], ["pTime", "Start and end"], ["pLabel", "Line above"]].map(([k, name]) => <LineFields key={k} k={k} name={name} withText={k === "pLabel"} s={s} setLine={setLine} fontOptions={fontOptions} />)}
      {s.content !== "both" && <div className="pt-4 border-t border-zinc-100 space-y-4">{textStyle}</div>}
      <p className="text-xs text-zinc-500">Name, show, photo and times come from the schedule in Clara.{s.content === "both" && " Rings, movement, effects and background are the same as for the song."}</p>
    </div>
  );
}

export default function NowPlayingEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const engine = useEngine();
  const history = useHistory();
  const { value: design, set: setDesign, reset } = history;
  const [sources, setSources] = useState([]);
  const [fonts, setFonts] = useState([]);
  const [values, setValues] = useState(null); // null: not known yet who is live
  const [sample, setSample] = useState(null);
  const [tab, setTab] = useState("Cover");
  const [live, setLive] = useState(false);
  const [playing, setPlaying] = useState(false); // the preview changes by itself, as on air
  const [safe, setSafe] = useSafeArea();
  const [lines, setLines] = useState({}); // of the grid, that the dragged part sits on
  const preview = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    api.get(`/now-playing/${id}`).then(({ data }) => reset(data)).catch(() => { toast.error("Design not found"); nav("/now-playing"); });
  }, [id, nav, reset]);
  const ws = design?.workspace_id;
  useEffect(() => {
    if (!ws) return undefined;
    api.get(`/sources?workspace_id=${ws}`).then(({ data }) => setSources(data)).catch(() => {});
    api.get(`/fonts?workspace_id=${ws}`).then(({ data }) => { setFonts(data); injectFontFaces(data); }).catch(() => {});
    const pull = () => api.get(`/sources/values?workspace_id=${ws}`).then(({ data }) => setValues(data)).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => clearInterval(t);
  }, [ws]);

  const save = () => api.put(`/now-playing/${id}`, { name: design.name.trim() || "Now playing", width: design.width, height: design.height, source_id: design.source_id, show_source_id: design.show_source_id || "", fields: design.fields || {}, style: design.style });
  // A design with only the presenter has no tabs for the song.
  const content = design?.style?.content;
  const alone = !!design && withoutSong(design);
  useEffect(() => { if (content) setTab((t) => (tabsFor(content).includes(t) ? t : firstTab(content))); }, [content]);
  const auto = useAutoSave(design, save, 800, history);

  if (!design || !engine) return <AppLayout loading />;

  const s = engine.settings(design.style);
  const lim = engine.LIMITS;
  const patch = (p) => setDesign((d) => ({ ...d, ...p }));
  const set = (p) => setDesign((d) => ({ ...d, style: { ...d.style, ...p } }));
  const setLine = (k, p) => set({ [k]: { ...s[k], ...p } });
  const range = (key, label, unit, step, max) => (
    <Range label={label} unit={unit} step={step} min={lim[key][0]} max={max ?? lim[key][1]} value={s[key]} onChange={(v) => set({ [key]: v })} testId={`np-${key}`} />
  );

  const onAir = engine.songOf(design, values);
  const hasLive = !!(onAir.title || onAir.artist);
  const presenterLive = !!(s.content === "schedule" ? onAir.onAir?.guide?.includes('"show"') : onAir.onAir?.presenter);
  const song = { ...(sample === null && hasLive ? onAir : sampleSong(sample || 0)), onAir: s.content === "song" || !values ? null : previewShow(design, onAir.onAir) };
  // The preview shows what is being styled.
  const showing = alone || (s.content === "both" && tab === "Presenter") ? "presenter" : "song";
  const choose = async (content) => {
    let show_source_id = design.show_source_id || "";
    if (content !== "song" && !sources.some((x) => x.id === show_source_id)) {
      try {
        const made = await ensureShowSource(ws);
        show_source_id = made.id;
        setSources((l) => (l.some((x) => x.id === made.id) ? l : [...l, made]));
      } catch (e) { toast.error("The schedule of Clara could not be added"); return; }
    }
    const fresh = content !== "song" && content !== "schedule" && design.style?.photoSize === undefined;
    setDesign((d) => ({ ...d, show_source_id, style: { ...d.style, ...(fresh && presenterStart(s, d.height)), content } }));
    if (content !== "song") setTab(firstTab(content));
  };
  const source = sources.find((x) => x.id === design.source_id);
  const ownFields = source && !SONG_SOURCES.includes(source.type);
  const link = `${BACKEND}/api/public/now-playing/${design.public_token}/overlay`;

  // Shared by the song and the presenter.
  const textStyle = <>
    {range("gap", "Space between the lines", " px", 1, 80)}
    <Pick label="Long titles" value={s.longText} onChange={(v) => set({ longText: v })} testId="np-longText" options={[["shrink", "Become smaller"], ["scroll", "Scroll"], ["wrap", "Go to the next line"]]} />
    <Pick label="How new text appears" value={s.textAnim} onChange={(v) => set({ textAnim: v })} options={[["slide-up", "Slide up"], ["slide-left", "Slide in"], ["zoom", "Zoom"], ["wipe", "Wipe"], ["fade", "Fade"], ["none", "Cut"]]} />
    <Toggle label="Text shadow" checked={s.textShadow} onChange={(v) => set({ textShadow: v })} />
  </>;

  const startFrom = async (p) => {
    let show_source_id = design.show_source_id || "";
    if (p.style.content && !show_source_id) {
      try { show_source_id = (await ensureShowSource(ws)).id; } catch (e) { toast.error("The schedule of Clara could not be added"); return; }
      api.get(`/sources?workspace_id=${ws}`).then(({ data }) => setSources(data)).catch(() => {});
    }
    patch({ width: p.width, height: p.height, style: p.style, show_source_id });
    moveWithTemplate(ws, design.id, design, p).catch(() => toast.error("Check the place of this design in your overlays"));
    if (withoutSong(p)) setTab(firstTab(p.style.content));
  };

  // Drag the cover or the text to its place in the preview.
  const at = (e) => {
    const r = preview.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * 100, y: (e.clientY - r.top) / r.height * 100 };
  };
  const problems = designProblems(design, s, safe.margin);
  const partFor = (keys) => partsOf(design, s).find((x) => x.keys[0] === keys[0]);
  const grab = (e) => {
    const p = at(e);
    if (s.content === "schedule") {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { p, keys: ["gX", "gY"], part: partFor(["gX"]), from: [s.gX, s.gY] };
      return;
    }
    if (showing === "presenter" && !playing) {
      const far = Math.hypot((p.x - s.photoX) / 100 * design.width, (p.y - s.photoY) / 100 * design.height);
      const next = s.content === "next";
      const onNextPhoto = next && s.nShowPhoto && Math.hypot((p.x - s.nPhotoX) / 100 * design.width, (p.y - s.nPhotoY) / 100 * design.height) < design.height * s.nPhotoSize / 200;
      const tall = ["nLabel", "nName", "nShow", "nTime"].reduce((sum, k) => sum + (s[k].show ? s[k].size * 1.22 + s.gap : 0), 0);
      const onNextText = next && p.x > s.nTextX - 1 && p.x < s.nTextX + s.nTextW + 1 && Math.abs(p.y - s.nTextY) / 100 * design.height < tall / 2;
      const onBar = s.showBar && p.x > s.barX - 2 && p.x < s.barX + s.barW + 2 && Math.abs(p.y - s.barY) / 100 * design.height < Math.max(s.barH, s.barTime.size);
      const keys = onNextPhoto ? ["nPhotoX", "nPhotoY"] : onNextText ? ["nTextX", "nTextY"] : onBar ? ["barX", "barY"] : s.showPhoto && far < design.height * s.photoSize / 200 ? ["photoX", "photoY"] : ["pTextX", "pTextY"];
      if (next) setTab(onNextPhoto || onNextText ? "Next" : "Presenter");
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { p, keys, part: partFor(keys), from: keys.map((k) => s[k]) };
      return;
    }
    const dx = (p.x - s.coverX) / 100 * design.width, dy = (p.y - s.coverY) / 100 * design.height;
    const onCover = s.showCover && (!s.showText || Math.hypot(dx, dy) < design.height * s.coverSize / 200);
    if (!onCover && !s.showText) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const keys = onCover ? ["coverX", "coverY"] : ["textX", "textY"];
    drag.current = { p, keys, part: partFor(keys), from: onCover ? [s.coverX, s.coverY] : [s.textX, s.textY] };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    if (safe.on && !e.altKey && d.part) {
      const r = preview.current.getBoundingClientRect(), px = design.width / r.width;
      const dx = (p.x - d.p.x) / 100 * design.width, dy = (p.y - d.p.y) / 100 * design.height;
      if (!d.going && Math.hypot(dx, dy) < 3 * px) return;
      d.going = true;
      const i = d.part.item, to = dragTo(i, i.x + dx, i.y + dy, design, safe, 6 * px);
      const { [d.keys[0]]: x, [d.keys[1]]: y } = d.part.patch({ ...i, x: to.x, y: to.y });
      set({ [d.keys[0]]: x, [d.keys[1]]: y });
      setLines(to.lines);
      return;
    }
    setLines({});
    if (s.content === "schedule") {  // the edge stays inside, there is nothing to centre
      set({ gX: Math.min(100 - s.gW, Math.max(0, Math.round((d.from[0] + p.x - d.p.x) * 2) / 2)), gY: Math.min(100 - s.gH, Math.max(0, Math.round((d.from[1] + p.y - d.p.y) * 2) / 2)) });
      return;
    }
    const place = (v) => { const r = Math.round(v * 2) / 2; return Math.abs(r - 50) < 1 ? 50 : r; };  // sticks to the middle
    set({ [d.keys[0]]: place(d.from[0] + p.x - d.p.x), [d.keys[1]]: place(d.from[1] + p.y - d.p.y) });
  };
  const drop = () => { drag.current = null; setLines({}); };

  const fontOptions = [["default", "Standard"], ...FONTS.map((f) => [f, f.split(",")[0].replace(/'/g, "")]), ...fonts.map((f) => [fontValue(f.family), f.family])];

  return (
    <AppLayout title={design.name} subtitle="Style what is on air. Changes go live in vMix by themselves."
      actions={<>
        <SaveState auto={auto} />
        <UndoRedo history={history} />
        <SecondaryButton onClick={() => nav("/now-playing")}>Back</SecondaryButton>
        <SecondaryButton data-testid="np-live" disabled={auto.held} title={auto.held ? "Save first" : undefined} onClick={async () => { if (await auto.save()) setLive(true); else toast.error("Save failed"); }}>Live view</SecondaryButton>
        <PrimaryButton data-testid="np-link" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("vMix link copied")).catch(() => toast.error("Could not copy"))}>Copy vMix link</PrimaryButton>
      </>}>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        <div className="space-y-4 xl:sticky xl:top-24">
          <div className="clara-card p-4">
            <SafeAreaBar size={design} safe={safe} onChange={setSafe} problems={problems} onFix={() => set(fixDesign(design, s, safe.margin))} />
            <div ref={preview} onPointerDown={grab} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} data-testid="np-preview"
              className="relative w-full rounded-2xl overflow-hidden ring-1 ring-zinc-200 cursor-move touch-none"
              style={{ aspectRatio: `${design.width} / ${design.height}`, backgroundColor: "#0f172a", backgroundImage: "conic-gradient(#1e293b 25%,transparent 0 50%,#1e293b 0 75%,transparent 0)", backgroundSize: "24px 24px" }}>
              <NowPlayingView design={design} song={song} hold={playing ? null : showing} />
              {!playing && <SafeAreaGrid size={design} safe={safe} lines={lines} problems={problems.filter((x) => partsOf(design, s, showing).some((y) => y.keys[0] === x.id))} />}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(playing || showing === "song") && <SecondaryButton data-testid="np-next-song" onClick={() => setSample((n) => (n === null ? 0 : n + 1))}>Try another song</SecondaryButton>}
              {s.content === "both" && <SecondaryButton data-testid="np-as-live" aria-pressed={playing} onClick={() => setPlaying((v) => !v)}>{playing ? "Stop playing" : "Play as on air"}</SecondaryButton>}
              {sample !== null && hasLive && (playing || showing === "song") && <SecondaryButton onClick={() => setSample(null)}>Back to the song on air</SecondaryButton>}
              <p className="text-xs text-zinc-500 min-w-0 flex-1 basis-52">{s.content === "schedule" ? `${presenterLive ? "These are the shows in Clara." : "This is a sample programme."} Drag it to move it.` : playing ? `The presenter comes on ${s.songSec} seconds after a new song.` : showing === "presenter"
                ? `${presenterLive ? "This is the presenter who is live now." : "Nobody is live now, so this is a sample presenter."} Drag the photo, the text or the bar to move it.`
                : `${sample === null && hasLive ? "This is the song on air." : "This is a sample song, only in this preview."} Drag the cover or the text to move it.`}</p>
            </div>
          </div>
          <div className="clara-card p-4">
            <div className="text-[13px] font-medium text-zinc-700 mb-2">Start again from</div>
            <div className="flex flex-wrap gap-2">
              {[...PRESETS].sort((a, b) => (b.style.content === s.content) - (a.style.content === s.content)).map((p) => (
                <button key={p.id} type="button" title={p.hint} data-testid={`np-preset-${p.id}`} onClick={() => startFrom(p)}
                  className="h-8 px-3 rounded-full text-xs font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition-colors">{p.name}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="clara-card p-4 space-y-4">
          <Row label="Name"><Input value={design.name} onChange={(e) => patch({ name: e.target.value })} data-testid="np-name" /></Row>
          <Pick label="What this design shows" value={s.content} onChange={choose} testId="np-content"
            options={[["song", "The song"], ["both", "The song, then the presenter"], ["presenter", "Only the presenter"], ["next", "The presenter now and the next one"], ["schedule", "The programme of today or the week"]]} />
          <div className="flex flex-wrap gap-1" role="tablist">
            {tabsFor(s.content).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`np-tab-${t.toLowerCase()}`} onClick={() => { setTab(t); setPlaying(false); }}
                className={`h-8 px-2.5 rounded-full text-xs font-medium transition-colors ${tab === t ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}>{t}</button>
            ))}
          </div>

          {tab === "Cover" && (
            <div className="space-y-4">
              <Toggle label="Show the cover" checked={s.showCover} onChange={(v) => set({ showCover: v })} testId="np-showCover" />
              {s.showCover && <>
                <Pick label="Shape" value={s.shape} onChange={(v) => set({ shape: v })} testId="np-shape" options={[["rings", "GRK rings"], ["circle", "Circle"], ["square", "Square"], ["vinyl", "Vinyl record"]]} />
                {s.shape !== "vinyl" && <Pick label="Where the cover shows" value={s.fill} onChange={(v) => set({ fill: v })} testId="np-fill"
                  options={[["inside", "In the inner ring"], ["bands", "In every ring"], ["lines", "Only in the lines"]]} />}
                {range("coverSize", "Size", "%", 1)}
                {range("ringCount", "Number of rings", "", 1)}
                {s.ringCount > 1 && range("ringSpread", "Space between the rings", "×", 0.05)}
                {s.fill !== "lines" && range("ringLine", "Strength of the lines", "", 0.01)}
                {range("ringWidth", "Thickness of the lines", " px", 0.5)}
                {s.fill !== "inside" && range("bandFade", "Fade out towards the edge", "", 0.01)}
                {s.fill !== "lines" && <Toggle label="Lines in the colour of the cover" checked={s.ringColorCover} onChange={(v) => set({ ringColorCover: v })} />}
                {s.fill !== "lines" && !s.ringColorCover && <Color label="Colour of the lines" value={s.ringColor} onChange={(v) => set({ ringColor: v })} />}
                <Row label="Image when a song has no cover"><ImageUpload value={s.fallbackCover} onChange={(v) => set({ fallbackCover: v })} testid="np-fallback" /></Row>
              </>}
            </div>
          )}

          {tab === "Movement" && (
            <div className="space-y-4">
              {range("pulse", "Breathing", "%", 0.5)}
              {range("speed", "One breath takes", " s", 0.1, 20)}
              {range("delay", "Delay per ring", " s", 0.05, 2)}
              <SecondaryButton data-testid="np-grk-move" onClick={() => set({ pulse: engine.DEFAULTS.pulse, speed: engine.DEFAULTS.speed, delay: engine.DEFAULTS.delay })}>Same as grk.fm</SecondaryButton>
              {range("spin", s.spin ? "One turn takes" : "Turning (off)", " s", 1, 60)}
              {s.fill === "bands" && s.shape !== "vinyl" && range("twist", "Twist between the rings", "°", 1)}
            </div>
          )}

          {tab === "Effects" && (
            <div className="space-y-4">
              <Pick label="When the song changes" value={s.transition} onChange={(v) => set({ transition: v })} testId="np-transition"
                options={[["bounce", "Shrink and shoot out"], ["ripple", "Spread from the middle"], ["fade", "Fade"], ["zoom", "Zoom"], ["flip", "Turn around"], ["none", "Cut"]]} />
              {s.transition !== "none" && range("transitionSec", "Duration", " s", 0.1)}
              {range("glow", "Glow", "", 0.01)}
              <Toggle label="Shadow behind the cover" checked={s.shadow} onChange={(v) => set({ shadow: v })} />
              {range("snow", "Snow", "", 5)}
              <Toggle label="Accent colour from the cover" checked={s.accentCover} onChange={(v) => set({ accentCover: v })} />
              <Color label={s.accentCover ? "Accent without a cover" : "Accent colour"} value={s.accent} onChange={(v) => set({ accent: v })} />
              <Pick label="Background" value={s.background} onChange={(v) => set({ background: v })} testId="np-background" options={[["none", "Transparent"], ["color", "Colour"], ["cover", "Blurred cover"]]} />
              {s.background !== "none" && <>
                <Color label="Background colour" value={s.bgColor} onChange={(v) => set({ bgColor: v })} />
                {range("bgOpacity", "Background strength", "", 0.01)}
                {range("radius", "Rounded corners", " px", 1, 200)}
              </>}
              <Row label="Size of the design">
                <div className="grid grid-cols-2 gap-2">
                  {["width", "height"].map((k) => (
                    <Input key={k} type="number" min="16" max="7680" aria-label={k} value={design[k]} onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 16 && v <= 7680) patch({ [k]: v }); }} />
                  ))}
                </div>
              </Row>
            </div>
          )}

          {tab === "Text" && (
            <div className="space-y-4">
              <Toggle label="Show text" checked={s.showText} onChange={(v) => set({ showText: v })} testId="np-showText" />
              {s.showText && <>
                {range("textW", "Width", "%", 1)}
                <div className="grid grid-cols-2 gap-2">
                  <Pick label="Align" value={s.align} onChange={(v) => set({ align: v })} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />
                  <Pick label="First" value={s.order} onChange={(v) => set({ order: v })} options={[["title", "Title"], ["artist", "Artist"]]} />
                </div>
                {textStyle}
                {[["title", "Title"], ["artist", "Artist"], ["label", "Line above"]].map(([k, name]) => <LineFields key={k} k={k} name={name} withText={k === "label"} s={s} setLine={setLine} fontOptions={fontOptions} />)}
              </>}
            </div>
          )}

          {tab === "Programme" && <GuideFields s={s} set={set} setLine={setLine} range={range} fontOptions={fontOptions} design={design} sources={sources} patch={patch} />}
          {tab === "Next" && <NextFields s={s} set={set} setLine={setLine} range={range} fontOptions={fontOptions} />}
          {tab === "Presenter" && (s.content === "song" ? (
            <div className="space-y-3">
              <p className="text-[13px] text-zinc-600">Let the presenter who is live appear when the song leaves the screen: photo, name, show, and a bar that shows how far the show is.</p>
              <PrimaryButton data-testid="np-add-presenter" onClick={() => choose("both")}>Show the presenter after the song</PrimaryButton>
            </div>
          ) : (
            <PresenterFields s={s} set={set} setLine={setLine} range={range} fontOptions={fontOptions} design={design} sources={sources} patch={patch} textStyle={textStyle} />
          ))}

          {tab === "Song" && (
            <div className="space-y-4">
              <Pick label="Where the song comes from" value={design.source_id || undefined} onChange={(v) => patch({ source_id: v, fields: {} })} testId="np-source" options={sources.map((x) => [x.id, x.name])} />
              {!sources.some((x) => x.type === "builtin_nowplaying") && (
                <p className="text-xs text-zinc-500">To follow the radio, add a “Now Playing (radio)” source on the <Link to="/sources" className="text-brand-600 font-medium">API Sources</Link> page.</p>
              )}
              {ownFields && [["title", "Title"], ["artist", "Artist"], ["artwork", "Cover (image address)"]].map(([k, name]) => (
                <Pick key={k} label={name} value={design.fields?.[k] || undefined} onChange={(v) => patch({ fields: { ...design.fields, [k]: v } })}
                  options={(source.fields || []).filter((f) => f.key).map((f) => [f.key, f.label || f.key])} />
              ))}
              <Pick label="When no song is playing" value={s.whenEmpty} onChange={(v) => set({ whenEmpty: v })} options={[["hide", "Hide everything"], ["keep", "Stay on screen without text"]]} />
              <p className="text-xs text-zinc-500">Also in an overlay or scene: add the element <b>Now playing</b> there and choose this design. A flow can show it at every new song.</p>
            </div>
          )}
        </div>
      </div>
      <LiveViewDialog open={live} onOpenChange={setLive} token={design.public_token} name={design.name} kind="now-playing" />
    </AppLayout>
  );
}
