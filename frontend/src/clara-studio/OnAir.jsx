import { Fragment, useEffect, useState } from "react";
import { ArrowRight, Blend, Check, Ellipsis, Film, Hand, History as Clock, LayoutGrid, Library as Books, ListMusic, Lock, Pause, Play, Plus, ShieldAlert, ShieldCheck, Square, Trash2, TriangleAlert, X } from "lucide-react";
import { act, connection, say, useNow, useStudio } from "./connection";
import { Badge, Btn, Menu, clock, dayTime, kindName, left, length, playersOf, LETTERS, USES } from "./parts";
import StartDialog from "./StartDialog";
import { Live } from "./Video";
import { Seen } from "./Assets";
import { aboutSource } from "./Sources";
import Library from "./Library";
import MixEditor from "./MixEditor";
import ShowBar from "./ShowBar";
import Templates from "./Templates";
import Carts from "./Carts";
import History, { again } from "./History";
import { rightsOf } from "./Login";
import { LevelDialog } from "./Trim";

const closeBy = (state, item, time) => item.at > 0 && item.at - time < (state.warn ?? 3) * 60;

/** What a player shows: what started last on it, or else what is next for it. */
const inPlayer = (items, letter) => { const own = items.filter((i) => i.letter === letter); return own.filter((i) => i.state === "playing").pop() || own[0]; };

function Player({ watch, letter, films, use, item, time, onSettings, onLevel, onStart, onMix, target }) {
  if (!item) return <div className="P empty" {...target}><div className="row"><span className="L">{letter}</span><div className="el name"><div className="pt dim">Empty</div>{use.length < USES.length && <div className="el">{USES.filter(([u]) => use.includes(u)).map(([, label]) => label).join(", ")}</div>}</div>{onSettings && <Menu icon={Ellipsis} label={`More for player ${letter}`} options={[["What this player plays", onSettings]]} />}</div><div className="time n">--:--</div><div className="bar" /><div className="row g8"><button type="button" className="play" disabled aria-label={`Play ${letter}`}><Play size={19} fill="currentColor" /></button><button type="button" className="stop" disabled aria-label={`Stop ${letter}`}><Square size={15} fill="currentColor" /></button></div></div>;
  const playing = item.state === "playing" || item.state === "stopping";
  const loop = item.kind === "emergency";
  const emergency = loop || (item.dog && playing);
  const total = item.seconds - item.offset;
  const rest = playing ? Math.max(0, item.end - time) : total;
  const done = playing ? Math.min(1, Math.max(0, (item.offset + time - item.at) / item.seconds)) : item.offset / item.seconds;
  const live = item.kind === "live";
  const intro = playing && item.intro ? item.intro - item.offset - (time - item.at) : 0;
  const under = loop ? `Since ${clock(item.at)}` : item.state === "paused" ? "Paused" : item.file === "error" || item.file === "gone" ? "File cannot play" : item.file === "new" ? "Loading" : item.trouble || (item.source ? aboutSource(item.source) : item.artist || kindName[item.kind]);
  return (
    <div className={`P ${playing ? "on" : ""} ${emergency ? "em" : ""}`} data-testid={`player-${letter}`} {...target}>
      <div className="row">
        <span className="L">{letter}</span>
        <div className="el name"><div className="el pt">{item.title}{!playing && item.asset && <Film className="hasclip" size={15} aria-label="Has a video" />}</div><div className="el dim">{under}</div></div>
        {emergency && <span className="eml">Emergency/Watchdog</span>}
        {!emergency && <Menu icon={Ellipsis} label={`More for player ${letter}`} options={watch ? [item.media && ["Listen on headphones", () => act("preview", { media: item.media })]] : [
          !playing && ["Start time", onStart], !playing && ["Mix with the one before", onMix], item.media && ["Listen on headphones", () => act("preview", { media: item.media })],
          !playing && ["Remove", () => act("remove", { id: item.id })], item.media && item.kind !== "news" && ["Level", onLevel], onSettings && ["What this player plays", onSettings]]} />}
      </div>
      <div className="time n">{loop || (live && playing) ? length(time - item.at) : live ? "Live" : left(rest)}{intro > 0 && <span className="intro">Intro {Math.ceil(intro)}</span>}{playing && item.asset && <Seen key={`${item.asset_at ? item.ad : item.id}${item.asset.id}`} asset={item.asset} at={item.asset_at || item.at - item.offset} />}{films && playing && !item.asset && (item.film || item.source?.picture) && <Live media={item.source ? item.id : item.media} label={`The picture of ${item.title}`} />}</div>
      <div className="bar"><i style={{ width: `${(live || loop ? (playing ? 1 : 0) : done) * 100}%` }} /></div>
      <div className="row g8">
        {playing
          ? <button type="button" className="play" aria-label={`Pause ${item.title}`} disabled={emergency || live || item.state === "stopping"} onClick={() => act("pause", { id: item.id })}><Pause size={19} fill="currentColor" /></button>
          : <button type="button" className="play" aria-label={`Play ${item.title}`} onClick={() => act("play", { id: item.id })}><Play size={19} fill="currentColor" /></button>}
        <button type="button" className="stop" aria-label={`Stop ${item.title}`} disabled={!playing && item.state !== "paused"} onClick={() => act("stop_item", { id: item.id })}><Square size={15} fill="currentColor" /></button>
      </div>
    </div>
  );
}

