import { useEffect, useState } from "react";
import { RowButton } from "@/components/shell/Overview";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { AudioLines } from "lucide-react";
import { BANDS, LOUDNESS, PRESETS, preset } from "@/lib/processing";

const signed = (v, unit = "dB") => `${v > 0 ? "+" : ""}${v} ${unit}`;
const SMOOTH = { transition: "height 110ms linear, bottom 110ms linear, top 110ms linear" };

/** A row of lamps like on a studio rack. `from` and `to` are 0..1, counted from the bottom. */
function Lamps({ from = 0, to, colour, className = "w-3" }) {
  return (
    <div className={`relative h-full overflow-hidden rounded-[3px] bg-white/[0.07] ${className}`}>
      <div className="absolute inset-x-0" style={{ ...SMOOTH, bottom: `${from * 100}%`, height: `${Math.max(0, to - from) * 100}%`, background: colour }} />
      <div className="absolute inset-0" style={{ background: "repeating-linear-gradient(to bottom, transparent 0 4px, #0b0d14 4px 6px)" }} />
    </div>
  );
}

function Display({ title, value, children }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5">
      <span className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{title}</span>
      <div className="flex h-36 gap-1">{children}</div>
      <span className="whitespace-nowrap text-[11px] tabular-nums text-zinc-300">{value}</span>
    </div>
  );
}

const LEVELS = "linear-gradient(to top, #22c55e 0 65%, #eab308 65% 88%, #ef4444 88%)";
const part = (db, range = 48) => Math.min(1, Math.max(0, (db + range) / range));

/** Level from -48 to 0 dB. The colours stay in their place while the bar moves. */
function Loud({ db = -90 }) {
  const to = part(db);
  return (
    <div className="relative h-full w-3 overflow-hidden rounded-[3px] bg-white/[0.07]">
      <div className="absolute inset-0" style={{ background: LEVELS }} />
      <div className="absolute inset-x-0 top-0 bg-[#1b1d25]" style={{ ...SMOOTH, height: `${(1 - to) * 100}%` }} />
      <div className="absolute inset-0" style={{ background: "repeating-linear-gradient(to bottom, transparent 0 4px, #0b0d14 4px 6px)" }} />
    </div>
  );
}

function Rack({ meters, on }) {
  const m = on ? meters || {} : {};
  const [inside, outside] = [m.in || [-90, -90], m.out || [-90, -90]];
  const level = m.level || 0;
  const shown = (v) => (on && meters ? v : "–");
  return (
    <div className="overflow-x-auto rounded-2xl bg-[#0b0d14] px-5 py-4 shadow-inner ring-1 ring-white/10" data-testid="processor-meters">
      <div className="mx-auto flex w-max items-start gap-6">
        <Display title="In" value={shown(`${Math.round(Math.max(...inside))} dB`)}><Loud db={inside[0]} /><Loud db={inside[1]} /></Display>
        <Display title="Level" value={shown(signed(level.toFixed(1)))}>
          <Lamps className="w-4" colour="#60a5fa" from={0.5 + Math.min(0, level) / 40} to={0.5 + Math.max(0, level) / 40} />
        </Display>
        <div className="flex gap-4 border-x border-white/10 px-6">
          {BANDS.map(([name], i) => (
            <Display key={name} title={name} value={shown(`-${(m.bands?.[i] || 0).toFixed(1)}`)}>
              <Lamps className="w-7" colour="#f59e0b" from={1 - Math.min(1, (m.bands?.[i] || 0) / 18)} to={1} />
            </Display>
          ))}
        </div>
        <Display title="Limiter" value={shown(`-${(m.limit || 0).toFixed(1)}`)}><Lamps className="w-4" colour="#ef4444" from={1 - Math.min(1, (m.limit || 0) / 12)} to={1} /></Display>
        <Display title="Out" value={shown(`${Math.round(Math.max(...outside))} dB`)}><Loud db={outside[0]} /><Loud db={outside[1]} /></Display>
        <div className="flex h-44 w-24 flex-col items-center justify-center">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Loudness</span>
          <span className="mt-1 text-3xl font-semibold tabular-nums text-white" data-testid="processor-lufs">{shown(m.lufs > -70 ? m.lufs.toFixed(1) : "–")}</span>
          <span className="text-[11px] text-zinc-400">LUFS</span>
        </div>
      </div>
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
          <Select value={form.preset in PRESETS ? form.preset : "custom"} onValueChange={(v) => PRESETS[v] && save({ on: form.on, ...preset(v) })}>
            <SelectTrigger className="w-44" aria-label="Preset" data-testid="processor-preset"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(PRESETS).map(([id, p]) => <SelectItem key={id} value={id}>{p.label}</SelectItem>)}
              <SelectItem value="custom" disabled>Your own</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Rack meters={meters} on={form.on && live} />
        <div className={`space-y-6 ${off ? "opacity-50" : ""}`}>
          <div className="grid gap-x-5 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
            {BANDS.map(([title, range], i) => (
              <div key={title} className="space-y-3" data-testid={`processor-band-${i}`}>
                <div><div className="text-[13px] font-semibold text-zinc-900">{title}</div><div className="text-[11px] text-zinc-500">{range}</div></div>
                <Knob label="Compression" name={`Compression of ${title}`} disabled={off} min={0} max={100} step={1} value={form.bands[i].amount} text={Math.round(form.bands[i].amount)} onChange={(amount) => show(band(i, { amount }))} onCommit={(amount) => save(band(i, { amount }))} />
                <Knob label="Volume" name={`Volume of ${title}`} disabled={off} min={-9} max={9} step={0.5} value={form.bands[i].gain} text={signed(form.bands[i].gain)} onChange={(gain) => show(band(i, { gain }))} onCommit={(gain) => save(band(i, { gain }))} />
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
          <p className="text-[12px] text-zinc-500">The limiter always works, also when this is off. Nothing goes out louder than -1 dB.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
