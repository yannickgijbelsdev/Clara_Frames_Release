import { EventEmitter } from "node:events";

const POLL_MS = 1500;

/** The flows on frames.koodh.com. `status` is no_key, connecting, online, offline or refused. */
export class Flows extends EventEmitter {
  constructor(server) {
    super();
    Object.assign(this, { server, status: "no_key", list: [], wanted: false, queue: Promise.resolve(), sending: 0 });
  }

  /** The server has another key, or none. */
  newKey() {
    this.list = [];
    this.#set(this.server.key ? "connecting" : "no_key");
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

  async #call(path, body) {
    const { key } = this.server;
    try {
      return await this.server.call(path, body);
    } catch (e) {
      if (e.refused && key === this.server.key) this.#set("refused");
      throw e;
    }
  }

  async refresh() {
    clearTimeout(this.timer);
    if (!this.server.key) return;
    const turn = (this.turn = {});
    const { sent, server: { key } } = this;
    try {
      const list = await this.#call("flows");
      // A press during this request makes its answer old.
      if (key === this.server.key && !this.sending && sent === this.sent) {
        this.list = list;
        this.#set("online");
      }
    } catch (e) {
      if (key === this.server.key && this.status !== "refused") this.#set("offline");
    }
    if (this.wanted && turn === this.turn) this.timer = setTimeout(() => this.refresh(), this.status === "refused" ? POLL_MS * 20 : POLL_MS);
  }

  /** One after the other, so quick presses arrive in order. */
  play(id, action, pos = 0) {
    const run = async () => {
      if (!this.server.key) throw new Error("Connect this Stream Deck with Clara Frames first");
      this.sending += 1;
      try {
        const now = await this.#call(`flows/${encodeURIComponent(id)}`, { action, pos });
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
