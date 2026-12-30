import { useEffect, useMemo, useRef, useState } from "react";
import api, { BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import OutputVolume from "@/components/OutputVolume";
import SoundProcessor, { ProcessingButton } from "@/components/SoundProcessor";
import VUMeter from "@/components/VUMeter";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { EmptyState, ListCard, ListRow, Pill, RowButton, RowIcon, Section } from "@/components/shell/Overview";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import ClaraTarget from "@/components/ClaraTarget";
import Conversations, { ConversationsDialog } from "@/components/Conversations";
import CloudStreams from "@/components/CloudStreams";
import LiveCamera from "@/components/LiveCamera";
import OperatorPanels from "@/components/OperatorPanels";
import { useAuth } from "@/context/AuthContext";
import { useWorkspace } from "@/context/WorkspaceContext";
import { isNewer, useLevel, useProcessing, useLivePicture, useStudio } from "@/lib/studio";
import { duration, OUTPUT_STATE, run, SERVERS } from "@/lib/broadcast";
import { toast } from "sonner";
import { Pencil, RotateCcw, Trash2, Volume2, VolumeX } from "lucide-react";

const KINDS = { camera: "Camera", audio: "Sound", ndi: "NDI", sdi: "SDI", url: "Stream", test: "Test picture", clara: "Clara Studio" };
const OUTPUTS = { rtmp: "RTMP stream", srt: "SRT stream", clara: "Clara", record: "Recording", ndi: "NDI", sdi: "SDI" };
const GROUPS = [[["camera"], "Cameras and capture cards"], [["sdi"], "SDI"], [["ndi"], "NDI"], [["audio"], "Microphones and sound cards"], [["clara"], "Clara Studio"],
  [["url", "test"], "Streams and test pictures in that Studio"]];
const INPUT_STATE = {
  starting: ["neutral", "Starting"], running: ["green", "Ready"], no_signal: ["amber", "No signal"],
  retrying: ["red", "Not connected"], stopped: ["neutral", "Off"],
};
function Picture({ name, className = "", children }) {
  const [ref, has] = useLivePicture(name);
  return (
    <div className={`relative aspect-video overflow-hidden bg-zinc-950 ${className}`}>
      <img ref={ref} alt="" className={`absolute inset-0 h-full w-full object-contain ${has ? "" : "invisible"}`} />
      {children}
    </div>
  );
}

function Meter({ name, className }) {
  const [left, right] = useLevel(name);
  return <div className={className}><VUMeter left={left} right={right} /></div>;
}

function Monitor({ title, name, live = false, tag, children }) {
  return (
    <div className={`clara-card overflow-hidden p-2 ${live ? "ring-2 ring-rose-500" : "ring-2 ring-emerald-500/70"}`}>
      <div className="flex items-center gap-2 px-2 pb-2 pt-1">
        <span className={`h-2 w-2 rounded-full ${live ? "bg-rose-500" : "bg-emerald-500"}`} />
        <span className="text-[13px] font-semibold text-zinc-900">{title}</span>
        <span className="ml-auto truncate text-[12px] text-zinc-500">{tag}</span>
      </div>
      <Picture name={name} className="rounded-[16px]">
        {live && <Meter name="program" className="absolute bottom-3 right-3 top-3 w-3.5" />}
        {!name && <span className="absolute inset-0 flex items-center justify-center text-[13px] text-zinc-400">Choose an input below</span>}
      </Picture>
      {children}
    </div>
  );
}

function InputTile({ input, live, preview, send, onEdit, number, meter = false }) {
  const [tone, label] = INPUT_STATE[input.state] || INPUT_STATE.stopped;
  const ring = live ? "ring-2 ring-rose-500" : preview ? "ring-2 ring-emerald-500" : "";
  return (
    <div className={`clara-card overflow-hidden ${ring}`} data-testid={`studio-input-${input.id}`}>
      <button type="button" className="block w-full" title="Put in preview" aria-label={`Put ${input.name} in preview`}
        onClick={() => run(send("set_preview", { id: input.id }))}>
        <Picture name={input.id}>
          {input.state !== "running" && (
            <span className="absolute inset-0 flex items-center justify-center bg-zinc-950/60 px-4 text-center text-[12px] text-zinc-200">
              {input.error || label}
            </span>
          )}
          {live && <span className="absolute left-2 top-2 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">LIVE</span>}
          {number && <kbd className="absolute right-2 top-2 rounded-md bg-zinc-950/70 px-1.5 py-0.5 font-sans text-[11px] text-white">{number}</kbd>}
          {meter && <Meter name={input.id} className="absolute bottom-2 right-2 h-1/2 w-2.5" />}
        </Picture>
      </button>
      <div className="flex items-center gap-1 py-2 pl-3.5 pr-2">
        <div className="mr-auto min-w-0">
          <div className="truncate text-[13px] font-medium text-zinc-900">{input.name}</div>
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-500"><RowIcon tone={tone} /><span className="truncate">{KINDS[input.kind]}{input.computer && ` · ${input.computer}`}</span></div>
        </div>
        <RowButton onClick={() => run(send("take", { id: input.id }))} disabled={live}>Go live</RowButton>
        <RowButton icon={Pencil} aria-label={`Edit ${input.name}`} onClick={onEdit} />
      </div>
    </div>
  );
}

function SoundRow({ input, send }) {
  const [volume, setVolume] = useState(input.volume);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { if (!dragging) setVolume(input.volume); }, [input.volume, dragging]);
  const update = (changes) => run(send("update_input", { id: input.id, ...changes }));
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Meter name={input.id} className="h-9 w-3 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-medium text-zinc-900">{input.name}</span>
          <span className="ml-auto text-[11px] tabular-nums text-zinc-400">{Math.round(volume * 100)}%</span>
        </div>
        <Slider className="mt-2" min={0} max={1.5} step={0.01} value={[volume]} aria-label={`Volume of ${input.name}`}
          onValueChange={([v]) => { setDragging(true); setVolume(v); }}
          onValueCommit={([v]) => update({ volume: v }).then(() => setDragging(false))} />
      </div>
      <Select value={input.follow ? "follow" : "always"} onValueChange={(v) => update({ follow: v === "follow" })}>
        <SelectTrigger className="h-8 w-[118px] shrink-0 text-[12px]" aria-label={`When ${input.name} is heard`}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="follow">When live</SelectItem>
          <SelectItem value="always">Always on</SelectItem>
        </SelectContent>
      </Select>
      <RowButton icon={input.muted ? VolumeX : Volume2} danger={input.muted} aria-label={input.muted ? `Unmute ${input.name}` : `Mute ${input.name}`}
        aria-pressed={input.muted} className={input.muted ? "bg-rose-50 !text-rose-600" : ""} onClick={() => update({ muted: !input.muted })} />
    </div>
  );
}

