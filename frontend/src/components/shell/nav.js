import {
  Activity, Building2, CircleHelp, Clapperboard, Database, Disc3, FileText, Image as ImageIcon, Inbox, LayoutDashboard, ListMusic, MonitorPlay,
  Package, Palette, PanelTop, RadioTower, Tv, Type, Users, Workflow,
} from "lucide-react";
import ElgatoIcon from "./ElgatoIcon";

const MODE_PAGES = {
  operator: { to: "/operator", label: "Operator", icon: Clapperboard },
  presenter: { to: "/presenter", label: "Presenter", icon: Inbox },
};

// Groups are split by a thin line in the side menu. `mode` comes from useMode.
export const navGroups = (user, mode) => [
  MODE_PAGES[mode.id] ? [MODE_PAGES[mode.id]] : [],
  ...allGroups(user).map((group) => group.filter((item) => mode.shows(item.to))),
].filter((group) => group.length);

const allGroups = (user) => [
  [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  ],
  [
    { to: "/scenes", label: "Scenes", icon: MonitorPlay },
    { to: "/overlays", label: "Overlays", icon: PanelTop },
    { to: "/now-playing", label: "Now playing", icon: Disc3 },
    { to: "/flows", label: "Flows", icon: Workflow },
    { to: "/timeline", label: "Timeline", icon: Activity },
    { to: "/screens", label: "Screens", icon: Tv },
    { to: "/studio", label: "Studio", icon: RadioTower },
    { to: "/clara-studio", label: "Clara Studio", icon: ListMusic },
    { to: "/stream-deck", label: "Stream Deck", icon: ElgatoIcon },
  ],
  [
    { to: "/forms", label: "Forms", icon: FileText },
    { to: "/messages", label: "Messages", icon: Inbox },
  ],
  [
    { to: "/branding", label: "Branding", icon: Palette },
    { to: "/sources", label: "API Sources", icon: Database },
    { to: "/assets", label: "Assets", icon: Package },
    { to: "/fonts", label: "Fonts", icon: Type },
    { to: "/media", label: "Media", icon: ImageIcon },
  ],
  [
    { to: "/customers", label: "Customers", icon: Building2 },
    { to: "/help", label: "vMix Help", icon: CircleHelp },
    ...(user?.role === "admin" ? [{ to: "/users", label: "Users", icon: Users }] : []),
  ],
];

// A show is one kind of flow, so its page belongs to Flows in the menu.
export const isActivePath = (pathname, to) => pathname === to || pathname.startsWith(`${to}/`) || (to === "/flows" && pathname.startsWith("/shows/"));

export const navTestId = (label) => `nav-${label.toLowerCase().replace(/\s+/g, "-")}`;
