import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import api, { BACKEND, apiErr } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { Pick, Row, Toggle } from "@/components/fields";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import UndoRedo from "@/components/UndoRedo";
import { Pill, RowButton } from "@/components/shell/Overview";
import ItemsEditor from "@/components/screens/ItemsEditor";
import LayoutEditor from "@/components/screens/LayoutEditor";
import TemplatesDialog from "@/components/screens/TemplatesDialog";
import WallView from "@/components/screens/WallView";
import { Input } from "@/components/ui/input";
import { injectFontFaces } from "@/lib/fonts";
import { SONG_SOURCES, ensureShowSource } from "@/lib/nowPlaying";
import { ARRANGEMENTS, SIZES, arrange, newItem, newScreen, screenLink, toFree, useScreensEngine, useScreensLibrary, wallUsesShows } from "@/lib/screens";
import { SaveState, useAutoSave } from "@/lib/useAutoSave";
import { useHistory } from "@/lib/useHistory";

const tvAddress = `${(BACKEND || window.location.origin).replace(/^https?:\/\//, "")}/tv`;

/** A number that only counts when it is complete and within its limits. */
function NumberField({ value, onChange, min, max, ...props }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((t) => (Number(t) === value ? t : String(value))); }, [value]);
  return <Input type="number" min={min} max={max} value={text} onBlur={() => setText(String(value))} {...props}
    onChange={(e) => { setText(e.target.value); const v = parseFloat(e.target.value); if (v >= min && v <= max) onChange(v); }} />;
}

