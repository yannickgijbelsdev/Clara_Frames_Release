import { fmtLength } from "@/lib/schedule";
import { chosenName } from "@/lib/showChoice";

/**
 * What a flow does, in one place: what starts it, what it plays and what
 * happens after. The vMix overlay runs the same rules in plain JavaScript,
 * see [flow-triggers] in backend/server.py; flow.test.js compares the two.
 */

// ---- What starts it ----

export function flowTriggers(flow) {
  if (!flow) return [];
  if (flow.triggers) return flow.triggers;
  // Flows saved before triggers existed only have a repeat mode.
  const r = flow.repeat || (flow.loop === false ? "once" : "loop");
  if (r !== "schedule") return [{ id: "legacy", type: "always" }];
  if (flow.scheduleMode === "times") return [{ id: "legacy", type: "times", times: flow.scheduleTimes || [] }];
  return [{ id: "legacy", type: "every", minutes: flow.scheduleEveryMin ?? 15 }];
}

export function flowAfter(flow) {
  if (flow?.after) return flow.after;
  const r = flow?.repeat || (flow?.loop === false ? "once" : "loop");
  return r === "loop" ? "loop" : r === "interval" ? "wait" : "stop";
}

const clockMin = (t) => { const [h, m] = String(t).split(":"); return (parseInt(h, 10) || 0) * 60 + (parseInt(m, 10) || 0); };

const isTimed = (t) => t.type === "every" || t.type === "times";

/** Next start (ms epoch) after fromMs of one time trigger, or null. */
export function nextTriggerMs(t, fromMs = Date.now()) {
  if (!isTimed(t)) return null;
  const from = new Date(fromMs);
  for (let day = 0; day < 8; day++) {
    const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + day);
    if (t.days?.length && !t.days.includes(date.getDay())) continue;
    let mins = [];
    if (t.type === "times") mins = (t.times || []).map(clockMin).sort((a, b) => a - b);
    else {
      const n = Math.max(1, t.minutes || 15), s = t.start ? clockMin(t.start) : 0, e = t.end ? clockMin(t.end) : 1439;
      for (let m = 0; m < 1440; m += n) if (s <= e ? m >= s && m <= e : m >= s || m <= e) mins.push(m);
    }
    for (const m of mins) {
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, Math.round(m * 60)).getTime();
      if (at > fromMs + 500) return at;
    }
  }
  return null;
}

/** Next start on the clock, or null when nothing on the clock starts this flow. `windows`: see showWindows. */
export function nextStartMs(flow, fromMs = Date.now(), windows = null) {
  const next = (t) => {
    if (!windows) return nextTriggerMs(t, fromMs);
    for (const [from, to] of windows) {
      const at = to > fromMs ? nextTriggerMs(t, Math.max(fromMs, from - 501)) : null;
      if (at !== null && at < to) return at;
    }
    return null;
  };
  const all = flowTriggers(flow).map(next).filter((t) => t !== null);
  return all.length ? Math.min(...all) : null;
}

// ---- Only during chosen programmes of Clara, or with `hide` just not then: `flow.during` and `timing.during` of an element, { sourceId, shows, hide } ----

/**
 * When one of the chosen shows is on: [[from, to]] in ms. `programme` is the text of a Clara source, `shows` are names
 * or 'Name@1 10:00' (see showChoice.js). When two overlap, the one that ends first is on: the special inside the longer show.
 */
export function showWindows(programme, shows) {
  let rows = [];
  try { rows = JSON.parse(programme || "{}").shows || []; } catch (e) { /* not there yet */ }
  rows = rows.map((x) => {
    const name = String(x.show || x.presenter || "").trim(), day = new Date(`${String(x.start_at || "").slice(0, 10)}T12:00:00Z`).getUTCDay();
    return { from: Date.parse(x.start_at), to: Date.parse(x.end_at), on: !!name && (shows.includes(name) || shows.includes(`${name}@${day} ${x.start}`)) };
  }).filter((r) => r.from < r.to).sort((a, b) => a.from - b.from);
  const edges = [...new Set(rows.flatMap((r) => [r.from, r.to]))].sort((a, b) => a - b);
  const out = [];
  edges.slice(0, -1).forEach((a, i) => {
    const live = rows.filter((r) => r.from <= a && r.to > a).reduce((x, r) => (!x || r.to < x.to ? r : x), null);
    if (!live?.on) return;
    if (out.length && out[out.length - 1][1] === a) out[out.length - 1][1] = edges[i + 1]; else out.push([a, edges[i + 1]]);
  });
  return out;
}
export const inWindows = (windows, ms) => !windows || windows.some(([from, to]) => ms >= from && ms < to);

