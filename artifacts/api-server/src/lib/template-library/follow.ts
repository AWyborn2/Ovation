/**
 * Unedited copies follow the library (28 Oct 2026). A club's copy that nobody
 * has changed is still Ovation's design, so when the library template it came
 * from gets a newer version that has passed its fit check, the copy takes it
 * by itself, as "Take update" would. So do the club's queued cards drawn from
 * that copy (and, for the kind's default, its automatic cards from before
 * cards recorded their template), unless their design was edited by hand.
 *
 * A copy with the club's own changes (`edited_at`) keeps every one of them:
 * since Dec 2026 it only gains the library's new layers, and only when that is
 * all the library changed (`mergeIntoEditedCopies`, `additiveMerge`);
 * anything else waits on "Update available". A kind default with no recorded
 * origin whose document is exactly a library version gets that origin first
 * (`adoptLibraryOrigins`). Only Ovation's own templates
 * (`origin = 'bundle'`) are followed: a template another club published still
 * offers "Update available", so its author's changes never reach a club's
 * cards unasked.
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import {
  db,
  cardTemplatesTable,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
} from "@workspace/db";
import { applyTemplateToDrafts, KIND_SOURCE } from "../kind-templates";
import { logger } from "../logger";
import { initialFit, requestFit } from "./fit";
import { additiveMerge, sameValue } from "./merge";

export type FollowSummary = {
  /** Unedited copies moved to the library's current version. */
  copies: number;
  /** Queued cards redrawn from a copy that moved. */
  drafts: number;
  /** Copies with the club's own changes that took the library's new layers (additive merge). */
  merged: number;
  /** Origin-less defaults recognised as an unchanged library version (see `adoptLibraryOrigins`). */
  adopted: number;
};

/**
 * A kind default with no recorded origin (a pilot template carried over by
 * migration 0061, or a lazy default made while the library hadn't synced)
 * whose document is exactly one library version of its kind gets that origin,
 * so it follows the library from then on. Only an exact match (by value) to a
 * single library template counts: a document the club changed, or one that
 * could have come from two templates, is left as it is. Only kind defaults
 * that nobody edited (`edited_at` null) are looked at; the legacy pack rows,
 * other copies and the club's own designs never are. Returns how many were
 * recognised.
 */
export async function adoptLibraryOrigins(kinds?: readonly string[]): Promise<number> {
  if (kinds && kinds.length === 0) return 0;
  const orphans = await db
    .select({
      id: cardTemplatesTable.id,
      tenantId: cardTemplatesTable.tenantId,
      kind: cardTemplatesTable.baseKind,
      version: cardTemplatesTable.version,
      document: cardTemplatesTable.adjustments,
    })
    .from(cardTemplatesTable)
    .where(
      and(
        eq(cardTemplatesTable.source, KIND_SOURCE),
        eq(cardTemplatesTable.isKindDefault, true),
        isNull(cardTemplatesTable.originTemplateId),
        isNull(cardTemplatesTable.editedAt),
        isNotNull(cardTemplatesTable.baseKind),
        kinds ? inArray(cardTemplatesTable.baseKind, [...kinds]) : undefined,
      ),
    );
  if (orphans.length === 0) return 0;
  const byKind = new Map<
    string,
    Array<{ templateId: number; version: number; document: unknown }>
  >();
  for (const kind of new Set(orphans.map((o) => o.kind!))) {
    byKind.set(
      kind,
      await db
        .select({
          templateId: libraryTemplateVersionsTable.templateId,
          version: libraryTemplateVersionsTable.version,
          document: libraryTemplateVersionsTable.document,
        })
        .from(libraryTemplateVersionsTable)
        .innerJoin(
          libraryTemplatesTable,
          eq(libraryTemplatesTable.id, libraryTemplateVersionsTable.templateId),
        )
        .where(
          and(eq(libraryTemplatesTable.kind, kind), eq(libraryTemplatesTable.origin, "bundle")),
        )
        .orderBy(desc(libraryTemplateVersionsTable.version)),
    );
  }
  let adopted = 0;
  for (const o of orphans) {
    const matches = (byKind.get(o.kind!) ?? []).filter((v) => sameValue(v.document, o.document));
    const templates = new Set(matches.map((m) => m.templateId));
    if (templates.size !== 1) continue;
    const match = matches[0]!; // highest version first
    const [saved] = await db
      .update(cardTemplatesTable)
      .set({ originTemplateId: match.templateId, originVersion: match.version })
      .where(
        and(
          eq(cardTemplatesTable.id, o.id),
          eq(cardTemplatesTable.version, o.version),
          isNull(cardTemplatesTable.originTemplateId),
          isNull(cardTemplatesTable.editedAt),
        ),
      )
      .returning({ id: cardTemplatesTable.id });
    if (!saved) continue;
    adopted += 1;
    logger.info(
      { copyId: o.id, tenantId: o.tenantId, templateId: match.templateId, version: match.version },
      "kind default recognised as a library version",
    );
  }
  return adopted;
}

