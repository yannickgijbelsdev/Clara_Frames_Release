import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const NONE = "none";

/** Which flow an empty asset shows, or none yet. */
export function AssetFlow({ value, flows, onChange, disabled, ...props }) {
  const gone = value && !flows.some((f) => f.id === value);
  return (
    <Select value={value || NONE} disabled={disabled} onValueChange={(id) => onChange(id === NONE ? null : id)}>
      <SelectTrigger aria-label="Flow of this asset" {...props}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>No flow yet</SelectItem>
        {gone && <SelectItem value={value} disabled>A flow that was deleted</SelectItem>}
        {flows.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** An asset without a file: wherever it is chosen, its flow plays. */
export function NewEmptyAsset({ workspace, flows, onClose, onMade }) {
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [flow, setFlow] = useState(null);
  const [busy, setBusy] = useState(false);
  const make = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post("/overlays/empty", { name: name.trim() || flows.find((f) => f.id === flow)?.name || "Empty asset", flow_id: flow, workspace_id: workspace });
      onMade(data);
    } catch (err) { toast.error("Could not make the asset"); setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New empty asset</DialogTitle>
          <DialogDescription>An asset without a file. Wherever you choose it, its flow plays from the start until the asset is gone.</DialogDescription>
        </DialogHeader>
        <form onSubmit={make} className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="empty-name">Name</Label>
            <Input id="empty-name" autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example Commercials" data-testid="empty-asset-name" /></div>
          <div className="space-y-1.5"><Label>Flow</Label>
            <AssetFlow value={flow} flows={flows} onChange={setFlow} data-testid="empty-asset-flow" />
            <p className="text-xs text-zinc-500">{flows.length ? "You can choose or change it later too." : <>There are no flows yet. <button type="button" className="font-medium text-brand-600" onClick={() => nav("/flows")}>Make one</button></>}</p></div>
          <div className="flex justify-end"><PrimaryButton type="submit" disabled={busy} data-testid="empty-asset-make">Make asset</PrimaryButton></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