/** The windows of a `during`: when its programmes are on, or with `hide` all the time that they are not. */
export function duringWindows(during, programme) {
  const on = showWindows(programme, during.shows || []);
  if (!during.hide) return on;
  return [0, ...on.map((w) => w[1])].map((from, i) => [from, on[i] ? on[i][0] : Infinity]);
}

const windowsIn = (during, values) => duringWindows(during, values?.[`${during.sourceId}:programme`]);
/** The windows of a flow, or null when it does not follow programmes. `values` are the values of the sources. */
export const flowWindows = (flow, values) => (flow?.during ? windowsIn(flow.during, values) : null);
/** The same for an element in a scene. Without a chosen programme it is simply there. */
export const elementWindows = (el, values) => (el.timing?.during?.shows?.length ? windowsIn(el.timing.during, values) : null);

/** When a flow comes by itself again, for people: also the start of a programme that it stays on for. */
export function nextOnMs(flow, fromMs, windows) {
  const clock = nextStartMs(flow, fromMs, windows);
  const show = windows && flowTriggers(flow).some((t) => t.type === "always") ? windows.find(([from]) => from > fromMs)?.[0] : undefined;
  return show === undefined ? clock : clock === null ? show : Math.min(clock, show);
}

/** A visual that stays until the programme is over: longer than any show. */
export const WHOLE_SHOW = 86400;

/** Whether a data trigger fires when its field goes from prev to next (prev undefined = first look). */
export function dataFires(t, prev, next) {
  if (prev === undefined) return false;
  const a = String(prev ?? "").trim(), b = String(next ?? "").trim();
  if (a === b) return false;
  if (t.match === "equals" || t.match === "contains") {
    const want = String(t.value || "").trim().toLowerCase();
    if (!want) return false;
    const hit = (x) => (t.match === "equals" ? x.toLowerCase() === want : x.toLowerCase().includes(want));
    return hit(b) && !hit(a);
  }
  return b !== "";
}

// ---- What it plays ----

export const itemSeconds = (flow, i) => {
  const d = flow.durations?.[i];
  return Math.max(0.2, d > 0 ? d : flow.interval ?? 5);
};
const partSeconds = (part, fallback) => Math.max(0.2, part?.seconds ?? fallback);

/** The overlays that can play at one place in a flow: one, or several for a random place. */
export const slotIds = (flow, i) => [...new Set([flow.pancarte_ids[i], ...(flow.pools?.[i] || [])])];

/** Every overlay that can play in a flow, random picks included. */
export const flowOverlayIds = (flow) => [...new Set((flow.pancarte_ids || []).flatMap((_, i) => slotIds(flow, i)))];

export const hasPart = (part) => !!(part?.url || part?.pancarteId);

