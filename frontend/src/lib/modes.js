import { useMemo } from "react";
import { useAuth } from "@/context/AuthContext";

// Three ways to look at Clara Frames. The server guards the same rights (MEMBER_RIGHTS in server.py),
// this only decides what someone sees.
export const MODES = {
  operator: {
    label: "Operator", hint: "Runs the broadcast: cameras, sound, outputs, flows and every source.",
    home: "/operator", rights: ["messages", "view", "air", "studio"],
    pages: ["/operator", "/clara-studio", "/shows", "/timeline", "/screens", "/stream-deck", "/messages"],
  },
  editor: {
    label: "Editor", hint: "Makes and changes scenes, overlays, flows, forms and assets.",
    home: "/dashboard", rights: ["messages", "view", "air", "edit"],
    pages: ["/dashboard", "/scenes", "/overlays", "/now-playing", "/flows", "/shows", "/timeline", "/screens", "/forms", "/messages", "/sources", "/media", "/assets", "/fonts", "/branding", "/help"],
  },
  presenter: {
    label: "Presenter", hint: "Only reads the messages and sees which camera is live.",
    home: "/presenter", rights: ["messages"],
    pages: ["/presenter"],
  },
};

const FLOW_LIVE = /^\/flows\/[^/]+\/live$/;
const under = (pathname, page) => pathname === page || pathname.startsWith(`${page}/`);

/**
 * The mode that decides what is on screen. Admins and people with their own projects can do
 * everything and switch between the modes; for others the admin chose the mode.
 */
export function useMode() {
  const { user, view, setView } = useAuth();
  const role = user?.role;
  return useMemo(() => {
    const fixed = MODES[role] ? role : null;
    const id = fixed || (MODES[view] ? view : null);
    const mode = id ? MODES[id] : null;
    return {
      id, fixed: !!fixed, setMode: setView,
      home: mode?.home || "/dashboard",
      can: (right) => !mode || mode.rights.includes(right),
      shows: (pathname) => !mode || under(pathname, "/settings") || mode.pages.some((p) => under(pathname, p))
        || (mode.rights.includes("air") && FLOW_LIVE.test(pathname)),
    };
  }, [role, view, setView]);
}
