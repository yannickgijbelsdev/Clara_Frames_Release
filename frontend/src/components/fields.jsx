import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

// Labelled fields for the side panels of editors.
export const Row = ({ label, children }) => <div className="space-y-1.5"><Label className="text-[13px]">{label}</Label>{children}</div>;

export function Pick({ label, value, onChange, options, testId }) {
  return (
    <Row label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger data-testid={testId}><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{options.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}</SelectContent>
      </Select>
    </Row>
  );
}

export function Range({ label, value, onChange, min, max, step = 1, unit = "", testId }) {
  return (
    <label className="block space-y-1">
      <span className="flex items-center justify-between text-[13px] font-medium text-zinc-700">{label}<span className="text-xs font-normal text-zinc-400 tabular-nums">{Math.round(value * 100) / 100}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} data-testid={testId} className="w-full accent-brand-600" />
    </label>
  );
}

export const Toggle = ({ label, checked, onChange, testId }) => (
  <label className="flex items-center justify-between gap-3 text-[13px] font-medium text-zinc-700">{label}<Switch checked={checked} onCheckedChange={onChange} data-testid={testId} /></label>
);
export const Color = ({ label, value, onChange }) => (
  <label className="flex items-center justify-between gap-3 text-[13px] font-medium text-zinc-700">{label}
    <input type="color" list="brand-colors" value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-14 rounded-lg border border-zinc-200 cursor-pointer" /></label>
);
