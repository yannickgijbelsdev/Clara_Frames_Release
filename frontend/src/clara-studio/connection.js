import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { sound } from "./sound";

// Clara Studio runs on this computer. This page is its remote control, in the program itself and in Clara Frames.
// Every edition on this computer has its own port. The window of an edition always stays with its own.
const FIRST = 47810;
const own = window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost" ? Number(window.location.port) : 0;
export const inWindow = own >= FIRST && own < FIRST + 100;
const RETRY_MS = 1000;
const PIECE = 4 * 2 ** 20; // of a file, for the server
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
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
  web = false; // without a program: Clara Frames runs Clara Studio and this browser plays the sound
  page = newId();
  tried = 0;

  set(change) {
    this.view = { ...this.view, ...change };
    this.listeners.forEach((f) => f());
  }

  open() {
    this.users += 1;
    if (this.users === 1 && !this.away) {
      if (!inWindow && stored.web && this.cloud) this.useWeb();
      else this.connect();
    }
    return () => {
      this.users -= 1;
      if (this.users) return;
      clearTimeout(this.retry);
      const old = this.ws;
      this.ws = null;
      this.web = false;
      sound.close();
      old?.close();
    };
  }

  /** Another edition, in the browser. */
  use(port) {
    this.away = null;
    this.web = false;
    sound.close();
    store({ web: false });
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

  /** Without a program. `start`: somebody asked for it, otherwise only the one that is there. */
  useWeb() {
    clearTimeout(this.retry);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.lost();
    this.away = null;
    this.web = true;
    this.meters = {};
    store({ web: true, away: null });
    this.set({ status: "connecting", state: null, starting: { state: "starting" } });
    sound.open(this.cloud.line("sound", this.page));
    return this.connectWeb();
  }

  async connectWeb() {
    const again = (ms) => { if (this.web && this.users) this.retry = setTimeout(() => this.connectWeb(), ms); };
    let there;
    try {
      there = await this.cloud.browser();
      if (this.web && ["none", "off"].includes(there.state)) { await this.cloud.startBrowser(); there = { state: "starting" }; }
    } catch (e) { there = { state: "wrong", error: e.message }; }
    if (!this.web || !this.users) return;
    if (there.state !== "running") { this.set({ starting: there }); again(there.state === "wrong" ? 5000 : RETRY_MS); return; }
    const ws = new WebSocket(this.cloud.line("ws", this.page));
    this.ws = ws;
    ws.onmessage = ({ data }) => this.onMessage(JSON.parse(data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      sound.follow(false);
      this.lost();
      this.set({ status: "offline" });
      again(RETRY_MS);
    };
  }

  /** A program on another computer, through Clara Frames. */
  async useAway(id) {
    this.web = false;
    sound.close();
    clearTimeout(this.retry);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.lost();
    this.away = id;
    this.meters = {};
    store({ away: id, web: false });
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
    if (!this.cloud || this.view.state || this.web) return;
    const open = (await this.cloud.programs().catch(() => [])).filter((p) => p.here);
    if (open.length && !this.view.state && !this.away && this.users) this.useAway((open.find((p) => p.id === stored.away) || open[0]).id);
    else if (!open.length && (await this.cloud.browser().catch(() => ({}))).state === "running" && !this.view.state && !this.away && !this.web && this.users) this.useWeb();
  }

  /** The page knows who is here: from before it was loaded again, or from Clara Frames. */
  async enter() {
    const kept = this.session();
    if (kept && (await this.send("resume", { session: kept }).catch(() => null))) return;
    if (!this.cloud) return;
    try { this.remember((await this.send("sign_in_key", { key: await this.cloud.session() })).session); } catch { /* Ctrl + M tells why */ }
  }
  session() { try { return sessionStorage.getItem(`clara-studio-session-${this.web ? "web" : this.port}`); } catch { return null; } }
  remember(id) { try { sessionStorage.setItem(`clara-studio-session-${this.web ? "web" : this.port}`, id); } catch { /* private window */ } }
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
      if (this.web) sound.follow(true);
      const first = this.greeted !== this.ws && msg.state.me && msg.state.ready;
      if (first) this.greeted = this.ws;
      if (this.failed) {
        this.failed = 0;
        if (!inWindow && !this.web) store({ port: this.port, ports: msg.state.editions.map((e) => e.port) });
      }
      this.offset = msg.now - Date.now() / 1000;
      this.set({ status: "online", state: msg.state });
      if (first) this.enter();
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

/** The server takes no large files at once. */
async function inPieces(file, options, onProgress) {
  const part = newId();
  let at = 0;
  for (;;) {
    const piece = file.slice(at, at + PIECE), last = at + piece.size >= file.size, from = at;
    // eslint-disable-next-line no-await-in-loop
    const answer = await connection.cloud.piece({ part, at, name: file.name, ...options, ...(last ? {} : { more: 1 }) }, piece, (sent) => onProgress((from + sent) / (file.size || 1)));
    if (last) return answer.media;
    at += piece.size;
  }
}

export function upload(file, options, onProgress = () => {}) {
  if (connection.away) return Promise.reject(new Error("Add files at the computer of Clara Studio itself"));
  if (connection.web) return inPieces(file, options, onProgress);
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
