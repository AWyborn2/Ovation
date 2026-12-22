import { describe, expect, it } from "vitest";
import { layoutForTemplate, layoutProjection, sameLayout } from "./layout-only";

const box = { x: 5, y: 5, w: 90, h: 20 };

/** A milestone-like card: a heading, a bound name, a photo and an element. */
const design = (over: Record<string, unknown> = {}) => ({
  formatVersion: 2,
  sponsorShow: "logo",
  pages: {
    card: {
      background: "#101010",
      layers: [
        { id: "head", kind: "text", content: "CENTURY", geometry: { portrait: box } },
        { id: "name", kind: "text", bind: "playerName", geometry: { portrait: box } },
        {
          id: "pic",
          kind: "photo",
          photoFit: "contain",
          photoFade: { bottom: 12 },
          geometry: { portrait: box, story: box },
        },
        {
          id: "badge",
          kind: "element",
          element: { id: "stat-badge", props: { value: "104" } },
          geometry: { portrait: box },
        },
      ],
    },
  },
  ...over,
});

const layers = (doc: unknown) =>
  (doc as { pages: { card: { layers: Array<Record<string, unknown>> } } }).pages.card.layers;

describe("layoutProjection", () => {
  it("keeps the layout and drops the card's data", () => {
    const d = design();
    const pic = layers(d)[2]!;
    pic.photoPosition = { portrait: { focalX: 0.2, focalY: 0.3, zoom: 1.4 } };
    pic.editedAt = { portrait: 123 };
    const p = layoutProjection({ ...d, sponsorLock: true })!;
    expect(p.sponsorShow).toBeUndefined();
    expect(p.sponsorLock).toBeUndefined();
    const [head, name, photo, badge] = layers(p);
    expect(head).not.toHaveProperty("content");
    expect(name).toMatchObject({ bind: "playerName" });
    expect(photo).toMatchObject({ photoFit: "contain", photoFade: { bottom: 12 } });
    expect(photo).not.toHaveProperty("photoPosition");
    expect(photo).not.toHaveProperty("editedAt");
    expect(badge).toEqual({
      id: "badge",
      kind: "element",
      element: { id: "stat-badge" },
      geometry: { portrait: box },
    });
    // The input is never changed.
    expect(layers(d)[0]!.content).toBe("CENTURY");
  });

  it("is null for a set, a pack draft's adjustments or nothing", () => {
    expect(layoutProjection(null)).toBeNull();
    expect(layoutProjection({ fields: { headline: "X" } })).toBeNull();
    expect(layoutProjection({ formatVersion: 2, set: "results", pages: [] })).toBeNull();
  });
});

describe("sameLayout", () => {
  it("ignores wording, element values, Photo position, sponsor settings and key order", () => {
    const after = design({ sponsorShow: "text", sponsorLock: true });
    layers(after)[0]!.content = "TON UP";
    // The editor names a text layer after its wording.
    layers(after)[0]!.name = "TON UP";
    layers(after)[2]!.photoPosition = { portrait: { focalX: 0.5, focalY: 0.1, zoom: 2 } };
    (layers(after)[3]!.element as { props: Record<string, string> }).props.value = "150";
    const reordered = JSON.parse(JSON.stringify(after), (_k, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).reverse())
        : v,
    );
    expect(sameLayout(design(), reordered)).toBe(true);
  });

  it("sees a move, a resize, a restyle, a fade, a new layer or a page colour", () => {
    const moved = design();
    layers(moved)[0]!.geometry = { portrait: { ...box, y: 40 } };
    expect(sameLayout(design(), moved)).toBe(false);
    const faded = design();
    layers(faded)[2]!.photoFade = { bottom: 24 };
    expect(sameLayout(design(), faded)).toBe(false);
    const styled = design();
    layers(styled)[0]!.style = { color: "#ff0000" };
    expect(sameLayout(design(), styled)).toBe(false);
    const added = design();
    layers(added).push({ id: "x", kind: "shape", geometry: { story: box } });
    expect(sameLayout(design(), added)).toBe(false);
    const recoloured = design();
    (recoloured.pages.card as { background: string }).background = "#ffffff";
    expect(sameLayout(design(), recoloured)).toBe(false);
  });
});

describe("layoutForTemplate", () => {
  it("takes the card's layout and keeps the template's own wording and settings", () => {
    const template = design({ sponsorLock: true });
    const card = design({ sponsorShow: "text" });
    layers(card)[0]!.content = "FIFTY";
    layers(card)[0]!.geometry = { portrait: { ...box, y: 50 }, story: box };
    layers(card)[2]!.photoPosition = { portrait: { focalX: 0.5, focalY: 0.1, zoom: 2 } };
    (layers(card)[3]!.element as { props: Record<string, string> }).props.value = "77";
    layers(card).push({ id: "new", kind: "text", content: "Fifty up!", geometry: { story: box } });
    const out = layoutForTemplate(card, template, {
      kind: "century",
      cardInput: { kind: "century", runs: 77 },
    })!;
    expect(out.sponsorShow).toBe("logo");
    expect(out.sponsorLock).toBe(true);
    const [head, name, pic, badge, added] = layers(out);
    expect(head).toMatchObject({
      content: "CENTURY",
      geometry: { portrait: { ...box, y: 50 }, story: box },
    });
    expect(name).toMatchObject({ bind: "playerName" });
    expect(name).not.toHaveProperty("content");
    expect(pic).not.toHaveProperty("photoPosition");
    expect(badge!.element).toEqual({ id: "stat-badge", props: { value: "104" } });
    // A layer the card added keeps its wording, in the design's word.
    expect(added).toMatchObject({ content: "Century up!" });
  });

  it("keeps a design's own Photo position and the card's edit stamps", () => {
    const template = design();
    layers(template)[2]!.photoPosition = { story: { focalX: 0.4, focalY: 0.4, zoom: 1 } };
    const card = design();
    layers(card)[2]!.photoPosition = { story: { focalX: 0.9, focalY: 0.9, zoom: 3 } };
    layers(card)[2]!.editedAt = { story: 5 };
    const pic = layers(layoutForTemplate(card, template, { kind: "milestone" }))[2]!;
    expect(pic.photoPosition).toEqual({ story: { focalX: 0.4, focalY: 0.4, zoom: 1 } });
    expect(pic.editedAt).toEqual({ story: 5 });
  });
});
