import { useNavigate } from "react-router-dom";
import { Check, ChevronDown, Clapperboard, LayoutGrid, MessageSquareText, PencilRuler, UserCog } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { MODES, useMode } from "@/lib/modes";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const ICONS = { all: LayoutGrid, operator: Clapperboard, editor: PencilRuler, presenter: MessageSquareText };
const CHOICES = [{ id: "all", label: "All", hint: "Every page of Clara Frames." }, ...Object.entries(MODES).map(([id, m]) => ({ id, label: m.label, hint: m.hint }))];

/** The button in the top bar to look at Clara Frames as an operator, editor or presenter, for who may do everything. */
export default function ModeSwitch() {
  const nav = useNavigate();
  const { user } = useAuth();
  const { id, fixed, setMode } = useMode();
  if (fixed) return null;
  const now = CHOICES.find((c) => c.id === (id || "all"));
  const Icon = ICONS[now.id];
  const choose = (next, to) => {
    setMode(next === "all" ? null : next);
    nav(to || MODES[next]?.home || "/dashboard");
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid="mode-switch" aria-label={`Change mode, now ${now.label}`}
          className="h-12 shrink-0 rounded-full bg-white clara-soft pl-3.5 pr-3 sm:pl-4 inline-flex items-center gap-2 text-[13px] font-medium text-zinc-700 hover:text-zinc-900 transition-colors">
          <Icon className="w-[18px] h-[18px] text-zinc-500" />
          <span className="hidden sm:inline">{now.id === "all" ? "Mode: All" : now.label}</span>
          <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={10} collisionPadding={16} className="w-80 max-w-[calc(100vw-2rem)] rounded-3xl border-zinc-200 bg-white p-2 shadow-[0_24px_60px_rgba(15,23,42,0.2)]">
        <DropdownMenuLabel className="text-[12px] font-medium text-zinc-500">Mode</DropdownMenuLabel>
        {CHOICES.map((c) => {
          const ItemIcon = ICONS[c.id];
          return (
            <DropdownMenuItem key={c.id} data-testid={`mode-${c.id}`} onClick={() => choose(c.id)} className="cursor-pointer items-start rounded-2xl px-3 py-2.5 gap-3">
              <ItemIcon className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
              <span className="min-w-0 flex-1"><span className="block font-medium text-zinc-900">{c.label}</span><span className="block text-xs text-zinc-500">{c.hint}</span></span>
              {c.id === now.id && <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />}
            </DropdownMenuItem>
          );
        })}
        {user?.role === "admin" && (
          <>
            <DropdownMenuSeparator className="bg-zinc-100" />
            <DropdownMenuItem data-testid="mode-assign" onClick={() => choose("all", "/users")} className="cursor-pointer rounded-2xl px-3 py-2.5 gap-3 font-medium text-brand-600">
              <UserCog className="h-4 w-4" />Assign roles
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
