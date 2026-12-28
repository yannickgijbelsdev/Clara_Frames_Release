import { useMemo } from "react";
import { useWorkspace } from "@/context/WorkspaceContext";
import { templates, uid } from "@/lib/elementDefs";

/*
 * The branding of an environment: colours, logo and fonts, set on the Branding page (BrandingInput in server.py).
 * It is filled in when something new is made. What already exists keeps its look until somebody applies it.
 */
export const BRAND_COLORS = [
  ["background", "Background", "Behind everything"],
  ["main", "Areas", "Behind photos, and of bars and boxes"],
  ["accent", "Accent", "Times, labels and progress bars"],
  ["text", "Text", "Titles and names, and the lines of the rings"],
  ["soft", "Second text", "Artists, shows and dates"],
];

// The colours of the GRK templates, to start from.
export const NEW_BRANDING = {
  background: "#0a3a6b", main: "#1d5fa8", accent: "#5fa8ff", text: "#ffffff", soft: "#d5def0", extra: [],
  logo: "", logoRatio: 0, logoLight: "", logoLightRatio: 0, logoOn: true, logoPlace: "right", titleFont: "", textFont: "",
};

const channel = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const light = (hex) => [1, 3, 5].reduce((n, at, i) => n + [0.2126, 0.7152, 0.0722][i] * channel(parseInt(hex.slice(at, at + 2), 16) / 255), 0);
/** How well one colour stands out on another, from 1 to 21. */
export function contrast(a, b) {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** The first of these colours that can be read on `back`, else black or white. */
export const readable = (back, ...colors) => colors.find((c) => contrast(c, back) >= 3) || (contrast("#ffffff", back) >= contrast("#0b1020", back) ? "#ffffff" : "#0b1020");

/** The logo that fits on this colour, or null. */
export function logoFor(b, back = b?.background) {
  if (!b?.logo && !b?.logoLight) return null;
  const forLight = b.logoLight && (!b.logo || light(back) > 0.4);
  return forLight ? { src: b.logoLight, ratio: b.logoLightRatio || 2 } : { src: b.logo, ratio: b.logoRatio || 2 };
}

/** The colours to choose from in every colour field. */
export const brandColors = (b) => (b ? [...new Set([...BRAND_COLORS.map(([k]) => b[k]), ...(b.extra || [])])] : []);

const TITLES = ["title", "pName", "nName", "gDay", "gShow", "intro"];
const TEXTS = ["label", "pLabel", "nLabel", "gLabel", "gTime", "barTime"];
const SOFT = ["artist", "pShow", "pTime", "nShow", "nTime", "gDate", "gWho"];
const BRAND_LOGO = "brand-logo";

/** The logo in a corner of a design that fills the screen. */
function logoPart(b, { width, height, style }) {
  const logo = b.logoOn && width >= 1280 && height >= 720 && logoFor(b);
  if (!logo) return [];
  // All days on one page leave only a narrow line free at the top.
  const tall = Math.min((style?.gLook === "week" ? 0.04 : 0.09) * height, 0.15 * width / logo.ratio);
  const w = 100 * tall * logo.ratio / width, h = 100 * tall / height, round = (v) => Math.round(v * 100) / 100;
  return [{ id: BRAND_LOGO, type: "image", src: logo.src, fit: "contain", on: "main", x: round(b.logoPlace === "left" ? 5 : 95 - w), y: 5, w: round(w), h: round(h) }];
}

/** A Now playing design in the branding: places, sizes and movement stay, colours, fonts and logo change. */
export function brandDesign(design, b) {
  if (!b) return design;
  const s = design.style || {};
  const line = (k, color, font) => ({ [k]: { ...s[k], color, ...(font && { font }) } });
  const lines = [...TITLES.map((k) => line(k, b.text, b.titleFont)), ...TEXTS.map((k) => line(k, b.text, b.textFont)), ...SOFT.map((k) => line(k, b.soft, b.textFont))];
  const extras = (s.extras || []).filter((x) => x.id !== BRAND_LOGO)
    .map((x) => (x.type === "text" ? { ...x, color: b.text, ...(b.titleFont && { font: b.titleFont }) } : x));
  return { ...design, style: {
    ...s, ...Object.assign({}, ...lines),
    bgColor: b.background, accent: b.accent, accentCover: false,
    photoBg: b.main, nPhotoBg: b.main, gPhotoBg: b.main, introBoxColor: b.main,
    ringColor: b.text, nRingColor: b.text, barColor: b.text, barTrack: b.text, barDot: b.text, gDotsColor: b.text, gBox: b.text,
    gNowColor: b.accent, gBadgeBg: b.accent, gBadge: { ...s.gBadge, color: readable(b.accent, "#0b1020", "#ffffff"), ...(b.textFont && { font: b.textFont }) },
    extras: [...extras, ...logoPart(b, design)],
  } };
}

/** An element of a scene or overlay in the branding. */
export function brandElement(el, b) {
  if (!b) return el;
  const font = (f) => (f ? { fontFamily: f } : {});
  const style = (more) => ({ ...el, style: { ...el.style, ...more } });
  switch (el.type) {
    case "text": {
      const title = (el.style.color || "#ffffff").toLowerCase() === "#ffffff";
      return style({ color: title ? b.text : b.soft, ...font(title ? b.titleFont : b.textFont) });
    }
    case "clock": case "api_field": return style({ color: b.text, ...font(b.titleFont) });
    case "timed_text": case "ticker": return style({ backgroundColor: b.main, color: readable(b.main, b.text), ...font(b.textFont) });
    case "messages": return { ...style(font(b.textFont)), props: { ...el.props, nameColor: readable(el.props.bubbleColor, b.main, b.accent, b.background) } };
    default: return el;
  }
}

/** A new element for a scene or overlay. "logo" is a picture with the logo of the branding. */
export function newElement(type, b) {
  if (type !== "logo") return brandElement(templates[type](), b);
  const { src, ratio } = logoFor(b);
  const h = Math.round(Math.min(140, 420 / ratio));
  const el = templates.image();
  return { ...el, w: Math.round(h * ratio), h, props: { ...el.props, src } };
}

/** The background and first texts of a new scene or overlay. */
export const newCanvas = (elements, b) => ({
  background: { color: b?.background || "#0b1020" },
  elements: elements.map((el) => brandElement({ id: uid(), type: "text", rotation: 0, opacity: 1, ...el }, b)),
});

/** The branding of an environment (the open one when none is named), or null when nobody set it. */
export function useBranding(workspace) {
  const { list, current } = useWorkspace();
  return list.find((w) => w.id === (workspace || current))?.branding || null;
}

/** Templates as they look in the branding. */
export function useBranded(presets, workspace) {
  const b = useBranding(workspace);
  return useMemo(() => (b ? presets.map((p) => brandDesign(p, b)) : presets), [presets, b]);
}
