import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { duration, fit } from "../src/keys.js";
import { listen, startDeck, until } from "./harness.js";

const KEY = "cfsd_0123456789012345678901234567890123456789012";
const RED = 'stroke="#e11d48"', GREEN = 'stroke="#10b981"', FULL_RED = 'height="144" fill="#e11d48"';
let studio, web, deck, state, commands, flow, pressed, asked, refuse, origin, layouts, show, synced;

const fresh = () => ({
  live: "cam1", preview: "cam2",
  inputs: [{ id: "cam1", kind: "camera", name: "Camera 1", state: "running", volume: 1, muted: false },
    { id: "cam2", kind: "camera", name: "Guest table left", state: "running", volume: 0.5, muted: false },
    { id: "mic", kind: "audio", name: "Mic", state: "running", volume: 1, muted: false }],
  overlays: [{ id: "ov", name: "Lower third", state: "running", on: false }],
  outputs: [{ id: "yt", kind: "rtmp", name: "YouTube", state: "stopped", since: null }],
});
const tell = (msg) => { for (const c of studio.clients) c.send(typeof msg === "object" && !Buffer.isBuffer(msg) ? JSON.stringify(msg) : msg); };
const change = (edit) => { edit(state); tell({ type: "state", state }); };

function answer(ws, raw) {
  const { id, cmd, args } = JSON.parse(raw);
  commands.push([cmd, args]);
  const fail = cmd === "take" && args.id === "broken";
  ws.send(JSON.stringify({ type: "reply", id, ok: !fail, error: fail ? "No" : undefined }));
  if (cmd === "update_input") change((s) => Object.assign(s.inputs.find((i) => i.id === args.id), args));
}

before(async () => {
  studio = await listen();
  studio.on("connection", (ws, req) => {
    origin = req.headers.origin;
    ws.on("message", (raw) => answer(ws, raw));
    ws.send(JSON.stringify({ type: "hello", version: "0.1.0" }));
    ws.send(JSON.stringify({ type: "state", state }));
  });
  web = createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (refuse || req.headers.authorization !== `Bearer ${KEY}`) return reply(401, { detail: "Not connected" });
    if (req.method === "GET") { asked += 1; return reply(200, [flow]); }
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    if (req.url.endsWith("/sync")) {
      synced = body;
      const answer = { layouts, show, watched: true };
      show = [];
      return reply(200, answer);
    }
    pressed.push(body);
    if (body.action === "next") {
      if (flow.live === 2) return reply(409, { detail: "This is the last overlay" });
      flow = { ...flow, live: flow.live === null ? 0 : flow.live + 1 };
    } else if (body.action === "stop") flow = { ...flow, live: null, paused: true };
    else if (body.action === "resume") flow = { ...flow, paused: false };
    return reply(200, { live: flow.live, paused: flow.paused });
  });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  state = fresh(); layouts = {}; show = [];
  deck = await startDeck({ CLARA_STUDIO_URL: `ws://127.0.0.1:${studio.address().port}`, CLARA_FRAMES_URL: `http://127.0.0.1:${web.address().port}` });
});
after(async () => {
  await deck.stop();
  for (const c of studio.clients) c.terminate();
  studio.close();
  web.closeAllConnections();
  web.close();
});
beforeEach(() => {
  commands = []; pressed = []; asked = 0; refuse = false;
  flow = { id: "f1", name: "Sponsors", project: "GRK", items: ["Bakery", "Garage", "Random"], live: null, paused: false, placed: true };
  change((s) => Object.assign(s, fresh()));
});

test("names and times fit on a key", () => {
  assert.equal(fit("Camera 1"), "Camera 1");
  assert.equal(fit("Guest table left"), "Guest\ntable left");
  assert.equal(fit("A very long name of a camera"), "A very\nlong name…");
  assert.equal(fit("Supercalifragilistic"), "Supercalif…");
  assert.equal(duration(65), "01:05");
  assert.equal(duration(3725), "1:02:05");
});

test("an input shows its state and its picture, and goes live", async () => {
  const a = deck.add("a", "input", { id: "cam1" }), b = deck.add("b", "input", { id: "cam2", do: "fade" });
  await until(() => a.image?.includes(RED) && b.image?.includes(GREEN), "the frames");
  assert.equal(origin, "https://frames.koodh.com");
  assert.equal(b.title, "Guest\ntable left");
  const seen = a.images;
  for (let i = 0; i < 40; i++) {
    tell(Buffer.concat([Buffer.from("cam1\0"), Buffer.from(`picture ${i}`)]));
    await new Promise((r) => setTimeout(r, 25));
  }
  await until(() => a.image.includes(Buffer.from("picture 39").toString("base64")), "the last picture");
  assert.ok(a.images - seen <= 7, `${a.images - seen} pictures in a second`);
  deck.press("b");
  await until(() => commands.length === 1);
  assert.deepEqual(commands[0], ["take", { id: "cam2", fade: true }]);
  deck.set("b", { id: "cam2", do: "preview" });
  deck.press("b");
  await until(() => commands.length === 2);
  assert.deepEqual(commands[1], ["set_preview", { id: "cam2" }]);
});