/**
 * Brings the unedited copies of the given library templates (all of them when
 * omitted) up to each template's current version, when that version passed
 * its fit check. Safe to run again: a copy already on the current version is
 * not selected.
 */
export async function followLibraryUpdates(
  templateIds?: readonly number[],
): Promise<FollowSummary> {
  const summary: FollowSummary = { copies: 0, drafts: 0, merged: 0, adopted: 0 };
  if (templateIds && templateIds.length === 0) return summary;
  const origins = await db
    .select({
      templateId: libraryTemplatesTable.id,
      kind: libraryTemplatesTable.kind,
      currentVersion: libraryTemplatesTable.currentVersion,
      document: libraryTemplateVersionsTable.document,
      fitStatus: libraryTemplateVersionsTable.fitStatus,
      fitReport: libraryTemplateVersionsTable.fitReport,
    })
    .from(libraryTemplatesTable)
    .innerJoin(
      libraryTemplateVersionsTable,
      and(
        eq(libraryTemplateVersionsTable.templateId, libraryTemplatesTable.id),
        eq(libraryTemplateVersionsTable.version, libraryTemplatesTable.currentVersion),
      ),
    )
    .where(
      and(
        eq(libraryTemplatesTable.origin, "bundle"),
        eq(libraryTemplateVersionsTable.fitStatus, "pass"),
        templateIds ? inArray(libraryTemplatesTable.id, [...templateIds]) : undefined,
      ),
    );
  summary.adopted = await adoptLibraryOrigins(
    templateIds ? [...new Set(origins.map((o) => o.kind))] : undefined,
  );
  for (const origin of origins) {
    await mergeIntoEditedCopies(origin, summary);
    const behind = await db
      .select()
      .from(cardTemplatesTable)
      .where(
        and(
          eq(cardTemplatesTable.source, KIND_SOURCE),
          eq(cardTemplatesTable.originTemplateId, origin.templateId),
          isNull(cardTemplatesTable.editedAt),
          or(
            isNull(cardTemplatesTable.originVersion),
            lt(cardTemplatesTable.originVersion, origin.currentVersion),
          ),
        ),
      );
    for (const copy of behind) {
      const drafts = await db.transaction(async (tx) => {
        // Same guard as an admin's save: a copy saved or edited since the
        // read keeps what it has.
        const [saved] = await tx
          .update(cardTemplatesTable)
          .set({
            adjustments: structuredClone(origin.document),
            originVersion: origin.currentVersion,
            version: copy.version + 1,
            fitStatus: origin.fitStatus,
            fitReport: origin.fitReport,
            updatedAt: new Date(),
            updatedByAdminId: null,
          })
          .where(
            and(
              eq(cardTemplatesTable.id, copy.id),
              eq(cardTemplatesTable.tenantId, copy.tenantId),
              eq(cardTemplatesTable.version, copy.version),
              isNull(cardTemplatesTable.editedAt),
            ),
          )
          .returning();
        if (!saved) return null;
        const { changed } = await applyTemplateToDrafts(tx, saved, undefined, {
          onlyFromThisCopy: true,
          withUnlinked: saved.isKindDefault,
        });
        return changed;
      });
      if (drafts === null) continue;
      summary.copies += 1;
      summary.drafts += drafts;
    }
  }
  return summary;
}

