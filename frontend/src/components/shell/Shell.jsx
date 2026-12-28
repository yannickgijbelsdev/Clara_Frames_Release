import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Inbox, Menu, Search, X } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useWorkspace } from "@/context/WorkspaceContext";
import FloatingRail from "@/components/shell/FloatingRail";
import ProfileDock from "@/components/shell/ProfileDock";
import SearchPalette from "@/components/shell/SearchPalette";
import { MenuSwitcher, RailSwitcher } from "@/components/shell/EnvironmentMenu";
import { isActivePath, navGroups, navTestId } from "@/components/shell/nav";
import ModeSwitch from "@/components/shell/ModeSwitch";
import { brandColors, useBranding } from "@/lib/branding";
import { useMode } from "@/lib/modes";
import { LogoLockup } from "@/components/Logo";
import { TopLoadingBar } from "@/components/TopLoadingBar";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const roundButton = "relative w-12 h-12 shrink-0 rounded-full bg-white clara-soft flex items-center justify-center text-zinc-500 transition-transform hover:scale-105";

function useUnread(workspaceId, pathname) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!workspaceId) return undefined;
    let alive = true;
    const load = () => api.get(`/submissions/unread-count?workspace_id=${workspaceId}`)
      .then(({ data }) => { if (alive) setUnread(data.count || 0); }).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    window.addEventListener("submissions-changed", load);
    return () => { alive = false; clearInterval(t); window.removeEventListener("submissions-changed", load); };
  }, [workspaceId, pathname]);
  return unread;
}

/** The frame around every page: side menu, top bar and profile button. */
export default function Shell() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const mode = useMode();
  const { current, createWs } = useWorkspace();
  const branding = useBranding();
  const unread = useUnread(current, pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [newEnvOpen, setNewEnvOpen] = useState(false);
  const [envName, setEnvName] = useState("");

  const groups = useMemo(() => navGroups(user, mode).map((g) => g.map((item) => ({
    ...item,
    key: item.to,
    active: isActivePath(pathname, item.to),
    badge: item.to === "/messages" ? unread : 0,
    testId: navTestId(item.label),
  }))), [user, mode, pathname, unread]);
  const items = groups.flat();
  const here = items.find((i) => i.active)?.label || (pathname === "/settings" ? "Settings" : "");

  useEffect(() => { setMenuOpen(false); }, [pathname]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const canSearch = mode.can("edit");
  const newEnv = canSearch ? () => setNewEnvOpen(true) : null;
  const submitEnv = async () => {
    if (!envName.trim()) return;
    await createWs(envName.trim());
    setEnvName(""); setNewEnvOpen(false);
  };

  return (
    <TooltipProvider delayDuration={0}>
      <TopLoadingBar />
      {/* The colour fields (components/fields.jsx) offer these first */}
      <datalist id="brand-colors">{brandColors(branding).map((c) => <option key={c} value={c} />)}</datalist>
      <div className="h-screen flex flex-col overflow-hidden clara-canvas-bg lg:pl-[104px]" style={{ height: "100dvh" }}>
        <header className="h-20 shrink-0" data-testid="topbar">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-full flex items-center gap-3">
            <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu" data-testid="mobile-menu-btn"
              className="lg:hidden w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors">
              <Menu className="w-5 h-5" />
            </button>
            <button type="button" data-testid="logo-btn" onClick={() => nav(mode.home)} aria-label="Clara Frames, to the first page" className="shrink-0 hover:opacity-80 transition-opacity">
              <LogoLockup />
            </button>
            {here && (
              <span className="hidden md:flex items-center gap-3 min-w-0">
                <span className="h-1 w-1 rounded-full bg-zinc-300 shrink-0" />
                <span className="truncate text-[15px] font-medium text-zinc-500">{here}</span>
              </span>
            )}
            <div className="ml-auto flex items-center gap-2 sm:gap-2.5 min-w-0">
              <ModeSwitch />
              {mode.shows("/messages") && <button type="button" onClick={() => nav("/messages")} aria-label={unread ? `Messages, ${unread} unread` : "Messages"} className={`${roundButton} hidden sm:flex`}>
                <Inbox className="w-[18px] h-[18px]" />
                {unread > 0 && (
                  <span data-testid="messages-unread-badge" className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-500 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white clara-rail-badge">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </button>}
              {canSearch && <button type="button" onClick={() => setSearching(true)} aria-label="Search" data-testid="search-icon-btn" className={roundButton}>
                <Search className="w-[18px] h-[18px]" />
              </button>}
            </div>
          </div>
        </header>

        <FloatingRail layoutId="frames-rail-active" groups={groups} top={<RailSwitcher onNew={newEnv} />} className="z-40" />
        <ProfileDock />

        {/* A fresh scroll area per page, so every page opens at the top */}
        <main key={pathname} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden panel-scroll clara-page-in" data-testid="main-content-panel">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 pt-2 pb-32">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Menu on small screens */}
      {menuOpen && <div className="lg:hidden fixed inset-0 bg-black/40 z-40" onClick={() => setMenuOpen(false)} />}
      <aside inert={!menuOpen}
        className={`lg:hidden fixed top-0 left-0 h-full z-50 w-72 max-w-[85vw] bg-white border-r border-zinc-200 p-5 flex flex-col transition-transform duration-300 ease-in-out ${menuOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex justify-between items-center mb-6">
          <MenuSwitcher onNew={newEnv} />
          <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu" className="w-9 h-9 flex items-center justify-center rounded-full text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"><X className="w-5 h-5" /></button>
        </div>
        <nav className="flex-1 overflow-y-auto panel-scroll space-y-0.5">
          {items.map(({ to, label, icon: Icon, active, badge }) => (
            <NavLink key={to} to={to} className={`flex items-center gap-3 px-4 py-3 rounded-xl font-medium transition-colors ${active ? "bg-brand-500/10 text-brand-600" : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-50"}`}>
              <Icon className="w-5 h-5" /><span className="flex-1">{label}</span>
              {badge > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-brand-500 text-white text-[11px] font-bold flex items-center justify-center">{badge > 99 ? "99+" : badge}</span>}
            </NavLink>
          ))}
        </nav>
      </aside>

      {searching && canSearch && <SearchPalette onClose={() => setSearching(false)} />}

      <Dialog open={newEnvOpen} onOpenChange={setNewEnvOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>New environment</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Environment name</Label>
              <Input data-testid="env-name-input" value={envName} onChange={(e) => setEnvName(e.target.value)} placeholder="e.g. Sports Show 2026" autoFocus onKeyDown={(e) => e.key === "Enter" && submitEnv()} /></div>
            <div className="flex justify-end gap-2 pt-1">
              <SecondaryButton onClick={() => setNewEnvOpen(false)}>Cancel</SecondaryButton>
              <PrimaryButton data-testid="create-env-confirm" onClick={submitEnv}>Create</PrimaryButton>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
