import { useEffect, useState } from "react";
import { X } from "lucide-react";
import api from "@/lib/api";
import { Pick } from "@/components/fields";
import { Checkbox } from "@/components/ui/checkbox";
import { ensureShowSource, useEngine } from "@/lib/nowPlaying";
import { awayFrom, chosenName, isOn, isTimeOn, keysOf, showsIn, toggleShow, toggleTime } from "@/lib/showChoice";

/** The shows of the coming days from Clara, or null while they are loading, the values that they came with and the id of their source. */
export function useGuide(workspace, on = true) {
  const [guide, setGuide] = useState(null);
  const [values, setValues] = useState(null);
  const [source, setSource] = useState(null);
  useEffect(() => {
    if (!workspace || !on) return undefined;
    let alive = true, later;
    // Again when Clara did not answer yet.
    const pull = async (tries) => {
      let text = "";
      try {
        const { id } = await ensureShowSource(workspace);
        if (alive) setSource(id);
        const { data } = await api.get(`/sources/values?workspace_id=${workspace}`);
        text = data[`${id}:programme`] || "";
        if (alive) setValues(data);
      } catch (e) { /* tried again below */ }
      if (!alive) return;
      const found = text.includes('"show"');
      if (found || !tries) setGuide(text);
      if (!found) later = setTimeout(() => pull(Math.max(0, tries - 1)), tries ? 3000 : 20000);
    };
    pull(2);
    return () => { alive = false; clearTimeout(later); };
  }, [workspace, on]);
  return { guide, values, source };
}

/** Which one show a design is about: `ofShow`. Empty is what is on now, when `now` allows that. */
export function OneShow({ guide, value, onChange, now = true }) {
  const engine = useEngine();
  if (!engine) return null;
  const shows = showsIn(engine, guide);
  const options = shows.flatMap((s, i) => (s.split
    ? [...(shows[i - 1]?.name === s.name ? [] : [[s.name, `${s.name}, the next one that is on`]]), ...s.times.map((t) => [t.key, `${s.name}, ${s.who ? `${s.who}, ` : ""}${t.label}`])]
    : [[s.name, s.who ? `${s.name}, ${s.who}` : s.name], ...(s.times.length > 1 ? s.times.map((t) => [t.key, `${s.name}, only ${t.label}`]) : [])]));
  if (value && !options.some(([k]) => k === value)) options.unshift([value, `${chosenName(value)} (not in the coming days)`]);
  return <Pick label="Which show" value={value || "@"} onChange={(v) => onChange(v === "@" ? "" : v)} testId="np-ofShow" options={[...(now ? [["@", "Whoever is on now"]] : []), ...options]} />;
}

/** All shows, or only the ones that somebody ticks. `chosen` is `gShows` of the design. With `each` every ticked show gets an overlay of its own; with `during` something is on screen ("only") or away ("hide") while they are on. */
export default function ShowPicker({ guide, chosen, onChange, choose = false, each = false, during = false }) {
  const engine = useEngine();
  const [open, setOpen] = useState(choose || chosen.length > 0);
  const [first] = useState(during ? chosen : []); // what was chosen before comes first, or it is out of sight
  const choosing = each || during || open || chosen.length > 0;
  if (!engine) return null;
  const all = showsIn(engine, guide), shows = [...all.filter((s) => isOn(first, s)), ...all.filter((s) => !isOn(first, s))], away = awayFrom(chosen, shows);
  return (
    <div className="space-y-2" data-testid="show-picker">
      {each || during ? <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-zinc-700">{during ? "During which programmes?" : "For which shows?"}</span>
        {each && shows.length > 0 && <button type="button" data-testid="shows-every" className="text-xs font-medium text-brand-600" onClick={() => onChange(chosen.length ? [] : shows.flatMap(keysOf))}>{chosen.length ? "Untick all" : "Tick all"}</button>}
      </div> : <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1" role="group" aria-label="Which shows are on it">
        {[[false, "All shows"], [true, "Only the shows I choose"]].map(([v, label]) => (
          <button key={label} type="button" aria-pressed={choosing === v} data-testid={v ? "shows-choose" : "shows-all"} onClick={() => { setOpen(v); if (!v && chosen.length) onChange([]); }}
            className={`rounded-lg px-2 py-1.5 text-[13px] font-medium ${choosing === v ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800"}`}>{label}</button>
        ))}
      </div>}
      {choosing && <>
        <div className="max-h-72 divide-y divide-zinc-100 overflow-y-auto rounded-xl border border-zinc-200">
          {guide === null && <p className="p-3 text-xs text-zinc-500">Loading the shows from Clara…</p>}
          {guide !== null && !shows.length && <p className="p-3 text-xs text-amber-700">Clara gives no shows at the moment. This list tries again by itself.</p>}
          {shows.map((show) => {
            const on = isOn(chosen, show, each);
            return (
              <div key={show.id} className={`px-3 py-2 ${on ? "bg-brand-50/60" : ""}`}>
                <label className="flex cursor-pointer items-center gap-2.5">
                  <Checkbox checked={on} onCheckedChange={() => onChange(toggleShow(chosen, show, each))} data-testid={`show-${show.split ? show.id : show.name}`} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-zinc-900">{show.name}</span>{show.who && <span className="block truncate text-xs text-zinc-500">{show.who}</span>}</span>
                  {show.times.length === 1 && <span className="shrink-0 text-xs tabular-nums text-zinc-400">{show.times[0].label}</span>}
                </label>
                {show.times.length > 1 && <div className="mt-1.5 flex flex-wrap gap-1 pl-6">
                  {show.times.map((t) => { const at = isTimeOn(chosen, show, t, each); return (
                    <button key={t.key} type="button" aria-pressed={at} data-testid={`time-${t.key}`} onClick={() => onChange(toggleTime(chosen, show, t, each))}
                      className={`rounded-full border px-2 py-0.5 text-xs tabular-nums ${at ? "border-brand-500 bg-brand-600 text-white" : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50"}`}>{t.label}</button>
                  ); })}
                </div>}
              </div>
            );
          })}
        </div>
        {guide !== null && away.length > 0 && <div className="flex flex-wrap items-center gap-1 text-xs text-zinc-500">Not in the coming days:
          {away.map((k) => <button key={k} type="button" title="Remove" onClick={() => onChange(chosen.filter((x) => x !== k))} className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-2 py-0.5 hover:bg-zinc-50">{chosenName(k)}<X className="h-3 w-3" /></button>)}
        </div>}
        <p className="text-xs text-zinc-500">{during ? (chosen.length ? during === "hide" ? "Comes back by itself when the programme is over." : "Follows the schedule of Clara, every time the programme is on." : "Tick at least one programme. With several times you can also choose only some of them.") : each ? (chosen.length ? `${chosen.length === 1 ? "One overlay" : `${chosen.length} overlays, one for each`}. The days, times and photos keep following the schedule.` : "Tick at least one show. Every show gets its own overlay.") : chosen.length ? "The days, times and photos keep following the schedule." : "Nothing is ticked yet, so all shows are on it."}</p>
      </>}
    </div>
  );
}
