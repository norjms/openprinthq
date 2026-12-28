// Zooming a picture inside a box: the picture is drawn at `scale` with its top left corner moved by x and y, and
// always covers the box, so nothing beside it ever shows. Used by ZoomStage.svelte.
export const MAX_ZOOM = 8;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const FIT = Object.freeze({ scale: 1, x: 0, y: 0 });

/** The view with its corner moved so the picture still covers a w by h box. */
export function kept(view, w, h) {
  const scale = clamp(view.scale, 1, MAX_ZOOM);
  if (scale === 1) return { ...FIT };
  return { scale, x: clamp(view.x, w * (1 - scale), 0), y: clamp(view.y, h * (1 - scale), 0) };
}

/** The view at another scale, with the point px, py of the box staying where it is. */
export function zoomAt(view, w, h, px, py, scale) {
  const to = clamp(scale, 1, MAX_ZOOM);
  const k = to / view.scale;
  return kept({ scale: to, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, w, h);
}

/** The view moved by a drag. */
export const panBy = (view, w, h, dx, dy) => kept({ ...view, x: view.x + dx, y: view.y + dy }, w, h);
