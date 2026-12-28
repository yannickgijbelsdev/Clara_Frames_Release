import { NEW_BRANDING, brandColors, brandDesign, brandElement, contrast, logoFor, newElement, readable } from "@/lib/branding";
import { TOOLS, templates } from "@/lib/elementDefs";
import { PRESETS } from "@/lib/nowPlaying";

jest.mock("@/lib/api", () => ({ __esModule: true, default: {} }));
jest.mock("@/context/WorkspaceContext", () => ({ useWorkspace: () => ({ list: [], current: null }) }));

global.crypto = global.crypto || {};

const b = { ...NEW_BRANDING, background: "#fff4e0", main: "#c81e4a", accent: "#a01030", text: "#201010", soft: "#604040", titleFont: "Impact", logo: "https://x.test/logo.png", logoRatio: 3 };
const full = PRESETS.find((p) => p.id === "rings-text"), bar = PRESETS.find((p) => p.id === "bar");

test("without a branding everything stays as it is", () => {
  expect(brandDesign(full, null)).toBe(full);
  const el = templates.text();
  expect(brandElement(el, null)).toBe(el);
  expect(logoFor(null)).toBe(null);
  expect(brandColors(null)).toEqual([]);
});

test("a design gets the colours, fonts and logo, and keeps its places and texts", () => {
  const { style } = brandDesign(full, b);
  expect(style).toMatchObject({ bgColor: b.background, accent: b.accent, accentCover: false, photoBg: b.main, ringColor: b.text });
  expect(style.title).toEqual({ ...full.style.title, color: b.text, font: "Impact" });
  expect(style.artist.color).toBe(b.soft);
  expect(style.artist.font).toBeUndefined();
  expect(style.label.text).toBe("Nu speelt");
  expect(style.coverX).toBe(full.style.coverX);
  expect(style.extras).toHaveLength(1);
  const [logo] = style.extras;
  expect(logo).toMatchObject({ type: "image", src: b.logo });
  expect(logo.x + logo.w).toBeCloseTo(95, 1);
  // The box has the shape of the logo.
  expect((logo.w * 1920) / (logo.h * 1080)).toBeCloseTo(3, 1);
});

test("applying it again doesn't add a second logo, and own parts stay", () => {
  const own = { ...full, style: { ...full.style, extras: [{ id: "mine", type: "box", color: "#123456" }] } };
  expect(brandDesign(brandDesign(own, b), b).style.extras.map((x) => x.id)).toEqual(["mine", "brand-logo"]);
  expect(brandDesign(brandDesign(own, b), { ...b, logoOn: false }).style.extras).toEqual(own.style.extras);
});

test("a lower third gets no logo in its corner", () => expect(brandDesign(bar, b).style.extras).toEqual([]));

test("every kind of element can be made with and without a branding", () => {
  TOOLS.forEach(({ type }) => [null, b].forEach((x) => expect(newElement(type, x).type).toBe(type)));
  expect(newElement("text", b).style).toMatchObject({ color: b.text, fontFamily: "Impact" });
  expect(newElement("logo", b)).toMatchObject({ type: "image", w: 420, h: 140, props: { src: b.logo } });
});

test("text on a coloured area can be read", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
  expect(readable("#ffe000", "#ffffff")).toBe("#0b1020");
  const ticker = newElement("ticker", { ...b, main: "#ffe000", text: "#ffffff" });
  expect(ticker.style).toMatchObject({ backgroundColor: "#ffe000", color: "#0b1020" });
});

test("the logo for light backgrounds is used on a light background", () => {
  const two = { ...b, logoLight: "https://x.test/dark.png" };
  expect(logoFor(two).src).toBe(two.logoLight);
  expect(logoFor(two, "#0a3a6b").src).toBe(two.logo);
});
