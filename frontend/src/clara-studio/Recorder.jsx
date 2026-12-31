import { useEffect, useRef, useState } from "react";
import { Circle, Headphones, Mic, Square } from "lucide-react";
import { say, upload } from "./connection";
import { Btn, Dialog, length } from "./parts";

/** The microphone of this computer. `onDone` gets what was recorded. */
function useMic(onDone) {
  const [on, setOn] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => { if (!on) return undefined; const t0 = Date.now(); const t = setInterval(() => setSeconds((Date.now() - t0) / 1000), 200); return () => clearInterval(t); }, [on]);
  useEffect(() => () => { const r = recorder.current; if (r?.state === "recording") { r.onstop = null; r.stop(); } r?.stream.getTracks().forEach((t) => t.stop()); }, []);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const r = new MediaRecorder(stream);
      const parts = [];
      recorder.current = r;
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); setOn(false); done.current(new Blob(parts, { type: r.mimeType })); };
      r.start(1000);
      setSeconds(0);
      setOn(true);
    } catch (e) { say(e.name === "NotAllowedError" ? "Allow the microphone to record" : "No microphone was found", true); }
  };
  return { on, seconds, start, stop: () => recorder.current?.stop() };
}

async function keep(blob, put) {
  const d = new Date();
  const title = `Voice track ${d.getHours()}.${String(d.getMinutes()).padStart(2, "0")}`;
  await put(await upload(new File([blob], `${title}.webm`), { kind: "voice" }));
  return title;
}

/** One button: record, stop, and it is in its place. `put` gets the file. `text`: also a word on the button. */
export default function Recorder({ put, text }) {
  const [busy, setBusy] = useState(false);
  const mic = useMic(async (blob) => {
    setBusy(true);
    try { say(`${await keep(blob, put)} is in the playlist`); } catch (e) { say(e.message, true); }
    setBusy(false);
  });
  if (mic.on) return <Btn onClick={mic.stop}><Square size={13} fill="#e5453a" color="#e5453a" />Stop, {Math.floor(mic.seconds)} s</Btn>;
  return <Btn round={!busy && !text} aria-label="Record a voice track" title="Record a voice track before the second item" disabled={busy} onClick={mic.start}><Circle size={15} fill="#e5453a" color="#e5453a" />{busy ? "Saving" : text}</Btn>;
}

/** Record, listen, again, and only then in its place. */
export function RecordDialog({ sub, put, onClose }) {
  const [blob, setBlob] = useState(null);
  const [busy, setBusy] = useState(false);
  const [heard, setHeard] = useState(null);
  const mic = useMic(setBlob);
  const silent = () => { heard?.pause(); setHeard(null); };
  useEffect(() => () => heard?.pause(), [heard]);
  const listen = () => { if (heard) { silent(); return; } const a = new Audio(URL.createObjectURL(blob)); a.onended = () => setHeard(null); a.play().catch(() => setHeard(null)); setHeard(a); };
  const save = async () => { silent(); setBusy(true); try { say(`${await keep(blob, put)} is saved`); onClose(); } catch (e) { say(e.message, true); setBusy(false); } };
  return (
    <Dialog title="Record a voice track" sub={sub} onClose={onClose}>
      <div className="rec-d"><span className="time n" data-testid="recorded">{length(mic.seconds)}</span>
        {mic.on ? <Btn primary onClick={mic.stop}><Square size={13} fill="#e5453a" color="#e5453a" />Stop</Btn> : <Btn primary={!blob} disabled={busy} onClick={() => { silent(); setBlob(null); mic.start(); }}><Mic size={17} />{blob ? "Record again" : "Record"}</Btn>}</div>
      <p className="dim note2">It uses the microphone that this computer uses for everything.</p>
      <div className="row g10 end">{blob && <Btn disabled={busy} onClick={listen}>{heard ? <Square size={13} fill="currentColor" /> : <Headphones size={17} />}{heard ? "Stop" : "Listen"}</Btn>}<span className="r" /><Btn onClick={onClose}>Cancel</Btn><Btn primary={!!blob} disabled={!blob || busy} onClick={save}>{busy ? "Saving" : "Save"}</Btn></div>
    </Dialog>
  );
}