/** The one thing that matters next: a hard start, the end of a countdown, or where the music stops. */
function Count({ state, time }) {
  const { items, emergency, guard } = state;
  if (guard?.over) {
    return (
      <div className="count"><ShieldAlert size={40} color="#e5453a" />
        <div className="el"><div className="pt el">Clara Studio took over</div><div className="dim el">{guard.heard ? `${guard.name} can be heard again` : `${guard.name} is silent`}. Started at {clock(guard.over.started)}</div></div>
        <Btn primary className="r" onClick={() => act("give_back")}>Back to {guard.name}<ArrowRight size={17} /></Btn></div>
    );
  }
  if (emergency) {
    return (
      <div className="count"><ShieldAlert size={40} color="#e5453a" />
        <div><div className="pt">{emergency.test ? "This is a test of the watchdog" : emergency.empty ? "Nothing was left to play" : `No sound${emergency.letter ? ` from player ${emergency.letter}` : ""} since ${clock(emergency.since)}`}</div>
          <div className="dim">{emergency.title ? `${emergency.title} was silent. ` : ""}{items.some((i) => i.dog) ? "The template of the watchdog" : "Emergency music"} started at {clock(emergency.started)}{emergency.empty ? ". Add music and it goes on by itself" : ""}</div></div>
        {(!emergency.empty || items.some((i) => !i.dog && i.state === "waiting")) && <Btn primary className="r" onClick={() => act("back_to_playlist")}>Back to playlist<ArrowRight size={17} /></Btn>}</div>
    );
  }
  const ends = guard?.only && items.filter((i) => i.state === "playing").pop();
  if (ends) return <div className="count"><span className="cn n">{left(ends.end - time)}</span><div className="el"><div className="pt el">until {guard.name} is on air</div><div className="dim el">The players only guard. {ends.title} is the last one</div></div></div>;
  if (guard?.only) {
    return (
      <div className="count"><ShieldCheck size={40} />
        <div className="el"><div className="pt el">{guard.heard ? `${guard.name} is on air` : `${guard.name} is silent for ${guard.quiet} seconds`}</div><div className="dim el">The players only guard. They start when it stays silent</div></div></div>
    );
  }
  const counting = items.find((i) => i.ends && i.end > time);
  const hard = items.find((i) => i.hard && i.state === "waiting" && i.note !== "missed" && i.at > time);
  const first = counting && (!hard || counting.at < hard.at) ? counting : hard;
  if (first) {
    const to = first.ends ? first.end : first.at;
    const before = items[items.indexOf(first) - 1];
    const text = before?.short > 1 && before.state !== "stopping" ? `${before.title} fades out ${left(before.short)} early` : before?.note === "skipped" ? `${before.title} is skipped` : "On time";
    return (
      <div className={`count ${!first.ends && (first.ad || first.news) && closeBy(state, first, time) ? "soon" : ""}`}><span className="cn n">{left(to - time)}</span>
        <div className="el"><div className="pt el">until {first.ends ? clock(first.end) : first.ad ? "the commercials" : first.title}</div>
          <div className="dim">{first.ends ? (first.state === "playing" ? `${first.title} is counting` : `${first.title} starts at ${clock(first.at)}`) : `Hard start at ${clock(first.at)}`}</div></div>
        <span className="r ok"><Check size={17} />{text}</span></div>
    );
  }
  const live = items.filter((i) => i.kind === "live" && i.state === "playing").pop();
  if (live) {
    const after = items[items.indexOf(live) + 1];
    return (
      <div className="count"><span className="cn n">{length(time - live.at)}</span>
        <div className="el"><div className="pt el">{live.source ? `${live.title} is live` : "Live"}</div><div className="dim">{after ? `${after.title} waits for Next` : "Nothing comes after it"}</div></div>
        <Btn primary={!!after} className="r" disabled={!after} onClick={() => act("play")}>Next<ArrowRight size={17} /></Btn></div>
    );
  }
  const sure = items.filter((i) => i.sure && i.kind !== "live" && !i.dog);
  const last = sure[sure.length - 1];
  if (!last) {
    return <div className="count"><span className="cn n dim">00:00</span><div><div className="pt">Nothing is playing</div><div className="dim">{items.length ? "Press play on a player" : "Add music to the playlist"}</div></div>
      {items.length > 0 && <Btn primary className="r" onClick={() => act("play")}><Play size={16} fill="currentColor" />Start</Btn>}</div>;
  }
  const next = items.slice(items.indexOf(last) + 1).find((i) => !i.dog);
  const soon = last.end - time < 60 && !next;
  return (
    <div className="count"><span className="cn n">{left(last.end - time)}</span>
      <div className="el"><div className="pt el">{next?.sure ? `until ${next.title}` : next ? `until it stops after ${last.title}` : "until the playlist is empty"}</div><div className="dim">{next?.sure ? `Live at ${clock(next.at)}` : next ? `${next.title} waits for start` : `Plays until ${clock(last.end)}`}</div></div>
      {soon && <span className="r ok"><TriangleAlert size={17} />Add more music</span>}
      <Btn className={soon ? "" : "r"} disabled={!items.some((i) => i.state === "waiting")} onClick={() => act("play")}>Next<ArrowRight size={17} /></Btn></div>
  );
}

