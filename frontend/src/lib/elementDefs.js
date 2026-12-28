import { BadgeCheck, Type, Clock, Image as ImageIcon, CalendarClock, Disc3, Radio, MonitorPlay, ScrollText, MessageCircle } from "lucide-react";

export const FONTS = ["'Outfit', sans-serif", "'Plus Jakarta Sans', sans-serif", "'JetBrains Mono', monospace", "Arial", "Georgia", "Impact"];
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

export const templates = {
  text: () => ({ id: uid(), type: "text", x: 200, y: 200, w: 700, h: 120, rotation: 0, opacity: 1,
    props: { name: "text", text: "New text" }, style: { color: "#ffffff", fontSize: 64, fontWeight: 700, fontFamily: FONTS[0], textAlign: "left" } }),
  clock: () => ({ id: uid(), type: "clock", x: 1400, y: 60, w: 460, h: 120, rotation: 0, opacity: 1,
    props: { name: "clock", timezone: "Europe/Brussels", format: "HH:mm:ss" }, style: { color: "#ffffff", fontSize: 72, fontWeight: 700, fontFamily: FONTS[2], textAlign: "right" } }),
  image: () => ({ id: uid(), type: "image", x: 60, y: 60, w: 300, h: 120, rotation: 0, opacity: 1,
    props: { name: "logo", src: "", sourceId: "", fieldKey: "" }, style: { objectFit: "contain" } }),
  timed_text: () => ({ id: uid(), type: "timed_text", x: 200, y: 800, w: 900, h: 200, rotation: 0, opacity: 1,
    props: { name: "promo", text: "Timed message", image: "", imagePosition: "left", start: "", end: "", timezone: "Europe/Brussels" },
    style: { color: "#ffffff", fontSize: 48, fontWeight: 600, fontFamily: FONTS[1], backgroundColor: "#5f6da6", borderRadius: 18, padding: 24, textAlign: "left" } }),
  api_field: () => ({ id: uid(), type: "api_field", x: 200, y: 400, w: 600, h: 100, rotation: 0, opacity: 1,
    props: { name: "api", sourceId: "", fieldKey: "", prefix: "", suffix: "", display: "text" }, style: { color: "#ffffff", fontSize: 56, fontWeight: 700, fontFamily: FONTS[0], textAlign: "left" } }),
  overlay: () => ({ id: uid(), type: "overlay", x: 0, y: 0, w: 1920, h: 1080, rotation: 0, opacity: 1,
    props: { name: "overlay", overlayId: "", url: "", kind: "" }, style: { objectFit: "contain" } }),
  now_playing: () => ({ id: uid(), type: "now_playing", x: 0, y: 0, w: 1920, h: 1080, rotation: 0, opacity: 1,
    props: { name: "now_playing", designId: "" }, style: {} }),
  messages: () => ({ id: uid(), type: "messages", x: 80, y: 560, w: 860, h: 440, rotation: 0, opacity: 1,
    props: { name: "messages", formId: "", nameField: "", textField: "", seconds: 12, max: 1, once: false, side: "left", bubbleColor: "#ffffff", nameColor: "#5f6da6", shadow: true },
    style: { color: "#0f172a", fontSize: 44, fontWeight: 600, fontFamily: FONTS[0] } }),
  ticker: () => ({ id: uid(), type: "ticker", x: 0, y: 960, w: 1920, h: 120, rotation: 0, opacity: 1,
    props: { name: "ticker", formId: "", freeText: "", icon: "●", speed: 0.35 },
    style: { color: "#ffffff", fontSize: 48, fontWeight: 700, fontFamily: FONTS[0], backgroundColor: "#5f6da6", textAlign: "left", verticalAlign: "middle", padding: 16 } }),
};

export const TOOLS = [
  { type: "text", label: "Text", icon: Type },
  { type: "clock", label: "Clock", icon: Clock },
  { type: "image", label: "Picture", icon: ImageIcon },
  { type: "timed_text", label: "Text with photo", icon: CalendarClock },
  { type: "api_field", label: "Live data", icon: Radio },
  { type: "overlay", label: "Video or HTML file", icon: MonitorPlay },
  { type: "now_playing", label: "Now playing", icon: Disc3 },
  { type: "messages", label: "Message bubbles", icon: MessageCircle },
  { type: "ticker", label: "Ticker", icon: ScrollText },
];

// Only there when the branding has a logo; makes a picture (newElement in lib/branding.js).
export const LOGO_TOOL = { type: "logo", label: "Logo", icon: BadgeCheck };

// How the add menu of the scene editor is ordered. A type that is not named
// here still shows up, under "More".
const GROUPS = [
  ["Basics", ["text", "image", "logo", "clock"]],
  ["Live", ["now_playing", "ticker", "messages", "api_field"]],
];
export function toolGroups(tools = TOOLS) {
  const named = GROUPS.flatMap(([, types]) => types);
  return [
    ...GROUPS.map(([title, types]) => ({ title, tools: types.map((t) => tools.find((x) => x.type === t)).filter(Boolean) })),
    { title: "More", tools: tools.filter((t) => !named.includes(t.type)) },
  ];
}

export const typeLabel = (type) => TOOLS.find((t) => t.type === type)?.label || type.replace(/_/g, " ");

// What a layer is called on screen. `props.name` is the column name in vMix, so
// it is only shown when somebody chose it, and never changed from here.
export function elementLabel(el) {
  const name = (el.props?.name || "").trim();
  const standard = templates[el.type]?.().props.name;
  if (name && name !== standard) return name;
  const text = ["text", "timed_text"].includes(el.type) ? (el.props?.text || "").trim() : "";
  return text || typeLabel(el.type);
}
