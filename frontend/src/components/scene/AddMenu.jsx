import { useState } from "react";
import { Film, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LOGO_TOOL, TOOLS, toolGroups } from "@/lib/elementDefs";

/** One button that holds everything you can put in a scene. */
export default function AddMenu({ logo, onAdd, onAddFlow }) {
  const [open, setOpen] = useState(false);
  const pick = (fn) => { setOpen(false); fn(); };
  const groups = toolGroups(logo ? [...TOOLS, LOGO_TOOL] : TOOLS).map((g) => ({ ...g, tools: g.tools.map((t) => ({ ...t, run: () => onAdd(t.type) })) }));
  groups[groups.length - 1].tools.unshift({ type: "flow", label: "Flow", icon: Film, run: onAddFlow });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-testid="add-menu" className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-full bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors">
          <Plus className="h-4 w-4" />Add
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl p-4 space-y-4">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="text-xs font-medium text-zinc-500 mb-1.5">{g.title}</div>
            <div className="grid grid-cols-3 gap-1.5">
              {g.tools.map((t) => (
                <button key={t.type} type="button" data-testid={`add-${t.type}`} onClick={() => pick(t.run)}
                  className="min-h-[72px] flex flex-col items-center justify-center gap-1.5 rounded-xl border border-zinc-100 px-1.5 py-2 text-center text-xs font-medium leading-tight text-zinc-700 hover:bg-zinc-50 transition-colors">
                  <t.icon className="h-5 w-5 text-brand-600" />{t.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
