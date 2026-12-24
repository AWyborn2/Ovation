/**
 * Library layout improvements reaching a club's copy (Dec 2026).
 *
 * A copy records the library version it came from (`origin_version`, the
 * "base"). When the library template moves on to a newer version (the
 * "target"), comparing base and target layer by layer, by layer id, tells
 * what the library changed, and comparing base and copy tells what the club
 * changed. Two merges are built on that:
 *
 * - `additiveMerge`, the automatic one (`followLibraryUpdates`) for a copy
 *   with the club's own changes. It runs only when the library's change is
 *   purely additive: every base layer is still in the target exactly as it
 *   was, the pages and palettes are unchanged, and the target adds new
 *   layers. It then adds the new layers the copy lacks and touches nothing
 *   else: no club layer is altered, moved or removed, and a layer the club
 *   deleted (in the base, not in the copy) is never brought back. When the
 *   library also changed or removed existing layers, the new layers may
 *   depend on those changes (a sponsor logo that replaces a text line only
 *   because the text line moved), so nothing is merged automatically: the
 *   copy shows "Update available" instead.
 *
 * - `threeWayMerge`, the one the admin asks for ("Take update" on a copy with
 *   their own changes). Every layer the club changed keeps the club's version
 *   exactly; a layer the club left as the library made it takes the library's
 *   new version (or goes, when the library removed it); new library layers are
 *   added; layers the club deleted stay deleted; the club's own new layers and
 *   the club's layer order stay. A layer both sides changed keeps the club's
 *   version and is reported as kept.
 *
 * - `withClubAdditions`, for a copy nobody edited whose origin was only
 *   suggested, and for "Reset to library layout": the library's version as it
 *   is, plus the club's own layers, the ones whose id no version of the
 *   library template ever used. Where such a copy differs from the library in
 *   a layer the library has, that is the library's history (an older version,
 *   a pilot design), not a club change, so a three-way merge would wrongly keep
 *   it (Halls Head's milestone 2211, Dec 2026).
 *
 * Layers are compared by value, ignoring key order and the layer fields that
 * never draw anything (`IGNORED_LAYER_KEYS`), so a save that only
 * re-serialised a layer, or a signature recomputed, doesn't count as a change.
 * Only version 2 documents (pages) merge; a stored version 1 document (a flat
 * `layers` list, the pilot's and the old starters') is first read as version 2
 * with the renderer's own reader (`asVersion2`, `normaliseDocument`).
 */
import { isDocumentV2, normaliseDocument } from "@workspace/scorecard/kind-templates";

type Layer = Record<string, unknown> & { id: string };
type Page = Record<string, unknown> & { layers?: unknown };
type Doc = Record<string, unknown> & { pages: Record<string, Page> };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep equality with object keys in any order. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => sameValue(v, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
  }
  return false;
}

/**
 * Layer fields left out when comparing layers, none of which is drawn:
 * - `sig`: the design signature, a hash the bundles carry of the layer's other
 *   fields (`layerSignature`) for the element library; recomputed, never drawn.
 * - `editedAt`: when the editor last changed the layer; a timestamp.
 * - `name`: the label in the editor's layer list (the editor names a text
 *   layer from its wording; the wording itself is `content`, compared).
 * - `locked`: the editor's lock against accidental moves.
 * Everything else is compared, layer order included: order is the stacking
 * order, so two documents with the same layers in another order draw
 * differently.
 */
export const IGNORED_LAYER_KEYS: readonly string[] = ["sig", "editedAt", "name", "locked"];

/** A layer without the fields that aren't drawn (children too). */
export function drawnLayer(layer: unknown): unknown {
  if (!isObject(layer)) return layer;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(layer)) {
    if (IGNORED_LAYER_KEYS.includes(k)) continue;
    out[k] = k === "children" && Array.isArray(v) ? v.map(drawnLayer) : v;
  }
  return out;
}

/** Two layers draw the same (`IGNORED_LAYER_KEYS` aside). */
export const sameLayer = (a: unknown, b: unknown): boolean =>
  sameValue(drawnLayer(a), drawnLayer(b));

/**
 * A stored document as version 2, read the way the renderer reads it
 * (`normaliseDocument`: a version 1 `{ layers }` becomes the kind's primary
 * page, a v1 `animation` becomes `motion.in`), without its read-only marker.
 */
export function asVersion2(doc: unknown, kind: string): Record<string, unknown> {
  const { sourceFormat: _from, ...read } = normaliseDocument(doc, kind);
  return read as unknown as Record<string, unknown>;
}

/**
 * A document as compared for "is this exactly that library version": read as
 * version 2, every layer without its undrawn fields.
 */
export function comparableDocument(doc: unknown, kind: string): unknown {
  const read = asVersion2(doc, kind) as Doc;
  const pages: Record<string, unknown> = {};
  for (const [key, page] of Object.entries(read.pages)) {
    pages[key] = { ...page, layers: layersOf(page).map(drawnLayer) };
  }
  return { ...read, pages };
}

