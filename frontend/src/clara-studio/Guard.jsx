import { useState } from "react";
import { Settings2 } from "lucide-react";
import { act, useStudio } from "./connection";
import { Btn, Choice, Picker, Switch } from "./parts";
import { InputDialog } from "./Routing";
import Quality from "./Quality";

/** Clara Studio listens to another programme and takes over when that is silent. */
export default function Guard() {
  const { watchdog: dog, routing, guard } = useStudio();
  const [dialog, setDialog] = useState(null); // {input}
  const off = !dog.on.empty; // the watchdog does not help with an empty playlist
  const source = routing.inputs.find((i) => i.id === dog.source);
  const set = (change) => act("set_watchdog", change);
  const choose = (id) => (id === "new" ? setDialog({}) : set(id ? { source: id } : { source: "", only: false }));
  const text = !source ? "Clara Studio listens to a stream or a sound card, and takes over when it is silent" : !source.on ? "This source is off" : !guard ? "Another location is guarding" : guard.over ? "Clara Studio took over" : source.error && source.state !== "running" ? source.error
    : guard.heard ? "It can be heard" : `Silent for ${guard.quiet} seconds`;
  const row = (label, about, control) => <div className="out dogs"><div className="grow"><b>{label}</b><div className="dim">{about}</div></div>{control}</div>;
  return (
    <section className="outb guard" aria-label="Watchguard" data-testid="guard">
      <div className="out dogs"><div className="grow"><b>Watchguard{source ? `, ${source.name}` : ""}</b><div className={source && (guard?.over || !guard?.heard) ? "" : "dim"}>{text}</div></div>
        {guard?.over && <Btn primary onClick={() => act("give_back")}>Back to {source?.name}</Btn>}
        <Picker label="Source to listen to" value={source ? dog.source : ""} options={[["", "Off"], ...routing.inputs.map((i) => [i.id, i.name]), ["new", "Add a stream or sound card"]]} onChange={choose} />
        {source && <Btn round aria-label={`Settings of ${source.name}`} onClick={() => setDialog({ input: source })}><Settings2 size={18} /></Btn>}</div>
      {source && <>
        <Quality name={source.name} quality={source.quality} />
        {row("Watchguard only players", dog.only ? `The players only play when ${source.name} is silent` : "Now the players can also be used by hand", <Switch label="Watchguard only players" on={dog.only} onChange={(only) => set({ only })} />)}
        {row("Takes over after", `${source.name} has to be silent for so long`, <Picker label="Seconds of silence" value={dog.silence} options={[...new Set([3, 5, 8, 10, 15, 30, dog.silence])].sort((a, b) => a - b).map((s) => [s, `${s} seconds`])} onChange={(silence) => set({ silence: Number(silence) })} />)}
        {row("Then it plays", dog.first === "playlist" || (off && !dog.on.silence) ? `The playlist, from where it should be then. ${off ? "Nothing when it is empty, the watchdog is off for that" : "The music of the watchdog when it is empty"}` : "What the watchdog plays", <Choice value={off && !dog.on.silence ? "playlist" : dog.first} disabled={off && !dog.on.silence} options={[["playlist", "Playlist"], ["watchdog", "Watchdog"]]} onChange={(first) => set({ first })} />)}
        {row("Gives way by itself", dog.back ? `As soon as ${source.name} is heard again for 10 seconds` : "Only when somebody presses Back", <Switch label="Gives way by itself" on={dog.back} onChange={(back) => set({ back })} />)}
        {row("Goes to the outputs", dog.through ? `${source.name} is heard on every output that has the playlist, while the players do not play` : "Clara Studio only listens", <Switch label="Goes to the outputs" on={dog.through} onChange={(through) => set({ through })} />)}</>}
      {dialog && <InputDialog input={dialog.input} stream onClose={() => setDialog(null)} onDone={(id) => !dialog.input && set({ source: id })} />}
    </section>
  );
}
