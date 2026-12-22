/**
 * Photo focus areas (decisions/product-manager/photo-focus-areas.md).
 *
 * A library photo can carry one focus box (the part that matters) and a box per
 * tagged player. Every photo frame on a card crops to keep the box in view:
 * `focusTransform` turns a box, the photo's shape and the frame's shape into the
 * focal point and zoom (`PhotoTransform`: focal 0–1, zoom) every renderer
 * already draws with, so the renderers change only where the default comes from.
 *
 * The renderers draw a photo with `object-fit: cover` at `object-position:
 * focal` and then scale it by `zoom` about that same point. Along one axis that
 * shows the window `[p(1 − w), p(1 − w) + w]` of the photo, where `p` is the
 * focal point and `w = v / zoom`, with `v` the share of the photo `cover`
 * leaves visible on that axis (1 on the axis that fits). The functions here
 * solve that for the box.
 */

/** A box on a photo, in fractions (0–1) of its width and height. */
export interface FocusBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A photo's focus box with the photo's own size, as a renderer needs it. */
export interface PhotoFocus {
  box: FocusBox;
  /** The photo's pixel size (only its shape matters). */
  width: number;
  height: number;
}

/** The focal point (0–1) and zoom a renderer draws a photo with. */
export interface FocusTransform {
  focalX: number;
  focalY: number;
  zoom: number;
}

/** The frame shapes an admin can turn off for a photo. */
export const FRAME_SHAPES = ["tall", "square", "wide"] as const;
export type FrameShape = (typeof FRAME_SHAPES)[number];

export function isFrameShape(v: unknown): v is FrameShape {
  return typeof v === "string" && (FRAME_SHAPES as readonly string[]).includes(v);
}

/** The shape a frame of this aspect ratio (width / height) counts as. */
export function frameShapeOf(aspect: number): FrameShape {
  if (aspect < 0.9) return "tall";
  if (aspect > 1.15) return "wide";
  return "square";
}

/** A representative aspect ratio per shape, for previews and suitability. */
export const FRAME_SHAPE_ASPECTS: Record<FrameShape, readonly number[]> = {
  tall: [4 / 5, 9 / 16],
  square: [1],
  wide: [16 / 9, 1200 / 630],
};

/** Room left round the box, as a share of the box, when it fits. */
export const FOCUS_MARGIN = 0.12;
/** The most a focus box zooms a photo in (a small face shouldn't fill a banner). */
export const FOCUS_ZOOM_MAX = 2.5;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A box clamped to the photo, or null when it isn't a usable box. */
export function normaliseFocusBox(raw: unknown): FocusBox | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const nums = [r.x, r.y, r.w, r.h];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const x = clamp01(r.x as number);
  const y = clamp01(r.y as number);
  const w = Math.min(1 - x, Math.max(0, r.w as number));
  const h = Math.min(1 - y, Math.max(0, r.h as number));
  // Too small to mean anything (under 1% of the photo either way).
  if (w < 0.01 || h < 0.01) return null;
  const round = (v: number) => Math.round(v * 10000) / 10000;
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

/** The share of the photo `object-fit: cover` shows on each axis in this frame. */
function coverVisible(photoAspect: number, frameAspect: number): { vx: number; vy: number } {
  // A photo wider than the frame overflows across; a taller one overflows down.
  return photoAspect > frameAspect
    ? { vx: frameAspect / photoAspect, vy: 1 }
    : { vx: 1, vy: photoAspect / frameAspect };
}

/** The focal point that centres a window of width `w` on `centre` (0–1). */
function focalFor(centre: number, w: number): number {
  if (w >= 1) return 0.5;
  return clamp01((centre - w / 2) / (1 - w));
}

/**
 * The focal point for a window of width `w` over a box from `start` of size
 * `size` (0–1): centred on the box when the box fits the window; otherwise
 * the window cuts the box in the proportion `anchor` (0.5 evenly, as
 * centring does; 0.4 takes 40% of the overflow off the start, the top).
 */
