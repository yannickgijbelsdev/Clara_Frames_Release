import { Pick } from "@/components/fields";
import NowPlayingView from "@/components/NowPlayingView";
import ShowPicker, { useGuide } from "@/components/ShowPicker";
import { placeFor, withShows } from "@/lib/nowNext";
import { PHOTO_SHAPES, onAirFor, previewShow, snowIn, useEngine } from "@/lib/nowPlaying";

// Once, or every preview would start again at each key press.
const songs = {};
const songFor = (p, onAir, snow) => {
  const key = p.style.content + JSON.stringify(onAir || "") + snow;
  return (songs[key] = songs[key] || { onAir: previewShow(p, onAir), snow });
};
const ONLY = "none";

/** Choose a template, which shows are on it, and in which scene it comes. `optional`: it can also do without a scene. */
export default function TemplateSetup({ workspace, presets, preset, onPreset, shows, onShows, scenes, scene, onScene, optional = false, each = false, photo, onPhoto }) {
  const programme = preset.style.content === "schedule";
  const { guide, values } = useGuide(workspace);
  const engine = useEngine();
  // Every template with the first show that was ticked.
  const styled = (p) => (each ? { ...p, style: { ...p.style, ofShow: shows[0] || "" } } : withShows(p, shows));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Template">
        {presets.map((p) => {
          const box = placeFor(p);
          return (
            <button key={p.id} type="button" aria-pressed={preset.id === p.id} title={p.hint} onClick={() => onPreset(p)} data-testid={`template-${p.id}`}
              className={`rounded-2xl border p-1.5 text-left ${preset.id === p.id ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
              <span className="relative block aspect-video overflow-hidden rounded-xl bg-zinc-700">
                <span className="absolute" style={{ left: `${box.x / 19.2}%`, top: `${box.y / 10.8}%`, width: `${box.w / 19.2}%`, height: `${box.h / 10.8}%` }}><NowPlayingView design={styled(p)} song={songFor(p, onAirFor(styled(p), values, engine), snowIn(values))} /></span>
              </span>
              <span className="block px-1 pb-0.5 pt-1.5 text-[13px] font-medium text-zinc-900">{p.name}</span>
            </button>
          );
        })}
      </div>
      {each && <Pick label="Photo" value={photo} onChange={onPhoto} testId="template-photo" options={PHOTO_SHAPES} />}
      {each && <ShowPicker each guide={guide} chosen={shows} onChange={onShows} />}
      {programme && <ShowPicker choose={preset.style.gSpan === "mixed"} guide={guide} chosen={shows} onChange={onShows} />}
      {scenes.length ? <Pick label={optional ? "Button to show it in scene" : "In scene"} value={scene || (optional ? ONLY : undefined)} onChange={(v) => onScene(v === ONLY ? "" : v)} testId="template-scene" options={[...scenes.map((s) => [s.id, s.name]), ...(optional ? [[ONLY, "No button, only make the overlay"]] : [])]} />
        : optional ? null
        : <p className="text-xs text-amber-700">There is no scene yet. Make one afterwards and add this flow to it, then it can come on screen.</p>}
      <p className="text-xs text-zinc-500">You can change everything afterwards: photos, texts, colours, places and when it comes by itself.</p>
    </div>
  );
}
