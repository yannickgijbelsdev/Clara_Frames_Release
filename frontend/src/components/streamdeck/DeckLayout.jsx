import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Pill, RowButton, Section } from "@/components/shell/Overview";
import DeckFace from "@/components/streamdeck/DeckFace";
import KeyEditor from "@/components/streamdeck/KeyEditor";
import api, { apiErr } from "@/lib/api";
import { hasProfile, modelName, places, swap } from "@/lib/streamdeck";

const POLL_MS = 2000, SHOW_MS = 20000;
const failed = (e) => toast.error(apiErr(e.response?.data?.detail));

/** The Stream Decks that the plugin found, and the layouts. What someone changes here wins from what is loaded. */
function useDevices() {
  const [data, setData] = useState(null);
  const edits = useRef({ count: 0, saving: 0, last: Promise.resolve() });
  const load = useCallback(async () => {
    const { count, saving } = edits.current;
    const { data: fresh } = await api.get("/streamdeck/devices");
    if (!saving && count === edits.current.count) setData(fresh);
  }, []);
  useEffect(() => {
    let timer, stopped = false;
    const round = async () => {
      if (!document.hidden) await load().catch(() => {});
      if (!stopped) timer = setTimeout(round, POLL_MS);
    };
    round();
    return () => { stopped = true; clearTimeout(timer); };
  }, [load]);

  const save = (id, keys) => {
    const e = edits.current;
    e.count += 1;
    e.saving += 1;
    setData((d) => ({ ...d, devices: d.devices.map((x) => (x.id === id ? { ...x, keys } : x)) }));
    // One after the other, so the newest layout is also the last one that arrives.
    e.last = e.last.then(() => api.put(`/streamdeck/devices/${id}/keys`, { keys })).catch(failed).finally(() => { e.saving -= 1; });
  };
  return { data, load, save };
}

function status(device, filled) {
  const on = new Set(device.shown);
  if (!device.online) return { tone: "neutral", text: "Not connected now" };
  if (!on.size) return { tone: "amber", text: "Not on your Stream Deck yet" };
  if (filled.some((place) => !on.has(place))) return { tone: "amber", text: "Partly on your Stream Deck" };
  return { tone: "green", text: "On your Stream Deck" };
}

export default function DeckLayout({ connected }) {
  const { data, load, save } = useDevices();
  const [chosen, setChosen] = useState(null);
  const [selected, setSelected] = useState(null);
  const [asked, setAsked] = useState(null); // the device that has to show the layout
  const devices = data?.devices || [];
  const device = devices.find((d) => d.id === chosen) || devices.find((d) => d.online) || devices[0];
  const isShown = device?.shown.length > 0;

  useEffect(() => {
    if (!asked) return undefined;
    if (isShown) { setAsked(null); return undefined; }
    const timer = setTimeout(() => { setAsked(null); toast.error("Stream Deck did not answer. Is the Stream Deck app open?"); }, SHOW_MS);
    return () => clearTimeout(timer);
  }, [asked, isShown]);

  if (!data) return null;
  if (!device) {
    return (
      <Section title="Your Stream Deck">
        <div className="clara-card p-8 text-center text-sm text-zinc-500" data-testid="deck-none">
          {connected ? "Looking for your Stream Deck. Plug it in and keep the Stream Deck app open." : "Install the plugin and connect this computer. Your Stream Deck then appears here, and you choose what every key does."}
        </div>
      </Section>
    );
  }

  const { keys } = device;
  const all = places(device);
  const place = [...all.keys, ...all.dials].includes(selected) ? selected : null;
  const now = status(device, Object.keys(keys));
  const change = (value) => {
    const next = { ...keys, [place]: value };
    if (!value) delete next[place];
    save(device.id, next);
  };
  const move = (from, to) => {
    const next = swap(keys, from, to);
    if (next !== keys) { save(device.id, next); setSelected(to); }
  };
  const show = async () => {
    setAsked(device.id);
    try { await api.post(`/streamdeck/devices/${device.id}/show`); } catch (e) { setAsked(null); failed(e); }
  };
  const forget = async () => {
    try { await api.delete(`/streamdeck/devices/${device.id}`); setChosen(null); await load(); } catch (e) { failed(e); }
  };

  return (
    <Section title="Your Stream Deck" hint="Click a key to choose what it does. Drag it to another place to move it.">
      {devices.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {devices.map((d) => (
            <button key={d.id} type="button" aria-pressed={d.id === device.id} onClick={() => { setChosen(d.id); setSelected(null); }}
              className={`h-9 rounded-full border px-4 text-[13px] font-medium ${d.id === device.id ? "border-[#7380b6] bg-[#7380b6]/10 text-zinc-900" : "border-black/[0.08] text-zinc-600 hover:bg-zinc-50"}`}>{d.name}</button>
          ))}
        </div>
      )}
      <div className="clara-card p-5">
        <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-zinc-900" data-testid="deck-name">{device.name}</div>
            <div className="text-[12px] text-zinc-500">{modelName(device)}, {all.keys.length} keys{all.dials.length ? ` and ${all.dials.length} dials` : ""}</div>
          </div>
          <Pill tone={now.tone}>{now.text}</Pill>
          <div className="ml-auto flex gap-2">
            {!device.online && <RowButton onClick={forget}>Remove</RowButton>}
            {device.online && !isShown && hasProfile(device) && (
              <PrimaryButton onClick={show} disabled={!!asked} data-testid="deck-show">{asked ? "Waiting for Stream Deck..." : "Show on Stream Deck"}</PrimaryButton>
            )}
          </div>
        </div>

        {asked && <p className="mb-4 text-[13px] text-zinc-600">The Stream Deck app may ask if it can add the profile Clara Frames. Your own profile stays as it is.</p>}
        {device.online && now.tone === "amber" && (!hasProfile(device) || isShown) && (
          <p className="mb-4 text-[13px] text-zinc-600">In the Stream Deck app, drag “Key from Clara Frames” to every key that should follow this layout. You only do that once.</p>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <DeckFace device={device} keys={keys} flows={data.flows} selected={place} onSelect={setSelected} onSwap={move} />
          {place
            ? <KeyEditor key={`${device.id} ${place}`} place={place} value={keys[place]} device={device} flows={data.flows} onChange={change} />
            : <p className="text-[13px] leading-relaxed text-zinc-500">Choose a key on the Stream Deck. A change is on your Stream Deck within a few seconds.</p>}
        </div>
      </div>
    </Section>
  );
}
