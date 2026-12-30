import { useState } from "react";
import { Download, Info, Volume2, VolumeX } from "lucide-react";
import { connection } from "./connection";
import { sound, useSound } from "./sound";
import { Btn, Dialog } from "./parts";

/** What is only possible with the program, for somebody who uses Clara Studio in the browser. */
export function NeedsProgram({ children }) {
  return (
    <section className="needs" role="note" data-testid="needs-program">
      <Info size={22} />
      <div className="grow"><b>You cannot add sound cards in the browser</b>
        <p className="dim">{children || "This is also not possible for headphones with their own sound card, microphones as an input, mixing consoles of Axia, DHD or Lawo, screens and folders. For that you need the program on a Windows computer."}</p></div>
      {connection.cloud?.download && <a className="btn" href={connection.cloud.download}><Download size={17} />Download for Windows</a>}
    </section>
  );
}

/** The sound of what is on air, in this browser. */
export function Listen() {
  const { on, volume, playing } = useSound();
  const [open, setOpen] = useState(false);
  if (!on || !playing) return <Btn primary onClick={() => sound.turn(true)}><VolumeX size={17} />Turn on the sound</Btn>;
  return (
    <>
      <Btn round aria-label="Sound in this browser" title="Sound in this browser" onClick={() => setOpen(true)}><Volume2 size={18} /></Btn>
      {open && <Dialog title="Sound in this browser" sub="Streams do not change when you turn this down" onClose={() => setOpen(false)}>
        <div className="fld"><span>Volume</span><span className="sl long"><input type="range" autoFocus aria-label="Volume" min={0} max={100} step={1} value={Math.round(volume * 100)} style={{ "--v": `${volume * 100}%` }} onChange={(e) => sound.setVolume(Number(e.target.value) / 100)} /><span className="n">{Math.round(volume * 100)}%</span></span></div>
        <p className="dim note2">The browser plays on the sound card that your computer uses for everything. While you listen to something before it is on air, you do not hear what is on air.</p>
        <div className="row g10 end"><Btn onClick={() => { sound.turn(false); setOpen(false); }}>Turn off</Btn><span className="r" /><Btn primary onClick={() => setOpen(false)}>Done</Btn></div></Dialog>}
    </>
  );
}
