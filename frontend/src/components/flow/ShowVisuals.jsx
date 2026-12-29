import { useEffect, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";
import { Pick, Toggle } from "@/components/fields";
import PancarteView from "@/components/PancarteView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import ShowPicker, { useGuide } from "@/components/ShowPicker";
import { PageTabs } from "@/components/shell/PageHeader";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createVisuals } from "@/lib/nowNext";
import { chosenName } from "@/lib/showChoice";

const ACCEPT = ".html,.htm,text/html,video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp,image/gif";

function FileView({ file, onLength }) {
  if (file.kind === "video") return <video src={file.url} muted playsInline preload="metadata" onLoadedMetadata={(e) => onLength(e.currentTarget.duration)} className="h-full w-full object-contain" />;
  if (file.kind === "html") return <iframe title={file.name} src={file.url} scrolling="no" className="pointer-events-none h-full w-full border-0" />;
  return <img src={file.url} alt="" className="h-full w-full object-contain" />;
}

const Amount = ({ label, value, onChange, unit, min, max, testId }) => (
  <div className="space-y-1.5"><Label className="text-[13px]">{label}</Label>
    <div className="flex items-center gap-2"><Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} className="w-24" /><span className="text-sm text-zinc-500">{unit}</span></div>
  </div>
);

/** Pictures, videos or overlays that are only on screen while the chosen programmes of Clara are on. */
export default function ShowVisuals({ workspace, scenes, onClose, onDone }) {
  const { guide, source } = useGuide(workspace);
  const [files, setFiles] = useState([]);
  const [overlays, setOverlays] = useState([]);
  const [tab, setTab] = useState("files");
  const [chosen, setChosen] = useState([]); // ids of files and overlays, in the order they play
  const [shows, setShows] = useState([]);
  const [whole, setWhole] = useState(true);
  const [minutes, setMinutes] = useState("10");
  const [seconds, setSeconds] = useState("15");
  const [overTalk, setOverTalk] = useState(false);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const lengths = useRef({}); // seconds of each video
  const made = useRef({}); // file -> its overlay, when a later step failed

  useEffect(() => {
    api.get(`/overlays?workspace_id=${workspace}`).then(({ data }) => setFiles(data)).catch(() => {});
    api.get(`/pancartes?workspace_id=${workspace}`).then(({ data }) => setOverlays(data)).catch(() => {});
  }, [workspace]);

  const upload = async (e) => {
    const list = [...e.target.files];
    e.target.value = "";
    setUploading(true);
    for (const file of list) {
      try {
        const body = new FormData();
        body.append("file", file);
        body.append("workspace_id", workspace);
        const { data } = await api.post("/overlays/upload", body, { headers: { "Content-Type": "multipart/form-data" } });
        setFiles((l) => [data, ...l]);
        setChosen((c) => [...c, data.id]);
      } catch (err) { toast.error(`${file.name}: ${apiErr(err.response?.data?.detail)}`); }
    }
    setUploading(false);
  };

  const scene = picked === null && scenes.length === 1 ? scenes[0].id : picked || "";
  const auto = shows.length ? `Visuals ${shows.length === 1 ? chosenName(shows[0]) : `${shows.length} programmes`}` : "";
  const every = parseFloat(minutes), each = parseFloat(seconds);
  const timed = !whole || chosen.length > 1;
  const valid = (whole || (every >= 1 && every <= 1440)) && (!timed || (each >= 1 && each <= 3600));
  const missing = !chosen.length ? "Choose what to show" : !shows.length ? "Choose a programme" : !valid ? "Fill in the times" : scenes.length && !scene ? "Choose a scene" : !source ? "Waiting for Clara" : "";
  const create = async () => {
    if (busy || missing) return;
    setBusy(true);
    try {
      const visuals = chosen.map((id) => { const file = files.find((f) => f.id === id); return file ? { file, length: lengths.current[id] } : { overlay: id }; });
      await createVisuals({ workspace, name: name.trim() || auto, visuals, during: { sourceId: source, shows }, whole, minutes: every, seconds: each, overTalk, scene, made: made.current });
      onDone();
    } catch (e) { toast.error("Could not make this. Try again."); setBusy(false); }
  };

  const list = tab === "files" ? files : overlays;
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return (
    <div className="space-y-5" data-testid="show-visuals">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PageTabs size="sm" value={tab} onChange={setTab} tabs={[{ id: "files", label: "Pictures and videos", testId: "visuals-files" }, { id: "overlays", label: "My overlays", testId: "visuals-overlays" }]} />
          <SecondaryButton type="button" icon={uploading ? Loader2 : Upload} disabled={uploading} onClick={() => input.current.click()} data-testid="visuals-upload">{uploading ? "Uploading…" : "Upload"}</SecondaryButton>
          <input ref={input} type="file" multiple accept={ACCEPT} onChange={upload} className="hidden" data-testid="visuals-input" />
        </div>
        {list.length === 0 ? <p className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500">{tab === "files" ? "No pictures or videos yet. Upload one, for example a PNG of 1920 by 1080." : "No overlays yet."}</p> : (
          <div className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3" role="group" aria-label="What to show">
            {list.map((x) => {
              const at = chosen.indexOf(x.id);
              return (
                <button key={x.id} type="button" aria-pressed={at >= 0} onClick={() => toggle(x.id)} data-testid={`visual-${x.id}`}
                  className={`rounded-2xl border p-1.5 text-left ${at >= 0 ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
                  <span className="relative block aspect-video overflow-hidden rounded-xl bg-zinc-700">
                    {tab === "files" ? <FileView file={x} onLength={(s) => { lengths.current[x.id] = s; }} /> : <PancarteView pancarte={x} />}
                    {at >= 0 && <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{at + 1}</span>}
                  </span>
                  <span className="block truncate px-1 pb-0.5 pt-1.5 text-[13px] font-medium text-zinc-900">{x.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <ShowPicker during guide={guide} chosen={shows} onChange={setShows} />

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1" role="group" aria-label="How long">
          {[[true, "The whole programme"], [false, "Now and then"]].map(([v, label]) => (
            <button key={label} type="button" aria-pressed={whole === v} onClick={() => setWhole(v)} data-testid={v ? "visuals-whole" : "visuals-every"}
              className={`rounded-lg px-2 py-1.5 text-[13px] font-medium ${whole === v ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800"}`}>{label}</button>
          ))}
        </div>
        {timed && <div className="grid grid-cols-2 gap-3">
          {!whole && <Amount label="Every" value={minutes} onChange={setMinutes} unit="minutes" min={1} max={1440} testId="visuals-minutes" />}
          <Amount label={chosen.length > 1 ? "Each one stays" : "Stays"} value={seconds} onChange={setSeconds} unit="seconds" min={1} max={3600} testId="visuals-seconds" />
        </div>}
        <p className="text-xs text-zinc-500">{whole ? (chosen.length > 1 ? "They take turns until the programme is over." : "Comes on when the programme starts and leaves when it ends.") : "Counted on the clock, so 10 means :00, :10, :20 and so on. Only while the programme is on."}{timed && " A video plays to its end."}</p>
        <Toggle label="Also start while someone speaks" checked={overTalk} onChange={setOverTalk} testId="visuals-over-talk" />
        {!overTalk && <p className="text-xs text-zinc-500">Otherwise it waits until nobody speaks, and until 5 minutes after a cut by hand.</p>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="visuals-name" className="text-[13px]">Name</Label><Input id="visuals-name" data-testid="visuals-name" value={name} placeholder={auto || "For example Quiz pictures"} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} /></div>
        {scenes.length > 0 && <Pick label="In scene" value={scene || undefined} onChange={(v) => setPicked(v)} testId="visuals-scene" options={scenes.map((s) => [s.id, s.name])} />}
      </div>
      {!scenes.length && <p className="text-xs text-amber-700">There is no scene yet. Make one afterwards and add this flow to it, then it can come on screen.</p>}

      <div className="flex items-center justify-end gap-2">
        {missing && <span className="mr-auto text-xs text-zinc-500">{missing}</span>}
        <SecondaryButton type="button" onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton type="button" onClick={create} disabled={busy || uploading || !!missing} data-testid="visuals-create">{busy ? "Making…" : "Create"}</PrimaryButton>
      </div>
    </div>
  );
}