/** Random numbers that are the same everywhere for the same seed. */
function seeded(seed) {
  let h = 2166136261;
  for (const c of String(seed).split("")) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => {
    h = (h + 0x6D2B79F5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * What one round plays: [{ pos, id }]. slots: [{ pos, ids }]; before: { pos: id } of the round before.
 * A random place avoids what is already in this round, and what it showed the round before.
 */
export function pickRound(slots, seed, before, shuffle) {
  const rnd = seeded(seed), used = new Set(slots.filter((s) => s.ids.length === 1).map((s) => s.ids[0]));
  const out = slots.map(({ pos, ids: all }) => {
    let ids = all;
    if (ids.length > 1) {
      const fresh = ids.filter((id) => !used.has(id));
      if (fresh.length) ids = fresh;
      const other = ids.filter((id) => id !== before?.[pos]);
      if (other.length) ids = other;
    }
    const id = ids[Math.floor(rnd() * ids.length)];
    used.add(id);
    return { pos, id };
  });
  if (shuffle) for (let i = out.length - 1; i > 0; i--) { const k = Math.floor(rnd() * (i + 1)); [out[i], out[k]] = [out[k], out[i]]; }
  return out;
}

/** The picks of a flow that is played live: { [pos]: overlay id }. */
export const livePicks = (flow, run) => Object.fromEntries(
  pickRound(flow.pancarte_ids.map((_, pos) => ({ pos, ids: slotIds(flow, pos) })), run, null, false).map((x) => [x.pos, x.id]));

/**
 * The steps of one round, in order: { kind, index, start, sec, playout }.
 * An overlay step has `ids`, more than one when it is picked at random.
 * `disabled` are overlay ids that a scene leaves out.
 */
export function flowSteps(flow, disabled = []) {
  const steps = [];
  let at = 0;
  const add = (step) => { steps.push({ ...step, start: at }); at += step.sec; };
  const items = (flow.pancarte_ids || [])
    .map((_, index) => ({ index, ids: slotIds(flow, index).filter((id) => !disabled.includes(id)) })).filter((x) => x.ids.length);
  if (!items.length) return steps;
  if (hasPart(flow.intro)) add({ kind: "intro", playout: !!flow.intro.playout, sec: partSeconds(flow.intro, 3) });
  items.forEach(({ ids, index }, n) => {
    add({ kind: "overlay", id: ids[0], ids, index, sec: itemSeconds(flow, index), playout: !!flow.playouts?.[index] });
    if (hasPart(flow.transition) && n < items.length - 1) add({ kind: "transition", index, sec: partSeconds(flow.transition, 1) });
  });
  if (hasPart(flow.outro)) add({ kind: "outro", playout: !!flow.outro.playout, sec: partSeconds(flow.outro, 3) });
  return steps;
}

export const stepsSeconds = (steps) => steps.reduce((n, s) => n + s.sec, 0);
/** One whole run: the overlays as many times as asked, between one intro and one outro. */
export function flowSeconds(flow, disabled) {
  const steps = flowSteps(flow, disabled);
  if (!steps.length) return 0;
  const middle = stepsSeconds(steps.filter((s) => s.kind === "overlay" || s.kind === "transition"));
  const between = hasPart(flow.transition) ? partSeconds(flow.transition, 1) : 0;
  return stepsSeconds(steps) + ((flow.rounds || 1) - 1) * (middle + between);
}

// ---- When it is on screen ----

const DAY = 864e5;
const MAX_EVENTS = 20000;

/**
 * Expected runs of the flows of one scene between two moments:
 * { [flowId]: [{ from, to, why, approx }] }. Plays the triggers through on paper,
 * starting a day earlier. Covers what can be known ahead: the clock, "always", a
 * manual start and flows that follow one of those. Data triggers have no known time.
 * `approx`: goes back to an "always" flow, which starts when the scene was opened.
 * `seconds` gives the length of one run per flow, `windows` when its programmes are on (flowWindows).
 */
export function plannedRuns(flows, seconds, from, to, windows = {}) {
  const t0 = from - DAY;
  const out = {}, state = {}, queue = [];
  const active = flows.filter((f) => !f.paused && seconds[f.id] > 0);
  const push = (at, type, id, extra) => { if (at !== null && at <= to) queue.push({ at, type, id, ...extra }); };
  const hasDependents = (id) => active.some((f) => f.id !== id && flowTriggers(f).some((t) => t.type === "flow" && t.flowId === id && t.on !== "start"));

  const emit = (id, what, at, approx) => active.forEach((f) => {
    if (f.id === id) return;
    flowTriggers(f).forEach((t) => {
      if (t.type === "flow" && t.flowId === id && (t.on || "end") === what) push(at + (t.delay || 0) * 1000, "fire", f.id, { why: "flow", approx });
    });
  });
  const start = (flow, at, why, approx) => {
    const s = state[flow.id], len = seconds[flow.id] * 1000;
    if (s.run && s.run.to > at) s.run.to = at;
    const endless = flowAfter(flow) === "loop" && !hasDependents(flow.id);
    s.gen += 1;
    // The end of its programme takes a flow off the screen.
    const over = windows[flow.id]?.find((w) => w[1] > at)?.[1] ?? Infinity, till = endless ? Infinity : at + len;
    s.run = { from: at, to: Math.min(till, over), why, approx };
    out[flow.id].push(s.run);
    if (s.run.to < Infinity) push(s.run.to, "end", flow.id, { gen: s.gen, over: over <= till });
    emit(flow.id, "start", at, approx);
  };

  flows.forEach((f) => { out[f.id] = []; });
  active.forEach((f) => {
    state[f.id] = { run: null, gen: 0, flow: f };
    const triggers = flowTriggers(f);
    // Stopped by hand and resumed: nothing from before the stop still counts.
    const since = Math.max(t0, f.manual_stop || 0);
    const shows = windows[f.id];
    if (shows && triggers.some((t) => t.type === "always")) shows.forEach((w) => { if (w[1] > since) push(Math.max(w[0], since), "fire", f.id, { why: "always" }); });
    else if (triggers.some((t) => t.type === "always")) push(since, "fire", f.id, { why: "always", approx: true });
    else if (flowAfter(f) !== "stop") {
      // Still going from a start before the day we look back.
      const earlier = nextStartMs(f, t0 - 7 * DAY, shows);
      if (since === t0 && earlier !== null && earlier < t0) push(t0, "fire", f.id, { why: "every" });
    }
    push(nextStartMs(f, since, shows), "clock", f.id);
    const m = f.manual_trigger;
    if (m && !(f.manual_stop > m) && (m >= t0 || flowAfter(f) !== "stop")) push(Math.max(m, t0), "manual", f.id);
  });

  const order = { end: 0, manual: 1, fire: 2, wait: 3, clock: 4 };
  for (let n = 0; queue.length && n < MAX_EVENTS; n++) {
    let k = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].at < queue[k].at || (queue[i].at === queue[k].at && order[queue[i].type] < order[queue[k].type])) k = i;
    }
    const [e] = queue.splice(k, 1);
    const s = state[e.id], flow = s.flow;
    if (e.at < (flow.manual_stop || 0)) continue;
    const busy = s.run && s.run.to > e.at;
    if (e.type === "end") {
      if (e.gen !== s.gen) continue;
      const { approx } = s.run;
      emit(e.id, "end", e.at, approx);
      if (e.over) continue;
      if (flowAfter(flow) === "loop") start(flow, e.at, "loop", approx);
      if (flowAfter(flow) === "wait") push(e.at + Math.max(0.1, flow.repeatEvery ?? 5) * 60000, "wait", e.id, { gen: s.gen, approx });
    } else if (e.type === "manual") start(flow, e.at, "manual", false);
    else {
      if (e.type === "clock") push(nextStartMs(flow, e.at, windows[e.id]), "clock", e.id);
      if (!inWindows(windows[e.id], e.at)) continue;
      if (e.type === "wait" && e.gen !== s.gen) continue;
      if (busy && flow.retrigger !== "restart") continue;
      start(flow, e.at, e.type === "wait" ? "repeat" : e.why || "clock", !!e.approx);
    }
  }
  Object.keys(out).forEach((id) => { out[id] = out[id].filter((r) => r.to > from && r.from <= to); });
  return out;
}

