import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { Pick, Row, Toggle } from "@/components/fields";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { EmptyState, Pill } from "@/components/shell/Overview";
import WallView from "@/components/screens/WallView";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/context/WorkspaceContext";
import { injectFontFaces } from "@/lib/fonts";
import { ensureShowSource, firstSongSource } from "@/lib/nowPlaying";
import { ARRANGEMENTS, SIZES, arrange, newScreen, useScreensEngine, useScreensLibrary, wallUsesShows } from "@/lib/screens";
import { useBranding } from "@/lib/branding";
import { WALL_TEMPLATES, applyToWall } from "@/lib/screenTemplates";

const iconButton = "h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 transition-colors";
const wallpaper = "rounded-2xl bg-zinc-200 ring-1 ring-zinc-200";

function NewScreens({ engine, lib, values, onCreate }) {
  const [name, setName] = useState("");
  const [count, setCount] = useState("3");
  const [inch, setInch] = useState("55");
  const [portrait, setPortrait] = useState(false);
  const [how, setHow] = useState("row");
  const [start, setStart] = useState(WALL_TEMPLATES[0].id);
  const [busy, setBusy] = useState(false);
  const branding = useBranding();
  const n = Math.round(Number(count));
  const size = Number(inch);
  const valid = n >= 1 && n <= 50 && size >= 3 && size <= 1000;

  const wall = useMemo(() => {
    if (!valid) return null;
    const screens = arrange(Array.from({ length: n }, (_, i) => newScreen(i + 1, { inch: size, portrait })), how, 2, engine.sizeOf);
    return { source_id: "", fields: {}, ...applyToWall(WALL_TEMPLATES.find((s) => s.id === start), screens, engine, branding) };
  }, [engine, valid, n, size, portrait, how, start, branding]);

  return (
    <div className="space-y-4">
      {wall ? <WallView wall={wall} lib={lib} values={values} className={`h-48 sm:h-56 ${wallpaper}`} /> : <div className={`h-48 sm:h-56 ${wallpaper}`} />}
      <div className="grid sm:grid-cols-2 gap-4">
        <Row label="Name"><Input value={name} maxLength={200} placeholder="Studio" onChange={(e) => setName(e.target.value)} data-testid="screens-name" /></Row>
        <Row label="Number of screens"><Input type="number" min="1" max="50" value={count} onChange={(e) => setCount(e.target.value)} data-testid="screens-count" /></Row>
        <Row label="Size in inches">
          <Input type="number" min="3" max="1000" value={inch} onChange={(e) => setInch(e.target.value)} list="screen-sizes" data-testid="screens-inch" />
          <datalist id="screen-sizes">{SIZES.map((s) => <option key={s} value={s} />)}</datalist>
        </Row>
        <Pick label="How they hang" value={how} onChange={setHow} options={ARRANGEMENTS} testId="screens-how" />
      </div>
      <Toggle label="The screens hang upright (portrait)" checked={portrait} onChange={setPortrait} />
      <Row label="Start with">
        <div className="grid sm:grid-cols-2 gap-2">
          {WALL_TEMPLATES.map((s) => (
            <button key={s.id} type="button" aria-pressed={start === s.id} data-testid={`screens-start-${s.id}`} onClick={() => setStart(s.id)}
              className={`text-left rounded-2xl border px-3 py-2 transition-colors ${start === s.id ? "border-brand-500 bg-brand-50/60" : "border-zinc-200 hover:border-brand-400"}`}>
              <span className="block text-sm font-semibold text-zinc-900">{s.name}</span>
              <span className="block text-xs text-zinc-500">{s.hint}</span>
            </button>
          ))}
        </div>
      </Row>
      <p className="text-xs text-zinc-500">Everything can be changed later, for each screen on its own too. There are more templates for a single screen on the next page.</p>
      <PrimaryButton disabled={!valid || busy} data-testid="screens-create" onClick={async () => { setBusy(true); await onCreate({ ...wall, name: name.trim() || "Screens" }); setBusy(false); }}>Make screens</PrimaryButton>
    </div>
  );
}

export default function Screens() {
  const nav = useNavigate();
  const engine = useScreensEngine();
  const { current } = useWorkspace();
  const { lib, values } = useScreensLibrary(current);
  const [walls, setWalls] = useState(null);
  const [making, setMaking] = useState(false);

  const load = () => { if (current) api.get(`/screens?workspace_id=${current}`).then(({ data }) => setWalls(data)).catch(() => toast.error("The screens could not be loaded")); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [current]);
  useEffect(() => { if (current) api.get(`/fonts?workspace_id=${current}`).then(({ data }) => injectFontFaces(data)).catch(() => {}); }, [current]);

  const create = async (wall) => {
    try {
      const { data: sources } = await api.get(`/sources?workspace_id=${current}`);
      // Without the schedule the screens are made all the same; their page tries again and tells what is missing.
      const shows = wallUsesShows(wall) ? await ensureShowSource(current).catch(() => null) : null;
      const { data } = await api.post("/screens", { ...wall, source_id: firstSongSource(sources)?.id || "", show_source_id: shows?.id || "", workspace_id: current });
      nav(`/screens/${data.id}`);
    } catch (e) { toast.error("Could not make the screens"); }
  };
  const duplicate = async (w) => {
    try { await api.post("/screens", { ...w, name: `${w.name} copy`.slice(0, 200) }); toast.success("Screens duplicated"); load(); } catch (e) { toast.error("Could not duplicate the screens"); }
  };
  const remove = async (w) => {
    if (!window.confirm(`Delete "${w.name}"? Its TVs show a code again.`)) return;
    try { await api.delete(`/screens/${w.id}`); toast.success("Screens deleted"); load(); } catch (e) { toast.error("Could not delete the screens"); }
  };

  if (!walls || !engine) return <AppLayout loading />;

  return (
    <AppLayout title="Screens" subtitle="TVs in the studio, a shop or at an event. One picture over all of them, or something else on each."
      actions={<PrimaryButton data-testid="new-screens" onClick={() => setMaking(true)}>New screens</PrimaryButton>}>
      {walls.length === 0 ? (
        <EmptyState title="No screens yet" hint="Choose how many TVs you have and how large they are, and then what they show." />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {walls.map((w) => (
            <div key={w.id} data-testid={`screens-${w.id}`} className="clara-card clara-lift overflow-hidden">
              <div className="p-3"><WallView wall={w} lib={lib} values={values} className={`h-52 ${wallpaper}`} /></div>
              <div className="px-4 pb-4 flex flex-wrap items-center gap-x-1.5 gap-y-2">
                <div className="flex-1 min-w-0 px-1">
                  <div className="font-semibold text-zinc-900 truncate">{w.name}</div>
                  <div className="text-xs text-zinc-400">{w.screens.length} {w.screens.length === 1 ? "screen" : "screens"}</div>
                </div>
                {w.off && <Pill>Black</Pill>}
                <button type="button" title="Duplicate" aria-label="Duplicate" onClick={() => duplicate(w)} className={`${iconButton} hover:bg-zinc-100 hover:text-zinc-700`}><Copy className="h-4 w-4" /></button>
                <SecondaryButton icon={Pencil} onClick={() => nav(`/screens/${w.id}`)}>Edit</SecondaryButton>
                <button type="button" title="Delete" aria-label="Delete" onClick={() => remove(w)} className={`${iconButton} hover:bg-rose-50 hover:text-rose-600`}><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Dialog open={making} onOpenChange={setMaking}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>New screens</DialogTitle></DialogHeader>
          <NewScreens engine={engine} lib={lib} values={values} onCreate={create} />
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
