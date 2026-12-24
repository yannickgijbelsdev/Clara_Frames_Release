import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import api, { apiErr, BACKEND } from "@/lib/api";
import AppLayout from "@/components/AppLayout";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { ListCard, ListRow, Pill, RowButton, Section } from "@/components/shell/Overview";
import DeckLayout, { useDecks } from "@/components/streamdeck/DeckLayout";
import { Input } from "@/components/ui/input";
import { deckNames } from "@/lib/streamdeck";

const download = `${BACKEND || ""}/api/streamdeck/download`;
// The Stream Deck app opens these links and hands them to the plugin.
const connectLink = (key) => `streamdeck://plugins/message/com.koodh.clara-frames/connect#${key}`;
const WAIT_MS = 15000;

const KEYS = [
  ["Input", "Live, with a fade or in preview, with the live picture on the key. Red is live, green is preview."],
  ["Cut, fade or black", "Puts the preview live, or fades to black. Or lets the Studio cut to who is speaking."],
  ["Overlay", "Shows or hides a scene in the broadcast."],
  ["Stream or recording", "Starts at once and shows the time. Hold the key for a second to stop."],
  ["Sound", "Mutes an input. On a dial you also turn the volume."],
  ["Flow", "Next, previous, one overlay, on time, continue, end or stop."],
];

const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  const i = y.findIndex((n, at) => n !== (x[at] || 0));
  return i >= 0 && (x[i] || 0) < y[i];
};

function Step({ n, title, children, action }) {
  return (
    <div className="clara-card flex flex-col p-5">
      <div className="text-[12px] font-medium text-zinc-500">Step {n}</div>
      <div className="mt-1 text-[15px] font-semibold text-zinc-900">{title}</div>
      <p className="mb-4 mt-1 text-[13px] leading-relaxed text-zinc-500">{children}</p>
      {action && <div className="mt-auto">{action}</div>}
    </div>
  );
}

export default function StreamDeck() {
  const [decks, setDecks] = useState([]);
  const [newest, setNewest] = useState(null);
  const [made, setMade] = useState(null); // {id, key, late}: the key that is being connected
  const [busy, setBusy] = useState(false);
  const devices = useDecks();
  const timer = useRef(null);

  const load = useCallback(() => api.get("/streamdeck/keys").then(({ data }) => { setDecks(data); return data; }), []);
  useEffect(() => {
    load().catch((e) => toast.error(apiErr(e.response?.data?.detail)));
    api.get("/streamdeck/version").then(({ data }) => setNewest(data.version)).catch(() => {});
    return () => clearTimeout(timer.current);
  }, [load]);

  // The plugin uses its key as soon as it gets it.
  const waitFor = (id, until) => {
    timer.current = setTimeout(async () => {
      const list = await load().catch(() => []);
      if (list.find((d) => d.id === id)?.last_used_at) { setMade(null); setBusy(false); toast.success("Your Stream Deck is connected"); return; }
      if (Date.now() > until) { setMade((m) => m && { ...m, late: true }); setBusy(false); }
      waitFor(id, until);
    }, 1500);
  };

  const connect = async () => {
    clearTimeout(timer.current);
    setBusy(true);
    try {
      if (made) await api.delete(`/streamdeck/keys/${made.id}`);
      const { data } = await api.post("/streamdeck/keys");
      setMade(data);
      window.location.href = connectLink(data.key);
      waitFor(data.id, Date.now() + WAIT_MS);
    } catch (e) { setBusy(false); toast.error(apiErr(e.response?.data?.detail)); }
  };

  const disconnect = async (id) => {
    try { await api.delete(`/streamdeck/keys/${id}`); await load(); toast.success("Disconnected"); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };
  const copy = () => navigator.clipboard.writeText(made.key).then(() => toast.success("Copied"), () => toast.error("Select the key and copy it"));

  const deviceNames = deckNames(devices.data?.devices || []);
  const decksOf = (id) => (devices.data?.devices || []).filter((d) => d.key_id === id).map((d) => deviceNames[d.id]).join(", ");
  const connected = decks.filter((d) => d.last_used_at);
  return (
    <AppLayout title="Stream Deck" subtitle="Control the Studio and your flows with the keys of an Elgato Stream Deck.">
      <div className="space-y-7">
        <div className="grid gap-3 md:grid-cols-3">
          <Step n={1} title="Install the plugin" action={<a href={download} download><PrimaryButton data-testid="deck-download">Download plugin</PrimaryButton></a>}>
            Open the file on the computer with your Stream Deck. It needs the Stream Deck app 7.1 or newer, on Windows or a Mac.
          </Step>
          <Step n={2} title="Connect this computer" action={<SecondaryButton onClick={connect} disabled={busy} data-testid="deck-connect">{busy ? "Waiting for Stream Deck..." : "Connect this computer"}</SecondaryButton>}>
            Do this once on every computer with a Stream Deck. Clara Frames then finds all Stream Decks on that computer.
          </Step>
          <Step n={3} title="Choose your keys">
            Every Stream Deck appears below with its own layout. Click a key, choose what it does and put the layout on your Stream Deck.
          </Step>
        </div>

        {made?.late && (
          <div className="clara-card space-y-3 p-5" data-testid="deck-by-hand">
            <p className="text-sm text-zinc-600">Stream Deck did not answer. Is the plugin installed? You can also put “Key from Clara Frames” on a key in the Stream Deck app, open “Use a key” and paste this. It is shown only now.</p>
            <div className="flex gap-2">
              <Input readOnly value={made.key} aria-label="Key for Stream Deck" className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <SecondaryButton onClick={copy}>Copy</SecondaryButton>
            </div>
          </div>
        )}

        <DeckLayout connected={connected.length > 0} decks={devices} />

        {connected.length > 0 && (
          <Section title="Connected computers" count={connected.length} hint="A new password disconnects them all.">
            <ListCard>
              {connected.map((d) => {
                const old = newest && d.version && older(d.version, newest);
                return (
                  <ListRow key={d.id} title={decksOf(d.id) || "No Stream Deck seen yet"} meta={`Connected on ${when(d.created_at)}, last used ${when(d.last_used_at)}`} testId={`deck-${d.id}`}>
                    {old && <Pill tone="amber">Update available</Pill>}
                    <RowButton onClick={() => disconnect(d.id)}>Disconnect</RowButton>
                  </ListRow>
                );
              })}
            </ListCard>
          </Section>
        )}

        <Section title="What the keys do" hint="You can also drag these actions to a key in the Stream Deck app, next to your other plugins.">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {KEYS.map(([title, body]) => (
              <div key={title} className="clara-card p-5">
                <div className="text-[14px] font-semibold text-zinc-900">{title}</div>
                <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">{body}</p>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </AppLayout>
  );
}
