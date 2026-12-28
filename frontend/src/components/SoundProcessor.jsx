import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import VUMeter, { BLUE, RED, useBallistics } from "@/components/VUMeter";
import { RowButton } from "@/components/shell/Overview";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/context/WorkspaceContext";
import api, { apiErr } from "@/lib/api";
import { AudioLines, Trash2 } from "lucide-react";
import { meterPart } from "@/lib/studio";
import { BANDS, LOUDNESS, PRESETS, ownPreset, preset } from "@/lib/processing";

const signed = (v, unit = "dB") => `${v > 0 ? "+" : ""}${v} ${unit}`;
const TRACK = "bg-black/10";

/** One bar in the style of the other sound meters, that hangs from the top or moves out of the middle. `value` is 0..1, from the middle -1..1. */
function Change({ value, middle = false, color = BLUE }) {
  const size = useBallistics(Math.abs(value)) * (middle ? 50 : 100);
  const place = !middle ? { top: 0 } : value < 0 ? { top: "50%" } : { bottom: "50%" };
  return (
    <div className={`relative h-full w-full overflow-hidden rounded-[2px] ${TRACK}`}>
      <div className="absolute inset-x-0" style={{ ...place, height: `${size}%`, backgroundColor: color }} />
      {middle && <div className="absolute inset-x-0 top-1/2 h-px bg-zinc-400" />}
    </div>
  );
}

function Display({ title, value, wide, children }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
      <span className="whitespace-nowrap text-[11px] font-medium text-zinc-500">{title}</span>
      <div className={`h-32 ${wide ? "w-8" : "w-5"}`}>{children}</div>
      <span className="whitespace-nowrap text-[12px] font-medium tabular-nums text-zinc-900">{value}</span>
    </div>
  );
}

