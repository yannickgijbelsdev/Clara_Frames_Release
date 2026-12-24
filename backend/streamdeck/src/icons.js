// Icons from Lucide (ISC license), 24 x 24, drawn with a line of 2.
const shapes = {
  input: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  cut: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  fade: '<circle cx="9" cy="9" r="7"/><circle cx="15" cy="15" r="7"/>',
  follow: '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
  black: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  overlay: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  stream: '<path d="M4.9 16.1C1 12.2 1 5.8 4.9 1.9"/><path d="M7.8 4.7a6.14 6.14 0 0 0-.8 7.5"/><circle cx="12" cy="9" r="2"/><path d="M16.2 4.8c2 2 2.26 5.11.8 7.47"/><path d="M19.1 1.9a9.96 9.96 0 0 1 0 14.1"/><path d="M9.5 18h5"/><path d="m8 22 4-11 4 11"/>',
  record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="#fff"/>',
  sound: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
  muted: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>',
  next: '<path d="M5 4l10 8-10 8z"/><path d="M19 5v14"/>',
  previous: '<path d="M19 20 9 12l10-8z"/><path d="M5 19V5"/>',
  go: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  trigger: '<path d="M6 3l14 9-14 9z"/>',
  auto: '<path d="M10 2h4"/><path d="m12 14 3-3"/><circle cx="12" cy="14" r="8"/>',
  end: '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
  stop: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  flow: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
};

const group = (name, place, opacity = 1) =>
  `<g ${place} opacity="${opacity}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</g>`;

/** The small white icon in the list of actions. */
export const listIcon = (name) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">${group(name, "")}</svg>`;

const COLOURS = { red: "#e11d48", green: "#10b981", amber: "#f59e0b" };

/**
 * The picture on a key, 144 x 144. The words are a Stream Deck title, so people can change them.
 * tone: the frame (red is live, green is next). filled: the whole key in that colour.
 * jpeg: a live picture as base64, 16:9, of which the middle fits. lines: how many lines of title.
 */
export function keyImage({ icon, tone, filled = false, dim = false, jpeg, lines = 1 }) {
  const colour = COLOURS[tone];
  const parts = [`<rect width="144" height="144" fill="${filled && colour ? colour : "#18181b"}"/>`];
  if (jpeg) {
    const height = lines > 1 ? 62 : 40;
    parts.push(`<image x="-56" y="0" width="256" height="144" xlink:href="data:image/jpeg;base64,${jpeg}"/>`,
      `<rect y="${144 - height}" width="144" height="${height}" fill="#000" fill-opacity="0.6"/>`);
  } else if (icon) {
    const size = lines > 1 ? 54 : 64;
    parts.push(group(icon, `transform="translate(${72 - size / 2} ${lines > 1 ? 18 : 22}) scale(${size / 24})"`, dim ? 0.35 : 1));
  }
  if (colour && !filled) parts.push(`<rect x="5" y="5" width="134" height="134" fill="none" stroke="${colour}" stroke-width="10"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144" viewBox="0 0 144 144">${parts.join("")}</svg>`;
}

export const dataUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
