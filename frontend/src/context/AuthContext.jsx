import { createContext, useCallback, useContext, useEffect, useState } from "react";
import api from "@/lib/api";
import { signedIn, signedOut } from "@/components/NoxdockSignIn";

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); // null = checking, false = anon, obj = user

  // Who may do everything can look at the app as an operator, editor or presenter (see lib/modes.js).
  const [view, setViewState] = useState(() => localStorage.getItem("mode"));
  const setView = useCallback((id) => {
    setViewState(id);
    if (id) localStorage.setItem("mode", id); else localStorage.removeItem("mode");
  }, []);

  useEffect(() => {
    api.get("/auth/me").then(({ data }) => { setUser(data); signedIn(); }).catch(() => setUser(false));
  }, []);

  const logout = async () => {
    signedOut();
    try { await api.post("/auth/logout"); } catch (e) {}
    setUser(false);
  };

  return <AuthCtx.Provider value={{ user, setUser, logout, view, setView }}>{children}</AuthCtx.Provider>;
}