/** Whether two stored documents (either format) are the same design. */
export const sameDesign = (a: unknown, b: unknown, kind: string): boolean =>
  sameValue(comparableDocument(a, kind), comparableDocument(b, kind));

const layersOf = (page: Page | undefined): Layer[] =>
  Array.isArray(page?.layers)
    ? (page.layers as unknown[]).filter(
        (l): l is Layer => isObject(l) && typeof (l as { id?: unknown }).id === "string",
      )
    : [];

/** Every layer id in a document, on any page, nested groups included. */
function allLayerIds(doc: Doc): Set<string> {
  const ids = new Set<string>();
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const l of list) {
      if (!isObject(l)) continue;
      if (typeof l.id === "string") ids.add(l.id);
      walk(l.children);
    }
  };
  for (const page of Object.values(doc.pages)) walk(page?.layers);
  return ids;
}

const asDoc = (d: unknown): Doc | null => (isDocumentV2(d) ? (d as unknown as Doc) : null);

/**
 * Every layer id a stored document (either format) has ever drawn with, on
 * any page, nested groups included. Used across all of a library template's
 * versions to tell its layers from a club's own (`withClubAdditions`).
 */
export function documentLayerIds(doc: unknown, kind: string): Set<string> {
  return allLayerIds(asVersion2(doc, kind) as Doc);
}

/**
 * Insert `layer` into `out` after the nearest layer that precedes it in
 * `order` (the library's order) and is already in `out`; first when none is.
 */
function insertByOrder(out: Layer[], layer: Layer, order: readonly Layer[]): void {
  const at = order.findIndex((l) => l.id === layer.id);
  for (let i = at - 1; i >= 0; i--) {
    const prev = out.findIndex((l) => l.id === order[i]!.id);
    if (prev >= 0) {
      out.splice(prev + 1, 0, layer);
      return;
    }
  }
  out.unshift(layer);
}

/** The document-level keys other than pages (palettes, formatVersion, sponsor settings, ...). */
const docKeys = (...docs: Doc[]) =>
  [...new Set(docs.flatMap((d) => Object.keys(d)))].filter((k) => k !== "pages");

export type LibraryDelta = {
  /** Layers new in the target, per page (ids). */
  added: Record<string, string[]>;
  /** Whether the target changed or removed any base layer, page or document setting. */
  restructured: boolean;
};

/** What the library changed between two of its versions. */
export function libraryDelta(baseIn: unknown, targetIn: unknown): LibraryDelta | null {
  const base = asDoc(baseIn);
  const target = asDoc(targetIn);
  if (!base || !target) return null;
  const added: Record<string, string[]> = {};
  let restructured = false;
  for (const key of docKeys(base, target)) {
    if (!sameValue(base[key], target[key])) restructured = true;
  }
  const pages = new Set([...Object.keys(base.pages), ...Object.keys(target.pages)]);
  for (const page of pages) {
    const b = base.pages[page];
    const t = target.pages[page];
    if (!b || !t) {
      restructured = true;
      continue;
    }
    const { layers: _bl, ...bRest } = b;
    const { layers: _tl, ...tRest } = t;
    if (!sameValue(bRest, tRest)) restructured = true;
    const tById = new Map(layersOf(t).map((l) => [l.id, l]));
    const bIds = new Set(layersOf(b).map((l) => l.id));
    for (const bl of layersOf(b)) {
      const tl = tById.get(bl.id);
      if (!tl || !sameLayer(bl, tl)) restructured = true;
    }
    const fresh = layersOf(t)
      .filter((l) => !bIds.has(l.id))
      .map((l) => l.id);
    if (fresh.length > 0) added[page] = fresh;
  }
  return { added, restructured };
}

export type AdditiveMerge = { document: unknown; added: string[] };

/**
 * The automatic merge: the target's new layers added to the copy, nothing
 * else changed. Null when it doesn't apply: a document that isn't version 2,
 * or a library change that isn't purely additive (see the module comment).
 * `added` is empty when the copy already has every new layer.
 */
export function additiveMerge(
  copyIn: unknown,
  baseIn: unknown,
  targetIn: unknown,
): AdditiveMerge | null {
  const copy = asDoc(copyIn);
  const target = asDoc(targetIn);
  const delta = libraryDelta(baseIn, targetIn);
  if (!copy || !target || !delta || delta.restructured) return null;
  const doc = structuredClone(copy);
  const present = allLayerIds(doc);
  const added: string[] = [];
  for (const [page, ids] of Object.entries(delta.added)) {
    const p = doc.pages[page];
    // A page the club removed stays removed.
    if (!p || !Array.isArray(p.layers)) continue;
    const order = layersOf(target.pages[page]);
    const out = p.layers as Layer[];
    for (const id of ids) {
      if (present.has(id)) continue;
      const layer = order.find((l) => l.id === id);
      if (!layer) continue;
      insertByOrder(out, structuredClone(layer), order);
      present.add(id);
      added.push(id);
    }
  }
  return { document: doc, added };
}

