import { createContext, useContext, useEffect, useState, useCallback } from "react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

const Ctx = createContext(null);
export const useWorkspace = () => useContext(Ctx);

export function WorkspaceProvider({ children }) {
  const { user } = useAuth();
  const [list, setList] = useState(null); // the projects; null: not known yet
  const [customers, setCustomers] = useState([]);
  const [current, setCurrentState] = useState(null);

  const load = useCallback(async () => {
    const [{ data }, { data: known }] = await Promise.all([api.get("/workspaces"), api.get("/customers")]);
    setList(data); setCustomers(known);
    setCurrentState((prev) => {
      const saved = localStorage.getItem("ws");
      const pick = data.find((w) => w.id === prev) || data.find((w) => w.id === saved) || data[0];
      return pick?.id || null;
    });
  }, []);

  useEffect(() => { if (user && !user.security_actions?.length) load().catch(() => {}); }, [user, load]);

  const setCurrent = (id) => { setCurrentState(id); localStorage.setItem("ws", id); };

  const createWs = async (project) => {
    const { data } = await api.post("/workspaces", project);
    setList((l) => [...l, data]); setCurrent(data.id); return data;
  };
  const updateWs = async (id, change) => {
    await api.put(`/workspaces/${id}`, change);
    setList((l) => l.map((w) => (w.id === id ? { ...w, ...change } : w)));
  };
  const createCustomer = async (customer) => {
    const { data } = await api.post("/customers", customer);
    setCustomers((l) => [...l, data.customer]); setList((l) => [...l, data.project]);
  };
  const updateCustomer = async (id, change) => {
    await api.put(`/customers/${id}`, change);
    setCustomers((l) => l.map((c) => (c.id === id ? { ...c, ...change } : c)));
  };
  const deleteCustomer = async (id) => {
    await api.delete(`/customers/${id}`);
    setCustomers((l) => l.filter((c) => c.id !== id));
  };
  /** Null takes the branding away. */
  const saveBranding = async (id, branding) => {
    const saved = branding ? (await api.put(`/workspaces/${id}/branding`, branding)).data : (await api.delete(`/workspaces/${id}/branding`), null);
    setList((l) => l.map((w) => (w.id === id ? { ...w, branding: saved } : w)));
  };
  const deleteWs = async (id) => {
    await api.delete(`/workspaces/${id}`);
    setList((l) => {
      const nl = l.filter((w) => w.id !== id);
      setCurrentState((cur) => (cur === id ? nl[0]?.id || null : cur));
      return nl;
    });
  };

  const projects = list || [];
  const currentWs = projects.find((w) => w.id === current) || null;
  const currentCustomer = customers.find((c) => c.id === currentWs?.customer_id) || null;
  return (
    <Ctx.Provider value={{
      list: projects, loaded: !!list, current, currentWs, setCurrent, createWs, updateWs, saveBranding, deleteWs, reload: load,
      customers, currentCustomer, createCustomer, updateCustomer, deleteCustomer,
    }}>
      {children}
    </Ctx.Provider>
  );
}
