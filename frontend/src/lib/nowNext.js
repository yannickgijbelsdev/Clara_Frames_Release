import api from "@/lib/api";
import { uid } from "@/lib/elementDefs";
import { ensureShowSource } from "@/lib/nowPlaying";
import { WHOLE_SHOW, cleanTrigger } from "@/lib/flow";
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
  if (scene) await addToScene(scene, flow.id);
  return flow;
}

async function addToScene(scene, flowId) {
  // As it is now, somebody can have changed it since the page was opened.
  const { data: s } = await api.get(`/scenes/${scene}`);
  await api.put(`/scenes/${scene}`, { name: s.name, width: s.width, height: s.height, background: s.background, elements: s.elements,
    flows: [...(s.flows || []), { id: uid(), flow_id: flowId, x: 0, y: 0, w: s.width, h: s.height, enabled: true, disabledPancartes: [] }] });
}

export const TURNS = 100; // rounds in one go, so visuals that take turns do not leave in between

/** The timing of a flow with visuals during a programme. `visuals`: [{ file, length } or { overlay }], length in seconds. */
export function visualsTiming({ visuals, whole, minutes, seconds }) {
  const video = visuals.map(({ file }) => file?.kind === "video"), alone = whole && visuals.length === 1;
  return {
    durations: visuals.map(({ length }, i) => (alone ? WHOLE_SHOW : video[i] && length > 0 && Number.isFinite(length) ? Math.max(1, Math.ceil(length)) : seconds)),
    playouts: video.map((v) => v && !alone), rounds: whole && !alone ? TURNS : 1, after: whole ? "loop" : "stop",
    triggers: [whole ? { id: uid(), type: "always" } : { id: uid(), type: "every", minutes }],
  };
}

/** Pictures, videos and overlays that are only on screen during the chosen programmes: an overlay per file and one flow. `made` remembers what already worked. */
export async function createVisuals({ workspace, name, visuals, during, whole, minutes, seconds, overTalk, scene, made = {} }) {
  const ids = [];
  for (const { file, overlay } of visuals) {
    if (file && !made[file.id]) {
      const { data } = await api.post("/pancartes", { name: file.name.replace(/\.[^.]+$/, "") || file.name, workspace_id: workspace, width: WIDTH, height: HEIGHT, background: { color: "transparent" },
        elements: [{ id: uid(), type: "overlay", x: 0, y: 0, w: WIDTH, h: HEIGHT, rotation: 0, opacity: 1, props: { name: "overlay", overlayId: file.id, url: file.url, kind: file.kind }, style: { objectFit: "contain" } }] });
      made[file.id] = data.id;
    }
    ids.push(overlay || made[file.id]);
  }
  if (!made.flow) made.flow = (await api.post("/flows", { name, workspace_id: workspace, pancarte_ids: ids, during, overTalk, entrance: "fade", entranceDuration: 0.6, ...visualsTiming({ visuals, whole, minutes, seconds }) })).data.id;
  if (scene) await addToScene(scene, made.flow);
}

/** An overlay of its own for every chosen show. With a scene each gets a button, and showing one takes the other off. */
export async function createForShows({ workspace, preset, shows, scene, done = () => {} }) {
  for (const key of shows) {
    await createFromTemplate({ workspace, name: chosenName(key), preset: { ...preset, style: { ...preset.style, ofShow: key } }, scene, flow: !!scene, group: `shows:${scene}` });
    done(key);
  }
}

/** What a bundle is called when nobody gives it a name: the show that all of them are about, or how many there are. */
export function bundleName(names) {
  const shows = [...new Set(names.map((n) => n.replace(/, \w{3} \d\d:\d\d$/, "")))];
  return shows.length === 1 ? shows[0] : names.length ? `Bundle of ${names.length} overlays` : "";
}

/** The flow of a bundle: its overlays one after the other, when `trigger` says so. `items`: [{ id, seconds, toEnd }]; without a trigger by hand. */
export function bundleFlow({ items, trigger, during = null, overTalk = false }) {
  const always = trigger?.type === "always";
  // Always on with one overlay during a programme: it just stays, there is nothing to take turns with.
  const alone = always && !!during && items.length === 1;
  return {
    pancarte_ids: items.map((x) => x.id), durations: items.map((x) => (alone ? WHOLE_SHOW : x.seconds)), playouts: items.map((x) => !alone && !!x.toEnd),
    triggers: trigger ? [cleanTrigger(trigger)] : [], during, overTalk, rounds: always && !alone ? TURNS : 1, after: always ? "loop" : "stop",
    entrance: "fade", entranceDuration: 0.6,
  };
}

/** Overlays that belong together, as one flow in a scene. `scene` "new" makes a scene for it. `made` remembers what already worked. */
export async function createBundle({ workspace, name, items, scene, made = {}, ...when }) {
  const { data: designs } = await api.get(`/now-playing?workspace_id=${workspace}`);
  const { data: overlays } = await api.get(`/pancartes?workspace_id=${workspace}`);
  // An overlay with several pages of the programme shows all of them.
  const toEnd = (id) => designs.find((d) => d.id === designIn(overlays.find((p) => p.id === id)))?.style?.content === "schedule";
  if (!made.flow) made.flow = (await api.post("/flows", { name, workspace_id: workspace, ...bundleFlow({ ...when, items: items.map((x) => ({ ...x, toEnd: toEnd(x.id) })) }) })).data.id;
  if (scene === "new" && !made.scene) made.scene = (await api.post("/scenes", { name, workspace_id: workspace, width: WIDTH, height: HEIGHT })).data.id;
  const place = scene === "new" ? made.scene : scene;
  if (place) await addToScene(place, made.flow);
}