export const note = (i) => (i.trouble ? i.trouble : i.note === "skipped" ? "Skipped, no time" : i.note === "missed" ? "Hard start was missed" : i.short > 1 && i.kind !== "emergency" && i.state !== "stopping" ? `Fades out ${left(i.short)} early`
  : i.state === "paused" ? "Paused" : i.file === "error" || i.file === "gone" ? "File cannot play" : i.dog ? "Watchdog" : i.note === "filled" ? "Gap is filled" : i.note === "after ads" ? "After the commercials" : i.ends ? `Ends ${clock(i.ends)}` : "");

const PARTS = { in: "Pub in", between: "In between", out: "Pub out" };
const OPEN = "clara-studio-database";
const RECORDS = ["mix", "database"]; // beside the playlist of a computer that only monitors and records
const SIDES = [["database", "Database"], ["mix", "Mix editor"], ["carts", "Carts"], ["history", "History"]];

/** What was heard last stays in sight, above the playlist. Drag it back to play it again. */
function Last({ item, onDrag, onMore }) {
  return (
    <div className="R air last" data-testid="last" title="This was played last. Drag it into the playlist to play it again" {...again(item, onDrag)}>
      <span className="n faint">{clock(item.at)}</span><button type="button" className="more" aria-label="Open the history" title="Open the history" onClick={onMore}><Clock size={17} /></button>
      <span className="el two-lines"><b className="el">{item.title}</b><span className="el dim">{item.artist || kindName[item.kind]}</span></span><span className="dim el">Played last</span>
      <button type="button" className="more" aria-label={`Add ${item.title} at the end`} title="Add at the end" disabled={!item.there} onClick={() => act("add", { media: [item.media] })}><Plus size={18} /></button>
    </div>
  );
}

