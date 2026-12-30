import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Agree from "@/clara-studio/Agree";
import ClaraStudio from "@/clara-studio/ClaraStudio";
import { useAuth } from "@/context/AuthContext";
import api, { apiErr } from "@/lib/api";
import { useMode } from "@/lib/modes";

const download = `${process.env.REACT_APP_BACKEND_URL || ""}/api/clara-studio/download`;
const ask = async (method, path, data, headers) => {
  try { return (await api({ method, url: `/clara-studio/${path}`, data, headers })).data; } catch (e) { throw Object.assign(new Error(e.response ? apiErr(e.response.data?.detail) : "No connection with Clara Frames"), { response: e.response }); }
};
const latest = async () => (await ask("get", "version")).version;
let made; // a key for Clara Studio, of who is signed in here
const session = async () => { made = made || (await ask("post", "session")).key; return made; };
const signed = async (method, path, data) => {
  const run = async () => ask(method, path, data, { Authorization: `Bearer ${await session()}` });
  try { return await run(); } catch (e) { if (e.response?.status !== 401) throw e; made = null; return run(); }
};
const server = process.env.REACT_APP_BACKEND_URL || window.location.origin;
/** What Clara Studio does with the server, for who is signed in to Clara Frames. */
const cloud = {
  session: async () => { made = null; return session(); },
  accounts: () => signed("get", "accounts"),
  setAccount: (id, rights) => signed("put", `accounts/${id}`, { rights }),
  programs: () => ask("get", "programs"),
  look: (id, have) => ask("get", `programs/${id}?have=${have}&wait=8`),
  order: (id, cmd, args) => ask("post", `programs/${id}`, { cmd, args }),
  download,
  browser: () => ask("get", "browser"),
  startBrowser: () => ask("post", "browser"),
  line: (what, page) => `${server.replace(/^http/, "ws")}/api/clara-studio/browser/${what}?page=${page}`,
  piece: async (query, data, onSent) => {
    try { return (await api.post("/clara-studio/browser/import", data, { params: query, headers: { "Content-Type": "application/octet-stream" }, timeout: 0, onUploadProgress: (e) => onSent(e.loaded) })).data; } catch (e) {
      throw new Error(e.response ? e.response.data?.error || apiErr(e.response.data?.detail) : "The connection with Clara Studio was lost");
    }
  },
  list: () => ask("get", "syncs"),
  add: (name, hash) => ask("post", "syncs", { name, hash }),
  remove: (id) => ask("delete", `syncs/${id}`),
};

/** The radio automation: a program on the computer in the studio, and this page is its remote control. It fills the whole screen. */
export default function ClaraStudioPage() {
  const navigate = useNavigate();
  const { home } = useMode();
  const { user } = useAuth();
  const [asked] = useSearchParams();
  const code = asked.get("sign-in"), port = Number(asked.get("port"));
  useEffect(() => { if (code) sessionStorage.removeItem("clara-studio-sign-in"); }, [code]);
  if (code && port >= 47810 && port < 47911) return <Agree code={code} port={port} name={user.name || user.email} session={cloud.session} onClose={() => navigate(home)} />;
  return <ClaraStudio download={download} back={() => navigate(home)} cloud={cloud} latest={latest} />;
}
