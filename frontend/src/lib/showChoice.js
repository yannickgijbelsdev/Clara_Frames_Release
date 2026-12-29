/*
 * Which shows are on a pancarte with the programme: `style.gShows` of a design. An item is the name of a show, for every
 * time it is on, or 'Name@1 10:00' for only Monday at ten. An empty list means all shows. The engine reads the same list.
 */
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The shows of the coming days, each once: [{name, who, times: [{key, label}]}]. `guide` is the text of the source. */
export function showsIn(engine, guide) {
  let rows = [];
  try { rows = JSON.parse(guide || "{}").shows || []; } catch (e) { /* not there yet */ }
  const found = new Map();
  rows.forEach((x) => {
    const name = engine.showName(x), key = engine.slotOf(x);
    if (!name) return;
    const show = found.get(name) || { name, who: x.show ? x.presenter || "" : "", times: [] };
    if (!show.times.some((t) => t.key === key)) {
      const [day, start] = key.slice(name.length + 1).split(" ");
      show.times.push({ key, label: `${DAYS[day]} ${start}`, order: `${(+day + 6) % 7}${start}` });
    }
    found.set(name, show);
  });
  found.forEach((show) => show.times.sort((a, b) => a.order.localeCompare(b.order)));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const without = (chosen, show) => chosen.filter((k) => k !== show.name && !show.times.some((t) => t.key === k));
export const isOn = (chosen, show) => chosen.includes(show.name) || show.times.some((t) => chosen.includes(t.key));
export const isTimeOn = (chosen, show, time) => chosen.includes(show.name) || chosen.includes(time.key);
export const toggleShow = (chosen, show) => (isOn(chosen, show) ? without(chosen, show) : [...chosen, show.name]);

/** One time of a show on or off. With all of them on it is simply the show, also at a new time. */
export function toggleTime(chosen, show, time) {
  const on = show.times.filter((t) => (t.key === time.key) !== isTimeOn(chosen, show, t)).map((t) => t.key);
  return [...without(chosen, show), ...(on.length === show.times.length ? [show.name] : on)];
}

/** What was chosen in words: 'Name', or 'Name, Mon 10:00'. */
export const chosenName = (key) => key.replace(/@(\d) (\d\d:\d\d)$/, (all, day, start) => `, ${DAYS[day]} ${start}`);

/** What was chosen but is not in the coming days. */
export const awayFrom = (chosen, shows) => chosen.filter((k) => !shows.some((s) => s.name === k || s.times.some((t) => t.key === k)));
