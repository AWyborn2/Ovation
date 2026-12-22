import { describe, it, expect } from "vitest";
import {
  focusContainTransform,
  focusFit,
  focusTransform,
  frameShapeOf,
  normaliseFocusBox,
  photoShapeFit,
  shapeFit,
  FOCUS_ZOOM_MAX,
  type PhotoFocus,
} from "./photo-focus";

/**
 * The part of the photo a renderer shows for a transform, as the CSS does it:
 * `object-fit: cover` at `object-position: focal`, then `scale(zoom)` about the
 * same point.
 */
function visibleWindow(
  focus: PhotoFocus,
  frameAspect: number,
  t: ReturnType<typeof focusTransform>,
) {
  const photoAspect = focus.width / focus.height;
  const vx = photoAspect > frameAspect ? frameAspect / photoAspect : 1;
  const vy = photoAspect > frameAspect ? 1 : photoAspect / frameAspect;
  const wx = vx / t.zoom;
  const wy = vy / t.zoom;
  return {
    x0: t.focalX * (1 - wx),
    x1: t.focalX * (1 - wx) + wx,
    y0: t.focalY * (1 - wy),
    y1: t.focalY * (1 - wy) + wy,
  };
}

const landscape = (box: PhotoFocus["box"]): PhotoFocus => ({ box, width: 3000, height: 2000 });

describe("focusTransform", () => {
  it("keeps a face at the left of a wide photo in a tall frame", () => {
    const focus = landscape({ x: 0.1, y: 0.2, w: 0.15, h: 0.3 });
    const t = focusTransform(focus, 4 / 5);
    const win = visibleWindow(focus, 4 / 5, t);
    expect(win.x0).toBeLessThanOrEqual(0.1 + 1e-6);
    expect(win.x1).toBeGreaterThanOrEqual(0.25 - 1e-6);
    expect(win.y0).toBeLessThanOrEqual(0.2 + 1e-6);
    expect(win.y1).toBeGreaterThanOrEqual(0.5 - 1e-6);
    expect(t.zoom).toBeGreaterThan(1);
  });

  it("keeps every box in view in every common frame when it can fit", () => {
    const boxes = [
      { x: 0.4, y: 0.1, w: 0.2, h: 0.4 },
      { x: 0.7, y: 0.6, w: 0.25, h: 0.35 },
      { x: 0, y: 0, w: 0.3, h: 0.3 },
    ];
    for (const box of boxes) {
      for (const aspect of [9 / 16, 4 / 5, 1, 16 / 9, 1200 / 630]) {
        const focus = landscape(box);
        if (focusFit(focus, aspect) !== "good") continue;
        const win = visibleWindow(focus, aspect, focusTransform(focus, aspect));
        expect(win.x0).toBeLessThanOrEqual(box.x + 0.002);
        expect(win.x1).toBeGreaterThanOrEqual(box.x + box.w - 0.002);
        expect(win.y0).toBeLessThanOrEqual(box.y + 0.002);
        expect(win.y1).toBeGreaterThanOrEqual(box.y + box.h - 0.002);
      }
    }
  });

  it("centres a box too big for the frame at zoom 1", () => {
    const focus = landscape({ x: 0.05, y: 0.1, w: 0.9, h: 0.8 });
    const t = focusTransform(focus, 9 / 16);
    expect(t.zoom).toBe(1);
    expect(t.focalX).toBeCloseTo(0.5, 2);
  });

  it("never zooms past the cap for a tiny box", () => {
    const t = focusTransform(landscape({ x: 0.5, y: 0.5, w: 0.02, h: 0.02 }), 1);
    expect(t.zoom).toBe(FOCUS_ZOOM_MAX);
  });

  it("gives the plain centred crop for a whole-photo box", () => {
    expect(focusTransform(landscape({ x: 0, y: 0, w: 1, h: 1 }), 3 / 2)).toEqual({
      focalX: 0.5,
      focalY: 0.5,
      zoom: 1,
    });
  });
});

describe("fit", () => {
  it("rates a wide group box against tall and wide frames", () => {
    const group = landscape({ x: 0.05, y: 0.3, w: 0.9, h: 0.4 });
    expect(shapeFit(group, "wide")).toBe("good");
    expect(shapeFit(group, "tall")).toBe("none");
    expect(focusFit(group, 16 / 9)).toBe("good");
  });

  it("rates a single player box as good everywhere", () => {
    const solo = landscape({ x: 0.45, y: 0.2, w: 0.12, h: 0.5 });
    for (const shape of ["tall", "square", "wide"] as const)
      expect(shapeFit(solo, shape)).toBe("good");
  });

  it("lets a switched-off shape win and treats no box as good", () => {
    const photo = { width: 3000, height: 2000, focusBox: null, offShapes: ["tall"] };
    expect(photoShapeFit(photo, "tall")).toBe("none");
    expect(photoShapeFit(photo, "wide")).toBe("good");
  });

  it("names frame shapes by aspect", () => {
    expect(frameShapeOf(9 / 16)).toBe("tall");
    expect(frameShapeOf(4 / 5)).toBe("tall");
    expect(frameShapeOf(1)).toBe("square");
    expect(frameShapeOf(1200 / 630)).toBe("wide");
  });
});

