// What every key shows and does. A key has:
//   view({ settings, studio, flows, now }): { icon, title, tone, filled, dim, picture }
//   A key from the Stream Deck page can have its own words in `settings.title`.
//   press({ settings, studio, flows, multi }): a promise, or nothing. `hold` is the same after a long press.

export const HOLD_MS = 1000;
const LINE = 10;

/** A name in one or two lines, because Stream Deck does not break lines itself. */
export function fit(text) {
  const lines = [""];
  for (const word of String(text).trim().split(/\s+/)) {
    const line = lines[lines.length - 1];
    if (!line) lines[lines.length - 1] = word;
    else if (line.length + 1 + word.length <= LINE) lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  const cut = (line) => (line.length > LINE + 1 ? `${line.slice(0, LINE)}…` : line);
  if (lines.length > 2) return `${cut(lines[0])}\n${lines[1].slice(0, LINE)}…`;
  return lines.map(cut).join("\n");
}

export function duration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n) => String(n).padStart(2, "0");
  return s < 3600 ? `${two(Math.floor(s / 60))}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** For keys about one thing in the Studio: what they show when it is not there. */
const inStudio = (group, icon, choose, view) => (ctx) => {
  const { settings, studio } = ctx;
  if (!settings.id) return { icon, dim: true, title: choose };
  const item = studio.find(group, settings.id);
  if (!studio.state) return { icon, dim: true, title: "Studio\nis off" };
  return item ? view({ ...item, name: settings.title || item.name }, ctx) : { icon, dim: true, title: "Removed" };
};

const chosen = (settings, what) => {
  if (!settings.id) throw new Error(`Choose ${what} in the settings of this key first`);
  return settings.id;
};

const input = {
  view: inStudio("inputs", "input", "Choose\ninput", (item, { studio }) => ({
    icon: "input", title: fit(item.name), picture: item.state === "running" ? item.id : null, dim: item.state !== "running",
    tone: studio.state.live === item.id ? "red" : studio.state.preview === item.id ? "green" : null,
  })),
  press({ settings, studio }) {
    const id = chosen(settings, "an input");
    return settings.do === "preview" ? studio.send("set_preview", { id }) : studio.send("take", { id, fade: settings.do === "fade" });
  },
};

const MIX = { cut: "Cut", fade: "Fade", black: "To black", auto: "Auto cut" };
const mix = {
  view({ settings, studio }) {
    const what = MIX[settings.do] ? settings.do : "cut", title = fit(settings.title || MIX[what]);
    const icon = what === "auto" ? "follow" : what;
    if (!studio.state) return { icon, dim: true, title: "Studio\nis off" };
    if (what === "black") return { icon, title, tone: studio.state.live ? null : "red" };
    if (what === "auto") {
      const auto = studio.state.auto_cut;
      return { icon, title, dim: !auto?.on && !Object.keys(auto?.links || {}).length, tone: auto?.on ? "red" : null, filled: !!auto?.on };
    }
    return { icon, title, dim: !studio.state.preview };
  },
  press({ settings, studio }) {
    if (settings.do === "black") return studio.send("fade_to_black");
    if (settings.do === "auto") return studio.send("set_auto_cut", { on: !studio.state?.auto_cut?.on });
    return studio.send("take", { fade: settings.do === "fade" });
  },
};

const overlay = {
  view: inStudio("overlays", "overlay", "Choose\noverlay", (item) => ({
    icon: "overlay", title: fit(item.name), tone: item.on ? "red" : null, filled: item.on, dim: item.state !== "running",
  })),
  press({ settings, studio }) {
    const id = chosen(settings, "an overlay");
    const on = settings.do === "show" ? true : settings.do === "hide" ? false : !studio.find("overlays", id)?.on;
    return studio.send("show_overlay", { id, on });
  },
};

const outputIsOn = ({ settings, studio }) => (studio.find("outputs", settings.id)?.state ?? "stopped") !== "stopped";
const output = {
  view: inStudio("outputs", "stream", "Choose\noutput", (item, { now, holding }) => {
    const icon = item.kind === "record" ? "record" : "stream";
    if (item.state === "stopped") return { icon, title: fit(item.name) };
    if (holding) return { icon, tone: "red", filled: true, title: "Hold to\nstop" };
    if (item.state !== "running") return { icon, tone: "amber", filled: true, title: item.state === "retrying" ? "Reconnect" : "Starting" };
    return { icon, tone: "red", filled: true, title: item.since ? duration(now / 1000 - item.since) : "Live" };
  }),
  // Stopping a broadcast by accident is worse than a second of patience.
  holds: (ctx) => ctx.settings.do !== "start" && outputIsOn(ctx),
  press(ctx) {
    const { settings, studio, multi } = ctx;
    const id = chosen(settings, "an output");
    if (outputIsOn(ctx)) return multi && settings.do !== "start" ? studio.send("stop_output", { id }) : undefined;
    return settings.do === "stop" ? undefined : studio.send("start_output", { id });
  },
  hold: ({ settings, studio }) => studio.send("stop_output", { id: settings.id }),
};

const sound = {
  view: inStudio("inputs", "sound", "Choose\ninput", (item) => ({
    icon: item.muted ? "muted" : "sound", title: fit(item.name), tone: item.muted ? "red" : null, filled: item.muted,
    volume: item.volume,
  })),
  press({ settings, studio }) {
    const id = chosen(settings, "an input");
    const muted = settings.do === "mute" ? true : settings.do === "unmute" ? false : !studio.find("inputs", id)?.muted;
    return studio.send("update_input", { id, muted });
  },
};

const FLOW = { next: "Next", previous: "Previous", go: "", trigger: "On time", auto: "Continue", end: "End", stop: "Stop" };
const NOT_ONLINE = { no_key: "Connect\nfirst", connecting: "Loading", offline: "No\ninternet", refused: "Connect\nagain" };
const flow = {
  view({ settings, flows }) {
    const icon = settings.do in FLOW ? settings.do : "next";
    if (flows.status === "no_key" || flows.status === "refused") return { icon: "flow", dim: true, title: NOT_ONLINE[flows.status] };
    if (!settings.id) return { icon: "flow", dim: true, title: "Choose\nflow" };
    const item = flows.find(settings.id);
    if (flows.status !== "online") return { icon, dim: true, title: NOT_ONLINE[flows.status] };
    if (!item) return { icon, dim: true, title: "Removed" };
    const live = item.live !== null, count = item.items.length;
    const name = fit(settings.title || item.name).split("\n")[0];
    const words = (state) => (settings.title ? fit(settings.title) : `${name}\n${state}`);
    if (icon === "go") {
      const pos = Number(settings.pos) || 0;
      return { icon, title: pos < count ? fit(settings.title || item.items[pos]) : "Removed", dim: !item.placed || pos >= count, tone: item.live === pos ? "red" : null };
    }
    if (icon === "next") return { icon, dim: !item.placed || !count, tone: live ? "red" : null, title: live ? `${name}\n${item.live + 1} / ${count}` : words("Start") };
    if (icon === "stop") return { icon: item.paused ? "trigger" : "stop", tone: item.paused ? "amber" : null, title: item.paused ? `${name}\nResume` : words("Stop") };
    const useless = { previous: !item.live, auto: !live, end: !live, trigger: !item.placed || !count }[icon];
    return { icon, dim: useless, title: words(FLOW[icon]) };
  },
  press({ settings, flows }) {
    const id = chosen(settings, "a flow");
    const action = settings.do in FLOW ? settings.do : "next";
    if (action === "stop" && flows.find(id)?.paused) return flows.play(id, "resume");
    return flows.play(id, action, Number(settings.pos) || 0);
  },
};

export const KEYS = { input, mix, overlay, output, sound, flow };

/** A key without a choice on the Stream Deck page. */
export const EMPTY = { view: ({ connected }) => (connected ? { title: "" } : { icon: "flow", dim: true, title: "Connect\nfirst" }), press() {} };
