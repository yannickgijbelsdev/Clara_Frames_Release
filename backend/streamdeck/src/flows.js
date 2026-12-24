import { EventEmitter } from "node:events";

const POLL_MS = 1500;
const TIMEOUT_MS = 8000;

/** The flows on frames.koodh.com. `status` is no_key, connecting, online, offline or refused. */
export class Flows extends EventEmitter {
  constructor(server, version) {
    super();
    Object.assign(this, { server, version, key: "", status: "no_key", list: [], wanted: false, queue: Promise.resolve(), sending: 0 });
  }

  setKey(key) {
    this.key = key || "";
    this.list = [];
    this.#set(this.key ? "connecting" : "no_key");
    return this.refresh();
  }

  /** Only look for changes while a key or its settings show a flow. */
  want(wanted) {
    if (wanted === this.wanted) return;
    this.wanted = wanted;
    if (wanted) this.refresh();
    else clearTimeout(this.timer);
  }

  find(id) {
    return this.list.find((flow) => flow.id === id);
  }

  async #call(path, options = {}) {
    const key = this.key;
    const res = await fetch(`${this.server}/api/streamdeck/${path}`, {
      ...options,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${key}`, "X-Plugin-Version": this.version, "Content-Type": "application/json" },
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    if ((res.status === 401 || res.status === 403) && key === this.key) this.#set("refused");
    const error = new Error(typeof body.detail === "string" ? body.detail : `Clara Frames answered with ${res.status}`);
    error.status = res.status;
    throw error;
  }

  async refresh() {
    clearTimeout(this.timer);
    if (!this.key) return;
    const turn = (this.turn = {});
    const { key, sent } = this;
    try {
      const list = await this.#call("flows");
      // A press during this request makes its answer old.
      if (key === this.key && !this.sending && sent === this.sent) {
        this.list = list;
        this.#set("online");
      }
    } catch (e) {
      if (key === this.key && this.status !== "refused") this.#set("offline");
    }
    if (this.wanted && turn === this.turn) this.timer = setTimeout(() => this.refresh(), this.status === "refused" ? POLL_MS * 20 : POLL_MS);
  }

  /** One after the other, so quick presses arrive in order. */
  play(id, action, pos = 0) {
    const run = async () => {
      if (!this.key) throw new Error("Connect this Stream Deck with Clara Frames first");
      this.sending += 1;
      try {
        const now = await this.#call(`flows/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ action, pos }) });
        this.list = this.list.map((flow) => (flow.id === id ? { ...flow, ...now } : flow));
        this.emit("change");
      } finally {
        this.sending -= 1;
        this.sent = {};
      }
    };
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }

  #set(status) {
    this.status = status;
    this.emit("change");
  }
}
