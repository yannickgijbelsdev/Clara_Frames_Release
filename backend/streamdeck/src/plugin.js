import { readFileSync } from "node:fs";
import streamDeck, { SingletonAction } from "@elgato/streamdeck";
import { Flows } from "./flows.js";
import { dataUrl, keyImage } from "./icons.js";
import { HOLD_MS, KEYS } from "./keys.js";
import { Studio } from "./studio.js";

const UUID = "com.koodh.clara-frames";
const PICTURE_MS = 250;
const HINT_MS = 1200;
const VOLUME_STEP = 0.02, MAX_VOLUME = 1.5; // the same maximum as the Studio page

const server = process.env.CLARA_FRAMES_URL || "https://frames.koodh.com";
const { Version } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const studio = new Studio(process.env.CLARA_STUDIO_URL || "ws://127.0.0.1:47800/ws", process.env.CLARA_STUDIO_ORIGIN || "https://frames.koodh.com");
const flows = new Flows(server, Version);
const shown = new Map(); // id of a key or dial -> Shown
let settingsOpen = null; // kind of the key whose settings are open

/** One key or dial that is on a Stream Deck now. */
class Shown {
  constructor(kind, action, payload) {
    Object.assign(this, { kind, action, settings: payload.settings, multi: !!payload.isInMultiAction, def: KEYS[kind], drawn: {} });
  }

  get ctx() {
    return { settings: this.settings, multi: this.multi, holding: !!(this.holding || this.hint), studio, flows, now: Date.now() };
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

/** Everything the settings of a key can show. */
function choices() {
  const name = ({ id, name: label, kind }) => ({ id, name: label, kind });
  const state = studio.state;
  return {
    studio: state && { inputs: state.inputs.map(name), overlays: state.overlays.map(name), outputs: state.outputs.map(name) },
    flows: { status: flows.status, list: flows.list.map(({ id, name: label, project, items, placed }) => ({ id, name: label, project, items, placed })) },
  };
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

async function saveKey(key) {
  await streamDeck.settings.setGlobalSettings({ key });
  await flows.setKey(key);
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
  }

  onWillDisappear({ action }) {
    shown.get(action.id)?.gone();
    shown.delete(action.id);
    wantFlows();
  }

  onDidReceiveSettings({ action, payload }) {
    const key = shown.get(action.id);
    if (!key) return;
    key.settings = payload.settings;
    key.volume = undefined;
    key.draw();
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
    if (payload.connect) return streamDeck.system.openUrl(`${server}/stream-deck`);
    if (typeof payload.key === "string") return saveKey(payload.key.trim());
  }
}

for (const kind of Object.keys(KEYS)) streamDeck.actions.registerAction(new Action(kind));

studio.on("change", () => drawAll("input", "mix", "overlay", "output", "sound"));
studio.on("picture", (name) => { for (const key of shown.values()) if (key.picture === name) key.newPicture(); });
flows.on("change", () => drawAll("flow"));
setInterval(() => drawAll("output"), 1000); // the running time

// "Connect this computer" on the Stream Deck page of Clara Frames.
streamDeck.system.onDidReceiveDeepLink(({ url }) => {
  if (url.path === "/connect" && /^cfsd_[\w-]{20,100}$/.test(url.fragment)) saveKey(url.fragment).catch((e) => streamDeck.logger.error(e.message));
});

await streamDeck.connect();
studio.connect();
const { key } = await streamDeck.settings.getGlobalSettings();
if (key && !flows.key) await flows.setKey(key);
