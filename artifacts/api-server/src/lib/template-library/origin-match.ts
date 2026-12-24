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
 *   changes, or a version the library never held), the version it is closest
 *   to: most layers identical, then most layer ids shared, then fewest
 *   library layers it lacks, then the highest version. Offered only when most
 *   of its layers (`SUGGEST_MIN_SHARE`) are that template's, so a club's own
 *   design (blank, Figma, AI) is never mistaken for a library one, and only
 *   while that template has a newer version. Computed when asked, never
 *   stored; nothing is applied until an admin takes the update.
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

/** The suggested origin of a document that matches no library version, or null (see the module comment). */
export function suggestedLibraryOrigin(
  document: unknown,
  kind: string,
  versions: readonly LibraryVersionRow[],
): LibraryVersionRow | null {
  const mine = layersById(document, kind);
  if (mine.size < SUGGEST_MIN_LAYERS) return null;
  let best: { row: LibraryVersionRow; score: [number, number, number, number] } | null = null;
  for (const row of versions) {
    const theirs = layersById(row.document, kind);
    let shared = 0;
    let identical = 0;
    for (const [id, layer] of mine) {
      const other = theirs.get(id);
      if (!other) continue;
      shared += 1;
      if (sameLayer(layer, other)) identical += 1;
    }
    if (shared < mine.size * SUGGEST_MIN_SHARE) continue;
    const score: [number, number, number, number] = [
      identical,
      shared,
      -(theirs.size - shared),
      row.version,
    ];
    if (!best || compareScores(score, best.score) > 0) best = { row, score };
  }
  if (!best || best.row.version >= best.row.currentVersion) return null;
  return best.row;
}
