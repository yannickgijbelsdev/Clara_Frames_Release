import api, { apiErr } from "@/lib/api";

const MB = 1048576;
export const VIDEO_MB = 2048;
export const BIG_VIDEO = 50 * MB; // above this a preview does not play by itself: it would fetch the whole file
const ONE_PIECE = 8 * MB;
const WAITS = [1, 2, 5, 10, 20, 30, 30, 30, 30]; // seconds between tries: long enough for an update of the server

const wait = (s) => new Promise((done) => { setTimeout(done, s * 1000); });

async function again(send) {
  for (let i = 0; ; i++) {
    try { return await send(); } catch (e) {
      const status = e.response?.status;
      if (i >= WAITS.length || (status && status < 500 && status !== 429)) throw e;
      await wait(WAITS[i]);
    }
  }
}

async function inParts(file, into, workspace, onProgress) {
  const { data: { id, part_size: size } } = await api.post("/large-uploads", { name: file.name, content_type: file.type, size: file.size, into, workspace_id: workspace || null });
  const count = Math.ceil(file.size / size), sent = new Array(count).fill(0);
  let next = 0, failed = false;
  const line = async () => {
    while (next < count && !failed) {
      const n = next++;
      const part = file.slice(n * size, (n + 1) * size);
      try {
        await again(() => api.put(`/large-uploads/${id}/${n + 1}`, part, {
          headers: { "Content-Type": "application/octet-stream" },
          onUploadProgress: (e) => { sent[n] = Math.min(e.loaded, part.size); onProgress(Math.min(99, Math.floor((sent.reduce((a, b) => a + b, 0) / file.size) * 100))); },
        }));
      } catch (e) { failed = true; throw e; }
    }
  };
  try {
    await Promise.all([line(), line(), line()]);
    return (await again(() => api.post(`/large-uploads/${id}/done`))).data;
  } catch (e) {
    api.delete(`/large-uploads/${id}`).catch(() => {});
    throw e;
  }
}

/** Puts a file in the media library ("media") or the assets ("overlays"). onProgress gets 0 to 99 for a large video. */
export async function uploadFile(file, { into = "media", workspace, onProgress = () => {} }) {
  if (file.type.startsWith("video/") && file.size > ONE_PIECE) return inParts(file, into, workspace, onProgress);
  const body = new FormData();
  body.append("file", file);
  if (into === "overlays") body.append("workspace_id", workspace);
  const { data } = await api.post(into === "overlays" ? "/overlays/upload" : "/uploads", body, {
    params: into === "media" && workspace ? { workspace_id: workspace } : {}, headers: { "Content-Type": "multipart/form-data" } });
  return data;
}

export const uploadError = (e) => (e.response?.data?.detail ? apiErr(e.response.data.detail) : "Upload failed");
export const uploadLabel = (percent) => (percent ? `Uploading ${percent}%` : "Uploading…");
