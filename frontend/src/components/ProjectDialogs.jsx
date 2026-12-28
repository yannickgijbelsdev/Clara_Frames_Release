import { useState } from "react";
import { toast } from "sonner";
import { apiErr } from "@/lib/api";
import { PROJECT_COLORS } from "@/lib/customers";
import { useWorkspace } from "@/context/WorkspaceContext";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const NONE = "none";

function useSave(onClose) {
  const [busy, setBusy] = useState(false);
  const save = async (work, done) => {
    setBusy(true);
    try { const out = await work(); toast.success(done); onClose(out); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); setBusy(false); }
  };
  return [busy, save];
}

function Colors({ value, onChange }) {
  return (
    <div className="space-y-1.5"><Label>Colour</Label>
      <div className="flex flex-wrap gap-2">
        {PROJECT_COLORS.map((c) => (
          <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={value === c} onClick={() => onChange(c)}
            className={`h-8 w-8 rounded-full transition-transform hover:scale-110 ${value === c ? "ring-2 ring-offset-2 ring-brand-500" : ""}`} style={{ background: c }} />
        ))}
      </div>
    </div>
  );
}

function Form({ title, hint, action, busy, disabled, onClose, onSubmit, children }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className={hint ? "" : "sr-only"}>{hint || title}</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!busy && !disabled) onSubmit(); }}>
          {children}
          <div className="flex justify-end gap-2 pt-1">
            <SecondaryButton type="button" onClick={() => onClose()}>Cancel</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy || disabled} data-testid="dialog-confirm">{action}</PrimaryButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Makes a project, or changes the name, colour or customer of `project`. */
export function ProjectDialog({ project, customerId = null, onClose }) {
  const { customers, createWs, updateWs } = useWorkspace();
  const [name, setName] = useState(project?.name || "");
  const [color, setColor] = useState(project?.color || PROJECT_COLORS[0]);
  const [customer, setCustomer] = useState((project ? project.customer_id : customerId) || NONE);
  const [busy, save] = useSave(onClose);
  const submit = () => {
    const value = { name: name.trim(), color, customer_id: customer === NONE ? null : customer };
    return project ? save(() => updateWs(project.id, value), "Project saved") : save(() => createWs(value), "Project created");
  };
  return (
    <Form title={project ? "Edit project" : "New project"} action={project ? "Save" : "Create"} busy={busy} disabled={!name.trim()} onClose={onClose} onSubmit={submit}>
      <div className="space-y-1.5"><Label htmlFor="project-name">Project name</Label>
        <Input id="project-name" data-testid="project-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sports Show 2026" autoFocus /></div>
      <div className="space-y-1.5"><Label>Customer</Label>
        <Select value={customer} onValueChange={(v) => v && setCustomer(v)}>
          <SelectTrigger data-testid="project-customer" aria-label="Customer"><SelectValue /></SelectTrigger>
          <SelectContent>
            {customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            <SelectItem value={NONE}>No customer</SelectItem>
          </SelectContent>
        </Select>
        {project && customer !== (project.customer_id || NONE) && <p className="text-xs text-zinc-500">Everything in the project moves along. Links and screens keep working.</p>}</div>
      <Colors value={color} onChange={setColor} />
    </Form>
  );
}

/** Makes a customer with a first project, or changes the name or colour of `customer`. */
export function CustomerDialog({ customer, onClose }) {
  const { createCustomer, updateCustomer } = useWorkspace();
  const [name, setName] = useState(customer?.name || "");
  const [project, setProject] = useState("Main project");
  const [color, setColor] = useState(customer?.color || PROJECT_COLORS[0]);
  const [busy, save] = useSave(onClose);
  const submit = () => (customer
    ? save(() => updateCustomer(customer.id, { name: name.trim(), color }), "Customer saved")
    : save(() => createCustomer({ name: name.trim(), color, project: project.trim() }), "Customer created"));
  return (
    <Form title={customer ? "Edit customer" : "New customer"} action={customer ? "Save" : "Create"} busy={busy} disabled={!name.trim() || !project.trim()} onClose={onClose} onSubmit={submit}>
      <div className="space-y-1.5"><Label htmlFor="customer-name">Customer name</Label>
        <Input id="customer-name" data-testid="customer-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoFocus /></div>
      {!customer && <div className="space-y-1.5"><Label htmlFor="first-project">First project</Label>
        <Input id="first-project" data-testid="first-project" value={project} maxLength={100} onChange={(e) => setProject(e.target.value)} />
        <p className="text-xs text-zinc-500">You can add more projects later.</p></div>}
      <Colors value={color} onChange={setColor} />
    </Form>
  );
}

/** Deleting a project can't be undone, so its name has to be typed. */
export function DeleteProjectDialog({ project, onClose }) {
  const { deleteWs } = useWorkspace();
  const [typed, setTyped] = useState("");
  const [busy, save] = useSave(onClose);
  return (
    <Form title={`Delete ${project.name}?`} action="Delete project" busy={busy} disabled={typed.trim() !== project.name.trim()} onClose={onClose}
      hint="All scenes, overlays, flows, screens, forms, messages and sources in this project are deleted, and its links stop working. This cannot be undone."
      onSubmit={() => save(() => deleteWs(project.id), "Project deleted")}>
      <div className="space-y-1.5"><Label htmlFor="delete-name">Type <span className="font-semibold">{project.name}</span> to confirm</Label>
        <Input id="delete-name" data-testid="delete-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus /></div>
    </Form>
  );
}
