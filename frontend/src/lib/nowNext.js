import api from "@/lib/api";
import { uid } from "@/lib/elementDefs";
import { ensureShowSource } from "@/lib/nowPlaying";
import { chosenName } from "@/lib/showChoice";

const WIDTH = 1920, HEIGHT = 1080, EDGE = 70;

/** Where a design of this size goes on a full screen: all of it, a bar at the bottom, or a corner. */
export function placeFor({ width, height }) {
  if (width >= WIDTH && height >= HEIGHT) return { x: 0, y: 0, w: WIDTH, h: HEIGHT };
  const x = width > WIDTH / 2 ? Math.round((WIDTH - width) / 2) : WIDTH - width - EDGE;
  return { x, y: HEIGHT - height - EDGE, w: width, h: height };
}

const same = (el, box) => ["x", "y", "w", "h"].every((k) => el[k] === box[k]);

/** The elements of an overlay after its design became another template, or null when nothing has to move.
 * An element that somebody gave a place of its own stays there. */
export function movedElements(elements, designId, from, to) {
  const old = placeFor(from), box = placeFor(to);
  const hit = (el) => el.type === "now_playing" && el.props?.designId === designId && same(el, old);
  return same(old, box) || !elements.some(hit) ? null : elements.map((el) => (hit(el) ? { ...el, ...box } : el));
}

/** Another template can have another size, so the overlays with this design give it another place. */
export async function moveWithTemplate(workspace, designId, from, to) {
  const { data } = await api.get(`/pancartes?workspace_id=${workspace}`);
  for (const p of data) {
    const elements = movedElements(p.elements || [], designId, from, to);
    if (elements) await api.put(`/pancartes/${p.id}`, { name: p.name, width: p.width, height: p.height, background: p.background, elements });
  }
}

/** The design that an overlay shows, when it has one. */
export const designIn = (overlay) => overlay?.elements?.find((el) => el.type === "now_playing" && el.props?.designId)?.props.designId;

/** About how long all pages take. A programme decides that itself, this is for the timeline. */
function lengthOf({ content, gSpan, gLook, gRows = 5, gSec = 10, gShows = [] }) {
  if (content !== "schedule") return 20;
  if (gSpan === "mixed") return gSec * Math.ceil((gShows.length || 20) / gRows);
  return gSec * (gLook === "week" ? 1 : gSpan === "week" ? 7 * Math.ceil(7 / gRows) : Math.ceil(6 / gRows));
}

/** The template with only these shows on it, when it shows the programme. */
export const withShows = (preset, gShows) => (preset.style.content === "schedule" ? { ...preset, style: { ...preset.style, gShows } } : preset);

/** Everything for a template with presenters or the programme: the design, the overlay, and a flow with a button in this scene. With `flow` false only the first two. */
export async function createFromTemplate({ workspace, name, preset, scene, flow: button = true, group }) {
  const source = await ensureShowSource(workspace);
  const make = (path, body) => api.post(path, { name, workspace_id: workspace, ...body }).then(({ data }) => data);
  const design = await make("/now-playing", { width: preset.width, height: preset.height, style: preset.style, show_source_id: source.id });
  const overlay = await make("/pancartes", { width: WIDTH, height: HEIGHT, background: { color: "transparent" },
    elements: [{ id: uid(), type: "now_playing", ...placeFor(preset), rotation: 0, opacity: 1, props: { name: preset.style.content === "schedule" ? "programme" : "now_next", designId: design.id }, style: {} }] });
  if (!button) return null;
  const flow = await make("/flows", { pancarte_ids: [overlay.id], durations: [lengthOf(preset.style)], playouts: [preset.style.content === "schedule"], triggers: [], after: "stop", entrance: "fade", entranceDuration: 0.6, button: true, group });
  if (scene) {
    // As it is now, somebody can have changed it since the page was opened.
    const { data: s } = await api.get(`/scenes/${scene}`);
    await api.put(`/scenes/${scene}`, { name: s.name, width: s.width, height: s.height, background: s.background, elements: s.elements,
      flows: [...(s.flows || []), { id: uid(), flow_id: flow.id, x: 0, y: 0, w: s.width, h: s.height, enabled: true, disabledPancartes: [] }] });
  }
  return flow;
}

/** An overlay of its own for every chosen show. With a scene each gets a button, and showing one takes the other off. */
export async function createForShows({ workspace, preset, shows, scene, done = () => {} }) {
  for (const key of shows) {
    await createFromTemplate({ workspace, name: chosenName(key), preset: { ...preset, style: { ...preset.style, ofShow: key } }, scene, flow: !!scene, group: `shows:${scene}` });
    done(key);
  }
}
