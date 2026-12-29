import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api, { BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { ImageUpload } from "@/components/ImageUpload";
import LiveViewDialog from "@/components/LiveViewDialog";
import { SafeAreaBar, SafeAreaGrid } from "@/components/SafeArea";
import { PartFields, PartsCard, PartsFrames, useParts } from "@/components/NowPlayingParts";
import NowPlayingView from "@/components/NowPlayingView";
import ShowPicker, { OneShow } from "@/components/ShowPicker";
import { chosenName } from "@/lib/showChoice";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import UndoRedo from "@/components/UndoRedo";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FONTS } from "@/lib/elementDefs";
import { fontValue, injectFontFaces } from "@/lib/fonts";
import { brandDesign, useBranded, useBranding } from "@/lib/branding";
import { PRESETS, SONG_SOURCES, comingShows, ensureShowSource, guideIn, photoLook, presenterStart, previewShow, sampleSong, useEngine, withoutSong } from "@/lib/nowPlaying";
import { INTRO_ANIMATIONS, introHtml } from "@/lib/introAnimations";
import { introStart } from "@/lib/nowPlayingEdit";
import { moveWithTemplate } from "@/lib/nowNext";
import { designProblems, fixDesign, partsOf } from "@/lib/nowPlayingParts";
import { useSafeArea } from "@/lib/safeArea";
import { SaveState, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";

const TABS = ["Intro", "Cover", "Movement", "Effects", "Text", "Song", "Presenter", "Next", "Programme"];
const FOR_SONG = ["Cover", "Text", "Song"];
/** The tabs with something to set for what a design shows. */
const tabsFor = (content) => TABS.filter((t) => {
  if (content === "schedule") return ["Intro", "Effects", "Programme"].includes(t);
  return t !== "Programme" && (t !== "Next" || content === "next") && (!FOR_SONG.includes(t) || !["presenter", "next"].includes(content));
});
const OWN_HTML = `<style>
.t{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:var(--size);animation:come .6s ease-out}
@keyframes come{from{opacity:0;transform:scale(.5)}}
</style>
<div class="t">{text}</div>`;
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
        <Toggle label="In the shape of the first photo" checked={s.nSame} testId="np-nSame" onChange={(v) => set({ nSame: v, ...(!v && { nPhotoShape: s.photoShape, nPhotoZoom: s.photoZoom, nPhotoPop: s.photoPop, nRingCount: Math.min(3, s.ringCount), nRingLine: s.ringLine, nRingWidth: s.ringWidth, nRingColor: s.ringColor }) })} />
        {!s.nSame && <>
          <Pick label="Shape" value={s.nPhotoShape} onChange={(v) => set({ nPhotoShape: v })} testId="np-nPhotoShape" options={[["rings", "In the GRK ring"], ["circle", "Circle"], ["square", "Square"], ["free", "Cut out, without a shape"]]} />
          {range("nPhotoZoom", "Size of the person", "×", 0.05)}
          {s.nPhotoShape !== "free" && <Toggle label="Head comes out of the shape" checked={s.nPhotoPop} onChange={(v) => set({ nPhotoPop: v })} />}
          {range("nRingCount", "Number of rings", "", 1)}
          {range("nRingLine", "Strength of the lines", "", 0.01)}
          {range("nRingWidth", "Thickness of the lines", " px", 0.5)}
          <Color label="Colour of the lines" value={s.nRingColor} onChange={(v) => set({ nRingColor: v })} />
        </>}
        {(s.nSame ? s.photoShape : s.nPhotoShape) !== "free" && <Color label="Colour behind the person" value={s.nPhotoBg} onChange={(v) => set({ nPhotoBg: v })} />}
      </>}
      <Heading>Text</Heading>
      {range("nTextW", "Width", "%", 1)}
      <Pick label="Align" value={s.nAlign} onChange={(v) => set({ nAlign: v })} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]]} />
      {[["nLabel", "Line above"], ["nName", "Presenter"], ["nShow", "Show"], ["nTime", "Start and end"]].map(([k, name]) => <LineFields key={k} k={k} name={name} withText={k === "nLabel"} s={s} setLine={setLine} fontOptions={fontOptions} />)}
      <Row label="Word for tomorrow, before the times"><Input value={s.nextDay} maxLength={40} onChange={(e) => set({ nextDay: e.target.value })} data-testid="np-nextDay" /></Row>
      <p className="text-xs text-zinc-500">When nobody is live, the next presenter takes the place of the first.</p>
    </div>
  );
}

