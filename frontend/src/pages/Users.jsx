import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import api, { apiErr } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { MODES } from "@/lib/modes";
import { useAuth } from "@/context/AuthContext";
import { useWorkspace } from "@/context/WorkspaceContext";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Trash2, ShieldCheck, ShieldOff, UserPlus } from "lucide-react";

const ROLES = [
  { id: "admin", label: "Admin", hint: "Can do everything, manages the users and switches between the modes. Has customers and projects of their own." },
  ...Object.entries(MODES).map(([id, m]) => ({ id, label: m.label, hint: `${m.hint} Works in your projects, or only in those of one customer.` })),
  { id: "user", label: "Own account", hint: "Can do everything, but with customers and projects of their own. Does not see yours." },
];
const EMPTY = { email: "", password: "", name: "", role: "presenter", customer_id: null };
const ALL = "all";

/** Which projects an operator, editor or presenter sees. */
function CustomerSelect({ value, customers, onChange, ...props }) {
  return (
    <Select value={value || ALL} onValueChange={(v) => v && onChange(v === ALL ? null : v)}>
      <SelectTrigger {...props}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All projects</SelectItem>
        {customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export default function Users() {
  const { user } = useAuth();
  const { customers } = useWorkspace();
  const [users, setUsers] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);

  const load = () => api.get("/users").then(({ data }) => setUsers(data)).catch(() => {});
  useEffect(() => { load(); }, []);

  const create = async () => {
    if (!form.email || !form.password) { toast.error("Email and password required"); return; }
    try { await api.post("/users", { ...form, customer_id: MODES[form.role] ? form.customer_id : null }); toast.success("User created"); setOpen(false); setForm(EMPTY); load(); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };
  const changeRole = async (id, role) => {
    try { await api.put(`/users/${id}`, { role }); toast.success("Role changed"); load(); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };
  const changeCustomer = async (id, customer_id) => {
    try { await api.put(`/users/${id}`, { customer_id }); toast.success("Access changed"); load(); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };
  const remove = async (id) => {
    try { await api.delete(`/users/${id}`); toast.success("User deleted"); load(); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };

  return (
    <AppLayout title="Users and roles" subtitle={`${users.length} user(s) — manage who can access Clara Frames`}
      actions={<PrimaryButton icon={UserPlus} data-testid="new-user-btn" onClick={() => setOpen(true)}>Add user</PrimaryButton>}>

      <div className="clara-card divide-y divide-zinc-100">
        {users.map((u, i) => (
          <motion.div key={u.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}
            data-testid={`user-row-${u.id}`} className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-3 p-4">
            <span className="h-11 w-11 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center font-semibold shrink-0">{(u.name || u.email).slice(0, 1).toUpperCase()}</span>
            <div className="flex-1 basis-[60%] sm:basis-0 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-zinc-900 truncate">{u.name || "—"}</span>
                {u.id === user?.id && <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-50 text-brand-600">You</span>}
                <span className={`text-[11px] px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${u.mfa_enabled ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"}`}>
                  {u.mfa_enabled ? <ShieldCheck className="h-3 w-3" /> : <ShieldOff className="h-3 w-3" />}{u.mfa_enabled ? "2FA on" : "2FA pending"}
                </span>
              </div>
              <div className="text-sm text-zinc-500 truncate">{u.email}{u.works_for && `, works in ${u.customer ? `the projects of ${u.customer}` : `all projects of ${u.works_for}`}`}</div>
            </div>
            {u.mine && MODES[u.role] && customers.length > 0 && <CustomerSelect value={u.customer_id} customers={customers} onChange={(v) => changeCustomer(u.id, v)}
              data-testid={`customer-of-${u.id}`} className="rounded-xl w-40 shrink-0 ml-auto" aria-label={`Customer of ${u.name || u.email}`} />}
            <Select value={u.role} onValueChange={(v) => changeRole(u.id, v)}>
              <SelectTrigger data-testid={`role-${u.id}`} className="rounded-xl w-40 shrink-0 ml-auto" aria-label={`Role of ${u.name || u.email}`}><SelectValue /></SelectTrigger>
              <SelectContent>{ROLES.map((a) => <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>)}</SelectContent>
            </Select>
            <button data-testid={`del-user-${u.id}`} disabled={u.id === user?.id} onClick={() => remove(u.id)}
              className="h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 disabled:hover:bg-transparent shrink-0"><Trash2 className="h-4 w-4" /></button>
          </motion.div>
        ))}
      </div>

      <h2 className="mt-7 mb-3 text-[15px] font-semibold text-zinc-900">What each role can do</h2>
      <dl className="clara-card divide-y divide-zinc-100" data-testid="role-guide">
        {ROLES.map((r) => (
          <div key={r.id} className="px-5 py-3 sm:flex sm:gap-4">
            <dt className="w-32 shrink-0 text-sm font-medium text-zinc-900">{r.label}</dt>
            <dd className="text-[13px] text-zinc-500">{r.hint}</dd>
          </div>
        ))}
      </dl>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add user</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Name</Label><Input data-testid="user-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Email</Label><Input data-testid="user-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Temporary password (at least 10 characters)</Label><Input data-testid="user-password" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Role</Label>
              <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                <SelectTrigger data-testid="user-role"><SelectValue /></SelectTrigger>
                <SelectContent>{ROLES.map((a) => <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-zinc-500">{ROLES.find((a) => a.id === form.role).hint}</p></div>
            {MODES[form.role] && customers.length > 0 && <div className="space-y-1.5"><Label>Customer</Label>
              <CustomerSelect data-testid="user-customer" aria-label="Customer" value={form.customer_id} customers={customers} onChange={(customer_id) => setForm({ ...form, customer_id })} />
              <p className="text-xs text-zinc-500">{form.customer_id ? "Sees only the projects of this customer." : "Sees the projects of all your customers."}</p></div>}
            <p className="text-xs text-zinc-400">The user sets up their authenticator app (2FA) on first login.</p>
            <div className="flex justify-end gap-2 pt-1">
              <SecondaryButton onClick={() => setOpen(false)}>Cancel</SecondaryButton>
              <PrimaryButton data-testid="create-user-confirm" onClick={create}>Create user</PrimaryButton>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
