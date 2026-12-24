import { useState } from "react";
import { face, fits, KINDS, NEO, places } from "@/lib/streamdeck";

// Drawn after the real thing, so it stays dark in the light theme too.
const BODY = "#1b1b1f", KEY = "#09090b", LINE = "#34343b";
const WIDTH = { 1: 200, 2: 260, 3: 330, 4: 420, 5: 500 };

function Key({ place, item, round, selected, fontSize, drag, setDrag, onSelect, onDrop, label }) {
  const over = drag?.over === place && drag.from !== place;
  const Icon = item?.icon;
  return (
    <button type="button" onClick={() => onSelect(place)} draggable={!!item} data-testid={`deck-key-${place}`}
      aria-label={`${label}: ${item ? item.words : "empty"}`} aria-pressed={selected}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", place); e.dataTransfer.effectAllowed = "move"; setDrag({ from: place }); }}
      onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drag.over !== place) setDrag({ ...drag, over: place }); }}
      onDrop={(e) => { e.preventDefault(); if (drag) onDrop(drag.from, place); setDrag(null); }}
      onDragEnd={() => setDrag(null)}
      style={{ background: KEY, borderColor: selected || over ? "#7380b6" : LINE, opacity: drag?.from === place ? 0.4 : 1 }}
      className={`group flex aspect-square w-full min-w-0 flex-col items-center justify-center gap-[6%] overflow-hidden border-2 p-[6%] outline-none transition-[border-color,box-shadow,opacity] focus-visible:ring-4 focus-visible:ring-[#7380b6]/40 ${round ? "rounded-full" : "rounded-[16%]"} ${selected ? "ring-4 ring-[#7380b6]/30" : ""}`}>
      {item ? (
        <>
          <Icon className="h-[34%] w-[34%] shrink-0" style={{ color: item.todo ? "#8a8a94" : "#fff" }} strokeWidth={1.8} />
          <span className="line-clamp-2 w-full break-words text-center font-medium leading-tight" style={{ color: item.todo ? "#fbbf24" : "#fff", fontSize }}>{item.words}</span>
        </>
      ) : <span className="text-lg font-light" style={{ color: "#6b6b76" }} aria-hidden>+</span>}
    </button>
  );
}

/** The Stream Deck as it lies on the desk. Click a key to choose what it does, drag it to move it. */
export default function DeckFace({ device, keys, flows, selected, onSelect, onSwap }) {
  const [drag, setDrag] = useState(null);
  const all = places(device);
  const draw = (place, label, round) => (
    <Key key={place} place={place} label={label} round={round} item={keys[place] && KINDS[keys[place].kind] ? face(keys[place], device, flows) : null}
      selected={selected === place} fontSize={`clamp(7px, ${11 / device.columns}cqw, 12px)`} drag={drag && (fits(place, keys[drag.from]) && fits(drag.from, keys[place]) ? drag : null)}
      setDrag={setDrag} onSelect={onSelect} onDrop={onSwap} />
  );
  return (
    <div className="mx-auto w-full rounded-[28px] p-[4%] shadow-lg" style={{ background: BODY, maxWidth: WIDTH[device.columns] || 680, containerType: "inline-size" }} data-testid="deck-face">
      <div className="grid gap-[2.4%]" style={{ gridTemplateColumns: `repeat(${device.columns}, minmax(0, 1fr))`, rowGap: 10 }}>
        {all.keys.map((place) => { const [c, r] = place.split(",").map(Number); return draw(place, `Key ${c + 1} in row ${r + 1}`); })}
      </div>
      {device.type === NEO && <div className="mx-auto mt-3 h-6 w-1/2 rounded-md" style={{ background: KEY }} aria-hidden />}
      {all.dials.length > 0 && (
        <>
          <div className="mt-3 h-8 rounded-md" style={{ background: KEY }} aria-hidden />
          <div className="mt-3 grid" style={{ gridTemplateColumns: `repeat(${all.dials.length}, minmax(0, 1fr))` }}>
            {all.dials.map((place, i) => <div key={place} className="px-[14%]">{draw(place, `Dial ${i + 1}`, true)}</div>)}
          </div>
        </>
      )}
    </div>
  );
}
