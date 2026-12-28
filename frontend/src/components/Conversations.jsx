import { useEffect, useState } from "react";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { ListCard, ListRow, Pill, RowButton, Section } from "@/components/shell/Overview";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { duration, run } from "@/lib/broadcast";
import { FolderOpen, Trash2 } from "lucide-react";

const STATE = {
  waiting: ["neutral", "Waits for subtitles"], writing: ["amber", "Making subtitles"],
  ready: ["green", "Subtitles ready"], failed: ["red", "No subtitles"],
};
const KEEP = [[7, "One week"], [14, "Two weeks"], [30, "A month"], [90, "Three months"], [0, "Until I delete them"]];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const when = (s) => new Date(s * 1000).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Recording({ since }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <Pill tone="red" dot live>Recording {duration(since)}</Pill>;
}

function Choices({ title, hint, items, chosen, onChange, testId }) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-medium text-zinc-500">{title}</div>
      <div className="clara-well divide-y divide-black/[0.05]">
        {items.map((i) => (
          <label key={i.id} className="flex items-center gap-3 py-2 pl-3.5 pr-3">
            <span className="min-w-0 flex-1 truncate text-sm text-zinc-900">{i.name}</span>
            <Switch checked={chosen.includes(i.id)} aria-label={`${title}: ${i.name}`} data-testid={`${testId}-${i.id}`}
              onCheckedChange={(on) => onChange(on ? [...chosen, i.id] : chosen.filter((c) => c !== i.id))} />
          </label>
        ))}
      </div>
      {hint && <p className="mt-2 text-[12px] text-zinc-500">{hint}</p>}
    </div>
  );
}