test("a key that cannot do its work gives an alert", async () => {
  const empty = deck.add("e", "input", {}), gone = deck.add("g", "input", { id: "broken" });
  await until(() => empty.title === "Choose\ninput" && gone.title === "Removed");
  deck.press("e");
  deck.press("g");
  await until(() => empty.alerts === 1 && gone.alerts === 1, "the alerts");
});

test("cut, fade and black", async () => {
  for (const what of ["cut", "fade", "black"]) { deck.add(what, "mix", { do: what }); deck.press(what); }
  await until(() => commands.length === 3);
  assert.deepEqual(commands, [["take", { fade: false }], ["take", { fade: true }], ["fade_to_black", {}]]);
  change((s) => { s.live = null; });
  await until(() => deck.shown.black.image.includes(RED));
});

test("an overlay goes on and off", async () => {
  const o = deck.add("o", "overlay", { id: "ov" });
  await until(() => o.title === "Lower\nthird");
  deck.press("o");
  await until(() => commands.length === 1);
  change((s) => { s.overlays[0].on = true; });
  await until(() => o.image.includes(FULL_RED));
  deck.press("o");
  await until(() => commands.length === 2);
  assert.deepEqual(commands.map(([, args]) => args.on), [true, false]);
});

test("a broadcast starts at once and only stops when the key is held", async () => {
  const y = deck.add("y", "output", { id: "yt" });
  await until(() => y.title === "YouTube");
  deck.press("y");
  await until(() => commands.length === 1);
  assert.deepEqual(commands[0], ["start_output", { id: "yt" }]);
  change((s) => Object.assign(s.outputs[0], { state: "running", since: Date.now() / 1000 - 65 }));
  await until(() => y.title === "01:05");
  await until(() => y.title === "01:06", "the clock");
  deck.press("y");
  await until(() => y.title === "Hold to\nstop");
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(commands.length, 1);
  await until(() => /^01:/.test(y.title));
  deck.down("y");
  await until(() => commands.length === 2, "the stop");
  deck.up("y");
  assert.deepEqual(commands[1], ["stop_output", { id: "yt" }]);
  // In a multi-action nobody can hold a key.
  deck.add("m", "output", { id: "yt", do: "stop" }, "Keypad", { isInMultiAction: true });
  deck.press("m", { isInMultiAction: true });
  await until(() => commands.length === 3);
  assert.equal(commands[2][0], "stop_output");
});

test("sound on a key and on a dial", async () => {
  const k = deck.add("s", "sound", { id: "mic" }), d = deck.add("d", "sound", { id: "cam2" }, "Encoder");
  await until(() => k.title === "Mic" && d.dial?.value === "50%");
  assert.equal(d.dial.indicator, 33);
  deck.press("s");
  await until(() => k.image.includes(FULL_RED));
  for (let i = 0; i < 30; i++) deck.turn("d", 1);
  await until(() => d.dial.value === "110%" && state.inputs[1].volume === 1.1, "the volume");
  deck.turn("d", 100);
  await until(() => state.inputs[1].volume === 1.5);
  assert.equal(d.dial.indicator, 100);
  await new Promise((r) => setTimeout(r, 800));
  change((s) => { s.inputs[1].volume = 0.2; }); // someone moves the slider on the Studio page
  await until(() => d.dial.value === "20%");
  deck.pushDial("d");
  await until(() => d.dial.value === "Muted");
});

test("connecting, and playing a flow", async () => {
  const n = deck.add("n", "flow", { id: "f1" }), g = deck.add("go", "flow", { id: "f1", do: "go", pos: "1" }), s = deck.add("st", "flow", { id: "f1", do: "stop" });
  await until(() => n.title === "Connect\nfirst");
  for (const bad of ["/connect#nope", "/other#" + KEY]) deck.link(bad);
  deck.openSettings("n");
  await until(() => deck.ui.at(-1)?.flows.status === "no_key");
  assert.equal(deck.ui.at(-1).studio.inputs.length, 3);
  deck.fromSettings("n", { connect: true });
  await until(() => deck.urls.length === 1);
  assert.match(deck.urls[0], /\/stream-deck$/);
  assert.deepEqual(deck.global, {});
  deck.link(`/connect#${KEY}`);
  await until(() => n.title === "Sponsors\nStart" && g.title === "Garage");
  assert.deepEqual(deck.global, { key: KEY, layouts: {} });
  assert.equal(deck.ui.at(-1).flows.list[0].items.length, 3);

  deck.press("n"); deck.press("n");
  await until(() => n.title === "Sponsors\n2 / 3");
  await until(() => g.image.includes(RED));
  deck.press("n"); deck.press("n");
  await until(() => n.alerts === 1, "the alert after the last overlay");
  assert.equal(n.title, "Sponsors\n3 / 3");
  deck.press("go");
  await until(() => pressed.length === 5);
  assert.deepEqual(pressed[4], { action: "go", pos: 1 });
  deck.press("st");
  await until(() => s.title === "Sponsors\nResume");
  deck.press("st");
  await until(() => s.title === "Sponsors\nStop");

  refuse = true;
  await until(() => n.title === "Connect\nagain");
  refuse = false;
  deck.fromSettings("n", { key: ` ${KEY} ` });
  await until(() => n.title === "Sponsors\nStart");
  deck.closeSettings("n");
  for (const id of ["n", "go", "st"]) deck.remove(id);
  await new Promise((r) => setTimeout(r, 300));
  asked = 0;
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(asked, 0, "no requests when no key shows a flow");
});

