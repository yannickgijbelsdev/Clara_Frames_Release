import { ArrowDown, ArrowUp, Film } from "lucide-react";
import { TOOLS, elementLabel } from "@/lib/elementDefs";
import { behindSpot, overAt, spotOf } from "@/lib/layers";

const ICONS = Object.fromEntries(TOOLS.map((t) => [t.type, t.icon]));
const step = "flex h-8 w-8 items-center justify-center rounded-full text-brand-600 hover:bg-white disabled:opacity-30";

/** Whether a flow lies in front of the elements of a scene or between them. `over` is the choice, see lib/layers.js. */
export default function LayerPick({ scene, over, onChange }) {
  const elements = scene.elements || [], front = !Array.isArray(over), spot = spotOf(elements, over);
  if (!elements.length) return <p className="text-xs text-zinc-500">There are no elements in this scene yet.</p>;
  const row = (el) => {
    const Icon = ICONS[el.type] || Film;
    return (
      <li key={el.id} className={`flex h-9 items-center gap-2 px-3 text-[13px] ${el.hidden ? "text-zinc-400" : "text-zinc-700"}`}>
        <Icon className="h-4 w-4 shrink-0 text-zinc-400" /><span className="truncate">{elementLabel(el)}</span>
      </li>
    );
  };
  return (
    <div className="space-y-2" data-testid={`layer-pick-${scene.id}`}>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1" role="group" aria-label={`Layer in ${scene.name}`}>
        {[[true, "In front"], [false, "Behind elements"]].map(([v, label]) => (
          <button key={label} type="button" aria-pressed={front === v} data-testid={v ? "layer-front" : "layer-behind"} onClick={() => front !== v && onChange(v ? null : overAt(elements, behindSpot(scene)))}
            className={`rounded-lg px-2 py-1.5 text-[13px] font-medium ${front === v ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800"}`}>{label}</button>
        ))}
      </div>
      {!front && (
        <>
          <ul className="overflow-hidden rounded-xl border border-zinc-200" data-testid="layer-list">
            {elements.slice(spot).reverse().map(row)}
            <li className="flex h-10 items-center gap-2 bg-brand-50 px-3 text-[13px] font-medium text-brand-600" data-testid="layer-flow">
              <Film className="h-4 w-4 shrink-0" /><span className="mr-auto truncate">This flow</span>
              <button type="button" aria-label="One layer up" disabled={spot >= elements.length} onClick={() => onChange(overAt(elements, spot + 1))} className={step} data-testid="layer-up"><ArrowUp className="h-4 w-4" /></button>
              <button type="button" aria-label="One layer down" disabled={spot <= 0} onClick={() => onChange(overAt(elements, spot - 1))} className={step} data-testid="layer-down"><ArrowDown className="h-4 w-4" /></button>
            </li>
            {elements.slice(0, spot).reverse().map(row)}
          </ul>
          <p className="text-xs text-zinc-500">What stands above the flow stays visible while it plays.</p>
        </>
      )}
    </div>
  );
}
