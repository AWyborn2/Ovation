/**
 * The premiership team photo band (Portrait and Story, every look): a team
 * photo filling a full-width band (`photoFit: "cover"`), centred on its focus
 * box, else a little above the middle (`photoAnchor` 40% down), its edges
 * faded into the page (`photoFade`), and no text box over the middle 80% of
 * the band. "Fit whole photo" (Edit → Photo) still draws the whole photo
 * over a blurred copy of itself. Also the
 * photo layer's fit and fade on their own: Photo position (with the "Fit whole
 * photo / Fill band" toggle) on a band, per-side fades, and a photo layer
 * without either drawing exactly as before.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLANK_PACK_ID,
  brandDefaultTokens,
  renderPackCard,
  resolvePackTokens,
  type PackCardData,
} from "@/lib/pack-render";
import type { CardSize, ShareCardInput } from "@/lib/share-card";
import type { CardAdjustments, FreeLayer } from "./adjustments";
import { photoAnchorOf, photoFadeAt, photoFadeMaskCss, photoFitAt } from "./adjustments";

const BUNDLES = path.resolve(__dirname, "../../../../../lib/template-bundles");
const LOOKS = [
  "bold-type",
  "broadcast-dark",
  "club-kit",
  "gold-foil",
  "neon-night",
  "sunset",
  "clubhouse",
  "broadcast-classic",
  "club-kit-classic",
] as const;
const SIZES = ["portrait", "story"] as const;
const PX: Record<(typeof SIZES)[number], { w: number; h: number }> = {
  portrait: { w: 1080, h: 1350 },
  story: { w: 1080, h: 1920 },
};
/** The sample team photo's shape: a squad in two rows, 3:2. */
const PHOTO_ASPECT = 3 / 2;
const URL = "https://example.test/team-3x2.jpg";

const tokens = resolvePackTokens({ brand: brandDefaultTokens(null), theme: null, junior: false });
const premiership = {
  kind: "premiership",
  grade: "A Grade",
  year: 2025,
  competition: "Sample Association A Grade Two Day",
  result: "Sample CC 8/245 def Riverside 187",
  mom: "J. Citizen",
  headline: "PREMIERS",
} as unknown as ShareCardInput;

const doc = (look: string): CardAdjustments =>
  (
    JSON.parse(readFileSync(path.join(BUNDLES, look, "premiership.json"), "utf8")) as {
      document: CardAdjustments;
    }
  ).document;

const render = (
  adj: CardAdjustments,
  size: CardSize,
  data: Partial<PackCardData> = { photoUrl: URL },
  input: ShareCardInput = premiership,
) => renderPackCard(input, size, true, tokens, false, data as never, BLANK_PACK_ID, adj);

type Rect = { x: number; y: number; w: number; h: number };

/** A look's design with the band's Photo position set at one size (Edit → Photo). */
function withBandPosition(
  adj: CardAdjustments,
  size: CardSize,
  position: NonNullable<FreeLayer["photoPosition"]>[CardSize],
): CardAdjustments {
  const json = JSON.parse(JSON.stringify(adj)) as {
    pages: Record<string, { layers: FreeLayer[] }>;
  };
  for (const page of Object.values(json.pages))
    for (const layer of page.layers)
      if (layer.id === "band-photo")
        layer.photoPosition = { ...(layer.photoPosition ?? {}), [size]: position };
  return json as unknown as CardAdjustments;
}

/** The overlay's own layers (not group children), with their boxes in card pixels. */
function drawnLayers(html: string, size: (typeof SIZES)[number]) {
  const host = document.createElement("div");
  host.innerHTML = html;
  const overlay = host.querySelector(".pack-free-layers");
  expect(overlay).toBeTruthy();
  const { w, h } = PX[size];
  return Array.from(overlay!.children)
    .filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-layer-id"),
    )
    .map((el) => {
      const pct = (prop: string) => parseFloat(el.style.getPropertyValue(prop));
      const rect: Rect = {
        x: (pct("left") / 100) * w,
        y: (pct("top") / 100) * h,
        w: (pct("width") / 100) * w,
        h: (pct("height") / 100) * h,
      };
      return { id: el.getAttribute("data-layer-id")!, el, rect };
    });
}

