/** Shared by the Studio on a computer and broadcasts from the cloud. */
import { toast } from "sonner";

export const OUTPUT_STATE = {
  starting: ["amber", "Connecting"], running: ["red", "Live"], retrying: ["amber", "Reconnecting"], stopped: ["neutral", "Off"],
};
export const SERVERS = [
  { id: "youtube", label: "YouTube", url: "rtmps://a.rtmps.youtube.com/live2" },
  { id: "facebook", label: "Facebook", url: "rtmps://live-api-s.facebook.com:443/rtmp" },
  { id: "twitch", label: "Twitch", url: "rtmps://live.twitch.tv/app" },
  { id: "custom", label: "Other server", url: "" },
];

export const run = (promise) => promise.catch((e) => { toast.error(e.message); return undefined; });

export function duration(since) {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - since));
  const two = (n) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
