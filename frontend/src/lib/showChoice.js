/*
 * Which shows are on a pancarte with the programme: `style.gShows` of a design. An item is the name of a show, for every
 * time it is on, or 'Name@1 10:00' for only Monday at ten. An empty list means all shows. The engine reads the same list.
 */
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The shows of the coming days: [{id, name, who, times: [{key, label}], split, all}]. `guide` is the text of the source.
 * A show with another presenter at another time is there once for each of them (`split`). `all` has every time of the show.
 */
export function showsIn(engine, guide) {
  let rows = [];
  try { rows = JSON.parse(guide || "{}").shows || []; } catch (e) { /* not there yet */ }
  const found = new Map(), all = {};
  rows.forEach((x) => {
    const name = engine.showName(x), key = engine.slotOf(x), who = x.show ? x.presenter || "" : "", id = `${name}|${who}`;
    if (!name) return;
    const show = found.get(id) || { id, name, who, times: [] };
    if (!show.times.some((t) => t.key === key)) {
      const [day, start] = key.slice(name.length + 1).split(" ");
      show.times.push({ key, label: `${DAYS[day]} ${start}`, order: `${(+day + 6) % 7}${start}` });
      all[name] = [...new Set([...(all[name] || []), key])];
    }
    found.set(id, show);
  });
  const shows = [...found.values()];
  shows.forEach((show) => {
    show.times.sort((a, b) => a.order.localeCompare(b.order));
    show.all = all[show.name];
    show.split = shows.some((x) => x.name === show.name && x !== show);
  });
  return shows.sort((a, b) => a.name.localeCompare(b.name)); // the times of one name stay in the order of the schedule
}

// `each`: every choice gets an overlay of its own, so the show itself and one time of it are different things.
const has = (chosen, show) => show.times.some((t) => chosen.includes(t.key));
/** What stands in the list when this show is ticked. */
export const keysOf = (show) => (show.split ? show.times.map((t) => t.key) : [show.name]);
// The name stands for everybody who presents it. To take one of them out, all times have to be there apart.
const apart = (chosen, show) => (show.split && chosen.includes(show.name) ? [...chosen.filter((k) => k !== show.name), ...show.all] : chosen);
const without = (chosen, show) => apart(chosen, show).filter((k) => k !== show.name && !show.times.some((t) => t.key === k));
export const isOn = (chosen, show, each = false) => chosen.includes(show.name) || ((!each || show.split) && has(chosen, show));
export const isTimeOn = (chosen, show, time, each = false) => chosen.includes(time.key) || ((!each || show.split) && chosen.includes(show.name));
export function toggleShow(chosen, show, each = false) {
  if (each && !show.split) return chosen.includes(show.name) ? chosen.filter((k) => k !== show.name) : [...chosen, show.name];
  return isOn(chosen, show) ? without(chosen, show) : [...chosen, ...keysOf(show)];
}

/** One time of a show on or off. With all of them on it is simply the show, also at a new time. */
export function toggleTime(chosen, show, time, each = false) {
  if (each || show.split) {
    const list = apart(chosen, show);
    return list.includes(time.key) ? list.filter((k) => k !== time.key) : [...list, time.key];
  }
  const on = show.times.filter((t) => (t.key === time.key) !== isTimeOn(chosen, show, t)).map((t) => t.key);
  return [...without(chosen, show), ...(on.length === show.times.length ? [show.name] : on)];
}

/** What was chosen in words: 'Name', or 'Name, Mon 10:00'. */
export const chosenName = (key) => key.replace(/@(\d) (\d\d:\d\d)$/, (all, day, start) => `, ${DAYS[day]} ${start}`);

/** What was chosen but is not in the coming days. */
export const awayFrom = (chosen, shows) => chosen.filter((k) => !shows.some((s) => s.name === k || s.times.some((t) => t.key === k)));