/** The whole photo's rect inside its band at zoom 1 (object-fit: contain, centred). */
function containedPhoto(band: Rect): Rect {
  const s = Math.min(band.w / PHOTO_ASPECT, band.h);
  const w = s * PHOTO_ASPECT;
  return { x: band.x + (band.w - w) / 2, y: band.y + (band.h - s) / 2, w, h: s };
}

const crosses = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The share of a photo of `photoAspect` a filling (cover) frame of `frameAspect` shows on each axis. */
function coverShare(photoAspect: number, frameAspect: number) {
  return photoAspect > frameAspect
    ? { vx: frameAspect / photoAspect, vy: 1 }
    : { vx: 1, vy: photoAspect / frameAspect };
}

/** The part of the photo (fractions 0–1) a filling frame shows at a focal point (%) and zoom. */
function visibleWindow(
  photoAspect: number,
  band: Rect,
  focal: { x: number; y: number },
  zoom: number,
): Rect {
  const { vx, vy } = coverShare(photoAspect, band.w / band.h);
  const w = vx / zoom;
  const h = vy / zoom;
  return { x: (focal.x / 100) * (1 - w), y: (focal.y / 100) * (1 - h), w, h };
}

/** The filling photo's focal point (%) and zoom, read from its style. */
function coverPlacement(img: HTMLImageElement) {
  const [x, y] = img.style.objectPosition.split(" ").map((v) => parseFloat(v));
  const zoom = parseFloat(/scale\(([\d.]+)\)/.exec(img.style.transform)?.[1] ?? "1");
  return { focal: { x: x!, y: y! }, zoom };
}

/** Whether `inner` lies inside `outer` (fractions, with a little rounding room). */
const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x - 0.002 &&
  inner.y >= outer.y - 0.002 &&
  inner.x + inner.w <= outer.x + outer.w + 0.002 &&
  inner.y + inner.h <= outer.y + outer.h + 0.002;

/** The text layers crossing the middle 80% of `area`. */
function textOver(layers: ReturnType<typeof drawnLayers>, area: Rect): string[] {
  const middle: Rect = {
    x: area.x + area.w * 0.1,
    y: area.y + area.h * 0.1,
    w: area.w * 0.8,
    h: area.h * 0.8,
  };
  return layers
    .filter((l) => !l.el.querySelector("img") && (l.el.textContent ?? "").trim() !== "")
    .filter((l) => crosses(l.rect, middle))
    .map((l) => l.id);
}

/** A squad's focus box on a 3:2 team photo: two rows across the middle. */
const SQUAD_3X2 = { box: { x: 0.06, y: 0.2, w: 0.88, h: 0.6 }, width: 1500, height: 1000 };
/** The same on a 4:3 photo: the squad fills more of the frame's height. */
const SQUAD_4X3 = { box: { x: 0.05, y: 0.18, w: 0.9, h: 0.62 }, width: 1600, height: 1200 };

