import { useSyncExternalStore } from "react";

// Without the program the browser itself plays what is on air. Pieces come with the moment they belong to, and the player keeps
// a small stock of them, so the sound goes on when the internet hesitates. It asks for more stock when that was not enough.
const RATE = 48000;
const PLAYER = "/engine/clara-player.js?1";

const kept = () => { try { return JSON.parse(localStorage.getItem("clara-studio-sound")) || {}; } catch { return {}; } };

class Sound {
  view = { on: kept().on !== false, volume: kept().volume ?? 1, playing: false };
  listeners = new Set();
  url = null; // where the sound comes from: only without the program
  there = false;
  stats = null;

  set(change) {
    this.view = { ...this.view, ...change };
    try { localStorage.setItem("clara-studio-sound", JSON.stringify({ on: this.view.on, volume: this.view.volume })); } catch { /* private window */ }
    this.listeners.forEach((f) => f());
  }

  start() { this.wake().catch((e) => { console.error("The sound does not start", e); this.context?.close(); this.context = null; this.set({ playing: false }); }); }
  /** A browser only plays after somebody did something on the page. */
  async wake() {
    if (!this.view.on) return;
    if (!this.context) {
      this.context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
      this.context.onstatechange = () => this.set({ playing: this.context.state === "running" });
      this.volume = new GainNode(this.context, { gain: this.view.volume });
      this.volume.connect(this.context.destination);
      this.ready = this.context.audioWorklet.addModule(PLAYER);
    }
    this.context.resume().catch(() => {});
    await this.ready;
    this.connect();
  }

  open(url) {
    this.url = url;
    window.addEventListener("pointerdown", this.touched);
    window.addEventListener("keydown", this.touched);
    this.start(); // works at once when the browser knows this page
  }
  touched = () => { if (this.url && this.view.on && this.context?.state !== "running") this.start(); };

  /** Does Clara Studio run? Before that there is nothing to connect to. */
  follow(there) {
    if (this.there === there) return;
    this.there = there;
    if (there && this.context?.state === "running") this.connect();
  }

  close() {
    this.url = null;
    this.there = false;
    window.removeEventListener("pointerdown", this.touched);
    window.removeEventListener("keydown", this.touched);
    this.cut();
    this.context?.suspend().catch(() => {});
  }

  cut() {
    clearTimeout(this.retry);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.node?.disconnect();
    this.node = null;
  }

  connect() {
    if (!this.url || !this.there || !this.context || this.ws || !this.view.on) return;
    const node = new AudioWorkletNode(this.context, "clara-player", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(this.volume);
    node.port.onmessage = ({ data }) => { this.stats = data; };
    const ws = new WebSocket(this.url);
    ws.binaryType = "arraybuffer";
    ws.onmessage = ({ data }) => node.port.postMessage(data, [data]);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.cut();
      this.retry = setTimeout(() => this.connect(), 1000);
    };
    this.node = node;
    this.ws = ws;
  }

  turn(on) {
    this.set({ on });
    if (on) this.start();
    else { this.cut(); this.context?.suspend().catch(() => {}); }
  }
  setVolume(volume) {
    this.set({ volume });
    this.volume?.gain.setTargetAtTime(volume, this.context.currentTime, 0.02);
  }
}

export const sound = new Sound();
export const useSound = () => useSyncExternalStore((f) => { sound.listeners.add(f); return () => sound.listeners.delete(f); }, () => sound.view);
