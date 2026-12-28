import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { apiErr } from "@/lib/api";
import { byCustomer } from "@/lib/customers";
import { MODES } from "@/lib/modes";
import AppLayout from "@/components/AppLayout";
import { CustomerDialog, DeleteProjectDialog, ProjectDialog } from "@/components/ProjectDialogs";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { useAuth } from "@/context/AuthContext";
import { useWorkspace } from "@/context/WorkspaceContext";

const count = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const iconButton = "h-9 w-9 shrink-0 flex items-center justify-center rounded-full text-zinc-400 transition-colors";

function IconButton({ icon: Icon, label, danger, onClick }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`${iconButton} ${danger ? "hover:bg-red-50 hover:text-red-600" : "hover:bg-zinc-100 hover:text-zinc-900"}`}><Icon className="h-4 w-4" /></button>
  );
}

/** The customers of this account, with the projects of each. */
export default function Customers() {
  const nav = useNavigate();
  const { user } = useAuth();
  const { list, customers, current, setCurrent, deleteCustomer, reload } = useWorkspace();
  const [dialog, setDialog] = useState(null); // { kind, project?, customer?, customerId? }
  const close = () => setDialog(null);

  useEffect(() => { reload().catch(() => {}); }, [reload]);

  const open = (project) => { setCurrent(project.id); nav("/dashboard"); };
  const removeCustomer = async (c) => {
    try { await deleteCustomer(c.id); toast.success("Customer deleted"); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };

  return (
    <AppLayout title="Customers" subtitle={`${count(customers.length, "customer", "customers")}, ${count(list.length, "project", "projects")}`}
      actions={<>
        <SecondaryButton data-testid="new-project-btn" onClick={() => setDialog({ kind: "project" })}>New project</SecondaryButton>
        <PrimaryButton data-testid="new-customer-btn" onClick={() => setDialog({ kind: "customer" })}>New customer</PrimaryButton>
      </>}>

      {customers.length === 0 && (
        <p className="clara-card p-5 mb-5 text-sm text-zinc-500">Make a customer first. Then put projects under it: new ones, or the ones below with the pencil.</p>
      )}

      <div className="grid gap-5 grid-cols-1 xl:grid-cols-2 items-start">
        {byCustomer(list, customers).map(({ customer, projects }) => (
          <section key={customer?.id || "none"} className="clara-card p-5 min-w-0" data-testid={`customer-${customer?.id || "none"}`}>
            <div className="flex items-center gap-3">
              {customer && <span className="h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center text-white font-semibold" style={{ background: customer.color }}>{customer.name.slice(0, 1).toUpperCase()}</span>}
              <div className="min-w-0 flex-1">
                <h2 className="text-[17px] font-semibold text-zinc-900 truncate">{customer?.name || "No customer"}</h2>
                <p className="text-[13px] text-zinc-500">{count(projects.length, "project", "projects")}</p>
              </div>
              <IconButton icon={FolderPlus} label={customer ? `New project for ${customer.name}` : "New project without a customer"} onClick={() => setDialog({ kind: "project", customerId: customer?.id })} />
              {customer && <IconButton icon={Pencil} label={`Edit ${customer.name}`} onClick={() => setDialog({ kind: "customer", customer })} />}
              {customer && projects.length === 0 && <IconButton icon={Trash2} danger label={`Delete ${customer.name}`} onClick={() => removeCustomer(customer)} />}
            </div>

            <ul className="mt-4 divide-y divide-zinc-100 border-t border-zinc-100">
              {projects.length === 0 && <li className="py-3 text-sm text-zinc-500">No projects yet.</li>}
              {projects.map((p) => (
                <li key={p.id} className="flex items-center gap-2 py-1.5" data-testid={`project-${p.id}`}>
                  <button type="button" onClick={() => open(p)} className="min-w-0 flex-1 flex items-center gap-3 py-2 text-left hover:opacity-80">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: p.color }} />
                    <span className="truncate text-sm font-medium text-zinc-900">{p.name}</span>
                    {p.id === current && <span className="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-brand-50 text-brand-600">Open now</span>}
                  </button>
                  <IconButton icon={Pencil} label={`Edit or move ${p.name}`} onClick={() => setDialog({ kind: "project", project: p })} />
                  {list.length > 1 && <IconButton icon={Trash2} danger label={`Delete ${p.name}`} onClick={() => setDialog({ kind: "delete", project: p })} />}
                </li>
              ))}
            </ul>

            {customer && (
              <p className="mt-3 text-[13px] text-zinc-500">
                {customer.people?.length ? `Access: ${customer.people.map((p) => `${p.name} (${MODES[p.role]?.label || p.role})`).join(", ")}` : "Nobody of this customer has access yet."}
                {user?.role === "admin" && <>{" "}<Link to="/users" className="font-medium text-brand-600 hover:underline">Manage access</Link></>}
              </p>
            )}
          </section>
        ))}
      </div>

      {dialog?.kind === "customer" && <CustomerDialog customer={dialog.customer} onClose={close} />}
      {dialog?.kind === "project" && <ProjectDialog project={dialog.project} customerId={dialog.customerId} onClose={close} />}
      {dialog?.kind === "delete" && <DeleteProjectDialog project={dialog.project} onClose={close} />}
    </AppLayout>
  );
}