// ---- In words ----

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WEEK = [1, 2, 3, 4, 5, 6, 0].map((id) => ({ id, label: DAYS[id] }));

const daysText = (days) => {
  if (!days?.length || days.length === 7) return "";
  const key = [...days].sort().join("");
  if (key === "12345") return "weekdays";
  if (key === "06") return "weekend";
  return WEEK.filter((d) => days.includes(d.id)).map((d) => d.label).join(", ");
};

/** { title, detail, problem } of the programmes that a flow follows. */
export function describeDuring({ sourceId, shows = [], hide }, { sources = {} } = {}) {
  if (!shows.length) return { title: hide ? "Not during a programme" : "Only during a programme", detail: "", problem: "Choose a programme" };
  const problem = sources[sourceId] ? undefined : "The Clara schedule is gone. Choose the programmes again";
  return { title: `${hide ? "Not during" : "During"} ${shows.length === 1 ? chosenName(shows[0]) : `${shows.length} programmes`}`, detail: shows.length === 1 ? (hide ? "Comes back when it ends" : "Leaves when it ends") : shows.map(chosenName).join(" · "), problem };
}

/** { title, detail, problem } of a trigger; `problem` says why it can never start the flow. `during`: that of its flow. */
export function describeTrigger(t, { sources = {}, flows = {}, during } = {}) {
  const wait = t.delay > 0 ? `${fmtLength(t.delay)} later` : "";
  const join = (...x) => x.filter(Boolean).join(" · ");
  if (t.type === "always" && during && !during.hide) return { title: "When the programme starts", detail: "Or right away when it is already on" };
  if (t.type === "always") return { title: "Always on", detail: "Starts as soon as the scene opens" };
  if (t.type === "every") {
    const n = t.minutes || 15;
    return {
      title: n === 60 ? "Every hour" : n % 60 === 0 ? `Every ${n / 60} hours` : n === 1 ? "Every minute" : `Every ${n} min`,
      detail: join(t.start || t.end ? `${t.start || "00:00"} to ${t.end || "23:59"}` : "", daysText(t.days)) || "All day, on the clock",
    };
  }
  if (t.type === "times") {
    const times = [...(t.times || [])].sort();
    if (!times.length) return { title: "At fixed times", detail: "", problem: "No times yet" };
    return { title: `At ${times.slice(0, 3).join(", ")}${times.length > 3 ? ` +${times.length - 3}` : ""}`, detail: daysText(t.days) || "Every day" };
  }
  if (t.type === "data") {
    const src = sources[t.sourceId];
    if (!t.sourceId || !t.fieldKey) return { title: "When data changes", detail: "", problem: "Choose a source and field" };
    if (!src) return { title: "When data changes", detail: "", problem: "This source no longer exists" };
    const field = (src.fields || []).find((f) => f.key === t.fieldKey)?.label || t.fieldKey;
    const text = t.match === "equals" ? `${field} is “${t.value || ""}”` : t.match === "contains" ? `${field} contains “${t.value || ""}”` : `New ${field.toLowerCase()}`;
    const problem = t.match && t.match !== "change" && !t.value?.trim() ? "Fill in the text to look for" : undefined;
    return { title: text, detail: join(src.name, wait), problem };
  }
  if (t.type === "flow") {
    const f = flows[t.flowId];
    if (!t.flowId) return { title: "With another flow", detail: "", problem: "Choose a flow" };
    if (!f) return { title: "With another flow", detail: "", problem: "This flow no longer exists" };
    return { title: `${t.on === "start" ? "When" : "After"} ${f.name}${t.on === "start" ? " starts" : ""}`, detail: wait || (t.on === "start" ? "At the same moment" : "Right after it ends") };
  }
  return { title: "Unknown trigger", detail: "", problem: "Remove this trigger" };
}

