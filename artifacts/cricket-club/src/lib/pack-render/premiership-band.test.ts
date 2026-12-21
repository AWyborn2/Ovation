/**
 * The premiership team photo band (Portrait and Story, every look): a
 * landscape team photo drawn whole (`photoFit: "contain"`) across the card
 * over a blurred copy of itself, its edges faded into the page
 * (`photoFade`), and no text box over the middle 80% of the photo. Also the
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
import { photoFadeAt, photoFadeMaskCss, photoFitAt } from "./adjustments";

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

describe("the premiership team photo band, every look", () => {
  for (const look of LOOKS)
    for (const size of SIZES)
      it(`${look} at ${size}: the whole 3:2 photo shows and no text crosses its middle 80%`, () => {
        const layers = drawnLayers(render(doc(look), size), size);
        const band = layers.find((l) => l.id === "band-photo");
        expect(band, "the band is drawn").toBeTruthy();
        // Drawn whole: contained at zoom 1, over a blurred copy of itself.
        const inner = band!.el.querySelector<HTMLElement>("[data-photo-fit='contain']");
        expect(inner).toBeTruthy();
        const fg = inner!.querySelector<HTMLImageElement>("img[data-photo='fit']")!;
        expect(fg.style.objectFit).toBe("contain");
        expect(fg.style.transform).toBe("scale(1)");
        expect(inner!.querySelector("img[data-photo-backfill]")).toBeTruthy();
        // Faded into the page: a mask on the whole band (photo and backfill).
        expect(inner!.getAttribute("style")).toMatch(/mask-image:linear-gradient\(to bottom/);
        // The whole photo is on the card, edge to edge across its width.
        const photo = containedPhoto(band!.rect);
        expect(photo.x).toBeGreaterThanOrEqual(-0.5);
        expect(photo.x + photo.w).toBeLessThanOrEqual(PX[size].w + 0.5);
        expect(photo.y).toBeGreaterThanOrEqual(0);
        expect(photo.y + photo.h).toBeLessThanOrEqual(PX[size].h);
        // It spans most of the card's width (a band, not a panel).
        expect(photo.w / PX[size].w).toBeGreaterThan(0.8);
        // No text box over the middle 80% of the photo.
        const middle: Rect = {
          x: photo.x + photo.w * 0.1,
          y: photo.y + photo.h * 0.1,
          w: photo.w * 0.8,
          h: photo.h * 0.8,
        };
        const over = layers
          .filter((l) => !l.el.querySelector("img") && (l.el.textContent ?? "").trim() !== "")
          .filter((l) => crosses(l.rect, middle))
          .map((l) => l.id);
        expect(over).toEqual([]);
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