test("keys that follow the layout of the Stream Deck page", async () => {
  layouts = { dev: { "0,0": { kind: "input", do: "fade", id: "cam2" }, "4,2": { kind: "mix", do: "black", title: "Pause" }, "dial:1": { kind: "sound", do: "toggle", id: "cam2" } } };
  const first = deck.add("k1", "key", {}), last = deck.add("k2", "key", {}, "Keypad", { at: [4, 2] }), none = deck.add("k3", "key", {}, "Keypad", { at: [1, 0] });
  const dial = deck.add("k4", "key", {}, "Encoder", { at: [1, 0] });
  await until(() => first.title === "Guest\ntable left" && last.title === "Pause" && none.title === "" && dial.dial?.value === "50%", "the layout");
  await until(() => synced.devices[0].shown.length === 4 && synced.studio, "the news about the Stream Deck");
  assert.deepEqual(synced.devices, [{ id: "dev", name: "Deck", type: 0, columns: 5, rows: 3, dials: 0, shown: ["0,0", "4,2", "1,0", "dial:1"] }]);
  assert.deepEqual(synced.studio.overlays, [{ id: "ov", name: "Lower third" }]);
  deck.press("k1"); deck.press("k3"); deck.press("k2");
  await until(() => commands.length === 2);
  assert.deepEqual(commands, [["take", { id: "cam2", fade: true }], ["fade_to_black", {}]]);

  layouts = { dev: { "1,0": { kind: "flow", do: "next", id: "f1" }, "0,0": { kind: "mix", do: "auto" } } };
  show = ["dev"];
  await until(() => none.title === "Sponsors\nStart" && last.title === "" && first.title === "Auto cut", "the new layout");
  await until(() => deck.profiles.length === 1);
  assert.deepEqual(deck.profiles, [["dev", "profiles/sd"]]);
  change((s) => { s.auto_cut = { on: true, links: { mic: "cam1" } }; });
  await until(() => first.image.includes(FULL_RED));
  deck.press("k1");
  await until(() => commands.length === 3);
  assert.deepEqual(commands[2], ["set_auto_cut", { on: false }]);

  // Without internet the last layout is still there after a restart.
  await until(() => deck.global.layouts.dev?.["1,0"]);
  const again = await startDeck({ CLARA_STUDIO_URL: `ws://127.0.0.1:${studio.address().port}`, CLARA_FRAMES_URL: "http://127.0.0.1:9" }, deck.global);
  const offline = again.add("x", "key", {});
  await until(() => offline.title === "Auto cut");
  await again.stop();
});

test("several Stream Decks on one computer have their own layout", async () => {
  layouts = { one: { "0,0": { kind: "mix", do: "cut" } }, two: { "0,0": { kind: "mix", do: "black" } } };
  show = ["two"];
  const more = [{ id: "one", name: "XL", size: { columns: 8, rows: 4 }, type: 2 }, { id: "two", name: "Mini", size: { columns: 3, rows: 2 }, type: 1 }];
  const both = await startDeck({ CLARA_STUDIO_URL: `ws://127.0.0.1:${studio.address().port}`, CLARA_FRAMES_URL: `http://127.0.0.1:${web.address().port}` },
    { key: KEY }, { size: { columns: 5, rows: 3 }, type: 0, more });
  const one = both.add("1", "key", {}, "Keypad", { device: "one" }), two = both.add("2", "key", {}, "Keypad", { device: "two" });
  await until(() => one.title === "Cut" && two.title === "To black" && both.profiles.length);
  assert.deepEqual(both.profiles, [["two", "profiles/mini"]]);
  await until(() => synced.devices.length === 3 && synced.devices[2].shown.length === 1);
  both.press("2");
  await until(() => commands.length === 1);
  assert.equal(commands[0][0], "fade_to_black");
  await both.stop();
});

test("keys tell that the Studio is off, and come back", async () => {
  const a = deck.add("z", "input", { id: "cam1" });
  await until(() => a.title === "Camera 1");
  for (const c of studio.clients) c.terminate();
  await until(() => a.title === "Studio\nis off");
  deck.press("z");
  await until(() => a.alerts === 1);
  await until(() => a.title === "Camera 1", "the new connection");
  assert.equal(deck.exit, undefined, deck.log);
});
