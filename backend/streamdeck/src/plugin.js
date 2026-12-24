import { readFileSync } from "node:fs";
import streamDeck, { SingletonAction } from "@elgato/streamdeck";
import { Flows } from "./flows.js";
import { dataUrl, keyImage } from "./icons.js";
import { EMPTY, HOLD_MS, KEYS } from "./keys.js";
import { Layouts } from "./layouts.js";
import { Server } from "./server.js";
import { Studio } from "./studio.js";

const UUID = "com.koodh.clara-frames";
const PICTURE_MS = 250;
const HINT_MS = 1200;
const VOLUME_STEP = 0.02, MAX_VOLUME = 1.5; // the same maximum as the Studio page

const url = process.env.CLARA_FRAMES_URL || "https://frames.koodh.com";
const { Version } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const studio = new Studio(process.env.CLARA_STUDIO_URL || "ws://127.0.0.1:47800/ws", process.env.CLARA_STUDIO_ORIGIN || "https://frames.koodh.com");
const server = new Server(url, Version);
const flows = new Flows(server);
const layouts = new Layouts(server, () => ({ devices: devices(), studio: studioChoices() }));
const shown = new Map(); // id of a key or dial -> Shown
let settingsOpen = null; // kind of the key whose settings are open

// Our profile fills a Stream Deck with keys that follow the layout. Other devices get them by hand.
const PROFILES = { 0: "sd", 1: "mini", 2: "xl", 3: "mobile", 7: "plus", 9: "neo" };
const DIALS = { 7: 4, 10: 2, 12: 2, 13: 6 };

/** One key or dial that is on a Stream Deck now. */
class Shown {
  constructor(kind, action, payload) {
    Object.assign(this, { own: kind, action, ownSettings: payload.settings, multi: !!payload.isInMultiAction, drawn: {} });
    const { column, row } = payload.coordinates || {};
    this.place = payload.controller === "Encoder" ? `dial:${column}` : `${column},${row}`;
  }

  /** A "key" does what was chosen for its place on the Stream Deck page, the others what their settings say. */
  get chosen() {
    return this.own === "key" ? layouts.find(this.action.device.id, this.place) : { ...this.ownSettings, kind: this.own };
  }

  get kind() { return this.chosen?.kind; }
  get settings() { return this.chosen || {}; }
  get def() { return KEYS[this.kind] || EMPTY; }

  /** Another action, so what was going on for the old one stops. */
  changed() {
    this.gone();
    Object.assign(this, { holding: null, hint: null, pictureTimer: null, volume: undefined });
    this.draw();
  }

  get ctx() {
    return { settings: this.settings, multi: this.multi, holding: !!(this.holding || this.hint), studio, flows, connected: !!server.key, now: Date.now() };
  }

  draw() {
    if (this.multi) return;
    const view = this.def.view(this.ctx);
    this.picture = view.picture;
    if (this.action.isDial()) this.#drawDial(view);
    else this.#drawKey(view);
  }