const Dot = ({ color, className = "" }) => <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${className}`} style={{ backgroundColor: color }} />;

function Meters({ meters, on, limiters }) {
  const m = on ? meters || {} : {};
  const shown = (v) => (on && meters ? v : "–");
  const [inside, outside] = [m.in || [-90, -90], m.out || [-90, -90]];
  const level = m.level || 0;
  const less = (db = 0) => (db < 0.05 ? "0" : `-${db.toFixed(1)}`);
  const loudest = (db) => shown(`${Math.round(Math.max(...db))} dB`);
  const Sound = ({ db }) => <VUMeter left={meterPart(db[0])} right={meterPart(db[1])} track={TRACK} />;
  return (
    <div className="overflow-x-auto" data-testid="processor-meters">
      <div className="grid min-w-[680px] grid-cols-[1.15fr_2.6fr_1.15fr_0.9fr] gap-2.5 text-center">
        <Group title="Coming in">
          <Display title="Sound" value={loudest(inside)}>{Sound({ db: inside })}</Display>
          <Display title="Level" value={shown(signed(Number(level.toFixed(1))))}><Change middle value={level / 20} /></Display>
        </Group>
        <Group title={limiters ? <><Dot color={BLUE} />Compression<Dot color={RED} className="ml-3" />Limiter</> : "Compression in dB"}>
          {BANDS.map(([name], i) => (
            <Display key={name} wide title={name} value={!limiters ? shown(less(m.bands?.[i])) : <>{shown(less(m.bands?.[i]))}<span className="mx-1 text-zinc-300">|</span><span className="text-rose-600">{shown(less(m.band_limits?.[i]))}</span></>}>
              <div className="flex h-full gap-1">
                <div className="flex-[2]"><Change value={(m.bands?.[i] || 0) / 18} /></div>
                {limiters && <div className="flex-1"><Change color={RED} value={(m.band_limits?.[i] || 0) / 12} /></div>}
              </div>
            </Display>
          ))}
        </Group>
        <Group title="Going out">
          <Display title="Limiter" value={shown(less(m.limit))}><Change value={(m.limit || 0) / 12} /></Display>
          <Display title="Sound" value={loudest(outside)}>{Sound({ db: outside })}</Display>
        </Group>
        <div className="clara-well flex flex-col items-center justify-center p-3">
          <span className="text-[12px] font-semibold text-zinc-900">Loudness</span>
          <span className="mt-1 text-[32px] font-semibold leading-none tabular-nums text-zinc-900" data-testid="processor-lufs">{shown(m.lufs > -70 ? m.lufs.toFixed(1) : "–")}</span>
          <span className="mt-1.5 text-[11px] text-zinc-500">LUFS</span>
        </div>
      </div>
    </div>
  );
}

function Group({ title, children }) {
  return (
    <div className="clara-well p-3">
      <div className="mb-3 text-[12px] font-semibold text-zinc-900">{title}</div>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

function Knob({ label, value, text, onChange, onCommit, disabled, ...range }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-[11px] text-zinc-500"><span>{label}</span><span className="tabular-nums">{text}</span></div>
      <Slider value={[value]} disabled={disabled} aria-label={range.name || label} min={range.min} max={range.max} step={range.step} onValueChange={([v]) => onChange(v)} onValueCommit={([v]) => onCommit(v)} />
    </div>
  );
}

export function ProcessingButton({ on, onClick, testId }) {
  return <RowButton icon={AudioLines} aria-label="Sound processing" title={`Sound processing is ${on ? "on" : "off"}`} data-testid={testId} className={on ? "bg-brand-50 !text-brand-700" : ""} onClick={onClick} />;
}

/** The sound processor of one broadcast. `onChange` gets all settings and returns a promise, `useMeters` is a hook with the live meters. */
export default function SoundProcessor({ name, settings, onChange, useMeters, live, onClose }) {
  const meters = useMeters();
  const [form, setForm] = useState(settings);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!busy) setForm(settings); }, [settings, busy]);

  const show = (next) => { setBusy(true); setForm(next); };
  const save = (next) => { show(next); onChange(next).finally(() => setBusy(false)); };
  const own = (changes) => ({ ...form, ...changes, preset: "custom" });
  const band = (i, changes) => own({ bands: form.bands.map((b, n) => (n === i ? { ...b, ...changes } : b)) });
  const off = !form.on;
  const limiters = form.bands[0].limit !== undefined; // a Studio from before 0.13 has none

  const { current } = useWorkspace();
  const [mine, setMine] = useState([]);
  const [naming, setNaming] = useState(null); // the name while somebody saves a preset
  useEffect(() => {
    if (current) api.get(`/sound-presets?workspace_id=${current}`).then(({ data }) => setMine(data)).catch(() => toast.error("Your own presets could not be loaded"));
  }, [current]);
  const chosen = mine.find((p) => p.id === form.preset);
  const choose = (id) => {
    const own = mine.find((p) => p.id === id);
    if (own || PRESETS[id]) save({ on: form.on, ...(own ? ownPreset(own) : preset(id)) });
  };
  const keep = async (e) => {
    e.preventDefault();
    try {
      const { on, preset: _, ...sound } = form;
      const { data } = await api.post("/sound-presets", { ...sound, name: naming, workspace_id: current });
      setMine((l) => [...l.filter((p) => p.id !== data.id), data].sort((a, b) => a.name.localeCompare(b.name)));
      setNaming(null);
      save({ ...form, preset: data.id });
    } catch (err) { toast.error(apiErr(err.response?.data?.detail) || "The preset could not be saved"); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete the preset "${chosen.name}"? Broadcasts that use it keep their sound.`)) return;
    try {
      await api.delete(`/sound-presets/${chosen.id}`);
      setMine((l) => l.filter((p) => p.id !== chosen.id));
    } catch (err) { toast.error("The preset could not be deleted"); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Sound processing</DialogTitle>
          <DialogDescription>{live ? `Changes are heard at once in ${name}.` : `For ${name}. The meters move while it is on air.`}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-4">
          <label className="mr-auto flex items-center gap-3 text-sm font-medium text-zinc-900">
            <Switch checked={form.on} data-testid="processor-on" onCheckedChange={(on) => save({ ...form, on })} />{form.on ? "On" : "Off, the sound goes out as it is"}
          </label>
          {naming != null ? (
            <form className="flex items-center gap-2" onSubmit={keep}>
              <Input autoFocus className="w-44" maxLength={40} placeholder="Name of the preset" aria-label="Name of the preset" data-testid="processor-preset-name" value={naming} onChange={(e) => setNaming(e.target.value)} />
              <SecondaryButton type="button" onClick={() => setNaming(null)}>Cancel</SecondaryButton>
              <PrimaryButton type="submit" disabled={!naming.trim()} data-testid="processor-preset-keep">{mine.some((p) => p.name === naming.trim()) ? "Replace" : "Save"}</PrimaryButton>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              {chosen && <RowButton icon={Trash2} aria-label={`Delete ${chosen.name}`} title="Delete this preset" data-testid="processor-preset-delete" onClick={remove} />}
              <Select value={chosen || form.preset in PRESETS ? form.preset : "custom"} onValueChange={choose}>
                <SelectTrigger className="w-44" aria-label="Preset" data-testid="processor-preset"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PRESETS).map(([id, p]) => <SelectItem key={id} value={id}>{p.label}</SelectItem>)}
                  {mine.length > 0 && <SelectSeparator />}
                  {mine.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  <SelectItem value="custom" disabled>Not saved</SelectItem>
                </SelectContent>
              </Select>
              <SecondaryButton data-testid="processor-preset-save" onClick={() => setNaming(chosen?.name || "")}>Save as preset</SecondaryButton>
            </div>
          )}
        </div>
        <Meters meters={meters} on={form.on && live} limiters={limiters} />
        <div className={`space-y-6 ${off ? "opacity-50" : ""}`}>
          <div className="grid gap-x-5 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
            {BANDS.map(([title, range], i) => (
              <div key={title} className="space-y-3" data-testid={`processor-band-${i}`}>
                <div><div className="text-[13px] font-semibold text-zinc-900">{title}</div><div className="text-[11px] text-zinc-500">{range}</div></div>
                <Knob label="Compression" name={`Compression of ${title}`} disabled={off} min={0} max={100} step={1} value={form.bands[i].amount} text={Math.round(form.bands[i].amount)} onChange={(amount) => show(band(i, { amount }))} onCommit={(amount) => save(band(i, { amount }))} />
                <Knob label="Volume" name={`Volume of ${title}`} disabled={off} min={-9} max={9} step={0.5} value={form.bands[i].gain} text={signed(form.bands[i].gain)} onChange={(gain) => show(band(i, { gain }))} onCommit={(gain) => save(band(i, { gain }))} />
                {limiters && <Knob label="Limiter" name={`Limiter of ${title}`} disabled={off} min={-30} max={0} step={0.5} value={form.bands[i].limit} text={form.bands[i].limit ? `${form.bands[i].limit} dB` : "Off"} onChange={(limit) => show(band(i, { limit }))} onCommit={(limit) => save(band(i, { limit }))} />}
              </div>
            ))}
          </div>
          <div className="grid gap-5 border-t border-black/[0.06] pt-5 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>Loudness that goes out</Label>
              <Select value={String(form.loudness)} disabled={off} onValueChange={(v) => save(own({ loudness: v === "null" ? null : Number(v) }))}>
                <SelectTrigger data-testid="processor-loudness"><SelectValue /></SelectTrigger>
                <SelectContent>{LOUDNESS.map(([v, label]) => <SelectItem key={String(v)} value={String(v)}>{label}</SelectItem>)}</SelectContent>
              </Select></div>
            <Knob label="Stereo width" disabled={off} min={0} max={150} step={5} value={form.width} text={form.width === 0 ? "Mono" : `${form.width}%`} onChange={(width) => show(own({ width }))} onCommit={(width) => save(own({ width }))} />
            <label className="flex items-center gap-3 text-sm text-zinc-700"><Switch checked={form.level} disabled={off} onCheckedChange={(level) => save(own({ level }))} />Even out quiet and loud sources</label>
            <label className="flex items-center gap-3 text-sm text-zinc-700"><Switch checked={form.rumble} disabled={off} onCheckedChange={(rumble) => save(own({ rumble }))} />Remove rumble under 35 Hz</label>
          </div>
          <p className="text-[12px] text-zinc-500">{limiters && "The limiter of a band stops every peak in it above the level that you choose. "}The limiter at the end always works, also when this is off. Nothing goes out louder than -1 dB.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