/** The programme of a day or a week. */
function GuideFields({ s, set, setLine, range, fontOptions, design, sources, patch, guide }) {
  const week = s.gLook === "week";
  return (
    <div className="space-y-4">
      <Heading>Which shows are on it</Heading>
      <ShowPicker guide={guide} chosen={s.gShows} onChange={(v) => set({ gShows: v })} />
      <Pick label="Which days" value={s.gSpan} onChange={(v) => set({ gSpan: v, ...(v === "mixed" && week && { gLook: "list", gFree: false }) })} testId="np-gSpan" options={[["today", "Today"], ["tomorrow", "Tomorrow"], ["week", "Seven days, from today"], ["mixed", "The next time of every show, together"]]} />
      <Pick label="How" value={s.gLook} onChange={(v) => set({ gLook: v, gFree: false, gDotsFree: false, ...(v === "week" ? { gSpan: "week" } : { gPhoto: true }) })} testId="np-gLook" options={[["list", "List, page after page"], ["cards", "Cards with large photos"], ["week", "All days on one page"]]} />
      {!week && range("gRows", "Shows on a page", "", 1)}
      {range("gSec", "A page stays", " s", 1)}
      {s.gSpan !== "mixed" && <Toggle label="Also shows that are over" checked={s.gPast} onChange={(v) => set({ gPast: v })} testId="np-gPast" />}
      <Toggle label="Mark the show that is live" checked={s.gNow} onChange={(v) => set({ gNow: v })} />
      {s.gNow && !week && <Row label="Word for live"><Input value={s.gNowText} maxLength={40} onChange={(e) => set({ gNowText: e.target.value })} /></Row>}
      {s.gNow && <Toggle label="Mark in the accent colour" checked={s.gNowAccent} onChange={(v) => set({ gNowAccent: v })} />}
      {s.gNow && !s.gNowAccent && <Color label="Colour of the mark" value={s.gNowColor} onChange={(v) => set({ gNowColor: v })} />}
      {!week && <Toggle label="Dots for the pages" checked={s.gDots} onChange={(v) => set({ gDots: v })} />}
      <Pick label="Schedule" value={design.show_source_id || undefined} onChange={(v) => patch({ show_source_id: v })} options={sources.filter((x) => x.type === "builtin_onair").map((x) => [x.id, x.name])} />
      <Pick label="How a page appears" value={s.textAnim} onChange={(v) => set({ textAnim: v })} options={[["slide-up", "Slide up"], ["slide-left", "Slide in"], ["zoom", "Zoom"], ["wipe", "From the left"], ["fade", "Fade"], ["none", "Cut"]]} />

      <Heading>Boxes and photos</Heading>
      <Color label="Colour of the boxes" value={s.gBox} onChange={(v) => set({ gBox: v })} />
      {range("gBoxOpacity", "Strength of the boxes", "", 0.01)}
      {range("gRound", "Round corners", " px", 1, 80)}
      {range("gGap", "Space between them", " px", 1)}
      {(!week || s.gFree) && <Toggle label="Show the photos" checked={s.gPhoto} onChange={(v) => set({ gPhoto: v })} testId="np-gPhoto" />}
      {(!week || s.gFree) && s.gPhoto && <Color label="Colour behind the person" value={s.gPhotoBg} onChange={(v) => set({ gPhotoBg: v })} />}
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

function PresenterFields({ s, set, setLine, range, fontOptions, design, sources, patch, textStyle, guide }) {
  const shows = sources.filter((x) => x.type === "builtin_onair"), one = s.content === "presenter" && !!s.ofShow;
  return (
    <div className="space-y-4">
      {s.content === "presenter" && <OneShow guide={guide} value={s.ofShow} onChange={(v) => set({ ofShow: v, ...(v && !s.ofShow && s.nLabel.text === "Straks" && { nLabel: { ...s.nLabel, show: false, text: "Binnenkort" } }) })} />}
      {s.content === "both" && range("songSec", "The song stays", " s", 1, 180)}
      {s.content !== "next" && !one && <Pick label="When the show has no presenter" value={s.noPresenter} onChange={(v) => set({ noPresenter: v })} testId="np-noPresenter"
        options={[["song", s.content === "both" ? "Keep the song on screen" : "Hide everything"], ["show", "Show the name of the show, or the feelgood station"]]} />}
      <Pick label="Schedule" value={design.show_source_id || undefined} onChange={(v) => patch({ show_source_id: v })} testId="np-show-source" options={shows.map((x) => [x.id, x.name])} />

      <Heading>Photo</Heading>
      <Toggle label="Show the photo" checked={s.showPhoto} onChange={(v) => set({ showPhoto: v })} testId="np-showPhoto" />
      {s.showPhoto && <>
        <Pick label="Shape" value={s.photoShape} onChange={(v) => set({ photoShape: v, ...(v === "rings" && s.content !== "both" && s.ringCount === 1 && photoLook(v)) })} testId="np-photoShape" options={[["rings", "In the GRK ring"], ["circle", "Circle"], ["square", "Square"], ["free", "Cut out, without a shape"]]} />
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
        {s.barMarker !== "none" && <Color label="Colour of the marker" value={s.barDot} onChange={(v) => set({ barDot: v })} />}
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
      {[["pName", "Presenter"], ["pShow", "Show"], ["pTime", one ? "Day and times, while the show is not on yet" : "Start and end"], ["pLabel", "Line above"]].map(([k, name]) => <LineFields key={k} k={k} name={name} fixed={one && k === "pTime"} withText={k === "pLabel"} s={s} setLine={setLine} fontOptions={fontOptions} />)}
      {one && <>
        <Toggle label="Line above while the show is not on yet" checked={s.nLabel.show} onChange={(v) => set({ nLabel: { ...s.nLabel, show: v } })} testId="np-soon-show" />
        {s.nLabel.show && <Row label="Text of that line"><Input value={s.nLabel.text} maxLength={60} onChange={(e) => set({ nLabel: { ...s.nLabel, text: e.target.value } })} data-testid="np-soon" /></Row>}
        <div className="grid grid-cols-2 gap-2">
          <Row label="Word for today"><Input value={s.gToday} maxLength={40} onChange={(e) => set({ gToday: e.target.value })} /></Row>
          <Row label="Word for tomorrow"><Input value={s.nextDay} maxLength={40} onChange={(e) => set({ nextDay: e.target.value })} /></Row>
        </div>
        <p className="text-xs text-zinc-500">While the show is not on yet, the day and times stand there instead of the bar. When it is on, the bar comes by itself.</p>
      </>}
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
  const [trying, setTrying] = useState(""); // a coming show in the preview, instead of what is on now
  const [demo, setDemo] = useState(false); // the intro plays once
  const [playing, setPlaying] = useState(false); // the preview changes by itself, as on air
  const [safe, setSafe] = useSafeArea();
  const [lines, setLines] = useState({}); // of the grid, that the dragged part sits on
  const preview = useRef(null);
  const view = useRef(null);

  useEffect(() => {
    api.get(`/now-playing/${id}`).then(({ data }) => reset(data)).catch(() => { toast.error("Design not found"); nav("/now-playing"); });
  }, [id, nav, reset]);
  const ws = design?.workspace_id;
  const branding = useBranding(ws);
  const presets = useBranded(PRESETS, ws);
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

  const s = design && engine ? engine.settings(design.style) : null;
  const set = (p) => setDesign((d) => ({ ...d, style: { ...d.style, ...p } }));
  // The preview shows what is being styled.
  const showing = alone || (content === "both" && tab === "Presenter") ? "presenter" : "song";
  const words = tab === "Intro" && !!s?.introOn && !demo;
  const parts = useParts({ design, s, showing: words ? "intro" : content === "schedule" ? null : showing, view, preview, safe, set, setLines, idle: playing || demo, onSelect: (t) => { if (t) setTab(t); } });

  const introSec = s?.introSec;
  useEffect(() => {
    if (!demo) return undefined;
    const start = setTimeout(() => view.current?.playIntro(), 60), stop = setTimeout(() => setDemo(false), introSec * 1000 + 3000);
    return () => { clearTimeout(start); clearTimeout(stop); };
  }, [demo, introSec]);

  if (!s) return <AppLayout loading />;

  const ownHtml = s.introAnim === "html" && !!s.introHtml;
  const lim = engine.LIMITS;
  const patch = (p) => setDesign((d) => ({ ...d, ...p }));
  const setLine = (k, p) => set({ [k]: { ...s[k], ...p } });
  const range = (key, label, unit, step, max) => (
    <Range label={label} unit={unit} step={step} min={lim[key][0]} max={max ?? lim[key][1]} value={s[key]} onChange={(v) => set({ [key]: v })} testId={`np-${key}`} />
  );

  const onAir = engine.songOf(design, values);
  const hasLive = !!(onAir.title || onAir.artist);
  const presenterLive = !!(s.content === "schedule" ? onAir.onAir?.guide?.includes('"show"') : onAir.onAir?.presenter);
  const guide = guideIn(values, design.show_source_id);
  const one = engine.isOneShow(s) ? s.ofShow : "", its = one ? onAir.onAir : null;
  const coming = one || s.content === "song" || s.content === "schedule" ? [] : comingShows(guide).filter((x, i, all) => all.findIndex((y) => y.show === x.show && y.presenter === x.presenter) === i);
  const example = coming.find((x) => x.show + x.presenter === trying);
  const station = !presenterLive && engine.isStation(onAir.onAir), onNow = presenterLive || !!onAir.onAir?.show;
  const song = { ...(sample === null && hasLive ? onAir : sampleSong(sample || 0)), onAir: s.content === "song" || !values ? null : previewShow(design, onAir.onAir, example) };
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
    patch({ width: p.width, height: p.height, style: engine.isOneShow(s) && p.style.content === "presenter" ? { ...p.style, ofShow: s.ofShow } : p.style, show_source_id });
    moveWithTemplate(ws, design.id, design, p).catch(() => toast.error("Check the place of this design in your overlays"));
    if (withoutSong(p)) setTab(firstTab(p.style.content));
  };

  const problems = designProblems(design, s, safe.margin);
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
            <div ref={preview} {...parts.handlers} tabIndex={0} aria-label="Preview. Click a part to change it, and move it with the arrow keys." data-testid="np-preview"
              className="relative w-full rounded-2xl overflow-hidden ring-1 ring-zinc-200 cursor-move touch-none outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              style={{ aspectRatio: `${design.width} / ${design.height}`, backgroundColor: "#0f172a", backgroundImage: "conic-gradient(#1e293b 25%,transparent 0 50%,#1e293b 0 75%,transparent 0)", backgroundSize: "24px 24px" }}>
              <NowPlayingView design={design} song={song} hold={playing ? null : words ? "intro" : showing} viewRef={view} />
              {!playing && <SafeAreaGrid size={design} safe={safe} lines={lines} problems={problems.filter((x) => partsOf(design, s, words ? "intro" : showing).some((y) => y.keys[0] === x.id))} />}
              {!playing && !demo && <PartsFrames design={design} s={s} parts={parts} />}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(playing || showing === "song") && <SecondaryButton data-testid="np-next-song" onClick={() => setSample((n) => (n === null ? 0 : n + 1))}>Try another song</SecondaryButton>}
              {s.content === "both" && <SecondaryButton data-testid="np-as-live" aria-pressed={playing} onClick={() => setPlaying((v) => !v)}>{playing ? "Stop playing" : "Play as on air"}</SecondaryButton>}
              {sample !== null && hasLive && (playing || showing === "song") && <SecondaryButton onClick={() => setSample(null)}>Back to the song on air</SecondaryButton>}
              {showing === "presenter" && !playing && coming.length > 0 && <select value={example ? trying : ""} onChange={(e) => setTrying(e.target.value)} aria-label="Preview with" data-testid="np-preview-with" className="h-9 max-w-[220px] rounded-full border border-zinc-200 bg-white px-3 text-[13px] text-zinc-700">
                <option value="">Preview: on now</option>
                {coming.map((x) => <option key={x.show + x.presenter} value={x.show + x.presenter}>{x.show}, {x.presenter}</option>)}
              </select>}
              <p className="text-xs text-zinc-500 min-w-0 flex-1 basis-52">{s.content === "schedule" ? `${presenterLive ? "These are the shows in Clara." : "This is a sample programme."} Click a part to change it.` : playing ? `The presenter comes on ${s.songSec} seconds after a new song.` : showing === "presenter"
                ? `${one ? (!its ? (guide ? `“${chosenName(one)}” is not in the schedule of the coming days, so this design stays empty.` : "There is no schedule yet.") : its.later ? `“${its.show || its.presenter}” is not on yet, so its next time is on it.` : `“${its.show || its.presenter}” is on now.`) : example ? `An example with “${example.show}”. It is not on now.` : presenterLive ? "This is the presenter who is live now." : onNow ? `This is what is on now in Clara: ${station ? "nothing is programmed, so the feelgood station" : `“${onAir.onAir.show}”, without a presenter`}.${s.content !== "next" && s.noPresenter !== "show" ? (s.content === "both" ? " On air the song stays." : " On air the design is hidden now, see “When the show has no presenter”.") : ""}` : "There is no schedule yet, so this is a sample presenter."} Click a part to change it.`
                : `${sample === null && hasLive ? "This is the song on air." : "This is a sample song, only in this preview."} Click a part to change it.`}</p>
            </div>
          </div>
          <PartsCard design={design} s={s} set={set} parts={parts} both={s.content === "both"} onShowing={(to) => { setPlaying(false); setTab(to === "song" ? "Cover" : "Presenter"); }} />
          <div className="clara-card p-4">
            {branding && (
              <div className="mb-4 pb-4 border-b border-zinc-100 flex flex-wrap items-center gap-x-3 gap-y-2">
                <SecondaryButton data-testid="np-brand" onClick={() => setDesign((d) => brandDesign(d, branding))}>Use the branding</SecondaryButton>
                <p className="text-xs text-zinc-500 min-w-0 flex-1 basis-52">Gives this design the colours, fonts and logo of your <Link to="/branding" className="text-brand-600 font-medium">branding</Link>. Places and movement stay.</p>
              </div>
            )}
            <div className="text-[13px] font-medium text-zinc-700 mb-2">Start again from</div>
            <div className="flex flex-wrap gap-2">
              {[...presets].sort((a, b) => (b.style.content === s.content) - (a.style.content === s.content)).map((p) => (
                <button key={p.id} type="button" title={p.hint} data-testid={`np-preset-${p.id}`} onClick={() => startFrom(p)}
                  className="h-8 px-3 rounded-full text-xs font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition-colors">{p.name}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-4">
        <PartFields design={design} s={s} set={set} parts={parts} fontOptions={fontOptions} />
        <div className="clara-card p-4 space-y-4">
          <Row label="Name"><Input value={design.name} onChange={(e) => patch({ name: e.target.value })} data-testid="np-name" /></Row>
          <Pick label="What this design shows" value={s.content} onChange={choose} testId="np-content"
            options={[["song", "The song"], ["both", "The song, then the presenter"], ["presenter", "Only the presenter, of now or of one show"], ["next", "The presenter now and the next one"], ["schedule", "The programme of today or the week"]]} />
          <div className="flex flex-wrap gap-1" role="tablist">
            {tabsFor(s.content).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`np-tab-${t.toLowerCase()}`} onClick={() => { setTab(t); setPlaying(false); setDemo(false); parts.choose(null); }}
                className={`h-8 px-2.5 rounded-full text-xs font-medium transition-colors ${tab === t ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}>{t}</button>
            ))}
          </div>

          {tab === "Intro" && (
            <div className="space-y-4">
              <p className="text-[13px] text-zinc-600">First only a few words, such as “Nu” or “Nu op GRK”. Then they make way for the rest.</p>
              <Toggle label="Start with an intro" checked={s.introOn} onChange={(v) => set(v ? introStart(design, s) : { introOn: false })} testId="np-introOn" />
              {s.introOn && <>
                <Row label="Text"><Input value={s.intro.text} maxLength={100} onChange={(e) => setLine("intro", { text: e.target.value })} data-testid="np-intro-text" /></Row>
                {s.content === "both" && <Row label="Text before the presenter (empty: the same)"><Input value={s.introShow} maxLength={100} placeholder={s.intro.text} onChange={(e) => set({ introShow: e.target.value })} /></Row>}
                <SecondaryButton data-testid="np-intro-play" disabled={demo} onClick={() => { setPlaying(false); setDemo(true); }}>{demo ? "Playing" : "Play the intro"}</SecondaryButton>
                <Pick label="When" value={s.introWhen} onChange={(v) => set({ introWhen: v })} testId="np-introWhen"
                  options={[["start", "When it comes on screen"], ...(s.content === "schedule" ? [] : [["each", withoutSong(design) ? "Also at every new presenter" : "Also at every new song"]])]} />
                {range("introSec", "The words stay", " s", 0.1, 10)}
                <Pick label="How they appear" value={ownHtml ? (INTRO_ANIMATIONS.some((x) => x.id === s.introName) ? `html:${s.introName}` : "html:") : s.introAnim}
                  onChange={(v) => { const id = v.startsWith("html:") ? v.slice(5) : null; set(id === null ? { introAnim: v } : { introAnim: "html", introName: id, introHtml: id ? introHtml(id) : s.introHtml || OWN_HTML }); }} testId="np-introAnim"
                  options={[...INTRO_ANIMATIONS.map((x) => [`html:${x.id}`, x.name]), ["html:", "HTML of your own"], ["letters", "Letter by letter, bouncing"], ["type", "Typed"], ["zoom", "Zoom in"], ["slide-up", "Slide up"], ["slide-left", "Slide in"], ["wipe", "Wipe"], ["fade", "Fade"], ["none", "Cut"]]} />
                {ownHtml && <>
                  <p className="text-xs text-zinc-500">{INTRO_ANIMATIONS.find((x) => x.id === s.introName)?.hint || "An animation of your own."}</p>
                  <LineFields fixed k="intro" name="Letters" s={s} setLine={setLine} fontOptions={fontOptions} />
                  <details className="pt-4 border-t border-zinc-100">
                    <summary className="text-[13px] font-medium text-zinc-700 cursor-pointer" data-testid="np-intro-code">Edit the HTML</summary>
                    <div className="mt-3 space-y-3">
                      <Textarea rows={12} spellCheck={false} value={s.introHtml} onChange={(e) => set({ introHtml: e.target.value, introName: "" })} aria-label="HTML of the intro" data-testid="np-intro-html" className="font-mono text-xs" />
                      <input type="file" accept=".html,.htm,text/html" aria-label="Load an HTML file" data-testid="np-intro-file" className="block w-full text-xs text-zinc-600"
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; if (f.size > 500000) { toast.error("This file is too large (max 500 KB)"); return; } f.text().then((t) => set({ introHtml: t, introName: "" })); }} />
                      <p className="text-xs text-zinc-500">HTML, CSS and JavaScript in one page, as large as the design. Write <code>{"{text}"}</code> or <code>{"{letters}"}</code> for the words above, and use <code>var(--accent)</code>, <code>var(--color)</code>, <code>var(--size)</code>, <code>var(--w)</code>, <code>var(--h)</code> and <code>var(--sec)</code>. With <code>parent.postMessage("clara-intro-done", "*")</code> it can end sooner.</p>
                    </div>
                  </details>
                </>}
                {!ownHtml && <>
                <Pick label="How they leave" value={s.introOut} onChange={(v) => set({ introOut: v })}
                  options={[["zoom", "Towards you"], ["shrink", "Shrink"], ["slide-up", "Slide up"], ["slide-left", "Slide out"], ["fade", "Fade"], ["none", "Cut"]]} />
                <Toggle label="Coloured box behind the words" checked={s.introBox} onChange={(v) => set({ introBox: v })} testId="np-introBox" />
                {s.introBox && <>
                  <Toggle label="In the accent colour" checked={s.introBoxAccent} onChange={(v) => set({ introBoxAccent: v })} />
                  {!s.introBoxAccent && <Color label="Colour of the box" value={s.introBoxColor} onChange={(v) => set({ introBoxColor: v })} />}
                  {range("introRound", "Round corners", " px", 1, 200)}
                </>}
                </>}
                <p className="text-xs text-zinc-500">{!ownHtml && "Click the words in the preview for their size, font, colour and place. "}An image or text of your own can also show only in the intro.</p>
              </>}
            </div>
          )}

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

          {tab === "Programme" && <GuideFields guide={values ? onAir.onAir?.guide || "" : null} s={s} set={set} setLine={setLine} range={range} fontOptions={fontOptions} design={design} sources={sources} patch={patch} />}
          {tab === "Next" && <NextFields s={s} set={set} setLine={setLine} range={range} fontOptions={fontOptions} />}
          {tab === "Presenter" && (s.content === "song" ? (
            <div className="space-y-3">
              <p className="text-[13px] text-zinc-600">Let the presenter who is live appear when the song leaves the screen: photo, name, show, and a bar that shows how far the show is.</p>
              <PrimaryButton data-testid="np-add-presenter" onClick={() => choose("both")}>Show the presenter after the song</PrimaryButton>
            </div>
          ) : (
            <PresenterFields s={s} set={set} setLine={setLine} range={range} fontOptions={fontOptions} design={design} sources={sources} patch={patch} textStyle={textStyle} guide={guide} />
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
      </div>
      <LiveViewDialog open={live} onOpenChange={setLive} token={design.public_token} name={design.name} kind="now-playing" />
    </AppLayout>
  );
}