  #drawKey(view) {
    const lines = view.title.split("\n").length;
    const jpeg = view.picture ? studio.pictures.get(view.picture)?.toString("base64") : null;
    this.pictureAt = Date.now();
    this.#send("title", view.title, () => this.action.setTitle(view.title));
    const image = keyImage({ ...view, jpeg, lines });
    this.#send("image", image, () => this.action.setImage(dataUrl(image)));
  }

  #drawDial(view) {
    const volume = this.volume ?? view.volume;
    const known = volume !== undefined;
    const feedback = {
      title: view.title.replace("\n", " "), icon: dataUrl(keyImage({ icon: view.icon, dim: view.dim, tone: view.tone, filled: view.filled })),
      value: !known ? "" : view.filled ? "Muted" : `${Math.round(volume * 100)}%`,
      indicator: known ? Math.round((volume / MAX_VOLUME) * 100) : 0,
    };
    this.#send("dial", JSON.stringify(feedback), () => this.action.setFeedback(feedback));
  }

  /** Stream Deck only hears about what changed. */
  #send(part, value, send) {
    if (this.drawn[part] === value) return;
    this.drawn[part] = value;
    send().catch((e) => streamDeck.logger.warn(e.message));
  }

  /** The pictures of a camera come faster than a key should change. */
  newPicture() {
    if (this.pictureTimer || !this.action.isKey()) return;
    const wait = Math.max(0, PICTURE_MS - (Date.now() - (this.pictureAt || 0)));
    this.pictureTimer = setTimeout(() => { this.pictureTimer = null; this.draw(); }, wait);
  }

  down() {
    if (!this.multi && this.def.holds?.(this.ctx)) {
      clearTimeout(this.holding);
      this.holding = setTimeout(() => { this.holding = null; this.#run("hold"); this.draw(); }, HOLD_MS);
      this.draw();
    } else this.#run("press");
  }

  up() {
    if (!this.holding) return;
    clearTimeout(this.holding);
    this.holding = null;
    // After a short press the key keeps telling a moment that it has to be held.
    clearTimeout(this.hint);
    this.hint = setTimeout(() => { this.hint = null; this.draw(); }, HINT_MS);
    this.draw();
  }

  async #run(what) {
    try {
      await this.def[what](this.ctx);
    } catch (e) {
      streamDeck.logger.warn(`${this.kind}: ${e.message}`);
      this.action.showAlert().catch(() => {});
    }
  }

  /** Turning is faster than the Studio saves, so send the newest volume when the last one arrived. */
  async turn(ticks) {
    if (this.kind !== "sound") return;
    const { id } = this.settings;
    const now = this.volume ?? studio.find("inputs", id)?.volume;
    if (now === undefined) {
      this.action.showAlert().catch(() => {});
      return;
    }
    this.volume = Math.min(MAX_VOLUME, Math.max(0, Math.round((now + ticks * VOLUME_STEP) * 100) / 100));
    this.draw();
    if (this.turning) return;
    this.turning = true;
    try {
      let sent;
      while (sent !== this.volume) {
        sent = this.volume;
        await studio.send("update_input", { id, volume: sent });
      }
    } catch (e) {
      streamDeck.logger.warn(`volume: ${e.message}`);
      this.action.showAlert().catch(() => {});
    }
    this.turning = false;
    // The Studio tells the new volume a moment after its answer.
    clearTimeout(this.volumeTimer);
    this.volumeTimer = setTimeout(() => { if (!this.turning) { this.volume = undefined; this.draw(); } }, 700);
  }

  gone() {
    for (const timer of [this.holding, this.hint, this.pictureTimer, this.volumeTimer]) clearTimeout(timer);
  }
}

const choice = ({ id, name, kind }) => ({ id, name, kind });
const studioChoices = () => studio.state && Object.fromEntries(
  ["inputs", "overlays", "outputs"].map((group) => [group, studio.state[group].map(choice)]));

/** Everything the settings of a key can show. */
const choices = () => ({
  studio: studioChoices(),
  flows: { status: flows.status, list: flows.list.map(({ id, name, project, items, placed }) => ({ id, name, project, items, placed })) },
});

/** The Stream Decks on this computer, and which of their keys follow the layout now. */
function devices() {
  const places = Map.groupBy([...shown.values()].filter((key) => key.own === "key" && !key.multi), (key) => key.action.device.id);
  return [...streamDeck.devices].filter((d) => d.isConnected || places.has(d.id)).slice(0, 10).map((d) => ({
    id: d.id, name: d.name || "Stream Deck", type: d.type, columns: d.size.columns, rows: d.size.rows, dials: DIALS[d.type] || 0,
    shown: (places.get(d.id) || []).map((key) => key.place),
  }));
}

let told = "";
function tellSettings(always = false) {
  if (!settingsOpen) return;
  const now = choices(), text = JSON.stringify(now);
  if (text === told && !always) return;
  told = text;
  streamDeck.ui.sendToPropertyInspector(now).catch(() => {});
}

function drawAll(...kinds) {
  for (const key of shown.values()) if (kinds.includes(key.kind)) key.draw();
  tellSettings();
}
const wantFlows = () => flows.want(settingsOpen === "flow" || [...shown.values()].some((key) => key.kind === "flow"));