function AddInput({ open, onClose, state, send }) {
  const [url, setUrl] = useState("");
  const [chosen, setChosen] = useState("");
  const others = (state.studios || []).filter((o) => o.sources?.length);
  const other = others.find((o) => o.computer === chosen);
  const used = new Set(state.inputs.map((i) => `${i.computer || ""}\n${i.device_id || `${i.kind}:${i.device}`}`));
  const add = async (args) => {
    const id = await run(send("add_input", args));
    if (id) { toast.success(`${args.name} added`); setUrl(""); onClose(); }
  };
  const group = (title, found, empty) => (
    <div>
      <div className="mb-1.5 text-[12px] font-medium text-zinc-500">{title}</div>
      {found.length === 0 ? <p className="text-[13px] text-zinc-400">{empty}</p> : (
        <div className="clara-well divide-y divide-black/[0.05]">
          {found.map((d) => {
            const has = used.has(`${other?.computer || ""}\n${d.id}`);
            return (
              <div key={d.id} className="flex items-center gap-2 py-1.5 pl-3.5 pr-2">
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-900">{d.name}</span>
                <RowButton primary={!has} disabled={has}
                  onClick={() => add({ kind: d.kind, name: d.name, device: d.device, device_id: d.id, ...(other && { computer: other.computer }) })}>{has ? "Added" : "Add"}</RowButton>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
  const here = (kind) => state.devices.filter((d) => d.kind === kind);
  const place = (name, label) => (
    <button key={name} type="button" aria-pressed={(other?.computer || "") === name} onClick={() => setChosen(name)} data-testid="studio-computer"
      className={`max-w-full truncate rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${(other?.computer || "") === name ? "bg-zinc-900 text-white" : "bg-black/[0.05] text-zinc-600 hover:bg-black/[0.09]"}`}>{label}</button>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add input</DialogTitle>
          <DialogDescription>{other ? `Everything ${other.computer} can see. It comes in through Clara Frames, about a second later than it happens.`
            : "Everything this computer can see. New devices show up within a few seconds."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {others.length > 0 && <div className="flex flex-wrap gap-1.5" role="group" aria-label="Computer">{place("", "This computer")}{others.map((o) => place(o.computer, o.computer))}</div>}
          {other ? GROUPS.map(([kinds, title]) => {
            const found = other.sources.filter((d) => kinds.includes(d.kind));
            return found.length > 0 && <div key={title}>{group(title, found)}</div>;
          }) : (
            <>
              {group("Cameras and capture cards", here("camera"), "No cameras found. Is the camera used by another program?")}
              {group("SDI (Blackmagic DeckLink or UltraStudio)", here("sdi"), state.can.sdi ? "No SDI card found. It needs the Blackmagic Desktop Video driver." : "SDI is not available on this computer.")}
              {group("NDI on your network", here("ndi"), state.can.ndi_in ? "No NDI sources found. This computer needs the NDI Runtime or NDI Tools, and the same network as the source." : "NDI is not available on this computer.")}
              {group("Microphones and sound cards", here("audio"), "No sound inputs found.")}
              {here("clara").length > 0 && group("Clara Studio, with its picture and sound", here("clara"))}
              <form onSubmit={(e) => { e.preventDefault(); add({ kind: "url", name: "Stream", device: url }); }}>
                <Label htmlFor="studio-url" className="mb-1.5 block text-[12px] font-medium text-zinc-500">Network stream (RTSP, SRT, RTMP or HLS)</Label>
                <div className="flex gap-2">
                  <Input id="studio-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="rtsp://camera.local/stream" />
                  <SecondaryButton type="submit" disabled={!url.trim()}>Add</SecondaryButton>
                </div>
              </form>
              <SecondaryButton onClick={() => add({ kind: "test", name: "Test picture" })}>Add test picture</SecondaryButton>
              {state.studios && others.length === 0 && (
                <p className="text-[12px] leading-relaxed text-zinc-500">A camera on another computer, here or somewhere else? Start Clara Frames Studio there and open this page once on that computer, signed in with the same account. Its cameras and microphones then show up here.</p>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditInput({ input, state, onClose, send, live }) {
  const [name, setName] = useState(input.name);
  const [delay, setDelay] = useState(String(input.delay_ms));
  const save = async (e) => {
    e.preventDefault();
    await run(send("update_input", { id: input.id, name, delay_ms: Number(delay) || 0 }).then(onClose));
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit input</DialogTitle><DialogDescription>{KINDS[input.kind]}{input.computer && ` of ${input.computer}`}</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="in-name">Name</Label><Input id="in-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="in-delay">Delay the sound (milliseconds)</Label>
            <Input id="in-delay" type="number" min="0" max={state.studios ? 3000 : 1000} step="10" value={delay} onChange={(e) => setDelay(e.target.value)} />
            <p className="text-[12px] text-zinc-500">Use this when you hear someone before you see them speak.{state.inputs.some((i) => i.computer) && !input.computer && " Pictures of another computer come about a second late, so try 1000 for a microphone here that belongs to them."}</p>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <RowButton icon={Trash2} danger aria-label="Remove input" disabled={live} onClick={() => run(send("remove_input", { id: input.id }).then(onClose))} />
            <RowButton icon={RotateCcw} aria-label="Restart input" title="Restart input" onClick={() => run(send("restart_input", { id: input.id }))} />
            <PrimaryButton type="submit" className="ml-auto">Save</PrimaryButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Where the automatic cuts work: in the Studio itself, or in vMix. */
function autoCutTarget(state, place) {
  if (place === "vmix") {
    const { inputs } = state.vmix;
    return { rules: state.vmix, command: "set_vmix", title: "Cut automatically in vMix",
      sounds: inputs.filter((i) => i.sound), cameras: inputs.filter((i) => i.picture) };
  }
  return { rules: state.auto_cut, command: "set_auto_cut", title: "Cut automatically to who is speaking",
    sounds: state.inputs, cameras: state.inputs.filter((i) => i.kind !== "audio") };
}

/** Cuts to the camera of whoever is speaking. */
function AutoCut({ state, place, send, onEdit }) {
  const { rules: auto, command, title, sounds } = autoCutTarget(state, place);
  const names = Object.fromEntries(sounds.map((i) => [i.id, i.name]));
  const lost = place === "vmix" && !auto.connected;
  const ready = Object.keys(auto.links).length > 0;
  const status = lost ? `vMix does not answer${auto.host === "127.0.0.1" ? " on this computer" : ` on ${auto.host}`}.`
    : !ready ? "Choose which camera belongs to which microphone."
      : !auto.on ? "Off. You choose the pictures yourself."
        : state.paused_until ? "Paused, because somebody cut by hand."
          : auto.speaking.length ? `Speaking: ${auto.speaking.map((id) => names[id]).join(", ")}` : "On. Nobody is speaking.";
  return (
    <div className="clara-card flex flex-wrap items-center gap-3 px-5 py-3" data-testid={`${place}-auto-cut`}>
      <div className="mr-auto min-w-0">
        <div className="text-[13px] font-semibold text-zinc-900">{title}</div>
        <div className="text-[12px] text-zinc-500">{status}</div>
      </div>
      {!lost && <SecondaryButton onClick={onEdit} data-testid={`${place}-auto-edit`}>{ready ? "Change" : "Set up"}</SecondaryButton>}
      {ready && <Switch checked={auto.on} aria-label={title} data-testid={`${place}-auto-on`}
        onCheckedChange={(on) => run(send(command, { on }))} />}
    </div>
  );
}

/** After a cut by hand everything automatic waits. */
function Pause({ until, send }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil(until - Date.now() / 1000));
  return (
    <div className="clara-card flex flex-wrap items-center gap-3 px-5 py-3" data-testid="studio-pause">
      <div className="mr-auto min-w-0">
        <div className="text-[13px] font-semibold text-zinc-900">Somebody cut by hand</div>
        <div className="text-[12px] text-zinc-500">Automatic cuts and overlays go on in <span className="tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>, if nobody cuts again.</div>
      </div>
      <SecondaryButton onClick={() => run(send("end_pause"))} data-testid="studio-end-pause">Go on now</SecondaryButton>
    </div>
  );
}

function AutoCutDialog({ state, place, send, onClose }) {
  const { rules, command, sounds, cameras } = autoCutTarget(state, place);
  const [auto, setAuto] = useState(rules);
  const change = (changes) => setAuto((a) => ({ ...a, ...changes }));
  const link = (sound, camera) => {
    const { [sound]: _, ...rest } = auto.links;
    change({ links: camera === "none" ? rest : { ...rest, [sound]: camera } });
  };
  const save = (e) => {
    e.preventDefault();
    const { links, wide, min_shot, threshold, fade } = auto;
    run(send(command, { links, wide, min_shot, threshold, fade }).then(onClose));
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{place === "vmix" ? "Automatic cuts in vMix" : "Automatic cuts"}</DialogTitle>
          <DialogDescription>Shows the camera of whoever is speaking. When somebody cuts by hand, it waits until nobody has done that for a while.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-5">
          {sounds.length === 0 ? <p className="text-[13px] text-zinc-500">Add your cameras and microphones first.</p> : (
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-zinc-500">When you hear this, show that camera</div>
              <div className="clara-well divide-y divide-black/[0.05]">
                {sounds.map((i) => (
                  <div key={i.id} className="flex items-center gap-3 py-2 pl-3.5 pr-2">
                    <Meter name={i.id} className="h-8 w-3 shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-sm text-zinc-900">{i.name}</span>
                    <Select value={auto.links[i.id] || "none"} onValueChange={(id) => link(i.id, id)}>
                      <SelectTrigger className="h-9 w-[170px] text-[13px]" aria-label={`Camera for ${i.name}`} data-testid={`auto-link-${i.id}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Does nothing</SelectItem>
                        {cameras.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            </div>
          )}
          {sounds.some((i) => auto.links[i.id] && i.follow) && (
            <p className="text-[12px] text-amber-700">Set these under Sound to “Always on”, or viewers miss the first words before a cut: {sounds.filter((i) => auto.links[i.id] && i.follow).map((i) => i.name).join(", ")}.</p>
          )}
          <div className="space-y-1.5"><Label>Wide shot</Label>
            <Select value={auto.wide || "none"} onValueChange={(id) => change({ wide: id === "none" ? "" : id })}>
              <SelectTrigger data-testid="auto-wide"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No wide shot</SelectItem>
                {cameras.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-[12px] text-zinc-500">For when several people talk at the same time, or nobody does for five seconds.</p></div>
          <div>
            <div className="flex justify-between text-sm"><Label>Shortest shot</Label><span className="tabular-nums text-zinc-500">{auto.min_shot} seconds</span></div>
            <Slider className="mt-3" min={1} max={15} step={0.5} value={[auto.min_shot]} aria-label="Shortest shot in seconds" onValueChange={([v]) => change({ min_shot: v })} />
          </div>
          <div>
            <div className="flex justify-between text-sm"><Label>Counts as speaking from</Label><span className="tabular-nums text-zinc-500">{auto.threshold} dB</span></div>
            <Slider className="mt-3" min={-60} max={-10} step={1} value={[auto.threshold]} aria-label="Level that counts as speaking" onValueChange={([v]) => change({ threshold: v })} />
            <p className="mt-2 text-[12px] text-zinc-500">Higher when noise in the studio causes cuts, lower when soft voices are missed.</p>
          </div>
          <label className="flex items-center gap-3 text-sm text-zinc-700"><Switch checked={auto.fade} onCheckedChange={(fade) => change({ fade })} />Fade instead of cut</label>
          <div className="flex justify-end"><PrimaryButton type="submit" data-testid="auto-save">Save</PrimaryButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Overlays that start by themselves wait while one of these microphones hears a voice. */
function TalkHold({ state, send, onEdit }) {
  const { on, mics, talking, hands_on: cutting } = state.talk;
  const status = cutting ? "Someone just cut by hand. Automatic overlays wait." : !on ? "Off. Overlays can also start while someone is speaking."
    : !mics.length ? "Choose your microphones, so the Studio hears when someone is speaking."
      : talking === null ? "All microphones are muted." : talking ? "Someone is speaking. Automatic overlays wait." : "It is quiet. Automatic overlays can start.";
  return (
    <div className="clara-card flex flex-wrap items-center gap-3 px-5 py-3" data-testid="studio-talk">
      <div className="mr-auto min-w-0">
        <div className="text-[13px] font-semibold text-zinc-900">No automatic overlays while someone is speaking</div>
        <div className="text-[12px] text-zinc-500">{status}</div>
      </div>
      <SecondaryButton onClick={onEdit} data-testid="studio-talk-edit">{mics.length ? "Change" : "Set up"}</SecondaryButton>
      <Switch checked={on} aria-label="No automatic overlays while someone is speaking" data-testid="studio-talk-on" onCheckedChange={(v) => run(send("set_talk", { on: v }))} />
    </div>
  );
}

function TalkDialog({ state, send, onClose }) {
  const [talk, setTalk] = useState(state.talk);
  const sounds = [...state.inputs, ...(state.vmix?.inputs || []).filter((i) => i.sound).map((i) => ({ ...i, name: `${i.name} (vMix)` }))];
  const change = (changes) => setTalk((t) => ({ ...t, ...changes }));
  const save = (e) => {
    e.preventDefault();
    const { mics, threshold, quiet, after_cut } = talk;
    run(send("set_talk", { mics, threshold, quiet, after_cut }).then(onClose));
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Overlays wait for speech</DialogTitle>
          <DialogDescription>An overlay that is already on screen finishes. Overlays that you start by hand always play.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-5">
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-zinc-500">These are microphones</div>
            <div className="clara-well divide-y divide-black/[0.05]">
              {sounds.map((i) => (
                <label key={i.id} className="flex items-center gap-3 py-2 pl-3.5 pr-3">
                  <Meter name={i.id} className="h-8 w-3 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-sm text-zinc-900">{i.name}</span>
                  <Switch checked={talk.mics.includes(i.id)} aria-label={`${i.name} is a microphone`} data-testid={`talk-mic-${i.id}`}
                    onCheckedChange={(on) => change({ mics: on ? [...talk.mics, i.id] : talk.mics.filter((m) => m !== i.id) })} />
                </label>
              ))}
            </div>
            <p className="mt-2 text-[12px] text-zinc-500">Leave out inputs with music, or overlays wait during the music too. A muted microphone does not count.</p>
          </div>
          <div>
            <div className="flex justify-between text-sm"><Label>Counts as speaking from</Label><span className="tabular-nums text-zinc-500">{talk.threshold} dB</span></div>
            <Slider className="mt-3" min={-60} max={-10} step={1} value={[talk.threshold]} aria-label="Level that counts as speaking" onValueChange={([v]) => change({ threshold: v })} />
            <p className="mt-2 text-[12px] text-zinc-500">Higher when noise in the studio holds the overlays, lower when soft voices are missed.</p>
          </div>
          <div>
            <div className="flex justify-between text-sm"><Label>Start after this much silence</Label><span className="tabular-nums text-zinc-500">{talk.quiet} seconds</span></div>
            <Slider className="mt-3" min={1} max={30} step={1} value={[talk.quiet]} aria-label="Seconds of silence" onValueChange={([v]) => change({ quiet: v })} />
          </div>
          <div>
            <div className="flex justify-between text-sm"><Label>Wait after a cut by hand</Label><span className="tabular-nums text-zinc-500">{talk.after_cut ? `${talk.after_cut / 60} minutes` : "Off"}</span></div>
            <Slider className="mt-3" min={0} max={30} step={1} value={[talk.after_cut / 60]} aria-label="Minutes after a cut by hand" onValueChange={([v]) => change({ after_cut: v * 60 })} />
            <p className="mt-2 text-[12px] text-zinc-500">For automatic overlays and automatic cuts, in the Studio and in vMix. Every new cut starts this time again.</p>
          </div>
          <div className="flex justify-end"><PrimaryButton type="submit" data-testid="talk-save">Save</PrimaryButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OverlayPanel({ state, send, scenes }) {
  const free = scenes.filter((s) => !state.overlays.some((o) => o.scene_id === s.id));
  const add = (id) => {
    const scene = scenes.find((s) => s.id === id);
    run(send("add_overlay", { name: scene.name, scene_id: scene.id, url: `${BACKEND || window.location.origin}/api/public/scene/${scene.public_token}/overlay` }));
  };
  return (
    <Section title="Overlays" hint="Your scenes, on top of the picture."
      actions={free.length > 0 && state.overlays.length < 4 && (
        <Select value="" onValueChange={add}>
          <SelectTrigger className="h-9 w-[150px] text-[13px]" data-testid="studio-add-overlay"><SelectValue placeholder="Add scene" /></SelectTrigger>
          <SelectContent>{free.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
      )}>
      {state.overlays.length === 0 ? (
        <p className="clara-card px-4 py-5 text-[13px] text-zinc-500">{scenes.length ? "Add a scene to show its overlays in the broadcast." : "Make a scene first, then you can show it here."}</p>
      ) : (
        <ListCard>
          {state.overlays.map((o) => (
            <ListRow key={o.id} title={o.name} meta={o.error || (o.state === "running" ? (o.on ? "On screen" : "Ready") : "Loading")}>
              <RowButton icon={Trash2} danger aria-label={`Remove ${o.name}`} onClick={() => run(send("remove_overlay", { id: o.id }))} />
              <Switch checked={o.on} aria-label={`Show ${o.name}`} onCheckedChange={(on) => run(send("show_overlay", { id: o.id, on }))} />
            </ListRow>
          ))}
        </ListCard>
      )}
    </Section>
  );
}

function OutputDialog({ output, state, onClose, send }) {
  const isNew = !output.id;
  const [kind, setKind] = useState(output.kind || "rtmp");
  const [server, setServer] = useState(isNew ? "youtube" : (SERVERS.find((s) => s.url === output.url) || SERVERS[3]).id);
  const [url, setUrl] = useState(output.url || SERVERS[0].url);
  const [name, setName] = useState(output.name || "");
  const [key, setKey] = useState("");
  const [device, setDevice] = useState(String(output.device ?? state.can.sdi_outputs?.[0]?.device ?? ""));
  const [interlaced, setInterlaced] = useState(!!output.interlaced);
  const [clara, setClara] = useState({
    site: output.site || state.clara?.[0]?.id || "", endpoint: output.endpoint || "", name: output.endpoint_name });
  const stream = kind === "rtmp" || kind === "srt";
  const fallback = kind === "rtmp" ? SERVERS.find((s) => s.id === server).label
    : kind === "clara" ? clara.name || "Clara live" : OUTPUTS[kind];
  const pickKind = (k) => { setKind(k); setUrl(k === "rtmp" ? SERVERS[0].url : ""); setServer("youtube"); };
  const save = (e) => {
    e.preventDefault();
    const args = { name: name.trim() || fallback, ...(isNew ? { kind } : { id: output.id }) };
    if (stream) Object.assign(args, { url, key });
    if (kind === "sdi") Object.assign(args, { device: Number(device), interlaced });
    run((async () => {
      if (kind === "clara") {
        const made = clara.endpoint === "new" ? await send("add_clara_endpoint", { site: clara.site, name: args.name }) : null;
        if (made) setClara({ site: clara.site, endpoint: made.id, name: made.name });
        Object.assign(args, { site: clara.site, endpoint: made?.id || clara.endpoint, endpoint_name: made?.name || clara.name });
      }
      await send("save_output", args);
      onClose();
    })());
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isNew ? "Add output" : "Edit output"}</DialogTitle>
          <DialogDescription>Keys are saved on the studio computer only.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          {isNew && (
            <div className="space-y-1.5"><Label>Send to</Label>
              <Select value={kind} onValueChange={pickKind}>
                <SelectTrigger data-testid="output-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="rtmp">Stream: YouTube, Facebook, Twitch, RTMP</SelectItem>
                  {state.clara && <SelectItem value="clara">Clara Video Endpoint</SelectItem>}
                  <SelectItem value="srt">Stream: SRT</SelectItem>
                  <SelectItem value="record">Recording on this computer</SelectItem>
                  {state.can.ndi_out && <SelectItem value="ndi">NDI on the network</SelectItem>}
                  {state.can.sdi_outputs?.length > 0 && <SelectItem value="sdi">SDI output</SelectItem>}
                </SelectContent>
              </Select></div>
          )}
          {kind === "rtmp" && (
            <div className="space-y-1.5"><Label>Service</Label>
              <Select value={server} onValueChange={(id) => { setServer(id); setUrl(SERVERS.find((s) => s.id === id).url); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{SERVERS.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
              </Select></div>
          )}
          {stream && (
            <>
              <div className="space-y-1.5"><Label htmlFor="out-url">Server address</Label>
                <Input id="out-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={kind === "srt" ? "srt://server:9000" : "rtmp://server/app"} /></div>
              <div className="space-y-1.5"><Label htmlFor="out-key">{kind === "srt" ? "Stream ID (optional)" : "Stream key"}</Label>
                <Input id="out-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={output.has_key ? "Saved. Leave empty to keep it" : ""} /></div>
            </>
          )}
          {kind === "clara" && <ClaraTarget sites={state.clara} send={send} value={clara} onChange={setClara} />}
          {kind === "sdi" && (
            <>
              <div className="space-y-1.5"><Label>Card</Label>
                <Select value={device} onValueChange={setDevice}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(state.can.sdi_outputs || []).map((d) => <SelectItem key={d.device} value={String(d.device)}>{d.name}</SelectItem>)}</SelectContent>
                </Select></div>
              <label className="flex items-center gap-3 text-sm text-zinc-700"><Switch checked={interlaced} onCheckedChange={setInterlaced} />Send as 1080i50 (needs broadcast format 1080p50)</label>
            </>
          )}
          <div className="space-y-1.5"><Label htmlFor="out-name">Name</Label>
            <Input id="out-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={fallback} /></div>
          <div className="flex items-center gap-2 pt-1">
            {!isNew && <RowButton icon={Trash2} danger aria-label="Remove output" onClick={() => run(send("remove_output", { id: output.id }).then(onClose))} />}
            <PrimaryButton type="submit" className="ml-auto" disabled={kind === "clara" && !clara.endpoint} data-testid="output-save">Save</PrimaryButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OutputRow({ output, send, onEdit, onStop }) {
  const [, tick] = useState(0);
  const live = output.state === "running";
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  const [tone, label] = OUTPUT_STATE[output.state] || OUTPUT_STATE.stopped;
  const busy = output.state !== "stopped";
  const meta = [OUTPUTS[output.kind], live && output.since && duration(output.since), output.dropped > 0 && "connection too slow, pictures were skipped", output.error]
    .filter(Boolean).join(" · ");
  return (
    <ListRow title={output.name} meta={<span title={meta}>{meta}</span>} testId={`studio-output-${output.id}`}>
      {busy && <Pill tone={tone} dot live={live}>{output.kind === "record" && live ? "Recording" : label}</Pill>}
      {!busy && <RowButton icon={Pencil} aria-label={`Edit ${output.name}`} onClick={onEdit} />}
      {busy
        ? <RowButton onClick={onStop} className="!bg-rose-600 !text-white hover:!bg-rose-700">Stop</RowButton>
        : <RowButton primary onClick={() => run(send("start_output", { id: output.id }))}>Start</RowButton>}
    </ListRow>
  );
}

function StopDialog({ output, onClose, send }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stop {output.name}?</DialogTitle>
          <DialogDescription>{output.kind === "record" ? "The recording is saved." : "Your viewers lose the picture at once."}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-2">
          <SecondaryButton onClick={onClose}>Keep going</SecondaryButton>
          <PrimaryButton className="!bg-rose-600 hover:!bg-rose-700" data-testid="studio-confirm-stop"
            onClick={() => { run(send("stop_output", { id: output.id })); onClose(); }}>Stop</PrimaryButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({ state, onClose, send }) {
  const [format, setFormat] = useState(state.format);
  const [bitrate, setBitrate] = useState(String(state.bitrate));
  const [folder, setFolder] = useState(state.record_dir);
  const [fade, setFade] = useState(String(state.transition_ms));
  const [vmix, setVmix] = useState(state.vmix?.host || "");
  const [share, setShare] = useState(state.share);
  const busy = state.outputs.some((o) => o.state !== "stopped");
  const save = async (e) => {
    e.preventDefault();
    await run((async () => {
      if (share !== state.share) await send("set_share", { on: share });
      await send("set_transition", { ms: Number(fade) || 500 });
      if (state.vmix && vmix.trim() !== state.vmix.host) await send("set_vmix", { host: vmix });
      if (!busy) await send("set_format", { format, bitrate: Number(bitrate) || state.bitrate, record_dir: folder });
      onClose();
    })());
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Studio settings</DialogTitle>
          <DialogDescription>{busy ? "Stop all outputs to change the format, quality or folder." : "For the whole broadcast."}</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Format</Label>
              <Select value={format} onValueChange={setFormat} disabled={busy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{state.formats.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label htmlFor="set-rate">Quality (kbit/s)</Label>
              <Input id="set-rate" type="number" min="500" max="50000" step="500" disabled={busy} value={bitrate} onChange={(e) => setBitrate(e.target.value)} /></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="set-fade">Length of a fade (milliseconds)</Label>
            <Input id="set-fade" type="number" min="100" max="5000" step="100" value={fade} onChange={(e) => setFade(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="set-dir">Folder for recordings</Label>
            <Input id="set-dir" disabled={busy} value={folder} onChange={(e) => setFolder(e.target.value)} /></div>
          {state.vmix && (
            <div className="space-y-1.5"><Label htmlFor="set-vmix">Computer with vMix</Label>
              <Input id="set-vmix" value={vmix} onChange={(e) => setVmix(e.target.value)} placeholder="127.0.0.1" />
              <p className="text-[12px] text-zinc-500">127.0.0.1 is this computer. {state.vmix.connected ? "vMix is connected." : "vMix is not connected."}</p></div>
          )}
          {state.share !== undefined && (
            <div className="flex items-center gap-3">
              <div className="mr-auto min-w-0"><Label htmlFor="set-share">Share the cameras and microphones of this computer</Label>
                <p className="mt-0.5 text-[12px] text-zinc-500">Clara Frames Studio on your other computers can use them. This computer is called {state.computer}.</p></div>
              <Switch id="set-share" checked={share} onCheckedChange={setShare} />
            </div>
          )}
          <div className="flex justify-end"><PrimaryButton type="submit">Save</PrimaryButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const download = `${BACKEND || ""}/api/studio/download`;

function Install() {
  const steps = [
    ["Install", "Open the downloaded file on the computer that has your cameras. It needs Windows 10 or 11. If Windows shows a blue warning, choose More info and then Run anyway."],
    ["Start", "Start Clara Frames Studio from the Start menu. Its window shows if it is connected. Leave it open or minimise it."],
    ["Connect", "Open this page in Chrome or Edge on that same computer. Allow the browser to connect to apps on this device when it asks."],
  ];
  return (
    <div className="space-y-5" data-testid="studio-offline">
      <EmptyState title="For cameras, NDI and SDI" hint="Studio is not running on this computer. It mixes your cameras, NDI and SDI with your overlays and sends the broadcast out. This page connects by itself as soon as it runs."
        action={<a href={download} download><PrimaryButton data-testid="studio-download">Download Studio for Windows</PrimaryButton></a>} />
      <div className="grid gap-3 md:grid-cols-3">
        {steps.map(([title, body], i) => (
          <div key={title} className="clara-card p-5">
            <div className="text-[12px] font-medium text-zinc-400">Step {i + 1}</div>
            <div className="mt-1 text-[15px] font-semibold text-zinc-900">{title}</div>
            <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">{body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Lets the Studio on this computer tell Clara Frames which camera is live, so presenters see it on their own device. */
function useLiveLink(state, send) {
  const { user } = useAuth();
  const asked = useRef(0);
  const account = user.customer_id ? `${user.account_id}:${user.customer_id}` : user.account_id;
  const linked = !state || state.frames === undefined || state.frames === account; // undefined: an older Studio
  useEffect(() => {
    if (linked || Date.now() - asked.current < 30000) return;
    asked.current = Date.now();
    api.post("/studio/link")
      .then(({ data }) => send("connect_frames", { url: BACKEND || window.location.origin, ...data }))
      .catch(() => {}); // the broadcast does not need it
  }, [linked, state, send]);
}

/** The window of the Studio shows which project is open here. */
function useProjectName(known, send) {
  const name = useWorkspace().currentWs?.name;
  useEffect(() => { if (known && name) send("set_project", { name }).catch(() => {}); }, [known, name, send]);
}

/** Keys for the operator: a number puts that source in preview, space cuts and F fades. */
function useCutKeys(on, inputs, send) {
  useEffect(() => {
    if (!on) return undefined;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest?.("input, textarea, select, [role=dialog], [role=slider], [role=listbox], [role=menu]")) return;
      const input = /^[1-9]$/.test(e.key) && inputs[Number(e.key) - 1];
      if (input) run(send("set_preview", { id: input.id }));
      else if (e.key === " ") { e.preventDefault(); run(send("take")); }
      else if (e.key.toLowerCase() === "f") run(send("take", { fade: true }));
    };
    // A focused button would also react to the space bar.
    const onKeyUp = (e) => { if (e.key === " " && e.target.closest?.("button") && !e.target.closest("[role=dialog]")) e.preventDefault(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); };
  }, [on, inputs, send]);
}

/** The Studio. As `operator` it also shows everything around the cameras, for who runs the broadcast. */
export default function Studio({ operator = false }) {
  const { current } = useWorkspace();
  const { status, state, version, send } = useStudio();
  const [scenes, setScenes] = useState([]);
  const [newest, setNewest] = useState(null);
  const [dialog, setDialog] = useState(null); // {type, id}

  useEffect(() => { api.get("/studio/version").then(({ data }) => setNewest(data.version)).catch(() => {}); }, []);
  useEffect(() => {
    if (current) api.get(`/scenes?workspace_id=${current}`).then(({ data }) => setScenes(data)).catch(() => {});
  }, [current]);

  const byId = useMemo(() => Object.fromEntries((state?.inputs || []).map((i) => [i.id, i])), [state]);
  const online = status === "online" && state;
  const pictures = useMemo(() => (state?.inputs || []).filter((i) => i.kind !== "audio"), [state]);
  useLiveLink(online ? state : null, send);
  useProjectName(online && state.project !== undefined, send); // undefined: an older Studio
  useCutKeys(operator && online && !dialog, pictures, send);
  const onAir = online && state.outputs.some((o) => o.state === "running" && o.kind !== "record");
  const close = () => setDialog(null);
  const output = dialog?.type.startsWith("output") || dialog?.type === "stop" ? state?.outputs.find((o) => o.id === dialog.id) : null;

  return (
    <AppLayout title={operator ? "Operator" : "Studio"} subtitle={operator ? "Every camera, source, output and flow in one place." : "Broadcast from the cloud, or mix your cameras on this computer. Without vMix."}
      actions={online && (
        <>
          {onAir ? <Pill tone="red" live>On air</Pill> : <Pill tone="green" dot>Connected</Pill>}
          <SecondaryButton onClick={() => setDialog({ type: "settings" })} data-testid="studio-settings">Settings</SecondaryButton>
          <PrimaryButton onClick={() => setDialog({ type: "input" })} data-testid="studio-add-input">Add input</PrimaryButton>
        </>
      )}>
      <CloudStreams workspaceId={current} scenes={scenes} />
      <h2 className="mb-3 mt-9 text-[15px] font-semibold text-zinc-900">On this computer</h2>
      {!online ? (status === "connecting" ? null : <div className="space-y-5">{operator && <LiveCamera />}<Install /></div>) : (
        <div className="space-y-7">
          {newest && version && isNewer(newest, version) && (
            <div className="clara-card flex flex-wrap items-center gap-3 px-5 py-3 text-sm text-zinc-600">
              <span className="mr-auto">There is a new version of Clara Frames Studio ({newest}). Install it when you are not broadcasting.</span>
              <a href={download} download><SecondaryButton>Download</SecondaryButton></a>
            </div>
          )}

          {state.sending?.length > 0 && (
            <div className="clara-card px-5 py-3 text-[13px] text-zinc-600" data-testid="studio-sending">Another computer uses {state.sending.join(", ")} of this one now.</div>
          )}

          <div className="grid items-center gap-4 lg:grid-cols-[1fr_132px_1fr]">
            <Monitor title="Preview" name={state.preview} tag={byId[state.preview]?.name} />
            <div className="order-last flex justify-center gap-2 lg:order-none lg:flex-col">
              <PrimaryButton className="justify-center lg:w-full" disabled={!state.preview} data-testid="studio-cut" onClick={() => run(send("take"))}>Cut</PrimaryButton>
              <SecondaryButton className="justify-center lg:w-full" disabled={!state.preview} data-testid="studio-fade" onClick={() => run(send("take", { fade: true }))}>Fade</SecondaryButton>
              <SecondaryButton className="justify-center lg:w-full" disabled={!state.live} onClick={() => run(send("fade_to_black"))}>To black</SecondaryButton>
            </div>
            <Monitor title="Live" name="program" live tag={byId[state.live]?.name || "Black"}>
              {state.volume != null && (
                <div className="flex items-center gap-2 px-2 pb-1 pt-2">
                  <OutputVolume className="min-w-0 flex-1" volume={state.volume} muted={state.muted} name="the broadcast" testId="studio-volume" onChange={(changes) => run(send("set_volume", changes))} />
                  {state.processing && <ProcessingButton on={state.processing.on} testId="studio-processing" onClick={() => setDialog({ type: "processing" })} />}
                </div>
              )}
            </Monitor>
          </div>

          {(state.paused_until || state.auto_cut) && (
            <div className="space-y-3">
              {state.paused_until && <Pause until={state.paused_until} send={send} />}
              {state.auto_cut && state.inputs.length > 0 && <AutoCut state={state} place="studio" send={send} onEdit={() => setDialog({ type: "auto", id: "studio" })} />}
              {state.vmix && (state.vmix.connected || Object.keys(state.vmix.links).length > 0 || state.vmix.host !== "127.0.0.1") && (
                <AutoCut state={state} place="vmix" send={send} onEdit={() => setDialog({ type: "auto", id: "vmix" })} />
              )}
              {state.talk && (state.inputs.length > 0 || state.vmix?.connected) && <TalkHold state={state} send={send} onEdit={() => setDialog({ type: "talk" })} />}
            </div>
          )}

          <Section title={operator ? "Sources" : "Inputs"} count={state.inputs.length}
            hint={operator ? "Click a picture or press its number for preview. Space cuts, F fades." : "Click a picture to put it in preview."}>
            {state.inputs.length === 0 ? (
              <EmptyState title="No inputs yet" hint="Add a camera, an NDI source, an SDI input or a microphone."
                action={<SecondaryButton onClick={() => setDialog({ type: "input" })}>Add input</SecondaryButton>} />
            ) : (
              <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 ${operator ? "xl:grid-cols-4" : "xl:grid-cols-5"}`}>
                {pictures.map((i, n) => (
                  <InputTile key={i.id} input={i} number={operator && n < 9 ? n + 1 : null} meter={operator} live={state.live === i.id} preview={state.preview === i.id} send={send} onEdit={() => setDialog({ type: "edit", id: i.id })} />
                ))}
              </div>
            )}
          </Section>

          {state.clips && state.inputs.length > 0 && <Conversations state={state} send={send} onEdit={() => setDialog({ type: "clips" })} />}

          <div className="grid items-start gap-6 lg:grid-cols-3">
            <Section title="Outputs" hint={state.encoder?.error || "Start one or more at the same time."}
              actions={<SecondaryButton className="!h-9" onClick={() => setDialog({ type: "output" })} data-testid="studio-add-output">Add output</SecondaryButton>}>
              {state.outputs.length === 0
                ? <p className="clara-card px-4 py-5 text-[13px] text-zinc-500">Add a stream or a recording to start broadcasting.</p>
                : <ListCard>{state.outputs.map((o) => (
                  <OutputRow key={o.id} output={o} send={send} onEdit={() => setDialog({ type: "output", id: o.id })} onStop={() => setDialog({ type: "stop", id: o.id })} />
                ))}</ListCard>}
            </Section>
            <OverlayPanel state={state} send={send} scenes={scenes} />
            <Section title="Sound" hint="“When live” follows the picture, “Always on” is for a presenter.">
              {state.inputs.length === 0
                ? <p className="clara-card px-4 py-5 text-[13px] text-zinc-500">The sound of your inputs shows up here.</p>
                : <ListCard>{state.inputs.map((i) => (
                  <div key={i.id}>
                    <SoundRow input={i} send={send} />
                    {i.kind === "audio" && (
                      <div className="-mt-1 flex items-center gap-2 px-4 pb-2 text-[11px] text-zinc-500">
                        <span className="mr-auto">{i.state === "running" ? "" : i.error || INPUT_STATE[i.state]?.[1]}</span>
                        <RowButton onClick={() => setDialog({ type: "edit", id: i.id })}>Edit</RowButton>
                      </div>
                    )}
                  </div>
                ))}</ListCard>}
            </Section>
          </div>
        </div>
      )}

      {operator && <div className="mt-7 space-y-7"><OperatorPanels workspaceId={current} /></div>}

      {online && (
        <>
          <AddInput open={dialog?.type === "input"} onClose={close} state={state} send={send} />
          {dialog?.type === "edit" && byId[dialog.id] && <EditInput input={byId[dialog.id]} state={state} live={onAir && state.live === dialog.id} onClose={close} send={send} />}
          {dialog?.type === "output" && <OutputDialog output={output || {}} state={state} onClose={close} send={send} />}
          {dialog?.type === "stop" && output && <StopDialog output={output} onClose={close} send={send} />}
          {dialog?.type === "auto" && <AutoCutDialog state={state} place={dialog.id} onClose={close} send={send} />}
          {dialog?.type === "processing" && state.processing && <SoundProcessor name="the broadcast" settings={state.processing} live useMeters={useProcessing} onClose={close} onChange={(settings) => run(send("set_processing", settings))} />}
          {dialog?.type === "talk" && <TalkDialog state={state} onClose={close} send={send} />}
          {dialog?.type === "clips" && <ConversationsDialog state={state} onClose={close} send={send} />}
          {dialog?.type === "settings" && <SettingsDialog state={state} onClose={close} send={send} />}
        </>
      )}
    </AppLayout>
  );
}