describe("normaliseFocusBox", () => {
  it("clamps to the photo and rejects junk", () => {
    expect(normaliseFocusBox({ x: -0.1, y: 0.5, w: 0.5, h: 0.9 })).toEqual({
      x: 0,
      y: 0.5,
      w: 0.5,
      h: 0.5,
    });
    expect(normaliseFocusBox({ x: 0.2, y: 0.2, w: 0.001, h: 0.5 })).toBeNull();
    expect(normaliseFocusBox({ x: "a" })).toBeNull();
    expect(normaliseFocusBox(null)).toBeNull();
  });
});

describe("focusContainTransform (a photo drawn whole)", () => {
  const team = (box: { x: number; y: number; w: number; h: number }) => ({
    box,
    width: 1500,
    height: 1000,
  });

  it("keeps the whole photo when the box needs it all", () => {
    expect(focusContainTransform(team({ x: 0, y: 0, w: 1, h: 1 }), 1.8)).toEqual({
      focalX: 0.5,
      focalY: 0.5,
      zoom: 1,
    });
    expect(focusContainTransform(team({ x: 0.05, y: 0.08, w: 0.9, h: 0.84 }), 1.8).zoom).toBe(1);
  });

  it("zooms in only as far as keeps the whole box (with room) in the frame", () => {
    const box = { x: 0.3, y: 0.2, w: 0.3, h: 0.3 };
    const t = focusContainTransform(team(box), 1.8);
    expect(t.zoom).toBeGreaterThan(1);
    // The share of the photo in view on each axis, and the window it starts at.
    const sx = Math.min(1, 1.5 / 1.8);
    const sy = Math.min(1, 1.8 / 1.5);
    const vx = Math.min(1, 1 / (t.zoom * sx));
    const vy = Math.min(1, 1 / (t.zoom * sy));
    const x0 = t.focalX * (1 - vx);
    const y0 = t.focalY * (1 - vy);
    expect(x0).toBeLessThanOrEqual(box.x + 0.001);
    expect(x0 + vx).toBeGreaterThanOrEqual(box.x + box.w - 0.001);
    expect(y0).toBeLessThanOrEqual(box.y + 0.001);
    expect(y0 + vy).toBeGreaterThanOrEqual(box.y + box.h - 0.001);
  });

  it("never zooms past FOCUS_ZOOM_MAX", () => {
    expect(focusContainTransform(team({ x: 0.5, y: 0.5, w: 0.02, h: 0.02 }), 1.5).zoom).toBe(2.5);
  });
});

describe("focusTransform with an anchor (a filling band's `photoAnchor`)", () => {
  const photo = (box: { x: number; y: number; w: number; h: number }) => ({
    box,
    width: 1600,
    height: 1200,
  });
  const UP = { focalX: 0.5, focalY: 0.4 };

  it("changes nothing for a box that fits the frame, or with no anchor", () => {
    const fits = photo({ x: 0.3, y: 0.3, w: 0.3, h: 0.2 });
    expect(focusTransform(fits, 1.8, UP)).toEqual(focusTransform(fits, 1.8));
    const tall = photo({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    expect(focusTransform(tall, 1.8, { focalX: 0.5, focalY: 0.5 })).toEqual(
      focusTransform(tall, 1.8),
    );
  });

  it("cuts a box taller than the frame 40% off the top, 60% off the bottom", () => {
    const box = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
    const t = focusTransform(photo(box), 1.8, UP);
    expect(t.zoom).toBe(1);
    // A 4:3 photo in a 1.8 frame shows 4/3 ÷ 1.8 of its height.
    const vy = 4 / 3 / 1.8;
    const top = t.focalY * (1 - vy);
    const lostTop = top - box.y;
    const lostBottom = box.y + box.h - (top + vy);
    expect(lostTop / (lostTop + lostBottom)).toBeCloseTo(0.4, 2);
    // Centred, the cut is even.
    const even = focusTransform(photo(box), 1.8);
    expect(even.focalY).toBeGreaterThan(t.focalY);
  });
});
