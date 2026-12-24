import { Check, ChevronDown, Plus } from "lucide-react";
import { useWorkspace } from "@/context/WorkspaceContext";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function EnvironmentItems({ onNew }) {
  const { list, currentWs, setCurrent } = useWorkspace();
  return (
    <>
      <DropdownMenuLabel className="text-[12px] font-medium text-zinc-500">Environments</DropdownMenuLabel>
      {list.map((w) => (
        <DropdownMenuItem key={w.id} data-testid={`ws-item-${w.id}`} onClick={() => setCurrent(w.id)} className="cursor-pointer rounded-2xl px-3 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: w.color }} />
          <span className="flex-1 truncate">{w.name}</span>
          {currentWs?.id === w.id && <Check className="h-4 w-4 text-brand-600" />}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator className="bg-zinc-100" />
      <DropdownMenuItem data-testid="new-env-btn" onClick={onNew} className="cursor-pointer rounded-2xl px-3 py-2.5 text-brand-600 font-medium">
        <Plus className="h-4 w-4" />New environment
      </DropdownMenuItem>
    </>
  );
}

const menuClass = "w-72 max-h-[70vh] overflow-y-auto rounded-3xl border-zinc-200 bg-white p-2 shadow-[0_24px_60px_rgba(15,23,42,0.2)]";

/** The mark at the top of the side menu; opens the environment switcher. */
export function RailSwitcher({ onNew }) {
  const { currentWs } = useWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Switch environment${currentWs ? `: ${currentWs.name}` : ""}`} data-testid="rail-switcher"
          className="relative w-[46px] h-[46px] rounded-[15px] bg-zinc-100 flex items-center justify-center transition-transform active:scale-95">
          <img src="/clara-mark.png" alt="" className="h-6 w-auto object-contain" />
          <span className="absolute -right-1 -bottom-1 w-4 h-4 rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center ring-2 ring-white clara-switch-dot">
            <ChevronDown className="w-2.5 h-2.5" strokeWidth={3} />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" sideOffset={18} className={menuClass}><EnvironmentItems onNew={onNew} /></DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Name of the environment you are working in, in the top bar. */
export function EnvironmentPill({ onNew }) {
  const { currentWs } = useWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid="workspace-switcher" aria-label={`Environment: ${currentWs?.name || ""}`}
          className="h-12 min-w-0 max-w-[220px] px-4 rounded-full bg-white clara-soft flex items-center gap-2 text-sm font-medium text-zinc-700 hover:text-zinc-900 transition-colors">
          <span className="h-2 w-2 rounded-full shrink-0" style={{ background: currentWs?.color || "#7380b6" }} />
          <span className="hidden sm:block truncate">{currentWs?.name || "Environment"}</span>
          <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={10} className={menuClass}><EnvironmentItems onNew={onNew} /></DropdownMenuContent>
    </DropdownMenu>
  );
}
