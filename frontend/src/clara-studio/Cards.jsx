import { useAnswer } from "./connection";
import { Picker } from "./parts";

export const MAKES = [["axia", "Axia"], ["windows", "Windows Audio"], ["dhd", "DHD"], ["lawo", "Lawo"], ["dante", "Dante"], ["asio", "ASIO"]];
const groupOf = (c) => c.make || c.driver;
const pair = (first) => `Channel ${first + 1} and ${first + 2}`;
const split = (value) => { const [card, first] = value.startsWith("asio:") ? value.split("#") : [value, 0]; return [card, Number(first || 0)]; };

export function cardName(value, cards) {
  if (!value) return "The sound card of Windows";
  const [card, first] = split(value);
  const found = cards?.find((c) => c.id === card);
  return `${found?.name || card.replace(/^asio:/, "")}${card.startsWith("asio:") ? `, ${pair(first).toLowerCase()}` : ""}`;
}

/** A sound card, by its driver. ASIO has all channels in one driver, so there the channels are chosen too. */
export function CardPicker({ value, onChange, source, label = source ? "Input" : "Sound card", none, windows = "" }) {
  const [cards] = useAnswer(source ? "microphones" : "devices", {}, []);
  const [card, first] = split(value);
  const known = !card || card === windows || cards?.some((c) => c.id === card);
  return (
    <span className="cards"><select aria-label={label} value={card} onChange={(e) => onChange(e.target.value)}>
      {none && <option value="">{none}</option>}
      <option value={windows}>The one of Windows</option>
      {!known && <option value={card}>{cardName(card, cards)}{cards ? ", not found" : ""}</option>}
      {MAKES.map(([id, name]) => { const own = (cards || []).filter((c) => groupOf(c) === id); return own.length > 0 && <optgroup key={id} label={name}>{own.map((c) => <option key={c.id} value={c.id}>{c.name}{c.driver === "asio" ? " (ASIO)" : ""}</option>)}</optgroup>; })}
    </select>
    {card.startsWith("asio:") && <Picker label={`Channels of ${label}`} value={first} options={Array.from({ length: 32 }, (_, n) => [n * 2, pair(n * 2)])} onChange={(n) => onChange(`${card}#${n}`)} />}</span>
  );
}
