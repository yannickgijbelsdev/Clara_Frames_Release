import { useCallback, useEffect, useMemo, useState } from "react";
import api, { apiErr } from "@/lib/api";
import ClaraTarget from "@/components/ClaraTarget";
import OutputVolume from "@/components/OutputVolume";
import SoundProcessor, { ProcessingButton } from "@/components/SoundProcessor";
import VUMeter from "@/components/VUMeter";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { EmptyState, Pill, RowButton, Section } from "@/components/shell/Overview";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { meterPart } from "@/lib/studio";
import { duration, OUTPUT_STATE, run, SERVERS } from "@/lib/broadcast";
import { Pencil, Trash2 } from "lucide-react";

const ask = (method, url, data) => api.request({ method, url, data }).then((r) => r.data, (e) => { throw new Error(apiErr(e.response?.data?.detail)); });
const claraSend = (command, args) => ask("post", `/cloud/clara/${command}`, args);
const SOURCES = [["scene", "Scenes"], ["overlay", "Overlays"], ["now_playing", "Now playing"], ["video", "Videos"]];
const FORMATS = { "720p25": "720p, fine for most", "1080p25": "1080p, counts double" };
const sourceId = (s) => (s?.id ? `${s.kind}:${s.id}` : "");
const toSource = (value) => { const [kind, ...id] = value.split(":"); return { kind, id: id.join(":") }; };
const settings = ({ workspace_id, name, source, background, sound_url, format, dest }) => ({ workspace_id, name, source, background, sound_url, format, dest });
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function SourceSelect({ sources, value, onChange, testId, className }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className} data-testid={testId} aria-label="On screen"><SelectValue placeholder="Choose what to show" /></SelectTrigger>
      <SelectContent>
        {SOURCES.filter(([kind]) => sources[kind]?.length).map(([kind, label]) => (
          <SelectGroup key={kind}>
            <SelectLabel>{label}</SelectLabel>
            {sources[kind].map((s) => <SelectItem key={s.id} value={`${kind}:${s.id}`}>{s.name}</SelectItem>)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/** What the server sends now. A new picture every two seconds. */
function ServerPicture({ id, on }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!on) return undefined;
    let current = "", stopped = false, timer;
    const load = async () => {
      if (!document.hidden) {
        const blob = await api.get(`/cloud/streams/${id}/picture`, { responseType: "blob" }).then((r) => r.data, () => null);
        if (stopped) return;
        if (blob?.size) {
          const old = current;
          current = URL.createObjectURL(blob);
          setUrl(current);
          if (old) URL.revokeObjectURL(old);
        }
      }
      timer = setTimeout(load, 2000);
    };
    load();
    return () => { stopped = true; clearTimeout(timer); setUrl(""); if (current) URL.revokeObjectURL(current); };
  }, [id, on]);
  return (
    <div className="aspect-video w-full overflow-hidden rounded-xl bg-zinc-950 sm:w-48" data-testid={`cloud-picture-${id}`}>
      {url && <img src={url} alt="Live picture from the server" className="h-full w-full object-contain" />}
    </div>
  );
}

/** What the server measures, ten times a second. It comes once a second, so this runs a second behind.
    `pick` takes rows of [number, ...values] for each broadcast out of the answer. Gives the newest row of each. */
function useSound(on, address, pick) {
  const [rows, setRows] = useState({});
  useEffect(() => {
    if (!on) return undefined;
    const waiting = {}, last = {};
    let stopped = false, timer;
    const load = async () => {
      if (!document.hidden) {
        const found = await api.get(address).then((r) => r.data, () => ({}));
        if (stopped) return;
        Object.keys(waiting).forEach((id) => { if (!pick(found[id])?.length) delete waiting[id]; });
        Object.keys(found).forEach((id) => {
          const list = pick(found[id]);
          if (!list?.length) return;
          if (list[list.length - 1][0] < last[id]) last[id] = 0; // the broadcast started again
          waiting[id] = [...(waiting[id] || []), ...list.filter(([n]) => n > (last[id] || 0))].slice(-15);
          last[id] = list[list.length - 1][0];
        });
      }
      timer = setTimeout(load, 1000);
    };
    load();
    const play = setInterval(() => setRows((now) => Object.fromEntries(Object.entries(waiting).map(([id, list]) => [id, list.shift()?.slice(1) || now[id]]))), 100);
    return () => { stopped = true; clearTimeout(timer); clearInterval(play); setRows({}); };
  }, [on, address, pick]);
  return rows;
}
const pickLevels = (found) => found?.levels;
const pickProcessing = (found) => found?.processing;

function CloudProcessor({ stream, act, onClose }) {
  const live = stream.state === "running";
  const useMeters = () => useSound(live, `/cloud/sound?processing=${stream.id}`, pickProcessing)[stream.id]?.[0];
  return <SoundProcessor name={stream.name} settings={stream.processing} live={live} useMeters={useMeters} onClose={onClose}
    onChange={(settings) => act("put", `/cloud/streams/${stream.id}/processing`, settings)} />;
}

/** How many lines high the page is drawn now. The server lowers it by itself when it can't keep up. */
const drawnLines = (stream) => Math.round((stream.light ? 720 : parseInt(stream.format, 10)) * (stream.drawn ?? 1));

function StreamCard({ stream, sound, sources, onEdit, onStop, onProcessing, onChange, act }) {
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const live = stream.state === "running";
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  const [tone, label] = OUTPUT_STATE[stream.state] || OUTPUT_STATE.stopped;
  const { dest } = stream, lines = parseInt(stream.format, 10);
  const place = dest.kind === "clara" ? `Clara, ${dest.endpoint_name || "video endpoint"}` : (SERVERS.find((s) => s.url === dest.url) || SERVERS[3]).label;
  const note = stream.notes?.[stream.notes.length - 1];
  const start = async () => { setBusy(true); await act("post", `/cloud/streams/${stream.id}/start`); setBusy(false); };
  return (
    <div className="clara-card flex flex-col gap-4 p-4 sm:flex-row" data-testid={`cloud-${stream.id}`}>
      <div className="relative self-start max-sm:w-full">
        <ServerPicture id={stream.id} on={stream.on} />
        {live && <div className="absolute bottom-2 right-2 top-2 w-3" title={sound ? "Sound that goes out" : "No sound measured"} data-testid={`cloud-sound-${stream.id}`}><VUMeter left={meterPart(sound?.[0] ?? -90)} right={meterPart(sound?.[1] ?? -90)} /></div>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-zinc-900">{stream.name}</span>
          <Pill tone={tone} dot live={live}>{label}</Pill>
          <span className="text-[12px] tabular-nums text-zinc-500">{live && stream.since ? duration(stream.since) : ""}</span>
        </div>
        <div className="text-[12px] text-zinc-500">To {place} · {lines}p{live && drawnLines(stream) < lines ? <span data-testid={`cloud-lighter-${stream.id}`}>, now drawn in {drawnLines(stream)}p to keep it smooth</span> : ""}</div>
        <SourceSelect className="max-w-sm" sources={sources} value={sourceId(stream.source)} testId={`cloud-show-${stream.id}`} onChange={(v) => onChange(stream, { source: toSource(v) })} />
        <div className="flex max-w-sm items-center gap-2">
          <OutputVolume className="min-w-0 flex-1" volume={stream.volume} muted={stream.muted} name={stream.name} testId={`cloud-volume-${stream.id}`}
            onChange={(changes) => act("put", `/cloud/streams/${stream.id}/volume`, changes)} />
          <ProcessingButton on={stream.processing.on} onClick={onProcessing} testId={`cloud-processing-${stream.id}`} />
        </div>
        {stream.error && <p className="text-[12px] text-rose-600" data-testid={`cloud-error-${stream.id}`}>{stream.error}.{stream.on ? " It keeps trying." : ""}</p>}
        {live && stream.fps != null && stream.fps < 18 && (stream.drawn ?? 1) <= 0.5 && (
          <p className="text-[12px] text-rose-600" data-testid={`cloud-heavy-${stream.id}`}>This is too heavy for the server: about {Math.max(1, Math.round(stream.fps))} instead of 25 pictures per second. It already draws it as light as it can. Choose something calmer, or broadcast it from a computer with a graphics card.</p>
        )}
        {live && stream.plain && <p className="text-[12px] text-rose-600">The sound processing and the volume do not work now. The sound goes out as it is. Press Stop and Start to try again.</p>}
        {!stream.error && note && <p className="text-[12px] text-amber-700">{new Date(note.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}: {note.text}</p>}
      </div>
      <div className="flex items-start gap-2">
        <RowButton icon={Pencil} aria-label={`Edit ${stream.name}`} onClick={onEdit} />
        {stream.on
          ? <RowButton onClick={onStop} data-testid={`cloud-stop-${stream.id}`} className="!bg-rose-600 !text-white hover:!bg-rose-700">Stop</RowButton>
          : <RowButton primary disabled={busy} data-testid={`cloud-start-${stream.id}`} onClick={start}>Start</RowButton>}
      </div>
    </div>
  );
}

function StreamDialog({ stream, sources, sites, workspaceId, reload, onClose }) {
  const isNew = !stream.id;
  const on = !!stream.on;
  const [form, setForm] = useState(() => isNew ? { name: "", source: null, background: "#000000", sound_url: "", format: "720p25" } : settings(stream));
  const [to, setTo] = useState(stream.dest?.kind === "clara" ? "clara" : isNew ? "youtube" : (SERVERS.find((s) => s.url === stream.dest.url) || SERVERS[3]).id);
  const [url, setUrl] = useState(stream.dest?.url || SERVERS[0].url);
  const [key, setKey] = useState("");
  const [clara, setClara] = useState({ site: stream.dest?.site || sites[0]?.id || "", endpoint: stream.dest?.endpoint || "", name: stream.dest?.endpoint_name });
  const [busy, setBusy] = useState(false);
  const change = (changes) => setForm((f) => ({ ...f, ...changes }));
  const send = useCallback(async (command, args) => {
    const answer = await claraSend(command, args);
    if (command.endsWith("connect_clara")) await reload();
    return answer;
  }, [reload]);
  const picked = form.source && sources[form.source.kind]?.find((s) => s.id === form.source.id);

  const missing = !picked ? "Choose what to show at On screen." : to === "clara" && !on && !clara.endpoint ? "Choose a video endpoint of Clara." : "";

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    await run((async () => {
      const name = form.name.trim() || picked.name;
      let dest = { kind: "rtmp", url };
      if (to === "clara") {
        const made = clara.endpoint === "new" ? await send("add_clara_endpoint", { site: clara.site, name }) : clara;
        dest = { kind: "clara", site: clara.site, endpoint: made.id || made.endpoint, endpoint_name: made.name || "" };
        setClara({ site: dest.site, endpoint: dest.endpoint, name: dest.endpoint_name });
      }
      const data = { ...form, name, timezone, workspace_id: workspaceId, dest: on ? stream.dest : dest, key: to !== "clara" && key.trim() ? key : null };
      await ask(isNew ? "post" : "put", `/cloud/streams${isNew ? "" : `/${stream.id}`}`, data);
      await reload();
      onClose();
    })());
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isNew ? "New broadcast from the cloud" : "Edit broadcast"}</DialogTitle>
          <DialogDescription>{on ? "It is on air. Stop it first to change where it goes or its quality." : "It runs on our server and goes on when you close this page."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-1.5"><Label>On screen</Label>
            <SourceSelect sources={sources} value={sourceId(form.source)} onChange={(v) => change({ source: toSource(v) })} testId="cloud-source" /></div>
          {!on && (
            <div className="space-y-1.5"><Label>Send to</Label>
              <Select value={to} onValueChange={(v) => { setTo(v); if (v !== "clara") setUrl(SERVERS.find((s) => s.id === v).url); }}>
                <SelectTrigger data-testid="cloud-to"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SERVERS.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
                  <SelectItem value="clara">Clara Video Endpoint</SelectItem>
                </SelectContent>
              </Select></div>
          )}
          {!on && to === "custom" && (
            <div className="space-y-1.5"><Label htmlFor="cloud-url">Server address</Label>
              <Input id="cloud-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="rtmp://server/app" /></div>
          )}
          {!on && to !== "clara" && (
            <div className="space-y-1.5"><Label htmlFor="cloud-key">Stream key</Label>
              <Input id="cloud-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={stream.has_key ? "Saved. Leave empty to keep it" : ""} />
              <p className="text-[12px] text-zinc-500">Saved encrypted on our server and never shown again.</p></div>
          )}
          {!on && to === "clara" && <ClaraTarget sites={sites} send={send} value={clara} onChange={setClara} />}
          <div className="space-y-1.5"><Label htmlFor="cloud-sound">Background sound (optional)</Label>
            <Input id="cloud-sound" value={form.sound_url} onChange={(e) => change({ sound_url: e.target.value })} placeholder="https://your-radio-stream" />
            <p className="text-[12px] text-zinc-500">For example the address of your radio stream. A video from your library brings its own sound, a video inside a scene is silent.</p></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Quality</Label>
              <Select value={form.format} disabled={on} onValueChange={(format) => change({ format })}>
                <SelectTrigger data-testid="cloud-format"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(FORMATS).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label htmlFor="cloud-back">Colour behind it</Label>
              <Input id="cloud-back" type="color" className="p-1" value={form.background} onChange={(e) => change({ background: e.target.value })} /></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="cloud-name">Name</Label>
            <Input id="cloud-name" maxLength={100} value={form.name} onChange={(e) => change({ name: e.target.value })} placeholder={picked?.name || ""} /></div>
          <div className="flex items-center gap-2 pt-1">
            {!isNew && !on && <RowButton icon={Trash2} danger aria-label="Remove broadcast" onClick={() => run(ask("delete", `/cloud/streams/${stream.id}`).then(reload).then(onClose))} />}
            <p className="ml-auto text-[12px] text-amber-700" data-testid="cloud-missing">{missing}</p>
            <PrimaryButton type="submit" disabled={busy || !!missing} data-testid="cloud-save">Save</PrimaryButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Broadcasts that run on the server, so they need no computer in the studio. */
export default function CloudStreams({ workspaceId, scenes }) {
  const [cloud, setCloud] = useState(null);
  const [others, setOthers] = useState({ overlay: [], now_playing: [], video: [] });
  const [dialog, setDialog] = useState(null); // {type, id}
  const sources = useMemo(() => ({ scene: scenes, ...others }), [scenes, others]);

  const reload = useCallback(async () => {
    if (workspaceId) setCloud(await ask("get", `/cloud?workspace_id=${workspaceId}`));
  }, [workspaceId]);
  useEffect(() => {
    let stopped = false, timer;
    const loop = async () => {
      if (!document.hidden) await reload().catch(() => {});
      if (!stopped) timer = setTimeout(loop, 2000);
    };
    loop();
    return () => { stopped = true; clearTimeout(timer); };
  }, [reload]);
  useEffect(() => {
    if (!workspaceId) return;
    const get = (path) => api.get(`${path}?workspace_id=${workspaceId}`).then((r) => r.data, () => []);
    Promise.all([get("/pancartes"), get("/now-playing"), get("/media")])
      .then(([overlay, now_playing, media]) => setOthers({ overlay, now_playing, video: media.filter((m) => m.is_video) }));
  }, [workspaceId]);

  const sound = useSound(!!cloud?.streams.some((s) => s.on), "/cloud/sound", pickLevels);
  const act = (method, url, data) => run(ask(method, url, data).then(reload));
  const onChange = (stream, changes) => act("put", `/cloud/streams/${stream.id}`, { ...settings(stream), timezone, key: null, ...changes });
  const close = () => setDialog(null);
  if (!cloud) return null;
  const chosen = cloud.streams.find((s) => s.id === dialog?.id);
  const add = <SecondaryButton onClick={() => setDialog({ type: "edit" })} data-testid="cloud-add">New broadcast</SecondaryButton>;
  const waiting = cloud.server === "failed" ? "The test broadcast after the last update did not work, so a broadcast may not start." : cloud.server !== "ready" ? "The server is getting ready after an update. This takes a few minutes at most." : "";
  return (
    <Section title="From the cloud" hint="Runs on our server. Close this page or turn off your computer, it goes on until you press Stop." actions={cloud.streams.length > 0 && add}>
      {waiting && <p className="clara-card px-5 py-3 text-[13px] text-amber-700" data-testid="cloud-waiting">{waiting}</p>}
      {cloud.streams.length === 0
        ? <EmptyState title="Broadcast without a computer" hint="Send a scene, an overlay, now playing or a video to YouTube, another service or a video endpoint of Clara. You only need a browser to start it." action={add} />
        : <div className="grid gap-3 xl:grid-cols-2">{cloud.streams.map((s) => (
          <StreamCard key={s.id} stream={s} sound={sound[s.id]} sources={sources} act={act} onChange={onChange} onEdit={() => setDialog({ type: "edit", id: s.id })} onStop={() => setDialog({ type: "stop", id: s.id })} onProcessing={() => setDialog({ type: "processing", id: s.id })} />
        ))}</div>}
      {dialog?.type === "edit" && (!dialog.id || chosen) && <StreamDialog stream={chosen || {}} sources={sources} sites={cloud.clara} workspaceId={workspaceId} reload={reload} onClose={close} />}
      {dialog?.type === "processing" && chosen && <CloudProcessor stream={chosen} act={act} onClose={close} />}
      {dialog?.type === "stop" && chosen && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent>
            <DialogHeader><DialogTitle>Stop {chosen.name}?</DialogTitle><DialogDescription>Your viewers lose the picture at once.</DialogDescription></DialogHeader>
            <div className="flex justify-end gap-2">
              <SecondaryButton onClick={close}>Keep going</SecondaryButton>
              <PrimaryButton className="!bg-rose-600 hover:!bg-rose-700" data-testid="cloud-confirm-stop" onClick={() => { act("post", `/cloud/streams/${chosen.id}/stop`); close(); }}>Stop</PrimaryButton>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Section>
  );
}