type Origin = {
  templateId: number;
  currentVersion: number;
  document: unknown;
};

/**
 * Copies with the club's own changes, behind `origin`'s current version: the
 * library's new layers are added when its change since the copy's version is
 * purely additive (`additiveMerge`); the club's layers are never altered,
 * moved or removed, and a layer the club deleted never comes back. The copy
 * stays the club's own (`edited_at` kept), records the version it now
 * includes (`origin_version`), goes up a version, and its queued cards drawn
 * from it (not edited by hand) are redrawn, each with a revision. A library
 * change that also restructures existing layers merges nothing here: the copy
 * offers "Update available" ("Take update" merges, `takeUpdate`).
 */
async function mergeIntoEditedCopies(origin: Origin, summary: FollowSummary): Promise<void> {
  const edited = await db
    .select()
    .from(cardTemplatesTable)
    .where(
      and(
        eq(cardTemplatesTable.source, KIND_SOURCE),
        eq(cardTemplatesTable.originTemplateId, origin.templateId),
        isNotNull(cardTemplatesTable.editedAt),
        isNotNull(cardTemplatesTable.originVersion),
        lt(cardTemplatesTable.originVersion, origin.currentVersion),
      ),
    );
  const bases = new Map<number, unknown>();
  for (const copy of edited) {
    const baseVersion = copy.originVersion!;
    if (!bases.has(baseVersion)) {
      const [base] = await db
        .select({ document: libraryTemplateVersionsTable.document })
        .from(libraryTemplateVersionsTable)
        .where(
          and(
            eq(libraryTemplateVersionsTable.templateId, origin.templateId),
            eq(libraryTemplateVersionsTable.version, baseVersion),
          ),
        );
      bases.set(baseVersion, base?.document ?? null);
    }
    const base = bases.get(baseVersion);
    if (base === null || base === undefined) continue;
    const merge = additiveMerge(copy.adjustments, base, origin.document);
    if (!merge) continue;
    const changed = merge.added.length > 0;
    const fit = changed ? initialFit() : null;
    const result = await db.transaction(async (tx) => {
      const [saved] = await tx
        .update(cardTemplatesTable)
        .set({
          originVersion: origin.currentVersion,
          ...(changed
            ? {
                adjustments: merge.document,
                version: copy.version + 1,
                ...fit,
                updatedAt: new Date(),
                updatedByAdminId: null,
              }
            : {}),
        })
        .where(
          and(
            eq(cardTemplatesTable.id, copy.id),
            eq(cardTemplatesTable.tenantId, copy.tenantId),
            eq(cardTemplatesTable.version, copy.version),
          ),
        )
        .returning();
      if (!saved || !changed) return saved ? { saved, drafts: 0 } : null;
      const { changed: drafts } = await applyTemplateToDrafts(tx, saved, undefined, {
        onlyFromThisCopy: true,
        withUnlinked: saved.isKindDefault,
      });
      return { saved, drafts };
    });
    if (!result || !changed) continue;
    requestFit(
      {
        kind: "copy",
        tenantId: result.saved.tenantId,
        copyId: result.saved.id,
        version: result.saved.version,
      },
      merge.document,
      result.saved.baseKind ?? "",
    );
    summary.merged += 1;
    summary.drafts += result.drafts;
    logger.info(
      {
        copyId: copy.id,
        tenantId: copy.tenantId,
        templateId: origin.templateId,
        fromVersion: baseVersion,
        toVersion: origin.currentVersion,
        copyVersion: result.saved.version,
        added: merge.added,
        drafts: result.drafts,
      },
      "edited club copy took the library's new layers",
    );
  }
}

/** As `followLibraryUpdates`, logging the outcome; never throws (a fit result or boot must not fail on it). */
export async function followLibraryUpdatesQuietly(templateIds?: readonly number[]): Promise<void> {
  try {
    const summary = await followLibraryUpdates(templateIds);
    if (summary.copies > 0 || summary.merged > 0 || summary.adopted > 0)
      logger.info({ ...summary, templateIds }, "club copies took a library update");
  } catch (err) {
    logger.error({ err, templateIds }, "club copies could not take a library update");
  }
}
