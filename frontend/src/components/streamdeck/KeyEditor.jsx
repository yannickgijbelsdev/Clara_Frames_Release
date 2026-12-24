import { useEffect, useState } from "react";
import { SecondaryButton } from "@/components/PrimaryButton";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { choicesFor, KINDS, newKey } from "@/lib/streamdeck";

function Choice({ label, value, options, placeholder, onChange, testId }) {
  return (
    <div>
      <div className="mb-1.5 text-[13px] font-medium text-zinc-700">{label}</div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} data-testid={testId}><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>{options.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function OwnText({ value, onSave }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => { if (text.trim() !== value) onSave(text.trim()); };
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-zinc-700">Your own text</span>
      <Input value={text} maxLength={40} placeholder="The name" onChange={(e) => setText(e.target.value)} onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()} data-testid="deck-key-title" />
    </label>
  );
}

const EMPTY = {
  flows: "You have no flows yet.",
  studio: "Start Clara Frames Studio on the computer with your Stream Deck. Then you can choose here.",
  nothing: "There is nothing like this in the Studio yet. Add it on the Studio page first.",
};

/** What one key does. Every choice is saved at once. */
export default function KeyEditor({ place, value, device, flows, onChange }) {
  const dial = place.startsWith("dial:");
  const kind = value && KINDS[value.kind];
  const list = kind?.from ? choicesFor(value.kind, device, flows) : [];
  const flow = value?.kind === "flow" && list.find((f) => f.id === value.id);
  const set = (more) => onChange({ ...value, ...more });
  return (
    <div className="space-y-4" data-testid="deck-editor">
      <div>
        <div className="mb-1.5 text-[13px] font-medium text-zinc-700">{dial ? "This dial" : "This key"}</div>
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(KINDS).filter(([id]) => !dial || id === "sound").map(([id, { name, icon: Icon }]) => (
            <button key={id} type="button" aria-pressed={value?.kind === id} data-testid={`deck-kind-${id}`}
              onClick={() => value?.kind !== id && onChange(newKey(id, device, flows))}
              className={`flex h-10 min-w-0 items-center gap-2 rounded-xl border px-3 text-[13px] font-medium transition-colors ${value?.kind === id ? "border-[#7380b6] bg-[#7380b6]/10 text-zinc-900" : "border-black/[0.08] text-zinc-600 hover:bg-zinc-50"}`}>
              <Icon className="h-4 w-4 shrink-0" /><span className="truncate">{name}</span>
            </button>
          ))}
        </div>
      </div>

      {kind?.from && (list.length > 0 ? (
        <Choice label={kind.label} value={list.some((i) => i.id === value.id) ? value.id : ""} placeholder={value.id ? "Not there now" : "Choose"} testId="deck-key-id"
          options={list.map((i) => [i.id, i.project ? `${i.name} (${i.project})` : i.name])} onChange={(id) => set({ id, pos: 0 })} />
      ) : (
        <p className="text-[13px] leading-relaxed text-zinc-500">{kind.from === "flows" ? EMPTY.flows : device.studio_on ? EMPTY.nothing : EMPTY.studio}</p>
      ))}

      {kind && <Choice label={dial ? "When pushed" : "When pressed"} value={value.do} options={Object.entries(kind.does)} onChange={(what) => set({ do: what })} testId="deck-key-do" />}
      {flow && value.do === "go" && flow.items.length > 0 && (
        <Choice label="Which overlay" value={value.pos < flow.items.length ? String(value.pos) : ""} placeholder="Choose"
          options={flow.items.map((name, i) => [String(i), `${i + 1}. ${name}`])} onChange={(pos) => set({ pos: Number(pos) })} testId="deck-key-pos" />
      )}
      {kind?.hint?.[value.do] && <p className="text-[13px] leading-relaxed text-zinc-500">{kind.hint[value.do]}</p>}
      {dial && value && <p className="text-[13px] leading-relaxed text-zinc-500">Turning the dial changes the volume.</p>}

      {value && (
        <>
          <OwnText value={value.title} onSave={(title) => set({ title })} />
          <SecondaryButton onClick={() => onChange(null)} data-testid="deck-key-clear">Make empty</SecondaryButton>
        </>
      )}
    </div>
  );
}