function focalForBox(start: number, size: number, w: number, anchor: number): number {
  if (w >= 1) return 0.5;
  if (size <= w || anchor === 0.5) return focalFor(start + size / 2, w);
  return clamp01((start + (size - w) * anchor) / (1 - w));
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * The focal point and zoom that keep the whole box in view in a frame of
 * `frameAspect` (width / height), centred, with a little room, zoomed in as
 * far as the box allows (never past `FOCUS_ZOOM_MAX`, never below 1). When the
 * box can't fit the frame's shape it is centred at zoom 1 and its edges are
 * cut; `focusFit` says how much.
 */
export function focusTransform(
  focus: PhotoFocus,
  frameAspect: number,
  /**
   * How a box too big for the frame is cut on each axis (0–1, `PhotoAnchor`):
   * absent → evenly, centred on the box. A box that fits stays centred.
   */
  anchor?: { focalX: number; focalY: number },
): FocusTransform {
  const photoAspect = focus.width / focus.height;
  if (!(photoAspect > 0) || !(frameAspect > 0)) return { focalX: 0.5, focalY: 0.5, zoom: 1 };
  const { box } = focus;
  const { vx, vy } = coverVisible(photoAspect, frameAspect);
  const bw = Math.min(1, box.w * (1 + FOCUS_MARGIN * 2));
  const bh = Math.min(1, box.h * (1 + FOCUS_MARGIN * 2));
  const zoom = Math.max(1, Math.min(FOCUS_ZOOM_MAX, vx / bw, vy / bh));
  const ax = anchor ? clamp01(anchor.focalX) : 0.5;
  const ay = anchor ? clamp01(anchor.focalY) : 0.5;
  return {
    focalX: round3(focalForBox(box.x, box.w, vx / zoom, ax)),
    focalY: round3(focalForBox(box.y, box.h, vy / zoom, ay)),
    zoom: round3(zoom),
  };
}

/**
 * The focal point and zoom for a photo drawn whole (`object-fit: contain`, a
 * photo layer at `photoFit: "contain"`, the premiership team photo band): zoom
 * 1 is the whole photo, and the box zooms in only as far as keeps all of it
 * (with a little room) in the frame, never past `FOCUS_ZOOM_MAX`. A box that
 * already needs the whole photo, or more, stays at zoom 1, centred: a contained
 * photo never loses anything the box covers (heads stay on).
 *
 * Contain scales the photo to `s` of the frame on each axis (1 on the axis it
 * fits, under 1 on the other), so at zoom `z` the share of the photo in view on
 * an axis is `min(1, 1 / (z * s))`, the window the cover renderers place with
 * the same focal point rule.
 */
export function focusContainTransform(focus: PhotoFocus, frameAspect: number): FocusTransform {
  const photoAspect = focus.width / focus.height;
  if (!(photoAspect > 0) || !(frameAspect > 0)) return { focalX: 0.5, focalY: 0.5, zoom: 1 };
  const { box } = focus;
  const sx = Math.min(1, photoAspect / frameAspect);
  const sy = Math.min(1, frameAspect / photoAspect);
  const bw = Math.min(1, box.w * (1 + FOCUS_MARGIN * 2));
  const bh = Math.min(1, box.h * (1 + FOCUS_MARGIN * 2));
  const zoom = Math.max(1, Math.min(FOCUS_ZOOM_MAX, 1 / (sx * bw), 1 / (sy * bh)));
  if (zoom <= 1.001) return { focalX: 0.5, focalY: 0.5, zoom: 1 };
  const vx = Math.min(1, 1 / (zoom * sx));
  const vy = Math.min(1, 1 / (zoom * sy));
  return {
    focalX: round3(focalFor(box.x + box.w / 2, vx)),
    focalY: round3(focalFor(box.y + box.h / 2, vy)),
    zoom: round3(zoom),
  };
}

/** How well a box suits a frame shape: in full, losing a little, or not at all. */
export type FocusFit = "good" | "tight" | "none";

/**
 * The share of the box a tight fit keeps, at least, on its worse axis. The
 * photo picker's SQL ranking (`draft-enrich.ts`) uses the same threshold.
 */
export const FOCUS_TIGHT_KEEP = 0.8;

/** How well the box suits a frame of `frameAspect` (no margin counted). */
export function focusFit(focus: PhotoFocus, frameAspect: number): FocusFit {
  const photoAspect = focus.width / focus.height;
  if (!(photoAspect > 0) || !(frameAspect > 0)) return "good";
  const { vx, vy } = coverVisible(photoAspect, frameAspect);
  // The share of the box the frame keeps on its tighter axis at zoom 1.
  const kept = Math.min(1, vx / focus.box.w, vy / focus.box.h);
  if (kept >= 0.999) return "good";
  return kept >= FOCUS_TIGHT_KEEP ? "tight" : "none";
}

/** A box's fit for a shape: the worst over the shape's representative frames. */
export function shapeFit(focus: PhotoFocus, shape: FrameShape): FocusFit {
  const order: FocusFit[] = ["good", "tight", "none"];
  let worst: FocusFit = "good";
  for (const aspect of FRAME_SHAPE_ASPECTS[shape]) {
    const fit = focusFit(focus, aspect);
    if (order.indexOf(fit) > order.indexOf(worst)) worst = fit;
  }
  return worst;
}

/**
 * How well a photo suits a frame shape, from its focus box and the shapes the
 * admin switched off: "none" when switched off, else the box's fit, and
 * "good" when there is no box (a centred crop, as today).
 */
export function photoShapeFit(
  photo: {
    width: number;
    height: number;
    focusBox: FocusBox | null;
    offShapes?: readonly string[];
  },
  shape: FrameShape,
): FocusFit {
  if (photo.offShapes?.includes(shape)) return "none";
  if (!photo.focusBox) return "good";
  return shapeFit({ box: photo.focusBox, width: photo.width, height: photo.height }, shape);
}
