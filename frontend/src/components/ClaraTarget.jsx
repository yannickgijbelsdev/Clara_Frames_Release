import { useEffect, useState } from "react";
import { SecondaryButton } from "@/components/PrimaryButton";
import { RowButton } from "@/components/shell/Overview";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { run } from "@/lib/broadcast";
import { Trash2 } from "lucide-react";

const CLARA = "https://clr.koodh.com";

// Clara makes the connection key, one for each site.


/** Which video endpoint of which Clara site gets the broadcast. */
export default function ClaraTarget({ sites, send, value, onChange }) {
  const { site, endpoint } = value;
  const [connecting, setConnecting] = useState(sites.length === 0);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [endpoints, setEndpoints] = useState(null);
  const [error, setError] = useState("");
  const known = sites.some((s) => s.id === site);

  useEffect(() => {
    if (!known) return undefined;
    let current = true;
    setEndpoints(null);
    setError("");
    send("clara_endpoints", { site }).then((found) => current && setEndpoints(found), (e) => current && setError(e.message));
    return () => { current = false; };
  }, [site, known, send]);

  const connect = async () => {
    setBusy(true);
    const id = await run(send("connect_clara", { key }));
    setBusy(false);
    if (id) { setKey(""); setConnecting(false); onChange({ site: id, endpoint: "" }); }
  };
  const disconnect = () => run(send("disconnect_clara", { site }).then(() => { onChange({ site: "", endpoint: "" }); setConnecting(sites.length < 2); }));

  if (connecting) {
    return (
      <div className="space-y-1.5">
        <Label htmlFor="clara-key">Connection key of Clara</Label>
        <div className="flex gap-2">
          <Input id="clara-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="clv_…" data-testid="clara-key"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (key.trim()) connect(); } }} />
          <SecondaryButton onClick={connect} disabled={busy || !key.trim()} data-testid="clara-connect">{busy ? "Connecting" : "Connect"}</SecondaryButton>
        </div>
        <p className="text-[12px] text-zinc-500">
          Make one in <a className="underline" href={CLARA} target="_blank" rel="noreferrer">Clara</a> under Video endpoints, Connect Clara Frames. You do this once for each site.
        </p>
        {sites.length > 0 && <RowButton onClick={() => setConnecting(false)}>Back</RowButton>}
      </div>
    );
  }
  return (
    <>
      <div className="space-y-1.5"><Label>Clara site</Label>
        <div className="flex items-center gap-2">
          <Select value={known ? site : ""} onValueChange={(id) => (id === "add" ? setConnecting(true) : onChange({ site: id, endpoint: "" }))}>
            <SelectTrigger data-testid="clara-site"><SelectValue placeholder="Choose a site" /></SelectTrigger>
            <SelectContent>
              {sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              <SelectItem value="add">Connect another site</SelectItem>
            </SelectContent>
          </Select>
          {known && <RowButton icon={Trash2} danger aria-label="Disconnect this site" title="Disconnect this site" onClick={disconnect} />}
        </div></div>
      {known && (
        <div className="space-y-1.5"><Label>Video endpoint</Label>
          {error ? <p className="text-[13px] text-rose-600">{error}</p> : (
            <Select value={endpoints ? endpoint : ""} disabled={!endpoints} onValueChange={(id) => onChange({ site, endpoint: id, name: endpoints.find((x) => x.id === id)?.name })}>
              <SelectTrigger data-testid="clara-endpoint"><SelectValue placeholder={endpoints ? "Choose a video endpoint" : "Loading"} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="new">New video endpoint</SelectItem>
                {(endpoints || []).map((x) => <SelectItem key={x.id} value={x.id}>{x.name}{x.is_live ? " (live now)" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <p className="text-[12px] text-zinc-500">While you broadcast, this endpoint shows your live picture. Viewers are about 15 seconds behind.</p>
        </div>
      )}
    </>
  );
}
