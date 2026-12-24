// Stands in for the Stream Deck app: starts the built plugin and speaks its protocol.
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";

const PLUGIN = new URL("../com.koodh.clara-frames.sdPlugin/", import.meta.url).pathname;
const UUID = "com.koodh.clara-frames";

export async function until(check, what = "it", ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Waited too long for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

export const listen = (options = {}) => new Promise((resolve) => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, ...options }, () => resolve(server));
});

export async function startDeck(env, globalSettings = {}, device = { size: { columns: 5, rows: 3 }, type: 0 }) {
  const app = await listen();
  const folder = mkdtempSync(join(tmpdir(), "deck-"));
  cpSync(PLUGIN, folder, { recursive: true });
  const deck = { global: globalSettings, shown: {}, urls: [], ui: [], profiles: [], log: "", folder };
  const connected = new Promise((resolve) => app.once("connection", resolve));
  const info = { application: { font: "", language: "en", platform: "windows", platformVersion: "10", version: "7.1.0.0" },
    colors: {}, devicePixelRatio: 1, devices: [{ id: "dev", name: "Deck", ...device }], plugin: { uuid: UUID, version: "1.0.0.0" } };
  const child = spawn(process.execPath, ["bin/plugin.js", "-port", app.address().port, "-pluginUUID", "PLUGIN", "-registerEvent", "registerPlugin", "-info", JSON.stringify(info)],
    { cwd: folder, env: { ...process.env, ...env } });
  child.stdout.on("data", (d) => { deck.log += d; });
  child.stderr.on("data", (d) => { deck.log += d; });
  child.on("exit", (code) => { deck.exit = code; });
  const ws = await Promise.race([connected, new Promise((_, no) => child.once("exit", () => no(new Error(`The plugin stopped: ${deck.log}`))))]);
  const send = (msg) => ws.send(JSON.stringify(msg));
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw);
    const key = (deck.shown[msg.context] ??= { images: 0, alerts: 0 });
    if (msg.event === "setTitle") key.title = msg.payload.title;
    else if (msg.event === "setImage") { key.image = Buffer.from(msg.payload.image.split(",")[1], "base64").toString(); key.images += 1; }
    else if (msg.event === "setFeedback") key.dial = msg.payload;
    else if (msg.event === "showAlert") key.alerts += 1;
    else if (msg.event === "switchToProfile") deck.profiles.push([msg.device, msg.payload.profile]);
    else if (msg.event === "openUrl") deck.urls.push(msg.payload.url);
    else if (msg.event === "sendToPropertyInspector") deck.ui.push(msg.payload);
    else if (msg.event === "setGlobalSettings") deck.global = msg.payload;
    else if (msg.event === "getGlobalSettings") send({ event: "didReceiveGlobalSettings", id: msg.id, payload: { settings: deck.global } });
  });

  send({ event: "deviceDidConnect", device: "dev", deviceInfo: { name: "Deck", ...device } });
  for (const { id, ...deviceInfo } of device.more || []) send({ event: "deviceDidConnect", device: id, deviceInfo });

  const kinds = {};
  const event = (name, context, payload = {}) => send({ event: name, action: `${UUID}.${kinds[context].kind}`, context, device: kinds[context].device,
    payload: { settings: kinds[context].settings, coordinates: kinds[context].at, controller: kinds[context].controller, isInMultiAction: false, ...payload, at: undefined, device: undefined } });
  Object.assign(deck, {
    add(context, kind, settings, controller = "Keypad", extra = {}) {
      const [column, row] = extra.at || [0, 0];
      kinds[context] = { kind, settings, controller, at: { column, row }, device: extra.device || "dev" };
      deck.shown[context] = { images: 0, alerts: 0 };
      event("willAppear", context, extra);
      return deck.shown[context];
    },
    set(context, settings) { kinds[context].settings = settings; event("didReceiveSettings", context); },
    remove(context) { event("willDisappear", context); },
    down: (context, extra) => event("keyDown", context, extra),
    up: (context) => event("keyUp", context),
    press(context, extra) { event("keyDown", context, extra); event("keyUp", context, extra); },
    turn: (context, ticks) => event("dialRotate", context, { ticks, pressed: false }),
    pushDial(context) { event("dialDown", context); event("dialUp", context); },
    openSettings: (context) => event("propertyInspectorDidAppear", context),
    closeSettings: (context) => event("propertyInspectorDidDisappear", context),
    fromSettings: (context, payload) => send({ event: "sendToPlugin", action: `${UUID}.${kinds[context].kind}`, context, payload }),
    link: (url) => send({ event: "didReceiveDeepLink", payload: { url } }),
    async stop() {
      if (deck.exit === undefined) { child.kill(); await new Promise((r) => child.once("exit", r)); }
      for (const c of app.clients) c.terminate();
      app.close();
      rmSync(folder, { recursive: true, force: true });
    },
  });
  return deck;
}
