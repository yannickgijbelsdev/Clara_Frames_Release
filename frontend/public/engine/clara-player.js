// Plays what Clara Studio has on air when there is no program on the computer, see src/clara-studio/sound.js.
// Raise the number there after a change, so that nobody keeps the old one.
const SIZE = 48000 * 4, NEAR = 720;
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.air = { l: new Float32Array(SIZE), r: new Float32Array(SIZE), end: 0 };
    this.phones = { l: new Float32Array(SIZE), r: new Float32Array(SIZE), end: 0 };
    this.first = null; this.stock = 7200; this.at = 0; this.slow = false; this.duck = 1; this.loud = 0; this.dry = 0; this.count = 0;
    this.port.onmessage = ({ data }) => {
      const [at, which] = new Float64Array(data, 0, 2), sound = new Int16Array(data, 16), t = which ? this.phones : this.air;
      const start = Math.round(at * 48000), n = sound.length / 2;
      if (start < t.end && start > t.end - SIZE) return;
      for (let i = Math.max(t.end, start - SIZE); i < start; i += 1) { t.l[i % SIZE] = 0; t.r[i % SIZE] = 0; }
      for (let i = 0; i < n; i += 1) { t.l[(start + i) % SIZE] = sound[2 * i] / 32768; t.r[(start + i) % SIZE] = sound[2 * i + 1] / 32768; }
      t.end = start + n;
      const ahead = start - currentTime * 48000; // the quickest piece says how the two clocks belong together
      if (this.first === null || Math.abs(ahead - this.first) > 96000) { this.first = ahead; this.at = 0; } else this.first = Math.max(this.first - 0.2, ahead);
    };
  }
  value(t, c, i, part) {
    if (i + 2 >= t.end || i < t.end - SIZE + 4) return 0;
    const b = t[c], p1 = b[i % SIZE];
    if (!part) return p1;
    const p0 = b[(i - 1) % SIZE], p2 = b[(i + 1) % SIZE], p3 = b[(i + 2) % SIZE];
    return p1 + 0.5 * part * (p2 - p0 + part * (2 * p0 - 5 * p1 + 4 * p2 - p3 + part * (3 * (p1 - p2) + p3 - p0)));
  }
  process(_in, [[left, right]]) {
    if (this.first === null) return true;
    const want = currentTime * 48000 + this.first - this.stock, n = left.length;
    let off = want - this.at;
    if (Math.abs(off) > 12000) { this.at = Math.round(want); this.loud = 0; off = 0; this.slow = false; }
    if (Math.abs(off) > NEAR) this.slow = true;
    else if (this.slow && Math.abs(off) < 48) { this.slow = false; this.at = Math.round(this.at); }
    const step = this.slow ? 1 + Math.sign(off) * 0.002 : 1;
    if (this.at + n + 3 > this.air.end) { // nothing left
      if (!this.dry) { this.stock = Math.min(48000, this.stock + 2400); this.loud = 0; }
      this.dry = 1;
    } else this.dry = 0;
    const listens = this.at < this.phones.end;
    for (let k = 0; k < n; k += 1) {
      const i = Math.floor(this.at), part = this.at - i;
      this.loud = Math.min(1, this.loud + 1 / 960);
      this.duck = listens ? Math.max(0, this.duck - 1 / 2400) : Math.min(1, this.duck + 1 / 9600);
      const air = this.loud * this.duck;
      left[k] = this.value(this.air, "l", i, part) * air + (listens ? this.value(this.phones, "l", i, part) : 0);
      if (right) right[k] = this.value(this.air, "r", i, part) * air + (listens ? this.value(this.phones, "r", i, part) : 0);
      this.at += step;
    }
    this.count += 1;
    if (this.count % 375 === 0) this.port.postMessage({ late: (this.air.end - this.at) / 48000, stock: this.stock / 48000, dry: this.dry });
    return true;
  }
}
registerProcessor("clara-player", Player);
