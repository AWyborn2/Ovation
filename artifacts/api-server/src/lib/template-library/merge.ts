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
 * Layers are compared by value, ignoring key order, so a save that only
 * re-serialised a layer doesn't count as a change. Only version 2 documents
 * (pages) merge; anything else returns null.
 */
import { isDocumentV2 } from "@workspace/scorecard/kind-templates";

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
      if (!tl || !sameValue(bl, tl)) restructured = true;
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
      const clubChanged = !sameValue(cl, bl);
      const libraryChanged = !tl || !sameValue(bl, tl);
      if (!libraryChanged) out.push(cl);
      else if (clubChanged) {
        out.push(cl);
        result.kept.push(cl.id);
      } else if (tl) {
        out.push(structuredClone(tl));
        result.updated.push(cl.id);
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