describe("the premiership team photo band, every look", () => {
  for (const look of LOOKS)
    for (const size of SIZES) {
      it(`${look} at ${size}: Fill band covers the band, with no text over its middle 80%`, () => {
        const layers = drawnLayers(render(doc(look), size), size);
        const band = layers.find((l) => l.id === "band-photo");
        expect(band, "the band is drawn").toBeTruthy();
        // Filled by default: one photo covering the band, no blurred backfill.
        expect(band!.el.querySelector("[data-photo-fit='contain']")).toBeNull();
        expect(band!.el.querySelector("img[data-photo-backfill]")).toBeNull();
        const imgs = band!.el.querySelectorAll<HTMLImageElement>("img");
        expect(imgs).toHaveLength(1);
        expect(imgs[0]!.style.objectFit).toBe("cover");
        expect(imgs[0]!.style.width).toBe("100%");
        expect(imgs[0]!.style.height).toBe("100%");
        // Nobody moved it and it has no focus box: a little above the middle.
        expect(imgs[0]!.style.objectPosition).toBe("50% 40%");
        // Faded into the page: a mask on the band.
        expect(band!.el.innerHTML).toMatch(/mask-image:linear-gradient\(to bottom/);
        // A band across the card (Gold Foil's sits inside its frame), on the card.
        expect(band!.rect.w / PX[size].w).toBeGreaterThan(0.9);
        expect(band!.rect.x).toBeGreaterThanOrEqual(0);
        expect(band!.rect.x + band!.rect.w).toBeLessThanOrEqual(PX[size].w + 0.5);
        expect(band!.rect.y).toBeGreaterThanOrEqual(0);
        expect(band!.rect.y + band!.rect.h).toBeLessThanOrEqual(PX[size].h);
        // No text box over the middle 80% of the band.
        expect(textOver(layers, band!.rect)).toEqual([]);
      });

      for (const [name, focus] of [
        ["3:2", SQUAD_3X2],
        ["4:3", SQUAD_4X3],
      ] as const)
        it(`${look} at ${size}: a ${name} photo's focus box stays inside the filled band`, () => {
          const layers = drawnLayers(
            render(doc(look), size, { photoUrl: URL, photoFocus: focus }),
            size,
          );
          const band = layers.find((l) => l.id === "band-photo")!;
          const img = band.el.querySelector<HTMLImageElement>("img")!;
          expect(img.style.objectFit).toBe("cover");
          const { focal, zoom } = coverPlacement(img);
          const seen = visibleWindow(focus.width / focus.height, band.rect, focal, zoom);
          expect(inside(focus.box, seen), JSON.stringify({ seen, box: focus.box })).toBe(true);
        });

      it(`${look} at ${size}: Fit whole photo still shows the whole 3:2 photo`, () => {
        const fitted = withBandPosition(doc(look), size, {
          focalX: 0.5,
          focalY: 0.5,
          zoom: 1,
          fit: "contain",
        });
        const layers = drawnLayers(render(fitted, size), size);
        const band = layers.find((l) => l.id === "band-photo")!;
        const inner = band.el.querySelector<HTMLElement>("[data-photo-fit='contain']");
        expect(inner).toBeTruthy();
        const fg = inner!.querySelector<HTMLImageElement>("img[data-photo='fit']")!;
        expect(fg.style.objectFit).toBe("contain");
        expect(fg.style.transform).toBe("scale(1)");
        expect(inner!.querySelector("img[data-photo-backfill]")).toBeTruthy();
        const photo = containedPhoto(band.rect);
        expect(photo.x).toBeGreaterThanOrEqual(-0.5);
        expect(photo.x + photo.w).toBeLessThanOrEqual(PX[size].w + 0.5);
        expect(photo.y).toBeGreaterThanOrEqual(0);
        expect(photo.y + photo.h).toBeLessThanOrEqual(PX[size].h);
        expect(photo.w / PX[size].w).toBeGreaterThan(0.8);
        expect(textOver(layers, photo)).toEqual([]);
      });
    }
});

describe("the band's upward bias", () => {
  it("a 4:3 photo with no focus box loses 40% of its cut off the top, 60% off the bottom", () => {
    const layers = drawnLayers(render(doc("broadcast-dark"), "portrait"), "portrait");
    const band = layers.find((l) => l.id === "band-photo")!;
    const { focal, zoom } = coverPlacement(band.el.querySelector<HTMLImageElement>("img")!);
    const seen = visibleWindow(4 / 3, band.rect, focal, zoom);
    const cut = 1 - seen.h;
    expect(cut).toBeGreaterThan(0.1);
    expect(seen.y / cut).toBeCloseTo(0.4, 3);
  });

  it("a squad box taller than the band is cut the same way, keeping the heads", () => {
    // A 4:3 photo whose squad fills nearly all its height.
    const focus = { box: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }, width: 1600, height: 1200 };
    const layers = drawnLayers(
      render(doc("broadcast-dark"), "portrait", { photoUrl: URL, photoFocus: focus }),
      "portrait",
    );
    const band = layers.find((l) => l.id === "band-photo")!;
    const { focal, zoom } = coverPlacement(band.el.querySelector<HTMLImageElement>("img")!);
    const seen = visibleWindow(4 / 3, band.rect, focal, zoom);
    const lostTop = seen.y - focus.box.y;
    const lostBottom = focus.box.y + focus.box.h - (seen.y + seen.h);
    expect(lostTop).toBeGreaterThan(0);
    expect(lostTop / (lostTop + lostBottom)).toBeCloseTo(0.4, 2);
  });
});

