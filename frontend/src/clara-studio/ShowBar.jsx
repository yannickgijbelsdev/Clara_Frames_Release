import { useState } from "react";
import { CalendarClock, ListPlus } from "lucide-react";
import { act, say, useAnswer, useStudio } from "./connection";
import { Btn, Dialog, dayTime } from "./parts";

const hours = (show) => `${dayTime(show.from)} to ${dayTime(show.to)}`;

/** A show that already goes on changes what people hear, so this asks first. */
export function PushDialog({ show, onClose, onDone }) {
  const state = useStudio();
  const [hour] = useAnswer("hour", { key: show.key }, [show.key]);
  const onAir = state.items.filter((i) => i.state === "playing").pop();
  const push = async () => { const done = await act("push_hour", { key: show.key }); onClose(); if (done) { say(`${show.title} is in the playlist`); onDone?.(); } };
  return (
    <Dialog title="This show is live now" sub={`${show.title}, ${hours(show)}`} onClose={onClose}>
      <p className="note">Are you sure? This changes the playlist {state.on_air ? "while you are on air" : "at once"}.</p>
      {hour && <p className="dim note2">{!hour.sends ? "What is in this show would be over by now. Add something first." : <>{hour.sends === 1 ? "The last item comes" : `${hour.sends} items come`} {onAir ? `right after ${onAir.title}` : "at the top and wait for start"}. {hour.sends < hour.items.length ? "What should have played already is left out. " : ""}{state.items.some((i) => i.state === "waiting") ? hour.fed ? "What still waited of this show is replaced." : "What already waits in the playlist comes after it." : ""}</>}</p>}
      <div className="row g10 end"><Btn onClick={onClose}>Cancel</Btn><Btn primary disabled={!hour?.sends} onClick={push}>Yes, send to playlist</Btn></div></Dialog>
  );
}

/** Above the playlist: which show it is for, and the next one. That comes by itself some minutes before it starts, or with the button. */
export default function ShowBar() {
  const { shows, sync } = useStudio();
  const watch = !!sync?.watch;
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const { now, next } = shows || {};
  if (!now && !next) return null;
  const load = async () => { setBusy(true); const done = await act("load_hour", { key: next.key }); setBusy(false); if (done) say(`${next.title} is in the playlist`); };
  const comes = !next ? "" : next.loaded ? "in the playlist" : !next.full ? "nothing planned" : `loads at ${dayTime(next.from - Math.round(shows.early) + (next.from < shows.early ? 86400 : 0))}`;
  return (
    <div className="showbar" data-testid="show">
      <CalendarClock size={19} /><span className="el sb-now">{now ? <><b>{now.title}</b><span className="n dim">{hours(now)}</span></> : <b>No show now</b>}</span>
      {!watch && now && !now.loaded && now.full && <Btn onClick={() => setAsking(now)}><ListPlus size={16} />Load</Btn>}
      <span className="r" />
      {next && <span className="el sb-next"><span className="dim el">Next, {comes}</span><span className="el"><b>{next.title}</b> <span className="n dim">{hours(next)}</span></span></span>}
      {!watch && next && !next.loaded && next.full && <Btn disabled={busy} title="Put it in the playlist now" onClick={load}><ListPlus size={16} />Load now</Btn>}
      {asking && <PushDialog show={asking} onClose={() => setAsking(null)} />}
    </div>
  );
}
