import { useEffect, useState } from "react";
import { act, useConnection } from "./connection";
import { Btn, Dialog } from "./parts";

const LATER = "clara-studio-later";
const DAY = 24 * 3600e3;
const LOOK = 10 * 60e3;
export const newer = (a, b) => { const [p, q] = [a, b].map((v) => String(v || "0").split(".").map(Number)); for (let i = 0; i < 4; i += 1) if ((p[i] || 0) !== (q[i] || 0)) return (p[i] || 0) > (q[i] || 0); return false; };
const read = () => { try { return JSON.parse(localStorage.getItem(LATER)) || {}; } catch { return {}; } };
const script = (page) => [...page.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")).find((s) => /\/main\.[^/]*\.js$/.test(s));

/** Another version of this page is on the website than the one that is open. */
function useNewPage(on) {
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (!on || found) return undefined;
    const own = script(document);
    const look = async () => {
      if (!own || document.hidden) return;
      try {
        const now = script(new DOMParser().parseFromString(await (await fetch("/", { cache: "no-store" })).text(), "text/html"));
        if (now && now !== own) setFound(true);
      } catch { /* no internet: the next time */ }
    };
    const t = setInterval(look, LOOK);
    document.addEventListener("visibilitychange", look);
    look();
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [on, found]);
  return found;
}

/** A line at the bottom when there is something new. The program has downloaded it already: only installing stops the radio for a moment. */
export default function Update({ may, download, latest }) {
  const { state, version } = useConnection();
  const [online, setOnline] = useState("");
  const [later, setLater] = useState(read);
  const [sure, setSure] = useState(false);
  const page = useNewPage(!!latest);
  const { update } = state;
  const old = !("update" in state); // a program that cannot update itself yet
  useEffect(() => {
    if (!latest || !old) return undefined;
    const look = () => latest().then(setOnline, () => {});
    look();
    const t = setInterval(look, LOOK);
    return () => clearInterval(t);
  }, [latest, old]);
  if (update?.busy) return <div className="veil"><div className="dlg"><h1>Clara Studio {update.version} is installed</h1><p className="dim note2">The windows close and open again by themselves. This takes about a minute. The playlist then goes on where it should be.</p></div></div>;
  const byHand = old && online && newer(online, version) ? online : "";
  const found = may ? update?.version || byHand : "";
  const hidden = later.version === found && Date.now() < later.until;
  const on = state.editions.filter((e) => (e.here ? state.on_air : e.on_air)).map((e) => e.name);
  const wait = () => { const l = { version: found, until: Date.now() + DAY }; localStorage.setItem(LATER, JSON.stringify(l)); setLater(l); };
  if (found && !hidden) {
    return (
      <div className="upd" role="status" data-testid="update">
        <span className="el"><b>Clara Studio {found} is ready</b><span className="dim">{byHand ? `This computer has version ${version}. Close Clara Studio before you install it.` : "Installing takes about a minute."}</span></span>
        <span className="r" /><Btn onClick={wait}>Later</Btn>
        {byHand ? <a className="btn pri" href={download} download>Download</a> : <Btn primary onClick={() => (on.length ? setSure(true) : act("install_update"))}>Update</Btn>}
        {sure && <Dialog title="Update while you are on air?" onClose={() => setSure(false)}>
          <p className="dim note2">{on.join(" and ")} {on.length > 1 ? "are" : "is"} on air now. The radio and every stream are silent for about a minute. After that the playlist goes on where it should be.</p>
          <div className="row g10 end"><span className="r" /><Btn onClick={() => setSure(false)}>Cancel</Btn><Btn primary onClick={() => { setSure(false); act("install_update"); }}>Stop the radio and update</Btn></div></Dialog>}
      </div>
    );
  }
  return page ? <div className="upd" role="status" data-testid="new-page"><span className="el"><b>This page has a new version</b><span className="dim">The radio plays on.</span></span><span className="r" /><Btn primary onClick={() => window.location.reload()}>Refresh</Btn></div> : null;
}
