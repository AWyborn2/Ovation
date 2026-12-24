/**
 * Which library template an origin-less club template came from (Dec 2026).
 *
 * Kind defaults made before the library recorded origins (the pilot's
 * templates, carried over by migration 0061, and lazy defaults made while the
 * library hadn't synced) have no `origin_template_id`, so library updates
 * never reached them. Many are stored as version 1 documents (a flat
 * `layers` list) while the library holds version 2, so both are read the
 * renderer's way first (`comparableDocument`).
 *
 * - `exactLibraryMatch`: the one library version the document is, design for
 *   design. Such a template is still Ovation's design and can follow.
 * - `suggestedLibraryOrigin`: for one that matches no version (a club's
 *   changes, or a version the library never held), the library template it
 *   is closest to (most layers identical, then most layer ids shared, then
 *   fewest library layers it lacks) and, within that template, the version
 *   it was most likely made from (`likelyBaseVersion`). Offered only when
 *   most of its layers (`SUGGEST_MIN_SHARE`) are that template's, so a club's
 *   own design (blank, Figma, AI) is never mistaken for a library one, and
 *   only while that template has a newer version. Computed when asked, never
 *   stored; nothing is applied until an admin takes the update.
 *
 * The base rule (`likelyBaseVersion`, Dec 2026). A copy made from version N
 * holds N's layers wherever the club left them alone. A layer the library
 * changed at some later version matches only versions before that change, and
 * a layer it added or changed at N or earlier matches only N and later; the
 * club's own edits match nothing. So the versions with the most identical
 * layers form a run around N, and within that run the versions differ only in
 * layers the copy doesn't hold as the library made them (layers the copy
 * lacks, or ones it changed). The base is the version with the most identical
 * layers; among those, the oldest. Choosing the oldest of the run treats a
 * library layer the copy lacks as one added since (the merge brings it in)
 * rather than one the club deleted, and never takes the newest version as the
 * base merely because nothing tells them apart: a base equal to the target
 * would make every difference read as the club's. A copy that records its
 * origin version needs no guess: that version is its base.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
  templateLooksTable,
} from "@workspace/db";
import { asVersion2, comparableDocument, sameLayer, sameValue } from "./merge";

/** One version of one of Ovation's library templates, with what an origin needs. */
export type LibraryVersionRow = {
  templateId: number;
  version: number;
  currentVersion: number;
  lookName: string | null;
  document: unknown;
};

/** The share of a template's layer ids that must be the library template's for a suggestion. */
export const SUGGEST_MIN_SHARE = 0.8;
/** Fewer layers than this is too little to tell a design by. */
export const SUGGEST_MIN_LAYERS = 3;

/** Every version of Ovation's library templates of these kinds, newest first, keyed by kind. */
export async function libraryVersionsByKind(
  kinds: readonly string[],
): Promise<Map<string, LibraryVersionRow[]>> {
  const out = new Map<string, LibraryVersionRow[]>();
  if (kinds.length === 0) return out;
  const rows = await db
    .select({
      kind: libraryTemplatesTable.kind,
      templateId: libraryTemplateVersionsTable.templateId,
      version: libraryTemplateVersionsTable.version,
      currentVersion: libraryTemplatesTable.currentVersion,
      lookName: templateLooksTable.name,
      document: libraryTemplateVersionsTable.document,
    })
    .from(libraryTemplateVersionsTable)
    .innerJoin(
      libraryTemplatesTable,
      eq(libraryTemplatesTable.id, libraryTemplateVersionsTable.templateId),
    )
    .leftJoin(templateLooksTable, eq(templateLooksTable.id, libraryTemplatesTable.lookId))
    .where(
      and(
        inArray(libraryTemplatesTable.kind, [...new Set(kinds)]),
        eq(libraryTemplatesTable.origin, "bundle"),
      ),
    )
    .orderBy(desc(libraryTemplateVersionsTable.version));
  for (const { kind, ...row } of rows) {
    const list = out.get(kind) ?? [];
    list.push(row);
    out.set(kind, list);
  }
  return out;
}

