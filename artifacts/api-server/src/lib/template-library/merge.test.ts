/**
 * Library layers reaching club copies (Dec 2026): the additive merge only adds
 * new library layers and never touches the club's, and the "Take update"
 * merge keeps every layer the club changed. Pure, no database.
 */
import { describe, expect, it } from "vitest";
import { additiveMerge, libraryDelta, sameValue, threeWayMerge } from "./merge";

type L = { id: string; kind: string; [k: string]: unknown };
const layer = (id: string, extra: Record<string, unknown> = {}): L => ({
  id,
  kind: "text",
  content: `{{${id}}}`,
  geometry: { portrait: { x: 0, y: 0, w: 10, h: 10 } },
  ...extra,
});
const doc = (layers: L[], extra: Record<string, unknown> = {}) => ({
  formatVersion: 2,
  pages: { card: { layers } },
  palettes: { classic: { bg: "#000" } },
  ...extra,
});
const ids = (d: unknown) =>
  (d as { pages: { card: { layers: L[] } } }).pages.card.layers.map((l) => l.id);
const byId = (d: unknown, id: string) =>
  (d as { pages: { card: { layers: L[] } } }).pages.card.layers.find((l) => l.id === id);

const BASE = doc([layer("bg"), layer("name"), layer("headline"), layer("sponsor")]);
// The library added a career line after the headline and a sponsor logo at the end.
const ADDED = doc([
  layer("bg"),
  layer("name"),
  layer("headline"),
  layer("career"),
  layer("sponsor"),
  layer("sponsor-logo"),
]);

describe("sameValue", () => {
  it("ignores key order but not values", () => {
    expect(sameValue({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
  });
});

describe("additiveMerge", () => {
  it("adds the library's new layers where the library put them, and nothing else", () => {
    const copy = doc([
      layer("bg"),
      layer("name", { content: "Our club" }), // the club's edit
      layer("headline"),
      layer("sponsor"),
      layer("ours"), // the club's own layer
    ]);
    const merged = additiveMerge(copy, BASE, ADDED)!;
    expect(merged.added).toEqual(["career", "sponsor-logo"]);
    expect(ids(merged.document)).toEqual([
      "bg",
      "name",
      "headline",
      "career",
      "sponsor",
      "sponsor-logo",
      "ours",
    ]);
    expect(byId(merged.document, "name")!.content).toBe("Our club");
    // The input is never changed.
    expect(ids(copy)).toEqual(["bg", "name", "headline", "sponsor", "ours"]);
  });

  it("never brings back a layer the club deleted", () => {
    const copy = doc([layer("bg"), layer("headline"), layer("sponsor")]); // "name" deleted
    const merged = additiveMerge(copy, BASE, ADDED)!;
    expect(ids(merged.document)).not.toContain("name");
    expect(merged.added).toEqual(["career", "sponsor-logo"]);
  });

  it("adds nothing the copy already has", () => {
    const merged = additiveMerge(ADDED, BASE, ADDED)!;
    expect(merged.added).toEqual([]);
    expect(merged.document).toEqual(ADDED);
  });

  it("merges nothing when the library also changed or removed an existing layer", () => {
    const restructured = doc([
      layer("bg"),
      layer("name"),
      layer("headline"),
      layer("career"),
      layer("sponsor", { geometry: { square: { x: 0, y: 0, w: 10, h: 10 } } }),
      layer("sponsor-logo"),
    ]);
    expect(libraryDelta(BASE, restructured)!.restructured).toBe(true);
    expect(additiveMerge(BASE, BASE, restructured)).toBeNull();
    const removed = doc([layer("bg"), layer("headline"), layer("sponsor"), layer("career")]);
    expect(additiveMerge(BASE, BASE, removed)).toBeNull();
    const repainted = { ...ADDED, palettes: { classic: { bg: "#fff" } } };
    expect(additiveMerge(BASE, BASE, repainted)).toBeNull();
  });

  it("leaves version 1 documents alone", () => {
    expect(additiveMerge({ layers: [] }, BASE, ADDED)).toBeNull();
  });
});

describe("threeWayMerge", () => {
  const TARGET = doc([
    layer("bg"),
    layer("name"),
    layer("headline", { content: "{{headline}} new" }),
    layer("career"),
    layer("sponsor", { geometry: { square: { x: 0, y: 0, w: 10, h: 10 } } }),
    layer("sponsor-logo"),
  ]);

  it("keeps the club's changes, updates what it left alone, adds new layers, keeps deletions", () => {
    const copy = doc([
      layer("bg"),
      layer("headline", { content: "Ours" }), // changed by both: the club's stays
      layer("sponsor"), // untouched by the club: takes the library's
      layer("ours"),
    ]); // "name" deleted by the club
    const m = threeWayMerge(copy, BASE, TARGET)!;
    expect(byId(m.document, "headline")!.content).toBe("Ours");
    expect(byId(m.document, "sponsor")!.geometry).toEqual({
      square: { x: 0, y: 0, w: 10, h: 10 },
    });
    expect(ids(m.document)).toEqual([
      "bg",
      "headline",
      "career",
      "sponsor",
      "sponsor-logo",
      "ours",
    ]);
    expect(m).toMatchObject({
      added: ["career", "sponsor-logo"],
      updated: ["sponsor"],
      removed: [],
      kept: ["headline"],
    });
  });

  it("removes a layer the library removed only when the club hadn't changed it", () => {
    const target = doc([layer("bg"), layer("headline"), layer("sponsor")]); // "name" removed
    expect(ids(threeWayMerge(BASE, BASE, target)!.document)).toEqual(["bg", "headline", "sponsor"]);
    const changed = doc([layer("bg"), layer("name", { content: "Ours" }), layer("headline")]);
    const m = threeWayMerge(changed, BASE, target)!;
    expect(ids(m.document)).toContain("name");
    expect(m.kept).toEqual(["name"]);
  });

  it("takes new document settings only where the club kept the old ones", () => {
    const target = { ...TARGET, palettes: { classic: { bg: "#fff" } } };
    expect((threeWayMerge(BASE, BASE, target)!.document as typeof BASE).palettes).toEqual({
      classic: { bg: "#fff" },
    });
    const ours = { ...BASE, palettes: { classic: { bg: "#123" } } };
    expect((threeWayMerge(ours, BASE, target)!.document as typeof BASE).palettes).toEqual({
      classic: { bg: "#123" },
    });
  });
});
