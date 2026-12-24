const TIMEOUT_MS = 8000;

/** frames.koodh.com, with the key that belongs to this Stream Deck. */
export class Server {
  constructor(url, version) {
    Object.assign(this, { url, version, key: "" });
  }

  async call(path, body) {
    const res = await fetch(`${this.url}/api/streamdeck/${path}`, {
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${this.key}`, "X-Plugin-Version": this.version, "Content-Type": "application/json" },
    });
    const answer = await res.json().catch(() => ({}));
    if (res.ok) return answer;
    const error = new Error(typeof answer.detail === "string" ? answer.detail : `Clara Frames answered with ${res.status}`);
    error.refused = res.status === 401 || res.status === 403;
    throw error;
  }
}
