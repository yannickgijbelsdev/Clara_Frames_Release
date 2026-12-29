import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// The Studio program runs on this computer and does the mixing. This page is its remote control.
const URL_WS = "ws://127.0.0.1:47800/ws";
const RETRY_MS = 3000;

class StudioConnection {
  constructor() {
    this.view = { status: "connecting", state: null, version: null };
    this.levels = {};
    this.waiting = new Map();
    this.pictures = new Map(); // name -> Set of functions that show a picture
    this.listeners = new Set();
    this.levelListeners = new Set();
    this.users = 0;
    this.count = 0;
  }

  set(change) {
    this.view = { ...this.view, ...change };
    this.listeners.forEach((f) => f());
  }

  open() {
    this.users += 1;
    if (this.users === 1) this.connect();
    return () => {
      this.users -= 1;
      if (this.users) return;
      clearTimeout(this.retry);
      this.ws?.close();
      this.ws = null;
    };
  }

  connect() {
    const ws = new WebSocket(URL_WS);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onmessage = ({ data }) => (typeof data === "string" ? this.onMessage(JSON.parse(data)) : this.onPicture(data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.waiting.forEach(({ reject }) => reject(new Error("The connection with the Studio was lost")));
      this.waiting.clear();
      this.levels = {};
      this.set({ status: "offline" });
      this.retry = setTimeout(() => this.connect(), RETRY_MS);
    };
  }

  onMessage(msg) {
    if (msg.type === "hello") this.set({ version: msg.version });
    else if (msg.type === "state") this.set({ status: "online", state: msg.state });
    else if (msg.type === "levels") {
      this.levels = msg.levels;
      this.levelListeners.forEach((f) => f());
    } else if (msg.type === "reply") {
      const waiting = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      if (msg.ok) waiting?.resolve(msg.result);
      else waiting?.reject(new Error(msg.error));
    }
  }

  // A picture is its name, a zero byte and the JPEG.
  onPicture(data) {
    const bytes = new Uint8Array(data);
    const split = bytes.indexOf(0);
    const show = this.pictures.get(new TextDecoder().decode(bytes.subarray(0, split)));
    if (show?.size) {
      const blob = new Blob([bytes.subarray(split + 1)], { type: "image/jpeg" });
      show.forEach((f) => f(blob));
    }
  }

  send = (cmd, args = {}) => new Promise((resolve, reject) => {
    if (this.ws?.readyState !== WebSocket.OPEN) { reject(new Error("The Studio is not connected")); return; }
    this.count += 1;
    this.waiting.set(this.count, { resolve, reject });
    this.ws.send(JSON.stringify({ id: this.count, cmd, args }));
  });
}

const connection = new StudioConnection();
const subscribe = (f) => { connection.listeners.add(f); return () => connection.listeners.delete(f); };
const subscribeLevels = (f) => { connection.levelListeners.add(f); return () => connection.levelListeners.delete(f); };

export function useStudio() {
  useEffect(() => connection.open(), []);
  const view = useSyncExternalStore(subscribe, () => connection.view);
  return { ...view, send: connection.send };
}

// dB per channel to 0..1 for the meters: -60 dB is empty, 0 dB is full.
export const meterPart = (db) => Math.min(1, Math.max(0, (db + 60) / 60));
export function useLevel(name) {
  const levels = useSyncExternalStore(subscribeLevels, () => connection.levels);
  const [left = -90, right = left] = levels[name] || [];
  return [meterPart(left), meterPart(right)];
}

/** The meters of the sound processing, for SoundProcessor. */
export const useProcessing = () => useSyncExternalStore(subscribeLevels, () => connection.levels).processing;

/** Live pictures of an input, or of the broadcast itself with the name "program". */
export function useLivePicture(name) {
  const ref = useRef(null);
  const [has, setHas] = useState(false);
  useEffect(() => {
    setHas(false);
    if (!name) return undefined;
    let url = null;
    const show = (blob) => {
      if (!ref.current) return;
      const old = url;
      url = URL.createObjectURL(blob);
      ref.current.src = url;
      if (old) URL.revokeObjectURL(old);
      setHas(true);
    };
    const all = connection.pictures.get(name) || new Set();
    connection.pictures.set(name, all.add(show));
    return () => { all.delete(show); if (url) URL.revokeObjectURL(url); };
  }, [name]);
  return [ref, has];
}

/** Is version `a` ("0.15.0") newer than `b`? */
export function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  const i = x.findIndex((n, k) => n !== (y[k] || 0));
  return i >= 0 && x[i] > (y[i] || 0);
}
