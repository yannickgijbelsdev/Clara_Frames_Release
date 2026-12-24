import { EventEmitter } from "node:events";
import WebSocket from "ws";

const RETRY_MS = 3000;

/** Clara Frames Studio on this computer. It answers the same commands as the Studio page. */
export class Studio extends EventEmitter {
  constructor(url, origin) {
    super();
    Object.assign(this, { url, origin, state: null, pictures: new Map(), waiting: new Map(), count: 0, closed: false });
  }

  connect() {
    const ws = new WebSocket(this.url, { origin: this.origin, perMessageDeflate: false, handshakeTimeout: 5000 });
    this.ws = ws;
    ws.on("message", (data, isBinary) => (isBinary ? this.#picture(data) : this.#message(JSON.parse(data.toString()))));
    ws.on("error", () => {}); // "close" follows
    ws.on("close", () => {
      for (const { reject } of this.waiting.values()) reject(new Error("The connection with the Studio was lost"));
      this.waiting.clear();
      this.pictures.clear();
      if (this.state) {
        this.state = null;
        this.emit("change");
      }
      if (!this.closed) this.retry = setTimeout(() => this.connect(), RETRY_MS);
    });
  }

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.ws?.terminate();
  }

  #message(msg) {
    if (msg.type === "state") {
      this.state = msg.state;
      this.emit("change");
    } else if (msg.type === "reply") {
      const waiting = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      if (msg.ok) waiting?.resolve(msg.result);
      else waiting?.reject(new Error(msg.error));
    }
  }

  // A picture is its name, a zero byte and the JPEG.
  #picture(data) {
    const split = data.indexOf(0);
    const name = data.toString("utf8", 0, split);
    if (name === "program") return; // no key shows it
    this.pictures.set(name, data.subarray(split + 1));
    this.emit("picture", name);
  }

  send(cmd, args = {}) {
    if (!this.state) return Promise.reject(new Error("Clara Frames Studio is not running on this computer"));
    return new Promise((resolve, reject) => {
      this.count += 1;
      this.waiting.set(this.count, { resolve, reject });
      this.ws.send(JSON.stringify({ id: this.count, cmd, args }));
    });
  }

  find(group, id) {
    return this.state?.[group].find((item) => item.id === id);
  }
}