const watchFirst = () => !!connection.view.state?.sync?.watch;

export default function OnAir({ go }) {
  const state = useStudio();
  const time = useNow();
  const [start, setStart] = useState(null);
  const [level, setLevel] = useState(null);
  const [side, setSide] = useState(() => { const kept = localStorage.getItem(OPEN); return kept === "closed" ? "" : SIDES.some(([id]) => id === kept) ? kept : watchFirst() ? "mix" : "database"; }); // what is beside the playlist
  const [asked, setAsked] = useState(null); // {id, first} of the item to mix, see MixEditor
  const [drag, setDrag] = useState(null); // {id} of the playlist or {media} of the database
  const [over, setOver] = useState(null);
  const [picked, setPicked] = useState([]); // ids of the playlist
  const [menu, setMenu] = useState(null); // {x, y, item}
  const [templates, setTemplates] = useState(false);
  const { items } = state;
  const watch = !!state.sync?.watch;
  const sides = SIDES.filter(([id]) => !watch || RECORDS.includes(id));
  const own = (i) => !watch || i.kind === "voice"; // what may change from here
  const chosenIds = picked.filter((id) => items.some((i) => i.id === id && i.state !== "playing" && i.state !== "stopping" && own(i)));
  const removeItems = (ids) => {
    if (!ids.length) return;
    connection.send("remove", { ids }).then(() => { setPicked([]); say(`${ids.length > 1 ? `${ids.length} items are` : `${items.find((i) => i.id === ids[0])?.title} is`} out of the playlist. Ctrl+Z brings it back`); }, (e) => say(e.message, true));
  };
  const together = (item) => (item.ad ? items.filter((i) => i.ad === item.ad && i.state === "waiting").map((i) => i.id) : [item.id]); // commercials are one block
  const pick = (e, item, n) => {
    if (e.shiftKey && picked.length) {
      const from = items.findIndex((i) => i.id === picked[picked.length - 1]);
      setPicked([...items.slice(Math.min(from, n), Math.max(from, n) + 1).map((i) => i.id).filter((id) => id !== items[from]?.id), ...(items[from] ? [items[from].id] : [])]);
    } else if (e.ctrlKey || e.metaKey) setPicked((l) => (l.includes(item.id) ? l.filter((x) => !together(item).includes(x)) : [...l, ...together(item)]));
    else { setPicked(together(item)); setAsked({ id: item.id, first: true }); }
  };
  useEffect(() => {
    const key = (e) => {
      if (e.target.closest?.("input, textarea, select, [role=dialog]") || start) return;
      if ((e.key === "Delete" || e.key === "Backspace") && chosenIds.length) { e.preventDefault(); removeItems(chosenIds); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && state.undo) { e.preventDefault(); act("undo"); }
      else if (e.key === "Escape") { setPicked([]); setMenu(null); }
    };
    const close = () => setMenu(null);
    window.addEventListener("keydown", key); window.addEventListener("click", close); window.addEventListener("blur", close);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("click", close); window.removeEventListener("blur", close); };
  });
  const { count, use } = playersOf(state);
  const chosen = items.find((i) => i.id === start);
  const firstFree = items.find((i) => i.state === "waiting")?.id || null;
  // Commercials and news light up some minutes before they start, as a whole block.
  const near = (i) => { const from = i.ad ? items.find((x) => x.ad === i.ad) : i.news ? i : null; return !!from && i.state === "waiting" && closeBy(state, from, time); };
  const waits = (i, n) => n > 0 && i.state === "waiting" && !i.sure && !items[n - 1].linked;
  const last = picked[picked.length - 1];
  const show = (what) => { setSide(what); setAsked(last ? { id: last, first: true } : null); localStorage.setItem(OPEN, what || "closed"); };
  const mix = (id) => { show("mix"); setAsked({ id }); };
  const tabs = () => <><div className="seg sides">{sides.map(([id, label]) => <button type="button" key={id} className={side === id ? "on" : ""} aria-pressed={side === id} onClick={() => show(id)}>{label}</button>)}</div>
    <span className="r" /><Btn round aria-label={`Close ${side === "mix" ? "the mix editor" : side === "carts" ? "the carts" : side === "history" ? "the history" : "the database"}`} onClick={() => show("")}><X size={18} /></Btn></>;
  const dragged = (what) => { setDrag(what); if (!what) setOver(null); };
  const drop = (before) => {
    if (drag?.media) act("add", { media: [drag.media], before });
    else if (drag?.source) act("add_live", { source: drag.source, before });
    else if (drag && drag.id !== before) act("move", { id: drag.id, before });
    setDrag(null); setOver(null);
  };
  const onMenu = items.find((i) => i.id === menu?.id);
  const free = onMenu && own(onMenu) && onMenu.state !== "playing" && onMenu.state !== "stopping";
  // Something that is dragged goes before this item. What plays stays first.
  const target = (item, name) => {
    const before = !item ? null : item.state === "waiting" ? item.id : firstFree;
    return {
      onDragOver: (e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); if (over !== name) setOver(name); },
      onDrop: (e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); drop(before); },
      ...(over === name && drag ? { "data-over": true } : {}),
    };
  };
  return (
    <>
      <div className="four" data-count={count}>{LETTERS.slice(0, count).map((l, n) => {
        const item = inPlayer(items, l);
        return <Player key={l} watch={watch} letter={l} films={state.films} use={use[n]} onSettings={rightsOf(state).includes("settings") && (() => go("settings", "players"))} onLevel={() => setLevel(item.id)} item={item} time={time} target={target(item, l)} onStart={() => setStart(item.id)} onMix={() => mix(item.id)} />;
      })}</div>
      <Count state={state} time={time} />
      <div className={`duo ${side ? "with" : ""}`}>
        <section className="pane" aria-label="Playlist">
          <div className="H"><h1>Playlist</h1><span className="r" />
            {chosenIds.length > 0 && <Btn data-testid="remove" onClick={() => removeItems(chosenIds)}><Trash2 size={16} />{chosenIds.length > 1 ? `Remove ${chosenIds.length}` : "Remove"}</Btn>}
            {!watch && <Btn data-testid="templates" onClick={() => setTemplates(true)}><ListMusic size={17} />Templates</Btn>}
            {!watch && <Btn onClick={() => act("add_live")}><Hand size={16} />Live</Btn>}
            {!side && <><Btn data-testid="open-database" onClick={() => show("database")}><Books size={17} />Database</Btn><Btn data-testid="open-mix" onClick={() => show("mix")}><Blend size={17} />Mix editor</Btn>{!watch && <><Btn data-testid="open-carts" onClick={() => show("carts")}><LayoutGrid size={17} />Carts</Btn><Btn data-testid="open-history" onClick={() => show("history")}><Clock size={17} />History</Btn></>}</>}</div>
          <ShowBar />
          {state.last && !watch && <Last item={state.last} onDrag={dragged} onMore={() => show("history")} />}
          <div className="rows" data-testid="playlist" {...target(null, "end")}>
            {!items.length && <p className="hint">The playlist is empty. Drag music here from the database, or plan shows in the scheduler.</p>}
            {items.map((i, n) => {
              const can = i.state === "waiting" && own(i);
              const open = () => can && !watch && (i.media || i.source) && setStart(i.id);
              const before = items.slice(0, n).reverse().find((x) => x.slot);
              const begins = before && i.slot && i.slot !== before.slot && state.shows?.slots[i.slot];
              return (
                <Fragment key={i.id}>{begins && <div className="begins"><b className="el">{begins.title}</b><span className="n dim">{dayTime(begins.from)} to {dayTime(begins.to)}</span></div>}
                <div role="button" tabIndex={0} data-testid={`item-${n}`} draggable={can} className={`R air ${i.state === "playing" ? "now" : ""} ${i.kind === "emergency" || i.dog ? "emr" : ""} ${i.dog && can ? "later" : ""} ${picked.includes(i.id) ? "picked" : ""} ${i.note === "skipped" ? "skip" : ""} ${near(i) ? "soon" : ""} ${i.news ? "ad first last" : i.ad ? "ad" : ""} ${i.ad && items[n - 1]?.ad !== i.ad ? "first" : ""} ${i.ad && items[n + 1]?.ad !== i.ad ? "last" : ""}`}
                  aria-pressed={picked.includes(i.id)} onClick={(e) => pick(e, i, n)} onDoubleClick={open} onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === "Enter") open(); if (e.target === e.currentTarget && e.key === " ") { e.preventDefault(); pick(e, i, n); } }}
                  onContextMenu={(e) => { e.preventDefault(); if (!picked.includes(i.id)) setPicked(together(i)); setMenu({ x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 260), id: i.id }); }}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", i.title); setDrag({ id: i.id }); }} onDragEnd={() => { setDrag(null); setOver(null); }} {...target(i, i.id)}>
                  <span className={`n ${i.hard || i.ends ? "strong" : i.sure ? "dim" : "faint"}`}>{clock(i.at)}</span>
                  <Badge item={i} fixed={!!i.ad && items[n + 1]?.ad === i.ad} onLink={!watch && n < items.length - 1 && i.kind !== "emergency" ? (on) => act("link", { id: i.id, on }) : null} />
                  <span className="el two-lines"><b className="el">{i.title}</b><span className="el dim">{i.part && i.part !== "spot" ? PARTS[i.part] : i.source ? aboutSource(i.source) : i.artist || kindName[i.kind]}</span></span>
                  {(i.hard || i.ends) && i.state === "waiting" && i.note !== "missed" ? <span className="hs"><Lock size={14} />{i.ends ? `Ends ${clock(i.ends)}` : "Hard start"}</span> : <span className="dim el">{note(i) || (waits(i, n) ? "Waits for start" : "")}</span>}
                  <span className="n ra">{i.kind === "live" ? "" : length(i.seconds - i.offset)}</span>
                </div></Fragment>
              );
            })}
            {state.more > 0 && <p className="hint">{state.more} more</p>}
          </div>
        </section>
        {side === "database" && <Library tabs={tabs} onDrag={dragged} />}
        {side === "mix" && <MixEditor ask={asked} tabs={tabs} />}
        {side === "carts" && !watch && <Carts tabs={tabs} />}
        {side === "history" && !watch && <History tabs={tabs} onDrag={dragged} />}
      </div>
      {onMenu && <div className="pop at" role="menu" style={{ left: menu.x, top: menu.y }}>{[
        !watch && onMenu.state === "waiting" && (onMenu.media || onMenu.source) && ["Start time", () => setStart(onMenu.id)],
        own(onMenu) && onMenu.state === "waiting" && onMenu.id !== firstFree && ["Play next", () => act("move", { id: onMenu.id, before: firstFree })],
        free && items.indexOf(onMenu) > 0 && onMenu.media && ["Mix with the one before", () => mix(onMenu.id)],
        onMenu.media && ["Listen on headphones", () => act("preview", { media: onMenu.media })],
        onMenu.media && onMenu.kind !== "news" && own(onMenu) && ["Level", () => setLevel(onMenu.id)],
        free && onMenu.part === "spot" && ["Remove only this commercial", () => act("save_ad_block", { key: onMenu.ad, spots: items.filter((i) => i.ad === onMenu.ad && i.part === "spot" && i.id !== onMenu.id).map((i) => i.media) })],
        free && onMenu.ad ? ["Remove the block", () => removeItems(chosenIds.length ? chosenIds : together(onMenu))] : free && [chosenIds.length > 1 ? `Remove ${chosenIds.length}` : "Remove", () => removeItems(chosenIds.length ? chosenIds : [onMenu.id])],
      ].filter(Boolean).map(([label, run]) => <button type="button" role="menuitem" key={label} onClick={run}>{label}</button>)}</div>}
      {templates && <Templates onClose={() => setTemplates(false)} />}
      {level && <LevelDialog id={level} onClose={() => setLevel(null)} />}
      {chosen && <StartDialog key={chosen.id} item={chosen} before={items[items.indexOf(chosen) - 1]} onClose={() => setStart(null)} />}
    </>
  );
}
