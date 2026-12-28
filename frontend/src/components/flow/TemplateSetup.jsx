import { Pick } from "@/components/fields";
import NowPlayingView from "@/components/NowPlayingView";
import { placeFor } from "@/lib/nowNext";
import { previewShow } from "@/lib/nowPlaying";

// Once, or every preview would start again at each key press.
const songs = {};
const songFor = (p) => (songs[p.style.content] = songs[p.style.content] || { onAir: previewShow(p) });

/** Choose a template, and in which scene it comes. */
export default function TemplateSetup({ presets, preset, onPreset, scenes, scene, onScene }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Template">
        {presets.map((p) => {
          const box = placeFor(p);
          return (
            <button key={p.id} type="button" aria-pressed={preset.id === p.id} title={p.hint} onClick={() => onPreset(p)} data-testid={`template-${p.id}`}
              className={`rounded-2xl border p-1.5 text-left ${preset.id === p.id ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
              <span className="relative block aspect-video overflow-hidden rounded-xl bg-zinc-700">
                <span className="absolute" style={{ left: `${box.x / 19.2}%`, top: `${box.y / 10.8}%`, width: `${box.w / 19.2}%`, height: `${box.h / 10.8}%` }}><NowPlayingView design={p} song={songFor(p)} /></span>
              </span>
              <span className="block px-1 pb-0.5 pt-1.5 text-[13px] font-medium text-zinc-900">{p.name}</span>
            </button>
          );
        })}
      </div>
      {scenes.length ? <Pick label="In scene" value={scene || undefined} onChange={onScene} testId="template-scene" options={scenes.map((s) => [s.id, s.name])} />
        : <p className="text-xs text-amber-700">There is no scene yet. Make one afterwards and add this flow to it, then it can come on screen.</p>}
      <p className="text-xs text-zinc-500">You can change everything afterwards: photos, texts, colours, places and when it comes by itself.</p>
    </div>
  );
}
