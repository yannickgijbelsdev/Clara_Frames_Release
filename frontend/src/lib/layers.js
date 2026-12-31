/**
 * Where a flow lies between the elements of its scene. `over` on its place in the scene has the ids of the elements that it covers;
 * without it, the flow lies in front of everything. The overlay page in `backend/server.py` (layerSpot) has the same rule.
 */

/** How many elements lie under the flow, counted from the back. */
export function spotOf(elements, over) {
  if (!Array.isArray(over)) return elements.length;
  return elements.reduce((n, el, i) => (over.includes(el.id) ? i + 1 : n), 0);
}

/** The value of `over` for a flow with this many elements under it. */
export const overAt = (elements, spot) => elements.slice(0, spot).map((el) => el.id);

/** "Behind the elements": only what fills the whole scene, like a picture at the back, still lies under the flow. */
export function behindSpot({ width, height, elements = [] }) {
  const fills = (el) => el.x <= 0 && el.y <= 0 && el.x + el.w >= width && el.y + el.h >= height;
  let spot = 0;
  while (spot < elements.length - 1 && fills(elements[spot])) spot += 1;
  return spot;
}
