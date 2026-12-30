import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

// Clara Studio runs on this computer. This page is its remote control, in the program itself and in Clara Frames.
export const HOST = "127.0.0.1:47810";
const RETRY_MS = 1000;

class Connection {
  view = { status: "connecting", state: null, version: null };
  meters = {};
  offset = 0; // what to add to the clock of the browser for the exact time
  waiting = new Map();
  listeners = new Set();
  meterListeners = new Set();
  users = 0;
  count = 0;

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
      const old = this.ws;
      this.ws = null;
      old?.close();
    };
  }

  connect() {
    const ws = new WebSocket(`ws://${HOST}/ws`);
    this.ws = ws;
    ws.onmessage = ({ data }) => this.onMessage(JSON.parse(data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.waiting.forEach(({ reject }) => reject(new Error("The connection with Clara Studio was lost")));
      this.waiting.clear();
      this.set({ status: "offline" });
      this.retry = setTimeout(() => this.connect(), RETRY_MS);
    };
  }

  onMessage(msg) {
    if (msg.type === "hello") this.set({ version: msg.version });
    else if (msg.type === "state") {
      this.offset = msg.now - Date.now() / 1000;
      this.set({ status: "online", state: msg.state });
    } else if (msg.type === "meters") {
      this.meters = msg.meters;
      this.meterListeners.forEach((f) => f());
    } else if (msg.type === "reply") {
      const waiting = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      if (msg.ok) waiting?.resolve(msg.result);
      else waiting?.reject(new Error(msg.error));
    }
  }

  send = (cmd, args = {}) => new Promise((resolve, reject) => {
    if (this.ws?.readyState !== WebSocket.OPEN) { reject(new Error("Clara Studio is not connected")); return; }
    this.count += 1;
    this.waiting.set(this.count, { resolve, reject });
    this.ws.send(JSON.stringify({ id: this.count, cmd, args }));
  });
}

export const connection = new Connection();
const subscribe = (f) => { connection.listeners.add(f); return () => connection.listeners.delete(f); };
const subscribeMeters = (f) => { connection.meterListeners.add(f); return () => connection.meterListeners.delete(f); };

export const now = () => Date.now() / 1000 + connection.offset;

export function useConnection() {
  useEffect(() => connection.open(), []);
  return useSyncExternalStore(subscribe, () => connection.view);
}
export const useStudio = () => useSyncExternalStore(subscribe, () => connection.view).state;
export const useMeters = (id) => useSyncExternalStore(subscribeMeters, () => connection.meters)[id];

/** The exact time, drawn again when the shown second changes. */
export function useNow(every = 100) {
  const [time, setTime] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return time;
}

// -- messages at the bottom of the page
let notice = null;
const noticeListeners = new Set();
let noticeTimer;
export function say(text, bad = false) {
  clearTimeout(noticeTimer);
  notice = text ? { text, bad } : null;
  noticeListeners.forEach((f) => f());
  if (text) noticeTimer = setTimeout(() => say(null), bad ? 7000 : 3000);
}
export const useNotice = () => useSyncExternalStore((f) => { noticeListeners.add(f); return () => noticeListeners.delete(f); }, () => notice);

/** Sends a command and shows what went wrong. Gives undefined after an error. */
export const act = (cmd, args) => connection.send(cmd, args).catch((e) => { say(e.message, true); });

/** The answer to a question, asked again when `keys` change. */
export function useAnswer(cmd, args, keys) {
  const [answer, setAnswer] = useState(null);
  const ask = useCallback(() => {
    let gone = false;
    connection.send(cmd, args).then((a) => { if (!gone) setAnswer(a); }, (e) => { if (!gone) say(e.message, true); });
    return () => { gone = true; };
  }, keys); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(ask, [ask]);
  return [answer, ask];
}

export function upload(file, options, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `http://${HOST}/import?${new URLSearchParams({ name: file.name, ...options })}`);
    request.upload.onprogress = (e) => onProgress(e.loaded / (e.total || 1));
    request.onload = () => {
      let answer = {};
      try { answer = JSON.parse(request.responseText); } catch { /* no JSON: the error below */ }
      if (request.status === 200) resolve(answer.media);
      else reject(new Error(answer.error || `${file.name} could not be copied`));
    };
    request.onerror = () => reject(new Error("The connection with Clara Studio was lost"));
    request.send(file);
  });
}