export function ConversationsDialog({ state, send, onClose }) {
  const [clips, setClips] = useState(state.clips);
  const [mics, setMics] = useState(state.talk.mics);
  const change = (changes) => setClips((c) => ({ ...c, ...changes }));
  const inputs = state.inputs;
  const vmix = (state.vmix?.inputs || []).filter((i) => i.sound).map((i) => ({ ...i, name: `${i.name} (vMix)` }));
  // A microphone of the Studio itself is also what you want to hear in the recording.
  const changeMics = (next) => {
    const added = next.filter((id) => !mics.includes(id) && inputs.some((i) => i.id === id) && !clips.sounds.includes(id));
    const removed = mics.filter((id) => !next.includes(id));
    setMics(next);
    change({ sounds: [...clips.sounds.filter((id) => !removed.includes(id)), ...added] });
  };
  const save = (e) => {
    e.preventDefault();
    const { cameras, sounds, people, window, quiet, keep_days } = clips;
    run((async () => {
      await send("set_talk", { mics });
      await send("set_clips", { cameras, sounds, people, window, quiet, keep_days });
      onClose();
    })());
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record conversations</DialogTitle>
          <DialogDescription>Every camera gets its own file without overlays, on this computer only. The Studio writes the subtitles itself, for free.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-5">
          <Choices title="Start when these microphones hear a voice" items={[...inputs, ...vmix]} chosen={mics} onChange={changeMics} testId="clips-mic"
            hint="Leave out inputs with music. This is the same list as for the overlays that wait for speech. A muted microphone does not count." />
          <Choices title="Record these cameras" items={inputs.filter((i) => i.kind !== "audio")} chosen={clips.cameras} onChange={(cameras) => change({ cameras })} testId="clips-camera"
            hint="Do you mix in vMix? Switch on NDI for “Cameras” in vMix under Settings, Outputs. Then add those cameras here as NDI inputs." />
          <Choices title="Record this sound" items={inputs} chosen={clips.sounds} onChange={(sounds) => change({ sounds })} testId="clips-sound"
            hint="Only choose the microphones, so there is no music under the conversation." />
          <div className="space-y-1.5"><Label>Record when</Label>
            <Select value={String(clips.people)} onValueChange={(v) => change({ people: Number(v) })}>
              <SelectTrigger data-testid="clips-people"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Somebody speaks, also alone</SelectItem>
                <SelectItem value="2">Two people speak with each other</SelectItem>
              </SelectContent>
            </Select></div>
          {clips.people === 2 && (
            <div>
              <div className="flex justify-between text-sm"><Label>Both speak within</Label><span className="tabular-nums text-zinc-500">{clips.window} seconds</span></div>
              <Slider className="mt-3" min={5} max={120} step={5} value={[clips.window]} aria-label="Seconds in which both speak" onValueChange={([v]) => change({ window: v })} />
            </div>
          )}
          <div>
            <div className="flex justify-between text-sm"><Label>Stop after this much silence</Label><span className="tabular-nums text-zinc-500">{clips.quiet} seconds</span></div>
            <Slider className="mt-3" min={5} max={120} step={5} value={[clips.quiet]} aria-label="Seconds of silence" onValueChange={([v]) => change({ quiet: v })} />
          </div>
          <div className="space-y-1.5"><Label>Keep recordings</Label>
            <Select value={String(clips.keep_days)} onValueChange={(v) => change({ keep_days: Number(v) })}>
              <SelectTrigger data-testid="clips-keep"><SelectValue /></SelectTrigger>
              <SelectContent>{KEEP.map(([days, label]) => <SelectItem key={days} value={String(days)}>{label}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-[12px] text-zinc-500">One hour takes about 3.6 GB per camera. Older recordings are deleted from this computer.</p></div>
          <div className="flex justify-end"><PrimaryButton type="submit" data-testid="clips-save">Save</PrimaryButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TextDialog({ item, send, onClose }) {
  const [lines, setLines] = useState(null);
  useEffect(() => {
    send("conversation_text", { id: item.id }).then(setLines, (e) => setLines([{ start: 0, text: e.message, speaker: "" }]));
  }, [item.id, send]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{when(item.started)}</DialogTitle><DialogDescription>What was said, as the subtitles show it.</DialogDescription></DialogHeader>
        {lines?.length === 0 && <p className="text-[13px] text-zinc-500">No words were recognised.</p>}
        <div className="space-y-2">
          {lines?.map((l, i) => (
            <div key={i} className="flex gap-3 text-sm">
              <span className="w-10 shrink-0 tabular-nums text-zinc-400">{clock(l.start)}</span>
              <div>
                {l.speaker && l.speaker !== lines[i - 1]?.speaker && <div className="text-[12px] font-medium text-zinc-500">{l.speaker}</div>}
                <div className="text-zinc-900">{l.text}</div>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ item, send, onClose }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Delete this recording?</DialogTitle>
          <DialogDescription>The videos and subtitles of {when(item.started)} are removed from this computer.</DialogDescription></DialogHeader>
        <div className="flex justify-end gap-2">
          <SecondaryButton onClick={onClose}>Keep</SecondaryButton>
          <PrimaryButton className="!bg-rose-600 hover:!bg-rose-700" data-testid="clips-confirm-delete"
            onClick={() => { run(send("delete_conversation", { id: item.id })); onClose(); }}>Delete</PrimaryButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Conversations that the Studio records by itself. */
export default function Conversations({ state, send, onEdit }) {
  const [open, setOpen] = useState(null); // {type, item}
  const { clips } = state;
  const status = clips.error || clips.speech_error
    || (clips.slow ? "This computer is too slow for all these cameras. Choose fewer cameras or a lower broadcast format." : "")
    || (!clips.on ? "Off. Switch it on to record by itself as soon as somebody speaks."
      : clips.since ? "Somebody is speaking. The recording stops by itself."
        : !clips.cameras.length || !clips.sounds.length || clips.mics < clips.people ? "Choose your microphones, cameras and sound first."
          : "Ready. It records as soon as somebody speaks.");
  const download = clips.download === null ? "" : ` Downloading the speech recognition: ${Math.round(clips.download * 100)}%.`;
  return (
    <Section title="Conversations" count={clips.saved.length} hint="Recorded by itself, with subtitles. Everything stays on this computer.">
      <div className="clara-card flex flex-wrap items-center gap-3 px-5 py-3" data-testid="studio-clips">
        <div className="mr-auto min-w-0">
          <div className="text-[13px] font-semibold text-zinc-900">Record conversations automatically</div>
          <div className="text-[12px] text-zinc-500">{status}{download}</div>
        </div>
        {clips.since && <Recording since={clips.since} />}
        <SecondaryButton onClick={onEdit} data-testid="studio-clips-edit">Set up</SecondaryButton>
        <Switch checked={clips.on} aria-label="Record conversations automatically" data-testid="studio-clips-on" onCheckedChange={(on) => run(send("set_clips", { on }))} />
      </div>
      {clips.saved.length > 0 && (
        <div className="mt-3"><ListCard>
          {clips.saved.map((item) => {
            const [tone, label] = STATE[item.state] || STATE.waiting;
            return (
              <ListRow key={item.id} title={when(item.started)} testId={`conversation-${item.id}`}
                meta={[clock(item.seconds), `${item.cameras} ${item.cameras === 1 ? "camera" : "cameras"}`, item.error].filter(Boolean).join(" · ")}>
                <Pill tone={tone} dot>{label}</Pill>
                {item.state === "ready" && <RowButton onClick={() => setOpen({ type: "text", item })}>Text</RowButton>}
                <RowButton icon={FolderOpen} aria-label="Open the folder" title="Open the folder" onClick={() => run(send("open_conversation", { id: item.id }))} />
                <RowButton icon={Trash2} danger aria-label="Delete recording" onClick={() => setOpen({ type: "delete", item })} />
              </ListRow>
            );
          })}
        </ListCard></div>
      )}
      {open?.type === "text" && <TextDialog item={open.item} send={send} onClose={() => setOpen(null)} />}
      {open?.type === "delete" && <DeleteDialog item={open.item} send={send} onClose={() => setOpen(null)} />}
    </Section>
  );
}