/** The library version a document is exactly (one template only; its highest such version), or null. */
export function exactLibraryMatch(
  document: unknown,
  kind: string,
  versions: readonly LibraryVersionRow[],
): LibraryVersionRow | null {
  const mine = comparableDocument(document, kind);
  const matches = versions.filter((v) => sameValue(comparableDocument(v.document, kind), mine));
  if (new Set(matches.map((m) => m.templateId)).size !== 1) return null;
  return [...matches].sort((a, b) => b.version - a.version)[0]!;
}

type Layer = Record<string, unknown> & { id: string };

/** A document's top-level layers by id, across its pages, read as version 2. */
function layersById(document: unknown, kind: string): Map<string, Layer> {
  const read = asVersion2(document, kind) as { pages: Record<string, { layers?: unknown }> };
  const out = new Map<string, Layer>();
  for (const page of Object.values(read.pages)) {
    if (!Array.isArray(page?.layers)) continue;
    for (const l of page.layers as unknown[]) {
      if (l && typeof l === "object" && typeof (l as Layer).id === "string")
        out.set((l as Layer).id, l as Layer);
    }
  }
  return out;
}

/** Lexicographic comparison of two scores (positive when `a` is better). */
function compareScores(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

/** How a document compares with one library version, layer by layer (top-level layers, by id). */
function layerScore(mine: Map<string, Layer>, document: unknown, kind: string) {
  const theirs = layersById(document, kind);
  let shared = 0;
  let identical = 0;
  for (const [id, layer] of mine) {
    const other = theirs.get(id);
    if (!other) continue;
    shared += 1;
    if (sameLayer(layer, other)) identical += 1;
  }
  return { shared, identical, lacking: theirs.size - shared };
}

/**
 * The version of one library template a document was most likely made from
 * (see the module comment): the most identical layers, then the oldest.
 * `versions` are that template's; null when there are none.
 */
export function likelyBaseVersion<V extends { version: number; document: unknown }>(
  document: unknown,
  kind: string,
  versions: readonly V[],
): V | null {
  const mine = layersById(document, kind);
  let best: { row: V; identical: number } | null = null;
  for (const row of versions) {
    const { identical } = layerScore(mine, row.document, kind);
    if (
      !best ||
      identical > best.identical ||
      (identical === best.identical && row.version < best.row.version)
    )
      best = { row, identical };
  }
  return best?.row ?? null;
}

/** The suggested origin of a document that matches no library version, or null (see the module comment). */
export function suggestedLibraryOrigin(
  document: unknown,
  kind: string,
  versions: readonly LibraryVersionRow[],
): LibraryVersionRow | null {
  const mine = layersById(document, kind);
  if (mine.size < SUGGEST_MIN_LAYERS) return null;
  // The closest template: its best-scoring version that holds enough of the layers.
  let best: { templateId: number; score: [number, number, number] } | null = null;
  for (const row of versions) {
    const { shared, identical, lacking } = layerScore(mine, row.document, kind);
    if (shared < mine.size * SUGGEST_MIN_SHARE) continue;
    const score: [number, number, number] = [identical, shared, -lacking];
    const better =
      !best ||
      compareScores(score, best.score) > 0 ||
      (compareScores(score, best.score) === 0 && row.templateId < best.templateId);
    if (better) best = { templateId: row.templateId, score };
  }
  if (!best) return null;
  // Within it, the version it was most likely made from.
  const own = versions.filter(
    (v) =>
      v.templateId === best!.templateId &&
      layerScore(mine, v.document, kind).shared >= mine.size * SUGGEST_MIN_SHARE,
  );
  const base = likelyBaseVersion(document, kind, own);
  if (!base || base.version >= base.currentVersion) return null;
  return base;
}

/** Every version of the given library templates (any origin), keyed by template id. */
export async function libraryTemplateVersions(
  templateIds: readonly number[],
): Promise<Map<number, Array<{ version: number; document: unknown }>>> {
  const out = new Map<number, Array<{ version: number; document: unknown }>>();
  if (templateIds.length === 0) return out;
  const rows = await db
    .select({
      templateId: libraryTemplateVersionsTable.templateId,
      version: libraryTemplateVersionsTable.version,
      document: libraryTemplateVersionsTable.document,
    })
    .from(libraryTemplateVersionsTable)
    .where(inArray(libraryTemplateVersionsTable.templateId, [...new Set(templateIds)]));
  for (const { templateId, ...row } of rows) {
    const list = out.get(templateId) ?? [];
    list.push(row);
    out.set(templateId, list);
  }
  return out;
}