/** What a flow without a known time is waiting for, in one line. */
export const waitsFor = (flow, ctx) => flowTriggers(flow)
  .filter((t) => t.type === "data" || t.type === "flow")
  .map((t) => ({ t, ...describeTrigger(t, ctx) }))
  .filter((d) => !d.problem)
  .map((d) => (d.t.type === "data" ? `${d.title} (${ctx.sources[d.t.sourceId].name})` : d.title))
  .join(", ");

export function describeAfter(flow) {
  const after = flowAfter(flow);
  if (after === "loop") return { title: "Start again", detail: flow.during ? `Until the programme ${flow.during.hide ? "starts" : "ends"}` : "Keeps looping until you stop it" };
  if (after === "wait") return { title: `Wait ${fmtLength((flow.repeatEvery ?? 5) * 60)}`, detail: "Then play again" };
  return { title: "Leave the screen", detail: flowTriggers(flow).length ? "Until the next trigger" : "Until you start it again" };
}

export const TRANSITIONS = ["none", "fade", "slide-up", "slide-down", "slide-left", "slide-right", "zoom"];

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
// A half-typed time is left out until it is complete.
export const cleanTrigger = (t) => ({
  ...t,
  ...(t.times && { times: t.times.filter((x) => CLOCK.test(x)) }),
  start: CLOCK.test(t.start || "") ? t.start : undefined,
  end: CLOCK.test(t.end || "") ? t.end : undefined,
});
