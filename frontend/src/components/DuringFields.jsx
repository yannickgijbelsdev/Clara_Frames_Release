import { useState } from "react";
import { Pick } from "@/components/fields";
import ShowPicker, { useGuide } from "@/components/ShowPicker";

const NONE = "none";

/** Only, or just not, on screen during chosen programmes of Clara: { sourceId, shows, hide }. `onChange` gets null when they no longer matter. */
export default function DuringFields({ workspace, value, onChange, start = NONE }) {
  const [mode, setMode] = useState(value ? (value.hide ? "hide" : "only") : start);
  const { guide, source } = useGuide(workspace, mode !== NONE);
  // Until a programme is ticked nothing changes on screen.
  const choose = (next) => {
    setMode(next);
    if (value) onChange(next === NONE ? null : { ...value, hide: next === "hide" });
  };
  return (
    <>
      <Pick label="Programmes from Clara" value={mode} onChange={choose} testId="during-mode" options={[[NONE, "Every programme"], ["only", "Only during the ones I choose"], ["hide", "Not during the ones I choose"]]} />
      {mode !== NONE && <ShowPicker key={mode} during={mode} guide={guide} chosen={value?.shows || []} onChange={(shows) => source && onChange({ sourceId: source, shows, hide: mode === "hide" })} />}
    </>
  );
}
