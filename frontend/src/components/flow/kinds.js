import { CalendarClock, CalendarRange, Database, Hand, Infinity as InfinityIcon, Timer, Workflow } from "lucide-react";

// One colour and icon per kind of trigger, the same on every page.
export const KINDS = {
  every: { label: "Every few minutes", hint: "On the clock, like :00, :15, :30 and :45", icon: Timer, tint: "bg-sky-50 text-sky-600", bar: "bg-sky-500" },
  times: { label: "At fixed times", hint: "For example 08:00 and 17:30", icon: CalendarClock, tint: "bg-sky-50 text-sky-600", bar: "bg-sky-500" },
  data: { label: "When data changes", hint: "A new song, or a field with a certain text", icon: Database, tint: "bg-violet-50 text-violet-600", bar: "bg-violet-500" },
  flow: { label: "With another flow", hint: "Right after it ends, or when it starts", icon: Workflow, tint: "bg-amber-50 text-amber-700", bar: "bg-amber-500" },
  always: { label: "Always on", hint: "As soon as the scene opens", icon: InfinityIcon, tint: "bg-emerald-50 text-emerald-600", bar: "bg-emerald-500" },
  manual: { label: "By hand", hint: "Only when you press Play", icon: Hand, tint: "bg-zinc-100 text-zinc-600", bar: "bg-zinc-500" },
};
// Not a trigger: when the triggers count.
export const DURING = { label: "Only during a programme", icon: CalendarRange, tint: "bg-brand-50 text-brand-600" };
export const TRIGGER_TYPES = ["every", "times", "data", "flow", "always"];

// Why a planned run starts -> which kind it is drawn as.
export const WHY = { clock: "every", every: "every", always: "always", loop: "always", repeat: "every", flow: "flow", manual: "manual" };

export const newTrigger = (type) => {
  const id = Math.random().toString(36).slice(2, 10);
  if (type === "every") return { id, type, minutes: 15 };
  if (type === "times") return { id, type, times: ["12:00"] };
  if (type === "data") return { id, type, match: "change" };
  if (type === "flow") return { id, type, on: "end" };
  return { id, type };
};