describe("the band without a team photo", () => {
  for (const look of LOOKS)
    for (const size of SIZES)
      it(`${look} at ${size} shows the crest where the band would be, and the text`, () => {
        const html = render(doc(look), size, {
          photoUrl: null,
          brand: { name: "Sample CC", logoUrl: "https://example.test/crest.png" },
        } as Partial<PackCardData>);
        const layers = drawnLayers(html, size);
        expect(layers.some((l) => l.id === "band-photo")).toBe(false);
        expect(layers.some((l) => l.id === "band-crest")).toBe(true);
        const text = layers.map((l) => l.el.textContent ?? "").join(" ");
        expect(text).toMatch(/PREMIERS/i);
        expect(text).toMatch(/Sample CC 8\/245/i);
      });
});

// ---------------------------------------------------------------------------
// A photo layer's fit and fade
// ---------------------------------------------------------------------------

const box = { x: 0, y: 20, w: 100, h: 44 };
const bandLayer = (over: Partial<FreeLayer> = {}): FreeLayer => ({
  id: "band",
  kind: "photo",
  geometry: { portrait: box, story: box },
  photoFit: "contain",
  ...over,
});
const player = { kind: "player", playerName: "Sam Keeper", stats: [] } as unknown as ShareCardInput;
const draw = (layer: FreeLayer, size: CardSize = "portrait") =>
  render({ layers: [layer] }, size, { photoUrl: URL }, player);

describe("Photo position on a band", () => {
  it("draws the whole photo at zoom 1 when nobody moved it", () => {
    const html = draw(bandLayer());
    expect(html).toContain('data-photo-fit="contain"');
    expect(html).toContain("object-fit:contain");
    expect(html).toContain("object-position:50% 50%;transform:scale(1)");
  });

  it("moves and zooms the fitted photo with Left-right, Up-down and Zoom", () => {
    const html = draw(
      bandLayer({ photoPosition: { portrait: { focalX: 0.2, focalY: 0.7, zoom: 1.5 } } }),
    );
    expect(html).toContain("object-fit:contain");
    expect(html).toContain("object-position:20% 70%;transform:scale(1.5)");
  });

  it("Fill band crops to fill, at this size only; Fit whole photo fits a filling layer", () => {
    const fill = { focalX: 0.5, focalY: 0.3, zoom: 1, fit: "cover" as const };
    const filled = draw(bandLayer({ photoPosition: { portrait: fill } }));
    expect(filled).not.toContain("data-photo-fit");
    expect(filled).toContain("object-fit:cover;display:block;object-position:50% 30%");
    // Story keeps the design's own fit.
    expect(draw(bandLayer({ photoPosition: { portrait: fill } }), "story")).toContain(
      'data-photo-fit="contain"',
    );
    const fitted = draw(
      bandLayer({
        photoFit: undefined,
        photoPosition: { portrait: { focalX: 0.5, focalY: 0.5, zoom: 1, fit: "contain" } },
      }),
    );
    expect(fitted).toContain('data-photo-fit="contain"');
  });

  it("photoFitAt: the toggle, else the layer's own, else cover", () => {
    expect(photoFitAt({}, "portrait")).toBe("cover");
    expect(photoFitAt({ photoFit: "contain" }, "portrait")).toBe("contain");
    expect(
      photoFitAt(
        {
          photoFit: "contain",
          photoPosition: { story: { focalX: 0, focalY: 0, zoom: 1, fit: "cover" } },
        },
        "story",
      ),
    ).toBe("cover");
  });

  it("a focus box covering the squad keeps the whole photo (never zooms past a head)", () => {
    const focus = { box: { x: 0.05, y: 0.08, w: 0.9, h: 0.84 }, width: 1500, height: 1000 };
    const html = render(
      { layers: [bandLayer()] },
      "portrait",
      { photoUrl: URL, photoFocus: focus },
      player,
    );
    expect(html).toContain("object-position:50% 50%;transform:scale(1)");
  });
});