/** The TVs that show a screen, and how to connect one. */
function Connect({ wall, screen, tvs, reload }) {
  const [code, setCode] = useState("");
  const mine = tvs.filter((t) => t.screen_id === screen.id);
  const link = screenLink(wall, screen);
  const pair = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/screens/${wall.id}/tvs`, { code, screen_id: screen.id });
      setCode(""); toast.success(`The TV is connected to ${screen.name || "this screen"}`); reload();
    } catch (err) { toast.error(apiErr(err.response?.data?.detail)); }
  };
  const unpair = async (t) => {
    try { await api.delete(`/screens/${wall.id}/tvs/${t.id}`); reload(); } catch (e) { toast.error("Could not disconnect the TV"); }
  };
  return (
    <div className="space-y-3">
      <div className="text-[15px] font-semibold text-zinc-900">On the TV</div>
      {mine.map((t) => (
        <div key={t.id} className="flex items-center gap-2" data-testid="tv-row">
          <Pill tone={t.online ? "green" : "neutral"} dot>{t.online ? "TV connected" : "TV is off or offline"}</Pill>
          <RowButton className="ml-auto" onClick={() => unpair(t)}>Disconnect</RowButton>
        </div>
      ))}
      <form onSubmit={pair} className="space-y-2">
        <p className="text-xs text-zinc-500">Open <b className="text-zinc-700">{tvAddress}</b> in the browser of the TV and type the code it shows here.</p>
        <div className="flex gap-2">
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} placeholder="ABC 123" aria-label="Code on the TV" autoComplete="off" className="tracking-widest" data-testid="tv-code" />
          <SecondaryButton type="submit" disabled={code.replace(/\s/g, "").length < 6} data-testid="tv-pair">Connect</SecondaryButton>
        </div>
      </form>
      <p className="text-xs text-zinc-500">Is the screen connected to a computer? Then open its link there, and click on the picture for full screen.</p>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton data-testid="screen-open" onClick={() => window.open(link, `clara-screen-${screen.id}`, "popup,width=1280,height=720")}>Open here</SecondaryButton>
        <SecondaryButton onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("Link copied")).catch(() => toast.error("Could not copy"))}>Copy link</SecondaryButton>
      </div>
    </div>
  );
}

export default function ScreensEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const engine = useScreensEngine();
  const history = useHistory();
  const { value: wall, set: setWall, reset, sync } = history;
  const [off, setOff] = useState(false);
  const [selected, setSelected] = useState(null); // null: all screens together
  const [editing, setEditing] = useState(null); // the id of the item that is open as a free layout
  const [choosing, setChoosing] = useState(false); // the templates are open
  const [gap, setGap] = useState(2);
  const [tvs, setTvs] = useState([]);
  const [sources, setSources] = useState([]);
  const [fonts, setFonts] = useState([]);
  const ws = wall?.workspace_id;
  const { lib, values } = useScreensLibrary(ws);

  useEffect(() => {
    api.get(`/screens/${id}`).then(({ data }) => { setOff(!!data.off); reset(data); }).catch(() => { toast.error("Screens not found"); nav("/screens"); });
  }, [id, nav, reset]);
  useEffect(() => {
    if (!ws) return;
    api.get(`/sources?workspace_id=${ws}`).then(({ data }) => setSources(data)).catch(() => {});
    api.get(`/fonts?workspace_id=${ws}`).then(({ data }) => { setFonts(data); injectFontFaces(data); }).catch(() => {});
  }, [ws]);
  const loadTvs = useCallback(() => api.get(`/screens/${id}/tvs`).then(({ data }) => setTvs(data)).catch(() => {}), [id]);
  useEffect(() => { loadTvs(); const t = setInterval(loadTvs, 5000); return () => clearInterval(t); }, [loadTvs]);

  const save = () => api.put(`/screens/${id}`, { name: wall.name.trim() || "Screens", screens: wall.screens, items: wall.items, source_id: wall.source_id, fields: wall.fields || {}, show_source_id: wall.show_source_id || "" });
  const auto = useAutoSave(wall, save, 600, history);

  // Who is live comes from the schedule in Clara. It is connected the first time that something needs it.
  const wantsShows = !!wall && !wall.show_source_id && wallUsesShows(wall);
  useEffect(() => {
    if (!wantsShows) return;
    ensureShowSource(ws).then((made) => {
      setSources((l) => (l.some((x) => x.id === made.id) ? l : [...l, made]));
      sync((w) => (w.show_source_id ? w : { ...w, show_source_id: made.id }));
    }).catch(() => toast.error("The schedule of Clara could not be added, so presenters stay empty on the TVs"));
  }, [wantsShows, ws, sync]);

  if (!wall || !engine) return <AppLayout loading />;

  const patch = (p) => setWall((w) => ({ ...w, ...p }));
  const setScreen = (sid, p) => setWall((w) => ({ ...w, screens: w.screens.map((s) => (s.id === sid ? { ...s, ...p } : s)) }));
  const screen = wall.screens.find((s) => s.id === selected);
  const number = wall.screens.indexOf(screen) + 1;
  const source = sources.find((s) => s.id === wall.source_id);
  const together = wall.screens.filter((s) => s.use === "wall").length;

  const add = () => {
    const last = wall.screens[wall.screens.length - 1];
    const b = engine.boundsOf(wall.screens);
    const s = newScreen(wall.screens.length + 1, last && { inch: last.inch, ratio: last.ratio, portrait: last.portrait, turn: last.turn, x: Math.round((b.x + b.w + gap) * 10) / 10, y: last.y });
    patch({ screens: [...wall.screens, s] });
    setSelected(s.id);
  };
  const remove = (s) => {
    if (tvs.some((t) => t.screen_id === s.id) && !window.confirm(`Remove "${s.name}"? Its TV shows a code again.`)) return;
    patch({ screens: wall.screens.filter((x) => x.id !== s.id) });
    setSelected(null);
  };
  const black = async () => {
    try { const { data } = await api.post(`/screens/${id}/off`, { off: !off }); setOff(data.off); } catch (e) { toast.error("Could not reach the screens"); }
  };
  const identify = async () => {
    try { const { data } = await api.post(`/screens/${id}/identify`); toast.success(`Every TV shows its number for ${data.seconds} seconds`); } catch (e) { toast.error("Could not reach the screens"); }
  };

  // What is being chosen or edited: the list of this screen, or the one of all screens.
  const items = screen ? screen.items : wall.items;
  const setItems = (list) => (screen ? setScreen(screen.id, { items: list }) : patch({ items: list }));
  const layout = items.find((i) => i.id === editing && i.kind === "free");
  const openFree = (item) => { if (item.kind !== "free") setItems(items.map((i) => (i.id === item.id ? toFree(i) : i))); setEditing(item.id); };
  const choose = (made) => {
    if (made.screens) patch(made);
    else if (screen) setScreen(screen.id, { use: "own", items: made.items });
    else patch({ ...made, screens: together ? wall.screens : wall.screens.map((s) => ({ ...s, use: "wall" })) });
    setChoosing(false);
    setEditing(null);
    toast.success("Template on the screens. Undo brings back what was there.");
  };
  const showSources = sources.filter((x) => x.type === "builtin_onair");

  const chip = (on) => `h-8 px-3 rounded-full text-xs font-medium transition-colors ${on ? "bg-brand-500 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`;

  return (
    <AppLayout title={wall.name} subtitle="Drag the screens to where they hang. Changes are on the TVs within a few seconds."
      actions={<>
        <SaveState auto={auto} where="on the TVs" />
        <UndoRedo history={history} />
        <SecondaryButton onClick={() => nav("/screens")}>Back</SecondaryButton>
        <SecondaryButton onClick={identify} data-testid="screens-identify">Show numbers</SecondaryButton>
        <PrimaryButton onClick={black} aria-pressed={off} data-testid="screens-off">{off ? "Turn the picture on" : "Make all black"}</PrimaryButton>
      </>}>
      {layout ? (
        <LayoutEditor key={layout.id} engine={engine} wall={wall} screen={screen} item={layout} lib={lib} values={values} fonts={fonts} off={off}
          onChange={(next) => setItems(items.map((i) => (i.id === next.id ? next : i)))} onTemplates={() => setChoosing(true)} onDone={() => setEditing(null)} />
      ) : <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_350px] gap-4 items-start">
        <div className="space-y-4 xl:sticky xl:top-24">
          <div className="clara-card p-4">
            {off && <p className="mb-3 text-sm text-amber-700">The TVs are black now. This is what they show when you turn the picture on.</p>}
            <WallView wall={wall} lib={lib} values={values} selected={selected} onSelect={setSelected} onMove={setScreen} className="h-[300px] md:h-[440px] rounded-2xl bg-zinc-200 ring-1 ring-zinc-200" />
            <div className="mt-3 flex flex-wrap items-end gap-x-3 gap-y-2">
              <div className="flex flex-wrap gap-2 mr-auto">
                {ARRANGEMENTS.map(([how, label]) => <button key={how} type="button" data-testid={`arrange-${how}`} className={chip(false)} onClick={() => patch({ screens: arrange(wall.screens, how, gap, engine.sizeOf) })}>{label}</button>)}
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-500">Space in between <NumberField value={gap} min={0} max={5000} onChange={setGap} className="h-8 w-20 text-sm" /> cm</label>
            </div>
            <p className="mt-2 text-xs text-zinc-500">A picture over all screens also counts the space in between, so lines run on straight from one TV to the next.</p>
          </div>
        </div>

        <div className="clara-card p-4 space-y-5">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" data-testid="select-all" aria-pressed={!screen} className={chip(!screen)} onClick={() => setSelected(null)}>All screens</button>
            {wall.screens.map((s, i) => <button key={s.id} type="button" title={s.name} data-testid={`select-${i + 1}`} aria-pressed={selected === s.id} className={chip(selected === s.id)} onClick={() => setSelected(s.id)}>{i + 1}</button>)}
            {wall.screens.length < 50 && <button type="button" data-testid="screen-add" className={chip(false)} onClick={add}>Add screen</button>}
          </div>

          {!screen ? <>
            <Row label="Name"><Input value={wall.name} maxLength={200} onChange={(e) => patch({ name: e.target.value })} data-testid="wall-name" /></Row>
            <div className="space-y-3">
              <div>
                <div className="text-[15px] font-semibold text-zinc-900">Over all screens</div>
                <p className="text-xs text-zinc-500">{together ? `One picture that runs over ${together === wall.screens.length ? "all screens" : `${together} of the ${wall.screens.length} screens`}. Choose a screen to give it something of its own.` : "Every screen has something of its own now, so this is not on any screen."}</p>
              </div>
              {together < wall.screens.length && <SecondaryButton data-testid="use-all" onClick={() => patch({ screens: wall.screens.map((s) => ({ ...s, use: "wall" })) })}>Use it on all screens</SecondaryButton>}
              <ItemsEditor items={wall.items} onChange={setItems} lib={lib} fonts={fonts} onTemplates={() => setChoosing(true)} onEdit={openFree} />
            </div>
            <div className="space-y-3 pt-4 border-t border-zinc-100">
              <Pick label="Where the song comes from" value={wall.source_id || undefined} onChange={(v) => patch({ source_id: v, fields: {} })} testId="wall-source" options={sources.map((s) => [s.id, s.name])} />
              {source && !SONG_SOURCES.includes(source.type) && [["title", "Title"], ["artist", "Artist"], ["artwork", "Cover (image address)"]].map(([k, label]) => (
                <Pick key={k} label={label} value={wall.fields?.[k] || undefined} onChange={(v) => patch({ fields: { ...wall.fields, [k]: v } })} options={(source.fields || []).filter((f) => f.key).map((f) => [f.key, f.label || f.key])} />
              ))}
              {!sources.some((s) => s.type === "builtin_nowplaying") && <p className="text-xs text-zinc-500">To follow the radio, add a “Now Playing (radio)” source on the <Link to="/sources" className="text-brand-600 font-medium">API Sources</Link> page. Until then you see a sample song here.</p>}
              {wall.show_source_id && showSources.length > 0 && <Pick label="Where the presenters and the programme come from" value={wall.show_source_id} onChange={(v) => patch({ show_source_id: v })} options={showSources.map((s) => [s.id, s.name])} />}
            </div>
          </> : <>
            <div className="space-y-3">
              <Row label={`Name of screen ${number}`}><Input value={screen.name} maxLength={100} onChange={(e) => setScreen(screen.id, { name: e.target.value })} data-testid="screen-name" /></Row>
              <div className="grid grid-cols-2 gap-3">
                <Row label="Size in inches">
                  <NumberField value={screen.inch} min={3} max={1000} onChange={(v) => setScreen(screen.id, { inch: v })} list="screen-sizes" data-testid="screen-inch" />
                  <datalist id="screen-sizes">{SIZES.map((s) => <option key={s} value={s} />)}</datalist>
                </Row>
                <Pick label="Shape" value={screen.ratio} onChange={(v) => setScreen(screen.id, { ratio: v })} options={Object.keys(engine.RATIOS).map((r) => [r, r])} />
              </div>
              <Toggle label="Hangs upright (portrait)" checked={screen.portrait} onChange={(v) => setScreen(screen.id, { portrait: v })} testId="screen-portrait" />
              {screen.portrait && <Pick label="When the picture is upside down" value={String(screen.turn)} onChange={(v) => setScreen(screen.id, { turn: Number(v) })} options={[["90", "Turned to the right"], ["270", "Turned to the left"]]} />}
            </div>
            <div className="space-y-3 pt-4 border-t border-zinc-100">
              <Pick label="This screen shows" value={screen.use} testId="screen-use" options={[["wall", "Its part of the picture over all screens"], ["own", "Something of its own"]]}
                onChange={(v) => setScreen(screen.id, { use: v, items: v === "own" && !screen.items.length ? [newItem("cover")] : screen.items })} />
              {screen.use === "own" && <ItemsEditor key={screen.id} items={screen.items} onChange={setItems} lib={lib} fonts={fonts} onTemplates={() => setChoosing(true)} onEdit={openFree} />}
            </div>
            <div className="pt-4 border-t border-zinc-100"><Connect key={screen.id} wall={wall} screen={screen} tvs={tvs} reload={loadTvs} /></div>
            <div className="pt-4 border-t border-zinc-100"><RowButton danger onClick={() => remove(screen)} data-testid="screen-remove">Remove this screen</RowButton></div>
          </>}
        </div>
      </div>}
      <TemplatesDialog open={choosing} onOpenChange={setChoosing} engine={engine} wall={wall} screen={screen} lib={lib} values={values} onChoose={choose} />
    </AppLayout>
  );
}
