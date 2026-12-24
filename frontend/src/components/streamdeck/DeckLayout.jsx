import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Pill, RowButton, Section } from "@/components/shell/Overview";
import DeckFace from "@/components/streamdeck/DeckFace";
import KeyEditor from "@/components/streamdeck/KeyEditor";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import api, { apiErr } from "@/lib/api";
import { copyKeys, deckNames, hasProfile, modelName, places, swap } from "@/lib/streamdeck";

const POLL_MS = 2000, SHOW_MS = 20000;
const failed = (e) => toast.error(apiErr(e.response?.data?.detail));

/** The Stream Decks that the plugin found, and the layouts. What someone changes here wins from what is loaded. */
export function useDecks() {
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

function Name({ name, onSave }) {
  const [text, setText] = useState(null); // null: not being changed
  if (text === null) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <span className="truncate text-[15px] font-semibold text-zinc-900" data-testid="deck-name">{name}</span>
        <RowButton onClick={() => setText(name)} data-testid="deck-rename">Rename</RowButton>
      </div>
    );
  }
  const done = () => { if (text.trim() !== name) onSave(text.trim()); setText(null); };
  return (
    <Input autoFocus value={text} maxLength={60} aria-label="Name of this Stream Deck" className="w-64" data-testid="deck-name-input" onChange={(e) => setText(e.target.value)}
      onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") done(); if (e.key === "Escape") setText(null); }} />
  );
}

/** `decks` comes from useDecks. */
export default function DeckLayout({ connected, decks }) {
  const { data, load, save } = decks;
  const [chosen, setChosen] = useState(null);
  const [selected, setSelected] = useState(null);
  const [asked, setAsked] = useState(null); // the device that has to show the layout
  const devices = data?.devices || [];
  const device = devices.find((d) => d.id === chosen) || devices.find((d) => d.online) || devices[0];
  const isShown = device?.shown.length > 0;
  const answered = devices.find((d) => d.id === asked)?.shown.length > 0;

  useEffect(() => {
    if (!asked) return undefined;
    if (answered) { setAsked(null); return undefined; }
    const timer = setTimeout(() => { setAsked(null); toast.error("Stream Deck did not answer. Is the Stream Deck app open?"); }, SHOW_MS);
    return () => clearTimeout(timer);
  }, [asked, answered]);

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
  const names = deckNames(devices);
  const others = devices.filter((d) => d.id !== device.id && Object.keys(d.keys).length > 0);
  // Stay with this Stream Deck, also when another one comes or goes.
  const select = (at) => { setChosen(device.id); setSelected(at); };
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
    if (next !== keys) { save(device.id, next); select(to); }
  };
  const show = async () => {
    setAsked(device.id);
    try { await api.post(`/streamdeck/devices/${device.id}/show`); } catch (e) { setAsked(null); failed(e); }
  };
  const rename = async (label) => {
    try { await api.put(`/streamdeck/devices/${device.id}/name`, { label }); await load(); } catch (e) { failed(e); }
  };
  const copy = (id) => {
    save(device.id, copyKeys(devices.find((d) => d.id === id), device));
    toast.success(`Copied from ${names[id]}`, { action: { label: "Undo", onClick: () => save(device.id, keys) } });
  };
  const forget = async () => {
    try { await api.delete(`/streamdeck/devices/${device.id}`); setChosen(null); await load(); } catch (e) { failed(e); }
  };

  return (
    <Section title={devices.length > 1 ? "Your Stream Decks" : "Your Stream Deck"} hint="Click a key to choose what it does. Drag it to another place to move it.">
      {devices.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {devices.map((d) => (
            <button key={d.id} type="button" aria-pressed={d.id === device.id} onClick={() => { setChosen(d.id); setSelected(null); }}
              data-testid="deck-tab"
              className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-[13px] font-medium ${d.id === device.id ? "border-[#7380b6] bg-[#7380b6]/10 text-zinc-900" : "border-black/[0.08] text-zinc-600 hover:bg-zinc-50"}`}>
              <span className={`h-2 w-2 rounded-full ${d.online ? "bg-emerald-500" : "bg-zinc-400"}`} title={d.online ? "Connected" : "Not connected now"} />{names[d.id]}
            </button>
          ))}
        </div>
      )}
      <div className="clara-card p-5">
        <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0">
            <Name key={device.id} name={names[device.id]} onSave={rename} />
            <div className="text-[12px] text-zinc-500">{modelName(device)}, {all.keys.length} keys{all.dials.length ? ` and ${all.dials.length} dials` : ""}</div>
          </div>
          <Pill tone={now.tone}>{now.text}</Pill>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {others.length > 0 && (
              <Select value="" onValueChange={copy}>
                <SelectTrigger className="w-auto gap-2" aria-label="Copy the layout of another Stream Deck" data-testid="deck-copy"><SelectValue placeholder="Copy layout from" /></SelectTrigger>
                <SelectContent>{others.map((d) => <SelectItem key={d.id} value={d.id}>{names[d.id]}</SelectItem>)}</SelectContent>
              </Select>
            )}
            {!device.online && <RowButton onClick={forget}>Remove</RowButton>}
            {device.online && !isShown && hasProfile(device) && (
              <PrimaryButton onClick={show} disabled={asked === device.id} data-testid="deck-show">{asked === device.id ? "Waiting for Stream Deck..." : "Show on Stream Deck"}</PrimaryButton>
            )}
          </div>
        </div>

        {asked === device.id && <p className="mb-4 text-[13px] text-zinc-600">The Stream Deck app may ask if it can add the profile Clara Frames. Your own profile stays as it is.</p>}
        {device.online && now.tone === "amber" && (!hasProfile(device) || isShown) && (
          <p className="mb-4 text-[13px] text-zinc-600">In the Stream Deck app, drag “Key from Clara Frames” to every key that should follow this layout. You only do that once.</p>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <DeckFace device={device} keys={keys} flows={data.flows} selected={place} onSelect={select} onSwap={move} />
          {place
            ? <KeyEditor key={`${device.id} ${place}`} place={place} value={keys[place]} device={device} flows={data.flows} onChange={change} />
            : <p className="text-[13px] leading-relaxed text-zinc-500">Choose a key on the Stream Deck. A change is on your Stream Deck within a few seconds.</p>}
        </div>
      </div>
    </Section>
  );
}