describe("a filling photo's anchor", () => {
  const anchored = (over: Partial<FreeLayer> = {}) =>
    bandLayer({ photoFit: "cover", photoAnchor: { focalX: 0.5, focalY: 0.4 }, ...over });

  it("places a photo nobody moved at the anchor, with no focus box", () => {
    expect(draw(anchored())).toContain("object-position:50% 40%;transform:scale(1)");
  });

  it("gives way to a hand-set position, and a fitted photo stays centred", () => {
    expect(
      draw(anchored({ photoPosition: { portrait: { focalX: 0.3, focalY: 0.7, zoom: 1 } } })),
    ).toContain("object-position:30% 70%");
    const fitted = draw(
      anchored({
        photoPosition: { portrait: { focalX: 0.5, focalY: 0.5, zoom: 1, fit: "contain" } },
      }),
    );
    expect(fitted).toContain('data-photo-fit="contain"');
    expect(fitted).toContain("object-position:50% 50%;transform:scale(1)");
  });

  it("centres a focus box that fits, the same as with no anchor", () => {
    const focus = { box: { x: 0.3, y: 0.3, w: 0.3, h: 0.2 }, width: 1500, height: 1000 };
    const at = (layer: FreeLayer) =>
      render({ layers: [layer] }, "portrait", { photoUrl: URL, photoFocus: focus }, player);
    const plain = bandLayer({ photoFit: "cover" });
    expect(at(anchored())).toBe(at(plain));
  });

  it("photoAnchorOf clamps each axis and is null without one", () => {
    expect(photoAnchorOf({})).toBeNull();
    expect(photoAnchorOf({ photoAnchor: { focalX: 2, focalY: -1 } })).toEqual({
      focalX: 1,
      focalY: 0,
    });
  });
});

describe("a photo's edge fade", () => {
  /** What a plain photo layer drew before fit and fade existed. */
  const BEFORE = `<div style="width:100%;height:100%;overflow:hidden"><img src="${URL}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;object-position:50% 50%;transform:scale(1);transform-origin:50% 50%" /></div>`;

  it("None (no field, or every side 0) draws exactly as before", () => {
    const plain: FreeLayer = { id: "ph", kind: "photo", geometry: { portrait: box } };
    expect(draw(plain)).toContain(BEFORE);
    expect(draw({ ...plain, photoFade: {} })).toBe(draw(plain));
    expect(draw({ ...plain, photoFade: { top: 0, bottom: 0 } })).toBe(draw(plain));
    expect(draw(plain)).not.toContain("mask-image");
  });

  it("masks only the sides switched on, by their own strength", () => {
    const html = draw(bandLayer({ photoFade: { bottom: 20 } }));
    expect(html).toContain(
      "mask-image:linear-gradient(to bottom,transparent 0%,#000 0%,#000 80%,transparent 100%),linear-gradient(to right,transparent 0%,#000 0%,#000 100%,transparent 100%)",
    );
    const sides = draw(bandLayer({ photoFade: { left: 10, right: 30 } }));
    expect(sides).toContain(
      "linear-gradient(to right,transparent 0%,#000 10%,#000 70%,transparent 100%)",
    );
    expect(sides).toContain("-webkit-mask-composite:source-in");
  });

  it("masks the band as a whole: the photo and its blurred copy together", () => {
    const host = document.createElement("div");
    host.innerHTML = draw(bandLayer({ photoFade: { top: 12, bottom: 12, left: 12, right: 12 } }));
    const wrap = host.querySelector<HTMLElement>("[data-photo-fit='contain']")!;
    expect(wrap.getAttribute("style")).toContain("mask-image");
    expect(wrap.querySelectorAll("img")).toHaveLength(2);
    for (const img of Array.from(wrap.querySelectorAll("img")))
      expect(img.getAttribute("style")).not.toContain("mask");
  });

  it("works on a filling photo too, and a size's own fade wins over the layer's", () => {
    const layer: FreeLayer = {
      id: "ph",
      kind: "photo",
      geometry: { portrait: box, story: box },
      photoFade: { top: 12 },
      photoPosition: { story: { focalX: 0.5, focalY: 0.5, zoom: 1, fade: {} } },
    };
    expect(draw(layer, "portrait")).toContain("mask-image");
    expect(draw(layer, "story")).not.toContain("mask-image");
    expect(photoFadeAt(layer, "portrait")).toEqual({ top: 12, bottom: 0, left: 0, right: 0 });
    expect(photoFadeAt({ photoFade: { top: 99 } }, "portrait")?.top).toBe(40);
    expect(photoFadeMaskCss({ top: 0, bottom: 0, left: 40, right: 0 })).toContain(
      "to right,transparent 0%,#000 40%",
    );
  });
});
