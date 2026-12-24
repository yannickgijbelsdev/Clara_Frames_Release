import { EventEmitter } from "node:events";

const POLL_MS = 5000, WATCHED_MS = 1500, REFUSED_MS = 30000, SOON_MS = 150;

/**
 * What people chose on the Stream Deck page: per device the action of every key. This tells
 * Clara Frames which devices there are and what the Studio has, and gets the layouts back.
 * `about` gives { devices, studio }. Emits "change" and "show" (put the layout on that device).
 */
export class Layouts extends EventEmitter {
  constructor(server, about) {
    super();
    Object.assign(this, { server, about, layouts: {} });
  }

  find(device, place) {
    return this.layouts[device]?.[place];
  }

  /** Something changed here, so do not wait for the next round. */
  soon() {
    if (this.server.key) this.#wait(SOON_MS);
  }

  #wait(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), ms);
  }

  async sync() {
    clearTimeout(this.timer);
    const { key } = this.server;
    if (!key) return;
    const turn = (this.turn = {});
    let wait = POLL_MS;
    try {
      const { layouts, show, watched } = await this.server.call("sync", this.about());
      if (key !== this.server.key) return;
      if (watched) wait = WATCHED_MS;
      // A device that is unplugged keeps the layout it had.
      const all = { ...this.layouts, ...layouts };
      if (JSON.stringify(all) !== JSON.stringify(this.layouts)) {
        this.layouts = all;
        this.emit("change");
      }
      for (const device of show) this.emit("show", device);
    } catch (e) {
      // Without internet the keys keep the last layout.
      if (e.refused) wait = REFUSED_MS;
    }
    if (turn === this.turn) this.#wait(wait);
  }
}
