import {
  Activity, CircleHelp, Database, FileText, Image as ImageIcon, Inbox, LayoutDashboard, LayoutGrid, MonitorPlay,
  Package, PanelTop, RadioTower, Type, Users, Workflow,
} from "lucide-react";

// Groups are split by a thin line in the side menu.
export const navGroups = (user) => [
  [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  ],
  [
    { to: "/scenes", label: "Scenes", icon: MonitorPlay },
    { to: "/overlays", label: "Overlays", icon: PanelTop },
    { to: "/flows", label: "Flows", icon: Workflow },
    { to: "/timeline", label: "Timeline", icon: Activity },
    { to: "/studio", label: "Studio", icon: RadioTower },
    { to: "/stream-deck", label: "Stream Deck", icon: LayoutGrid },
  ],
  [
    { to: "/forms", label: "Forms", icon: FileText },
    { to: "/messages", label: "Messages", icon: Inbox },
  ],
  [
    { to: "/sources", label: "API Sources", icon: Database },
    { to: "/assets", label: "Assets", icon: Package },
    { to: "/fonts", label: "Fonts", icon: Type },
    { to: "/media", label: "Media", icon: ImageIcon },
  ],
  [
    { to: "/help", label: "vMix Help", icon: CircleHelp },
    ...(user?.role === "admin" ? [{ to: "/users", label: "Users", icon: Users }] : []),
  ],
];

export const isActivePath = (pathname, to) => pathname === to || pathname.startsWith(`${to}/`);

export const navTestId = (label) => `nav-${label.toLowerCase().replace(/\s+/g, "-")}`;
