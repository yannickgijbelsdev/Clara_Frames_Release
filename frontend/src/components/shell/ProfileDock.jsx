import { useNavigate } from "react-router-dom";
import { LogOut, Moon, Settings, Sun, SunMoon } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { formatTime, nextChange, useTheme } from "@/lib/theme";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { initials } from "@/components/shell/Overview";

const THEME = {
  auto: { icon: SunMoon, next: "light" },
  light: { icon: Sun, next: "dark", label: "Light" },
  dark: { icon: Moon, next: "auto", label: "Dark" },
};

/** Profile button that floats in the bottom-right corner, as in Clara. */
export default function ProfileDock() {
  const nav = useNavigate();
  const { user, logout } = useAuth();
  const [theme, , mode, setMode] = useTheme();
  const name = user?.name || user?.email || "?";
  const ThemeIcon = THEME[mode].icon;
  const item = "cursor-pointer rounded-xl text-zinc-600 focus:text-zinc-900 focus:bg-zinc-100";
  const face = (size) => (user?.avatar
    ? <img src={user.avatar} alt="" className={`${size} rounded-full object-cover`} />
    : <span className={`${size} rounded-full bg-zinc-900 text-white font-semibold flex items-center justify-center`}>{initials(name)}</span>);

  return (
    <div className="fixed bottom-6 right-6 z-40 clara-dock-in" data-testid="profile-dock">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Profile: ${name}`} data-testid="account-menu"
            className="w-14 h-14 rounded-full border-4 border-white bg-zinc-900 text-white text-[15px] flex items-center justify-center shadow-[0_18px_40px_rgba(15,23,42,0.22)] transition-transform hover:scale-105 active:scale-95 clara-dock-avatar">
            {face("w-full h-full")}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={12} className="w-64 rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-lg">
          <div className="px-2 py-2 flex items-center gap-3">
            {face("w-10 h-10 shrink-0 text-sm")}
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-900 truncate">{user?.name || user?.email}</p>
              <p className="text-xs text-zinc-400 truncate">{user?.email}</p>
            </div>
          </div>
          <DropdownMenuSeparator className="bg-zinc-100" />
          <DropdownMenuItem data-testid="menu-settings" onClick={() => nav("/settings")} className={item}><Settings />Personal settings</DropdownMenuItem>
          <DropdownMenuItem data-testid="theme-toggle" onSelect={(e) => { e.preventDefault(); setMode(THEME[mode].next); }} className={item}>
            <ThemeIcon />
            <span className="flex-1">Theme</span>
            <span className="text-xs text-zinc-400 ml-3">
              {mode === "auto" ? `Auto · ${theme === "light" ? "dark" : "light"} at ${formatTime(nextChange())}` : THEME[mode].label}
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator className="bg-zinc-100" />
          <DropdownMenuItem data-testid="logout-btn" onClick={logout} className="cursor-pointer rounded-xl text-brand-600 focus:text-brand-600 focus:bg-brand-50"><LogOut />Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
