// The settings of a key. The plugin sends what there is to choose from, this page saves the choice.
const KINDS = {
  input: {
    from: "inputs", label: "Input", only: (i) => i.kind !== "audio",
    does: [["cut", "Go live at once"], ["fade", "Go live with a fade"], ["preview", "Put in preview"]],
  },
  key: { page: "What this key does is chosen in Clara Frames, on the Stream Deck page." },
  mix: { does: [["cut", "Cut to the preview"], ["fade", "Fade to the preview"], ["black", "Fade to black"], ["auto", "Automatic cut on or off"]] },
  overlay: { from: "overlays", label: "Overlay", does: [["toggle", "Show or hide"], ["show", "Show"], ["hide", "Hide"]] },
  output: {
    from: "outputs", label: "Output", does: [["toggle", "Start or stop"], ["start", "Only start"], ["stop", "Only stop"]],
    hint: (s) => (s.do === "start" ? "" : "To stop, hold the key for one second. In a multi-action it stops at once."),
  },
  sound: { from: "inputs", label: "Input", does: [["toggle", "Mute or unmute"], ["mute", "Mute"], ["unmute", "Unmute"]] },
  flow: {
    label: "Flow",
    does: [["next", "Start, then next"], ["previous", "Previous overlay"], ["go", "One overlay"], ["trigger", "Play on time"],
      ["auto", "Continue on time"], ["end", "End, with the outro"], ["stop", "Stop or resume"]],
    hint: (s) => (s.do === "stop" ? "Stop also keeps the triggers of the flow off, until you resume it." : ""),
  },
};
const PROBLEM = {
  no_key: "Flows play through your Clara Frames account. Connect this computer once.",
  refused: "Clara Frames no longer knows this Stream Deck. That also happens after a new password. Connect it again.",
  offline: "Clara Frames cannot be reached. Check the internet connection.",
  connecting: "Loading your flows...",
};

const el = (id) => document.getElementById(id);
let ws, uuid, action, kind, settings = {}, data = null;

const send = (event, payload) => ws.send(JSON.stringify({ event, action, context: uuid, payload }));
const toPlugin = (payload) => send("sendToPlugin", payload);

function fill(select, options, value, empty) {
  // Do not close a list that someone is looking at.
  const now = JSON.stringify([options, value]);
  if (select.dataset.now === now) return;
  select.dataset.now = now;
  select.replaceChildren();
  const add = (parent, id, name) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = name;
    parent.append(option);
  };
  if (!value) add(select, "", empty);
  else if (!options.some((o) => o.id === value)) add(select, value, "No longer there");
  const groups = new Map();
  for (const o of options) {
    if (!o.group) { add(select, o.id, o.name); continue; }
    if (!groups.has(o.group)) {
      const group = document.createElement("optgroup");
      group.label = o.group;
      groups.set(o.group, group);
      select.append(group);
    }
    add(groups.get(o.group), o.id, o.name);
  }
  select.value = value || "";
}

function show() {
  const def = KINDS[kind];
  if (!def || !data) return;
  if (def.page) {
    el("note").hidden = el("connect").hidden = false;
    el("note-text").textContent = def.page;
    el("connect").textContent = "Open Clara Frames";
    el("by-hand").hidden = !["no_key", "refused"].includes(data.flows.status);
    return;
  }
  const isFlow = kind === "flow";
  const problem = isFlow
    ? PROBLEM[data.flows.status]
    : data.studio ? "" : "Clara Frames Studio is not running on this computer. Start it to choose here.";
  const items = isFlow ? data.flows.list : data.studio && def.from ? data.studio[def.from].filter(def.only || (() => true)) : [];
  const projects = new Set(items.map((i) => i.project));
  const flow = isFlow ? items.find((i) => i.id === settings.id) : null;

  el("note").hidden = !problem;
  el("note-text").textContent = problem || "";
  el("connect").hidden = !isFlow || !["no_key", "refused"].includes(data.flows.status);
  el("by-hand").hidden = el("connect").hidden;

  const ready = !problem;
  el("row-id").hidden = !ready || !def.label;
  el("label-id").textContent = def.label || "";
  fill(el("id"), items.map((i) => ({ id: i.id, name: i.name, group: projects.size > 1 ? i.project || "Other" : "" })), settings.id || "",
    items.length ? "Choose..." : isFlow ? "You have no flows yet" : "Nothing in the Studio yet");
  const isDial = kind === "sound" && data.dial;
  el("row-do").hidden = (isFlow && !ready) || isDial;
  fill(el("do"), def.does.map(([id, name]) => ({ id, name })), settings.do || def.does[0][0]);
  el("row-pos").hidden = !ready || settings.do !== "go" || !flow;
  if (flow) fill(el("pos"), flow.items.map((name, i) => ({ id: String(i), name: `${i + 1}. ${name}` })), String(settings.pos || 0));

  const hint = flow && !flow.placed ? "This flow is not in a scene yet, so nothing comes on screen." : def.hint?.(settings) || "";
  el("hint").hidden = !hint;
  el("hint").textContent = hint;
}

for (const name of ["id", "do", "pos"]) {
  el(name).addEventListener("change", () => {
    settings = { ...settings, [name]: el(name).value };
    if (name === "id") delete settings.pos;
    send("setSettings", settings);
    show();
  });
}
el("connect").addEventListener("click", () => toPlugin({ connect: true }));
el("key").addEventListener("change", () => { if (el("key").value.trim()) toPlugin({ key: el("key").value }); });

// Stream Deck calls this when the settings open.
window.connectElgatoStreamDeckSocket = (port, id, registerEvent, info, actionInfo) => {
  const mine = JSON.parse(actionInfo);
  uuid = id;
  action = mine.action;
  kind = action.split(".").pop();
  settings = mine.payload.settings || {};
  const dial = mine.payload.controller === "Encoder";
  ws = new WebSocket(`ws://127.0.0.1:${port}`);
  ws.onopen = () => {
    ws.send(JSON.stringify({ event: registerEvent, uuid }));
    toPlugin({ get: true });
  };
  ws.onmessage = ({ data: text }) => {
    const msg = JSON.parse(text);
    if (msg.event === "sendToPropertyInspector") data = { ...msg.payload, dial };
    else if (msg.event === "didReceiveSettings") settings = msg.payload.settings || {};
    show();
  };
};
