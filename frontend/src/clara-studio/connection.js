import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

// Clara Studio runs on this computer. This page is its remote control, in the program itself and in Clara Frames.
// Every edition on this computer has its own port. The window of an edition always stays with its own.
const FIRST = 47810;
const own = window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost" ? Number(window.location.port) : 0;
export const inWindow = own >= FIRST && own < FIRST + 100;
const RETRY_MS = 1000;
const GIVE_UP = 8; // tries before the page looks for another edition that is open
const stored = (() => { try { return JSON.parse(localStorage.getItem("clara-studio-editions")) || {}; } catch { return {}; } })();
const store = (change) => { Object.assign(stored, change); try { localStorage.setItem("clara-studio-editions", JSON.stringify(stored)); } catch { /* private window */ } };

class Connection {
  view = { status: "connecting", state: null, version: null };
  meters = {};
  offset = 0; // what to add to the clock of the browser for the exact time
  waiting = new Map();
  listeners = new Set();
  meterListeners = new Set();
  users = 0;
  port = inWindow ? own : stored.port || FIRST;
  failed = GIVE_UP; // the first time it does not wait
  count = 0;
  cloud = null; // Clara Frames, for a page there: who is signed in, and programs on other computers
  away = null; // the id of a program on another computer
  tried = 0;

  set(change) {
    this.view = { ...this.view, ...change };
    this.listeners.forEach((f) => f());
  }

  open() {
    this.users += 1;
    if (this.users === 1 && !this.away) this.connect();
    return () => {
      this.users -= 1;
      if (this.users) return;
      clearTimeout(this.retry);
      const old = this.ws;
      this.ws = null;
      old?.close();
    };
  }

  /** Another edition, in the browser. */
  use(port) {
    this.away = null;
    clearTimeout(this.retry);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.lost();
    this.port = port;
    this.failed = -GIVE_UP; // it may still have to start
    this.meters = {};
    this.set({ status: "connecting", state: null });
    this.connect();
  }

  /** A program on another computer, through Clara Frames. */
  async useAway(id) {
    clearTimeout(this.retry);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.lost();
    this.away = id;
    this.meters = {};
    store({ away: id });
    this.set({ status: "connecting", state: null });
    let have = 0;
    while (this.away === id && this.users) {
      try {
        const news = await this.cloud.look(id, have);
        if (this.away !== id) return;
        have = news.number;
        if (news.parts?.state) {
          const part = (name) => news.parts[name] && JSON.parse(news.parts[name]);
          this.offset = news.now - Date.now() / 1000;
          this.set({ status: "online", version: news.version, state: { ...part("state"), ...part("settings"), ads: part("ads"), news: part("news"), me: news.me } });
        }
      } catch {
        if (this.away !== id) return;
        have = 0;
        this.set({ status: "offline" });
        await new Promise((done) => { setTimeout(done, 3000); });
      }
    }
    if (this.away === id) this.away = null; // the page was closed
  }

  /** Nothing runs on this computer: is there a program on another one? */
  async elsewhere() {
    if (!this.cloud || this.view.state) return;
    const open = (await this.cloud.programs().catch(() => [])).filter((p) => p.here);
    if (open.length && !this.view.state && !this.away && this.users) this.useAway((open.find((p) => p.id === stored.away) || open[0]).id);
  }

  /** The page knows who is here: from before it was loaded again, or from Clara Frames. */
  async enter() {
    const kept = this.session();
    if (kept && (await this.send("resume", { session: kept }).catch(() => null))) return;
    if (!this.cloud) return;
    try { this.remember((await this.send("sign_in_key", { key: await this.cloud.session() })).session); } catch { /* Ctrl + M tells why */ }
  }
  session() { try { return sessionStorage.getItem(`clara-studio-session-${this.port}`); } catch { return null; } }
  remember(id) { try { sessionStorage.setItem(`clara-studio-session-${this.port}`, id); } catch { /* private window */ } }
  async signOut() { this.remember(""); await this.send("sign_out"); }

  lost() {
    this.waiting.forEach(({ reject }) => reject(new Error("The connection with Clara Studio was lost")));
    this.waiting.clear();
  }

  next() {
    this.failed += 1;
    if (inWindow || this.failed < GIVE_UP) return;
    const ports = [...new Set([FIRST, ...(stored.ports || [])])];
    this.port = ports[(ports.indexOf(this.port) + 1) % ports.length];
  }

  connect() {
    const ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
    this.ws = ws;
    ws.onmessage = ({ data }) => this.onMessage(JSON.parse(data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.lost();
      this.set({ status: "offline" });
      this.next();
      this.tried += 1;
      if (this.tried === (stored.ports || []).length + 2 || this.tried % 10 === 0) this.elsewhere();
      this.retry = setTimeout(() => this.connect(), RETRY_MS);
    };
  }

  onMessage(msg) {
    if (msg.type === "hello") this.set({ version: msg.version });
    else if (msg.type === "state") {
      this.tried = 0;
      const first = this.greeted !== this.ws;
      this.greeted = this.ws;
      if (this.failed) {
        this.failed = 0;
        if (!inWindow) store({ port: this.port, ports: msg.state.editions.map((e) => e.port) });
      }
      this.offset = msg.now - Date.now() / 1000;
      this.set({ status: "online", state: msg.state });
      if (first && msg.state.me && msg.state.ready) this.enter();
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

  send = (cmd, args = {}) => (this.away ? this.sendAway(cmd, args) : this.sendHere(cmd, args));
  async sendAway(cmd, args) {
    const answer = await this.cloud.order(this.away, cmd, args);
    if (!answer.ok) throw new Error(answer.error);
    return answer.result;
  }
  sendHere = (cmd, args) => new Promise((resolve, reject) => {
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
export const useVersion = () => useSyncExternalStore(subscribe, () => connection.view).version;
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
    if (!args) return undefined; // nothing to ask yet
    let gone = false;
    connection.send(cmd, args).then((a) => { if (!gone) setAnswer(a); }, (e) => { if (!gone) say(e.message, true); });
    return () => { gone = true; };
  }, keys); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(ask, [ask]);
  return [answer, ask];
}

export function upload(file, options, onProgress = () => {}) {
  if (connection.away) return Promise.reject(new Error("Add files at the computer of Clara Studio itself"));
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `http://127.0.0.1:${connection.port}/import?${new URLSearchParams({ name: file.name, ...options })}`);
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
