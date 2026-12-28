import { Building2, Check, ChevronDown, Plus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useWorkspace } from "@/context/WorkspaceContext";
import { byCustomer } from "@/lib/customers";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The projects under the name of their customer. `onNew` is only there for who manages them. */
function ProjectItems({ onNew }) {
  const nav = useNavigate();
  const { list, customers, currentWs, setCurrent } = useWorkspace();
  const groups = byCustomer(list, customers).filter((g) => g.projects.length);
  return (
    <>
      {groups.map(({ customer, projects }) => (
        <div key={customer?.id || "none"} role="group" aria-label={customer?.name || "Projects"} className="pb-1">
          <DropdownMenuLabel className="text-[12px] font-medium text-zinc-500 truncate">{customer?.name || (groups.length > 1 ? "No customer" : "Projects")}</DropdownMenuLabel>
          {projects.map((w) => (
            <DropdownMenuItem key={w.id} data-testid={`ws-item-${w.id}`} onClick={() => setCurrent(w.id)} className="cursor-pointer rounded-2xl px-3 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: w.color }} />
              <span className="flex-1 truncate">{w.name}</span>
              {currentWs?.id === w.id && <Check className="h-4 w-4 text-brand-600" />}
            </DropdownMenuItem>
          ))}
        </div>
      ))}
      {onNew && (
        <>
          <DropdownMenuSeparator className="bg-zinc-100" />
          <DropdownMenuItem data-testid="new-project-item" onClick={onNew} className="cursor-pointer rounded-2xl px-3 py-2.5 text-brand-600 font-medium">
            <Plus className="h-4 w-4" />New project
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="manage-customers-item" onClick={() => nav("/customers")} className="cursor-pointer rounded-2xl px-3 py-2.5 text-brand-600 font-medium">
            <Building2 className="h-4 w-4" />Manage customers
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

const menuClass = "w-72 max-h-[70vh] overflow-y-auto rounded-3xl border-zinc-200 bg-white p-2 shadow-[0_24px_60px_rgba(15,23,42,0.2)]";

/** The mark at the top of the side menu; opens the project switcher. */
export function RailSwitcher({ onNew }) {
  const { currentWs, currentCustomer } = useWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Switch project${currentWs ? `: ${currentWs.name}` : ""}`} data-testid="rail-switcher" title={[currentCustomer?.name, currentWs?.name].filter(Boolean).join(", ")}
          className="relative w-[46px] h-[46px] rounded-[15px] bg-zinc-100 flex items-center justify-center transition-transform active:scale-95">
          <img src="/clara-mark.png" alt="" className="h-6 w-auto object-contain" />
          <span className="absolute -right-1 -bottom-1 w-4 h-4 rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center ring-2 ring-white clara-switch-dot">
            <ChevronDown className="w-2.5 h-2.5" strokeWidth={3} />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" sideOffset={18} className={menuClass}><ProjectItems onNew={onNew} /></DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same switcher in the menu on small screens, with the current project under the name. */
export function MenuSwitcher({ onNew }) {
  const { currentWs, currentCustomer } = useWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid="workspace-switcher" aria-label={`Switch project${currentWs ? `: ${currentWs.name}` : ""}`}
          className="min-w-0 flex items-center gap-3 text-left">
          <span className="w-11 h-11 shrink-0 rounded-[15px] bg-zinc-100 flex items-center justify-center">
            <img src="/clara-mark.png" alt="" className="h-6 w-auto object-contain" />
          </span>
          <span className="min-w-0">
            <span className="block font-heading font-semibold text-zinc-900 leading-tight">Clara Frames</span>
            <span className="block truncate text-[13px] text-zinc-500">{[currentCustomer?.name, currentWs?.name || "Project"].filter(Boolean).join(", ")}</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={10} className={menuClass}><ProjectItems onNew={onNew} /></DropdownMenuContent>
    </DropdownMenu>
  );
}