export type ThreeWayMerge = {
  document: unknown;
  /** New library layers added. */
  added: string[];
  /** Layers the club hadn't changed, now the library's new version. */
  updated: string[];
  /** Layers the club hadn't changed that the library removed. */
  removed: string[];
  /** Layers both changed: the club's version is kept. */
  kept: string[];
};

/** "Take update" on a copy with the club's own changes (see the module comment). Null for non-v2 documents. */
export function threeWayMerge(
  copyIn: unknown,
  baseIn: unknown,
  targetIn: unknown,
): ThreeWayMerge | null {
  const copy = asDoc(copyIn);
  const base = asDoc(baseIn);
  const target = asDoc(targetIn);
  if (!copy || !base || !target) return null;
  const doc = structuredClone(copy) as Doc;
  const result: ThreeWayMerge = { document: doc, added: [], updated: [], removed: [], kept: [] };

  // Document settings: the library's new value where the club kept the old one.
  for (const key of docKeys(base, target, copy)) {
    if (sameValue(base[key], target[key])) continue;
    if (sameValue(copy[key], base[key])) {
      if (target[key] === undefined) delete doc[key];
      else doc[key] = structuredClone(target[key]);
    }
  }

  const present = allLayerIds(copy);
  for (const [page, tPage] of Object.entries(target.pages)) {
    const bPage = base.pages[page];
    const cPage = doc.pages[page];
    if (!cPage) {
      // A page new in the library is added; one the club removed stays removed.
      if (!bPage) doc.pages[page] = structuredClone(tPage);
      continue;
    }
    if (!Array.isArray(cPage.layers)) continue;
    const tLayers = layersOf(tPage);
    const bById = new Map(layersOf(bPage).map((l) => [l.id, l]));
    const tById = new Map(tLayers.map((l) => [l.id, l]));
    const out: Layer[] = [];
    for (const item of cPage.layers as unknown[]) {
      if (!isObject(item) || typeof item.id !== "string") {
        out.push(item as Layer);
        continue;
      }
      const cl = item as Layer;
      const bl = bById.get(cl.id);
      // The club's own layer (not from the base): theirs.
      if (!bl) {
        out.push(cl);
        continue;
      }
      const tl = tById.get(cl.id);
      const clubChanged = !sameLayer(cl, bl);
      const libraryChanged = !tl || !sameLayer(bl, tl);
      if (clubChanged) {
        // The club's version, whatever the library did.
        out.push(cl);
        if (libraryChanged) result.kept.push(cl.id);
      } else if (tl) {
        // Untouched by the club: the library's (the same drawing when it
        // didn't change, with its signature and name).
        out.push(structuredClone(tl));
        if (libraryChanged) result.updated.push(cl.id);
      } else result.removed.push(cl.id);
    }
    for (const tl of tLayers) {
      // In the base: already handled (kept, updated, or deleted by the club).
      if (bById.has(tl.id) || present.has(tl.id)) continue;
      insertByOrder(out, structuredClone(tl), tLayers);
      present.add(tl.id);
      result.added.push(tl.id);
    }
    cPage.layers = out;
  }
  return result;
}

export type ClubAdditions = {
  document: unknown;
  /** The club's own layers kept (ids), in the order they were added. */
  kept: string[];
};

/**
 * The library's document as it is, plus the club's own layers from `copyIn`
 * (either format): the top-level layers whose id the library template never
 * used in any version (`libraryIds`, from `documentLayerIds` over all its
 * versions). Each goes on the same page, after the nearest layer before it in
 * the club's order that the result has (first when none has), so it keeps its
 * place in the stacking order. A page the library's document lacks keeps
 * none. Everything else is the library's: a layer with a library id is the
 * library's history, not the club's addition, whatever it looks like.
 */
export function withClubAdditions(
  libraryIn: unknown,
  copyIn: unknown,
  kind: string,
  libraryIds: ReadonlySet<string>,
): ClubAdditions | null {
  const library = asDoc(libraryIn);
  if (!library) return null;
  const copy = asVersion2(copyIn, kind) as Doc;
  const doc = structuredClone(library);
  const kept: string[] = [];
  for (const [page, cPage] of Object.entries(copy.pages)) {
    const order = layersOf(cPage);
    const own = order.filter((l) => !libraryIds.has(l.id));
    const p = doc.pages[page];
    if (own.length === 0 || !p || !Array.isArray(p.layers)) continue;
    const out = p.layers as Layer[];
    const present = allLayerIds(doc);
    for (const layer of own) {
      if (present.has(layer.id)) continue;
      insertByOrder(out, structuredClone(layer), order);
      present.add(layer.id);
      kept.push(layer.id);
    }
  }
  return { document: doc, kept };
}