// The layouts are saved here too, so the keys for the Studio also work without internet.
const save = () => streamDeck.settings.setGlobalSettings({ key: server.key, layouts: layouts.layouts });

async function saveKey(key) {
  server.key = key;
  layouts.layouts = {};
  await save();
  for (const item of shown.values()) if (item.own === "key") item.changed();
  await Promise.all([flows.newKey(), layouts.sync()]);
}

class Action extends SingletonAction {
  constructor(kind) {
    super();
    this.kind = kind;
    this.manifestId = `${UUID}.${kind}`;
  }

  onWillAppear({ action, payload }) {
    shown.get(action.id)?.gone();
    const key = new Shown(this.kind, action, payload);
    shown.set(action.id, key);
    wantFlows();
    key.draw();
    if (this.kind === "key") layouts.soon();
  }

  onWillDisappear({ action }) {
    shown.get(action.id)?.gone();
    shown.delete(action.id);
    wantFlows();
    if (this.kind === "key") layouts.soon();
  }

  onDidReceiveSettings({ action, payload }) {
    const key = shown.get(action.id);
    if (!key) return;
    key.ownSettings = payload.settings;
    key.changed();
  }

  onKeyDown({ action, payload }) {
    // Keys in a multi-action never appear, so there may be nothing to find.
    (shown.get(action.id) || new Shown(this.kind, action, payload)).down();
  }

  onKeyUp({ action }) { shown.get(action.id)?.up(); }
  onDialDown({ action }) { shown.get(action.id)?.down(); }
  onTouchTap({ action }) { shown.get(action.id)?.down(); }
  onDialRotate({ action, payload }) { return shown.get(action.id)?.turn(payload.ticks); }

  onPropertyInspectorDidAppear() {
    settingsOpen = this.kind;
    wantFlows();
    tellSettings(true);
  }

  onPropertyInspectorDidDisappear() {
    settingsOpen = null;
    wantFlows();
  }

  onSendToPlugin({ payload }) {
    if (payload.get) tellSettings(true);
    if (payload.connect) return streamDeck.system.openUrl(`${url}/stream-deck`);
    if (typeof payload.key === "string") return saveKey(payload.key.trim());
  }
}

for (const kind of [...Object.keys(KEYS), "key"]) streamDeck.actions.registerAction(new Action(kind));

let toldStudio = "";
studio.on("change", () => {
  drawAll("input", "mix", "overlay", "output", "sound");
  const now = JSON.stringify(studioChoices());
  if (now !== toldStudio) layouts.soon();
  toldStudio = now;
});
studio.on("picture", (name) => { for (const key of shown.values()) if (key.picture === name) key.newPicture(); });
flows.on("change", () => drawAll("flow"));
layouts.on("change", () => {
  for (const key of shown.values()) if (key.own === "key") key.changed();
  wantFlows();
  save().catch((e) => streamDeck.logger.warn(e.message));
});
layouts.on("show", (id) => {
  const profile = PROFILES[streamDeck.devices.getDeviceById(id)?.type];
  if (profile) streamDeck.profiles.switchToProfile(id, `profiles/${profile}`).catch((e) => streamDeck.logger.warn(e.message));
});
for (const event of ["onDeviceDidConnect", "onDeviceDidDisconnect", "onDeviceDidChange"]) streamDeck.devices[event](() => layouts.soon());
setInterval(() => drawAll("output"), 1000); // the running time

// "Connect this computer" on the Stream Deck page of Clara Frames.
streamDeck.system.onDidReceiveDeepLink(({ url }) => {
  if (url.path === "/connect" && /^cfsd_[\w-]{20,100}$/.test(url.fragment)) saveKey(url.fragment).catch((e) => streamDeck.logger.error(e.message));
});

await streamDeck.connect();
studio.connect();
const saved = await streamDeck.settings.getGlobalSettings();
if (saved.key && !server.key) {
  server.key = saved.key;
  layouts.layouts = saved.layouts || {};
  for (const item of shown.values()) if (item.own === "key") item.changed();
  wantFlows();
  await Promise.all([flows.newKey(), layouts.sync()]);
}
