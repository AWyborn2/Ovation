/**
 * A club's own templates ("copies", ADR-011 §2–3, T3.6, T3.7).
 *
 * Copies are `card_templates` rows with `source = 'kind'`: many per kind, one
 * of them the kind's default (`is_kind_default`). Every read and write here is
 * filtered by tenant. A copy taken from the library records its origin
 * template and version; the club's first saved change to the document sets
 * `edited_at`, after which the copy is standalone. Using a template, setting
 * a default or adopting a look never counts as an edit.
 */
import { and, asc, eq, inArray, isNotNull, isNull, notLike, sql } from "drizzle-orm";
import {
  db,
  cardTemplatesTable,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
  templateLooksTable,
  tenantsTable,
  type CardTemplateRow,
  type TemplateCoverageColumn,
  type TemplateFitReportColumn,
  type TemplateFitStatus,
} from "@workspace/db";
import {
  isDocumentV2,
  SET_KIND_PREFIX,
  setTypeOfKind,
  templateDisplayName,
  templateDocumentErrors,
} from "@workspace/scorecard/kind-templates";
import {
  applyTemplateToDrafts,
  isTemplateKind,
  KindTemplateError,
  KIND_SOURCE,
  updatedByName,
  validateDocument,
  waitingDraftCounts,
} from "../kind-templates";
import { documentCoverage } from "./coverage";
import { copyNotFound, TemplateLibraryError } from "./errors";
import { initialFit, requestFit } from "./fit";
import {
  asVersion2,
  documentLayerIds,
  sameDesign,
  sameValue,
  threeWayMerge,
  withClubAdditions,
} from "./merge";
import {
  exactLibraryMatch,
  libraryTemplateVersions,
  libraryVersionsByKind,
  suggestedLibraryOrigin,
  type LibraryVersionRow,
} from "./origin-match";
import { loadLibraryVersion, lookRef, lookTemplates, OVATION_AUTHOR } from "./store";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The longest name a club may give a template. */
export const MAX_TEMPLATE_NAME = 80;

export type ClubTemplateOrigin = {
  templateId: number;
  version: number;
  name: string;
  authorName: string;
  look: { id: number; slug: string; name: string } | null;
};

/** The origin's current version, for working out "update available" and "reset". */
type OriginRow = ClubTemplateOrigin & {
  currentVersion: number;
  currentDocument: unknown;
  /** Every layer id the template has used in any version (for edited copies' reset). */
  layerIds?: Set<string>;
};

export type ClubTemplateView = {
  id: number;
  kind: string;
  name: string;
  version: number;
  isDefault: boolean;
  /** The library template it came from, while that template exists. */
  basedOn: ClubTemplateOrigin | null;
  /** Saved changes made it the club's own ("Your design"). */
  edited: boolean;
  /**
   * A newer version of the library template it came from (listed or not)
   * (ADR-011 §3 "Update available", T6.1); null otherwise. An unedited copy
   * takes it as it is; one with the club's own changes merges it ("Take
   * update" keeps the club's changes, `takeUpdate`).
   */
  updateAvailable: {
    version: number;
    /** The library template the update is from. */
    templateId: number;
    /** Its look's name, for "Update available (from <look>)". */
    lookName: string | null;
    /**
     * True when the template recorded no origin and this is the library
     * template it is closest to (`suggestedLibraryOrigin`). Taking it on a
     * template nobody edited takes the library's version as it is, keeping
     * only the club's own added layers; on one the club edited it merges,
     * keeping the club's changes.
     */
    suggested: boolean;
  } | null;
  /**
   * "Reset to library layout" (Dec 2026): a template with the club's own
   * changes, on its origin's current version, whose design isn't that
   * version's. Resetting takes the library's version as it is, keeping only
   * the club's own added layers (`withClubAdditions`). Also how a template
   * whose Take update kept the old design gets the library's layout again.
   */
  resetAvailable: boolean;
  fitStatus: TemplateFitStatus;
  fitReport: TemplateFitReportColumn | null;
  coverage: TemplateCoverageColumn;
  updatedAt: string | null;
  waitingDrafts: number;
  document?: unknown;
  updatedByName?: string | null;
};

const kindRows = (tenantId: number) =>
  and(eq(cardTemplatesTable.tenantId, tenantId), eq(cardTemplatesTable.source, KIND_SOURCE));

/** Origins of the given copies, keyed by library template id. */
async function originsFor(rows: CardTemplateRow[]): Promise<Map<number, OriginRow>> {
  const ids = [
    ...new Set(rows.map((r) => r.originTemplateId).filter((id): id is number => id !== null)),
  ];
  if (ids.length === 0) return new Map();
  const found = await db
    .select({
      id: libraryTemplatesTable.id,
      name: libraryTemplatesTable.name,
      currentVersion: libraryTemplatesTable.currentVersion,
      lookId: templateLooksTable.id,
      lookSlug: templateLooksTable.slug,
      lookName: templateLooksTable.name,
      authorName: tenantsTable.name,
      kind: libraryTemplatesTable.kind,
      currentDocument: libraryTemplateVersionsTable.document,
    })
    .from(libraryTemplatesTable)
    .leftJoin(templateLooksTable, eq(templateLooksTable.id, libraryTemplatesTable.lookId))
    .leftJoin(tenantsTable, eq(tenantsTable.id, libraryTemplatesTable.authorTenantId))
    .leftJoin(
      libraryTemplateVersionsTable,
      and(
        eq(libraryTemplateVersionsTable.templateId, libraryTemplatesTable.id),
        eq(libraryTemplateVersionsTable.version, libraryTemplatesTable.currentVersion),
      ),
    )
    .where(inArray(libraryTemplatesTable.id, ids));
  // The layer ids of every version, for templates an edited copy could be reset to.
  const resettable = new Set(
    rows
      .filter((r) => r.originTemplateId !== null && r.editedAt !== null)
      .map((r) => r.originTemplateId!),
  );
  const history = await libraryTemplateVersions([...resettable]);
  const kindOf = new Map(found.map((t) => [t.id, t.kind]));
  const idsOf = (templateId: number) => {
    const versions = history.get(templateId);
    if (!versions) return undefined;
    const out = new Set<string>();
    for (const v of versions)
      for (const id of documentLayerIds(v.document, kindOf.get(templateId) ?? "")) out.add(id);
    return out;
  };
  return new Map(
    found.map((t) => [
      t.id,
      {
        templateId: t.id,
        version: 0,
        currentVersion: t.currentVersion,
        currentDocument: t.currentDocument ?? null,
        layerIds: idsOf(t.id),
        name: t.name,
        authorName: t.authorName ?? OVATION_AUTHOR,
        look:
          t.lookId !== null && t.lookSlug !== null && t.lookName !== null
            ? lookRef(t.lookId, t.lookSlug, t.lookName)
            : null,
      },
    ]),
  );
}

/**
 * Whether a copy is one an origin can be suggested for: a kind default with
 * no recorded origin (`adoptLibraryOrigins` recognises the unedited exact
 * ones; the rest are offered their closest library template). One the club
 * edited is offered it too, as a merge from the version it was most likely
 * made from, keeping the club's changes (Dec 2026).
 */
const suggestible = (row: CardTemplateRow) =>
  row.originTemplateId === null &&
  row.isKindDefault &&
  row.baseKind !== null &&
  row.source === KIND_SOURCE;

/** The suggested origins of the given copies that can have one, keyed by copy id. */
async function suggestionsFor(rows: CardTemplateRow[]): Promise<Map<number, LibraryVersionRow>> {
  const out = new Map<number, LibraryVersionRow>();
  const want = rows.filter(suggestible);
  if (want.length === 0) return out;
  const byKind = await libraryVersionsByKind(want.map((r) => r.baseKind!));
  for (const row of want) {
    const versions = byKind.get(row.baseKind!) ?? [];
    // An exact match is recognised by the next follow, not offered as an update.
    if (row.editedAt === null && exactLibraryMatch(row.adjustments, row.baseKind!, versions))
      continue;
    const suggestion = suggestedLibraryOrigin(row.adjustments, row.baseKind!, versions);
    if (suggestion) out.set(row.id, suggestion);
  }
  return out;
}

/**
 * Whether resetting an edited copy to its origin's current version would
 * change its design (`withClubAdditions`: the library's version plus the
 * club's own added layers). Unedited copies follow the library instead.
 */
function resetChanges(row: CardTemplateRow, kind: string, origin: OriginRow): boolean {
  if (row.editedAt === null || origin.currentDocument === null || !origin.layerIds) return false;
  const reset = withClubAdditions(origin.currentDocument, row.adjustments, kind, origin.layerIds);
  return reset !== null && !sameDesign(reset.document, row.adjustments, kind);
}

function present(
  row: CardTemplateRow,
  origins: Map<number, OriginRow>,
  waiting: Map<string, number>,
  opts: {
    withDocument?: boolean;
    updatedByName?: string | null;
    suggestion?: LibraryVersionRow;
  } = {},
): ClubTemplateView {
  const kind = row.baseKind ?? "";
  const origin = row.originTemplateId !== null ? origins.get(row.originTemplateId) : undefined;
  const behind =
    !!origin && row.originVersion !== null && origin.currentVersion > row.originVersion;
  const view: ClubTemplateView = {
    id: row.id,
    kind,
    // A name made from the kind's key (before retest 4, or copied from a
    // library name that still had it) reads with its label.
    name: templateDisplayName(row.name, kind, origin?.look?.name),
    version: row.version,
    isDefault: row.isKindDefault,
    basedOn: origin
      ? {
          templateId: origin.templateId,
          version: row.originVersion ?? 0,
          name: templateDisplayName(origin.name, kind, origin.look?.name),
          authorName: origin.authorName,
          look: origin.look,
        }
      : null,
    edited: row.editedAt !== null,
    updateAvailable: behind
      ? {
          version: origin.currentVersion,
          templateId: origin.templateId,
          lookName: origin.look?.name ?? null,
          suggested: false,
        }
      : opts.suggestion
        ? {
            version: opts.suggestion.currentVersion,
            templateId: opts.suggestion.templateId,
            lookName: opts.suggestion.lookName,
            suggested: true,
          }
        : null,
    resetAvailable: !behind && !!origin && resetChanges(row, kind, origin),
    fitStatus: row.fitStatus,
    fitReport: row.fitReport,
    coverage: documentCoverage(row.adjustments, kind),
    updatedAt: (row.updatedAt ?? row.createdAt)?.toISOString() ?? null,
    waitingDrafts: row.isKindDefault ? (waiting.get(kind) ?? 0) : 0,
  };
  if (opts.withDocument) {
    view.document = row.adjustments ?? { layers: [] };
    view.updatedByName = opts.updatedByName ?? null;
  }
  return view;
}

/**
 * A tenant's copies, defaults first within each kind. Set templates
 * (`set:<type>`) list only when asked for by kind or with `includeSets`.
 */
export async function listClubTemplates(
  tenantId: number,
  kind?: string,
  opts: { includeSets?: boolean } = {},
): Promise<ClubTemplateView[]> {
  const rows = await db
    .select()
    .from(cardTemplatesTable)
    .where(
      and(
        kindRows(tenantId),
        kind
          ? eq(cardTemplatesTable.baseKind, kind)
          : opts.includeSets
            ? undefined
            : notLike(cardTemplatesTable.baseKind, `${SET_KIND_PREFIX}%`),
      ),
    )
    .orderBy(
      asc(cardTemplatesTable.baseKind),
      sql`${cardTemplatesTable.isKindDefault} desc`,
      asc(cardTemplatesTable.id),
    );
  const [origins, waiting, suggestions] = await Promise.all([
    originsFor(rows),
    waitingDraftCounts(tenantId),
    suggestionsFor(rows),
  ]);
  return rows.map((r) => present(r, origins, waiting, { suggestion: suggestions.get(r.id) }));
}

/** One of the tenant's copies (any tenant's id answers 404). */
export async function loadCopy(
  tenantId: number,
  id: number,
  tx: typeof db | Tx = db,
): Promise<CardTemplateRow> {
  const [row] = await tx
    .select()
    .from(cardTemplatesTable)
    .where(and(kindRows(tenantId), eq(cardTemplatesTable.id, id)));
  if (!row) throw copyNotFound();
  return row;
}

export async function presentCopy(row: CardTemplateRow): Promise<ClubTemplateView> {
  const [origins, waiting, byName, suggestions] = await Promise.all([
    originsFor([row]),
    waitingDraftCounts(row.tenantId),
    updatedByName(row),
    suggestionsFor([row]),
  ]);
  return present(row, origins, waiting, {
    withDocument: true,
    updatedByName: byName,
    suggestion: suggestions.get(row.id),
  });
}

/**
 * Make `copyId` the default for its kind, inside `tx`. The tenant's rows of
 * the kind are locked first so concurrent switches serialise; the old default
 * is cleared before the new one is set, as the partial unique index requires.
 */
async function makeDefault(tx: Tx, tenantId: number, kind: string, copyId: number): Promise<void> {
  await tx
    .select({ id: cardTemplatesTable.id })
    .from(cardTemplatesTable)
    .where(and(kindRows(tenantId), eq(cardTemplatesTable.baseKind, kind)))
    .for("update");
  await tx
    .update(cardTemplatesTable)
    .set({ isKindDefault: false })
    .where(
      and(
        kindRows(tenantId),
        eq(cardTemplatesTable.baseKind, kind),
        eq(cardTemplatesTable.isKindDefault, true),
      ),
    );
  await tx
    .update(cardTemplatesTable)
    .set({ isKindDefault: true })
    .where(and(kindRows(tenantId), eq(cardTemplatesTable.id, copyId)));
}

/** Insert a copy of a library version for the tenant, inside `tx`. */
async function insertLibraryCopy(
  tx: Tx,
  tenantId: number,
  source: Awaited<ReturnType<typeof loadLibraryVersion>>,
  adminId: number | null,
): Promise<CardTemplateRow> {
  const kind = source.template.kind;
  const [row] = await tx
    .insert(cardTemplatesTable)
    .values({
      tenantId,
      name: source.template.name.slice(0, MAX_TEMPLATE_NAME),
      source: KIND_SOURCE,
      baseKind: kind,
      cardKinds: [kind],
      adjustments: structuredClone(source.document),
      version: 1,
      updatedAt: new Date(),
      updatedByAdminId: adminId,
      isKindDefault: false,
      originTemplateId: source.template.id,
      originVersion: source.version,
      // A copy inherits the version's fit result; it is the same document.
      fitStatus: source.fitStatus,
      fitReport: source.fitReport,
    })
    .returning();
  return row!;
}

/**
 * Use a library template: copy one of its versions (the current one by
 * default) into a new club template. `makeDefault` also makes it the kind's
 * default, in the same transaction ("Use as default").
 */
export async function createCopy(
  tenantId: number,
  body: { libraryTemplateId: number; version?: number; makeDefault?: boolean },
  adminId: number | null,
): Promise<CardTemplateRow> {
  const source = await loadLibraryVersion(body.libraryTemplateId, body.version);
  if (!isTemplateKind(source.template.kind)) {
    throw new TemplateLibraryError(400, { error: "That template's card kind isn't supported." });
  }
  return db.transaction(async (tx) => {
    const row = await insertLibraryCopy(tx, tenantId, source, adminId);
    if (body.makeDefault) {
      if (row.fitStatus === "pending") throw pendingDefault();
      await makeDefault(tx, tenantId, row.baseKind ?? "", row.id);
    }
    return loadCopy(tenantId, row.id, tx);
  });
}

/**
 * A new private club template from a document made outside the library (a
 * Figma import): validated like a club save, no origin, never the default,
 * and sent to the fit check.
 */
export async function createDocumentCopy(
  tenantId: number,
  body: { kind: string; name: string; document: unknown },
  adminId: number | null,
): Promise<CardTemplateRow> {
  if (!isTemplateKind(body.kind)) {
    throw new TemplateLibraryError(400, { error: "That card kind isn't supported." });
  }
  const document = validateCopyDocument(body.document, body.kind);
  const [row] = await db
    .insert(cardTemplatesTable)
    .values({
      tenantId,
      name: body.name.slice(0, MAX_TEMPLATE_NAME),
      source: KIND_SOURCE,
      baseKind: body.kind,
      cardKinds: [body.kind],
      adjustments: document,
      version: 1,
      updatedAt: new Date(),
      updatedByAdminId: adminId,
      isKindDefault: false,
      originTemplateId: null,
      originVersion: null,
      ...initialFit(),
    })
    .returning();
  requestFit(
    { kind: "copy", tenantId, copyId: row!.id, version: row!.version },
    document,
    body.kind,
  );
  return row!;
}

/** Duplicate one of the club's templates. The duplicate keeps the credit and edit state; it is never the default. */
export async function duplicateCopy(
  tenantId: number,
  id: number,
  adminId: number | null,
): Promise<CardTemplateRow> {
  const src = await loadCopy(tenantId, id);
  const [row] = await db
    .insert(cardTemplatesTable)
    .values({
      tenantId,
      name: `${templateDisplayName(src.name, src.baseKind ?? "")} (copy)`.slice(
        0,
        MAX_TEMPLATE_NAME,
      ),
      source: KIND_SOURCE,
      baseKind: src.baseKind,
      cardKinds: src.cardKinds,
      adjustments: structuredClone(src.adjustments),
      version: 1,
      updatedAt: new Date(),
      updatedByAdminId: adminId,
      isKindDefault: false,
      originTemplateId: src.originTemplateId,
      originVersion: src.originVersion,
      editedAt: src.editedAt,
      fitStatus: src.fitStatus,
      fitReport: src.fitReport,
    })
    .returning();
  return row!;
}

const conflict = async (row: CardTemplateRow) =>
  new TemplateLibraryError(409, {
    error: "Someone else changed this template since you opened it.",
    currentVersion: row.version,
    updatedAt: (row.updatedAt ?? row.createdAt)?.toISOString() ?? null,
    updatedByName: await updatedByName(row),
  });

const pendingDefault = () =>
  new TemplateLibraryError(409, {
    error: "This template's layout check is still running. Try again when it has finished.",
  });

/**
 * Check a document a club saves: the v1 rules (KTD15: Portrait, Story and any
 * older size `previous`, the version it replaces, had layers on), or the
 * format's own rules for v2. A new copy has no previous version.
 */
function validateCopyDocument(document: unknown, kind: string, previous?: unknown): unknown {
  if (!isDocumentV2(document) && !setTypeOfKind(kind)) {
    try {
      return validateDocument(document, kind, previous);
    } catch (err) {
      // Answer with the whole body (the empty sizes, the problems), not just its message.
      if (err instanceof KindTemplateError) throw new TemplateLibraryError(err.status, err.body);
      throw err;
    }
  }
  const problems = templateDocumentErrors(document, kind);
  if (problems.length > 0) {
    throw new TemplateLibraryError(400, { error: problems[0], problems: problems.slice(0, 20) });
  }
  if (documentCoverage(document, kind).pages.length === 0) {
    throw new TemplateLibraryError(400, { error: "Add at least one element before saving." });
  }
  return document;
}

/**
 * Save one of the club's templates, unless someone saved since `baseVersion`
 * (409). A changed document is the club's edit: the first one sets
 * `edited_at`, and every one asks for a fit check. A rename alone, or a
 * document sent back unchanged, is neither.
 */
export async function saveCopy(
  tenantId: number,
  id: number,
  body: { baseVersion: number; document?: unknown; name?: string },
  adminId: number | null,
): Promise<CardTemplateRow> {
  const row = await loadCopy(tenantId, id);
  const kind = row.baseKind ?? "";
  const name = body.name?.trim();
  if (body.name !== undefined && (!name || name.length > MAX_TEMPLATE_NAME)) {
    throw new TemplateLibraryError(400, {
      error: `A template name needs 1 to ${MAX_TEMPLATE_NAME} characters.`,
    });
  }
  const document =
    body.document === undefined
      ? undefined
      : validateCopyDocument(body.document, kind, row.adjustments);
  if (row.version !== body.baseVersion) throw await conflict(row);
  // A save that sends the document back unchanged (by value) is not an edit:
  // the copy keeps following the library and keeps its fit result.
  const changed = document !== undefined && !sameValue(document, row.adjustments);
  const fit = changed ? initialFit() : null;
  const [saved] = await db
    .update(cardTemplatesTable)
    .set({
      ...(name ? { name } : {}),
      ...(changed ? { adjustments: document, editedAt: row.editedAt ?? new Date(), ...fit } : {}),
      version: row.version + 1,
      updatedAt: new Date(),
      updatedByAdminId: adminId,
    })
    .where(
      and(
        kindRows(tenantId),
        eq(cardTemplatesTable.id, id),
        eq(cardTemplatesTable.version, row.version),
      ),
    )
    .returning();
  if (!saved) throw await conflict(await loadCopy(tenantId, id));
  if (changed) {
    requestFit(
      { kind: "copy", tenantId, copyId: saved.id, version: saved.version },
      document,
      kind,
    );
  }
  return saved;
}

/** Delete one of the club's templates; never the kind's default. */
export async function deleteCopy(tenantId: number, id: number): Promise<void> {
  const row = await loadCopy(tenantId, id);
  if (row.isKindDefault) {
    throw new TemplateLibraryError(400, {
      error: "This is the default for its card kind. Choose another default before deleting it.",
    });
  }
  // A template other clubs can still pick keeps its link here, so its author
  // can unlist or update it: unlist it first.
  if (row.publishedTemplateId !== null) {
    const [published] = await db
      .select({ listed: libraryTemplatesTable.listed })
      .from(libraryTemplatesTable)
      .where(eq(libraryTemplatesTable.id, row.publishedTemplateId));
    if (published?.listed) {
      throw new TemplateLibraryError(400, {
        error: "This template is published to the library. Unlist it there before deleting it.",
      });
    }
  }
  await db
    .delete(cardTemplatesTable)
    .where(
      and(
        kindRows(tenantId),
        eq(cardTemplatesTable.id, id),
        eq(cardTemplatesTable.isKindDefault, false),
      ),
    );
}

/** Make one of the club's templates its kind's default; refused while its fit check is pending. */
export async function setDefaultCopy(tenantId: number, id: number): Promise<CardTemplateRow> {
  return db.transaction(async (tx) => {
    const row = await loadCopy(tenantId, id, tx);
    if (row.fitStatus === "pending") throw pendingDefault();
    if (!row.isKindDefault) await makeDefault(tx, tenantId, row.baseKind ?? "", row.id);
    return loadCopy(tenantId, id, tx);
  });
}

export type AdoptLookResult = {
  look: { id: number; slug: string; name: string };
  /** The kinds whose default is now the look's template. */
  changed: Array<{ kind: string; copyId: number; created: boolean }>;
  /** Kinds the look covers whose default already was that template. */
  unchanged: Array<{ kind: string; copyId: number }>;
};

/**
 * Adopt a look: for every kind it covers, reuse the club's unedited copy of
 * that template at its current version, or create one, and make it the
 * default — all in one transaction. Kinds the look doesn't cover keep theirs.
 */
export async function adoptLook(
  tenantId: number,
  lookId: number,
  adminId: number | null,
): Promise<AdoptLookResult> {
  const [look] = await db
    .select({
      id: templateLooksTable.id,
      slug: templateLooksTable.slug,
      name: templateLooksTable.name,
    })
    .from(templateLooksTable)
    .where(eq(templateLooksTable.id, lookId));
  const templates = look ? (await lookTemplates(lookId)).filter((t) => isTemplateKind(t.kind)) : [];
  if (!look || templates.length === 0) {
    throw new TemplateLibraryError(404, { error: "That look isn't in the library." });
  }
  return db.transaction(async (tx) => {
    const result: AdoptLookResult = { look, changed: [], unchanged: [] };
    for (const t of templates) {
      const [reuse] = await tx
        .select()
        .from(cardTemplatesTable)
        .where(
          and(
            kindRows(tenantId),
            eq(cardTemplatesTable.baseKind, t.kind),
            eq(cardTemplatesTable.originTemplateId, t.id),
            eq(cardTemplatesTable.originVersion, t.version),
            isNull(cardTemplatesTable.editedAt),
          ),
        )
        .orderBy(sql`${cardTemplatesTable.isKindDefault} desc`, asc(cardTemplatesTable.id))
        .limit(1);
      if (reuse?.isKindDefault) {
        result.unchanged.push({ kind: t.kind, copyId: reuse.id });
        continue;
      }
      const copy =
        reuse ??
        (await insertLibraryCopy(
          tx,
          tenantId,
          {
            template: t,
            version: t.version,
            document: t.document,
            fitStatus: t.fitStatus,
            fitReport: t.fitReport,
          },
          adminId,
        ));
      await makeDefault(tx, tenantId, t.kind, copy.id);
      result.changed.push({ kind: t.kind, copyId: copy.id, created: !reuse });
    }
    return result;
  });
}

/**
 * Apply one of the club's templates, at `version`, to the unposted drafts of
 * its kind ("apply to waiting drafts").
 */
export async function applyCopy(
  tenantId: number,
  id: number,
  version: number,
  expectedDrafts?: number,
): Promise<{ changed: number; skipped: number; edited: number }> {
  return db.transaction(async (tx) => {
    const row = await loadCopy(tenantId, id, tx);
    if (row.version !== version) throw await conflict(row);
    return applyTemplateToDrafts(tx, row, expectedDrafts);
  });
}

/** A library template's current version. */
async function currentLibraryVersion(templateId: number) {
  const [origin] = await db
    .select({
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
    .where(eq(libraryTemplatesTable.id, templateId));
  return origin ?? null;
}

/** One library version's document, or null. */
async function libraryVersionDocument(templateId: number, version: number): Promise<unknown> {
  const [row] = await db
    .select({ document: libraryTemplateVersionsTable.document })
    .from(libraryTemplateVersionsTable)
    .where(
      and(
        eq(libraryTemplateVersionsTable.templateId, templateId),
        eq(libraryTemplateVersionsTable.version, version),
      ),
    );
  return row?.document ?? null;
}

/** A stored document as version 2 for merging (a version 1 one read the renderer's way). */
const mergeable = (doc: unknown, kind: string): unknown =>
  isDocumentV2(doc) ? doc : asVersion2(doc, kind);

const cantMerge = () =>
  new TemplateLibraryError(409, {
    error:
      "This template has your own changes and they can't be matched to the library's version, so the update can't be merged. To use the new design, choose Use as default on it in the Library.",
  });

/** "update": take the library's newer version. "reset": take its current version as it is again. */
export type UpdateMode = "update" | "reset";

/**
 * How an update is saved:
 * - `take`: an unedited copy of a recorded origin takes the library's version as it is.
 * - `replace`: the library's version as it is plus the club's own added layers
 *   (`withClubAdditions`): an unedited copy with a suggested origin, and every reset.
 * - `merge`: the three-way merge, for a copy with the club's own changes.
 */
type UpdateHow = "take" | "replace" | "merge";

/** What taking the update would save, worked out without writing anything. */
type PlannedUpdate = {
  row: CardTemplateRow;
  kind: string;
  mode: UpdateMode;
  how: UpdateHow;
  originTemplateId: number;
  /** The library version the copy came from (or, suggested, was most likely made from). */
  fromVersion: number | null;
  /** The template recorded no origin; this one is the closest (`suggestedLibraryOrigin`). */
  suggested: boolean;
  origin: NonNullable<Awaited<ReturnType<typeof currentLibraryVersion>>>;
  /** The document taking it saves, or null when the club's changes can't be merged. */
  document: unknown;
  /** The club's own layers kept (`replace`). */
  kept: string[];
  fit: { fitStatus: TemplateFitStatus; fitReport: TemplateFitReportColumn | null };
  /** The saved document isn't one the library checked: it gets its own fit check. */
  needsFit: boolean;
  /**
   * `edited_at` after saving: null when the result is exactly the library's
   * version (so the copy follows the library again), a date when it holds the
   * club's own content, undefined to leave it as it is.
   */
  editedAt: Date | null | undefined;
};

/**
 * Work out the update for one of the tenant's copies, server side: the origin
 * it records or, for an origin-less default, the one suggested for it (never
 * one the client names), the library's current version, and the document
 * taking it would save. Writes nothing.
 *
 * - An unedited copy of a recorded origin takes the library's version as it
 *   is (`take`), as it always has.
 * - An unedited copy with a suggested origin takes the library's version as
 *   it is too (`replace`, Dec 2026): nobody changed it, so where it differs
 *   from the library that is the library's own history (an older version, a
 *   pilot design), not the club's choice, and a merge would keep every such
 *   difference as if it were the club's (Halls Head's milestone 2211 kept its
 *   old tier label, tribute line and sponsor text). Only the club's own added
 *   layers stay: layers whose id no version of that library template ever
 *   used.
 * - A copy with the club's own changes merges (`merge`, `threeWayMerge`):
 *   against its recorded origin version or, suggested, the version it was
 *   most likely made from (`likelyBaseVersion`), so the library's changes
 *   since then come through and the club's real edits stay.
 * - "reset" takes the origin's current version as it is again (`replace`),
 *   for a copy with a recorded origin whose design isn't that version's.
 */
async function planUpdate(
  tenantId: number,
  id: number,
  mode: UpdateMode = "update",
): Promise<PlannedUpdate> {
  const row = await loadCopy(tenantId, id);
  const kind = row.baseKind ?? "";
  let originTemplateId = row.originTemplateId;
  let fromVersion = row.originVersion;
  const suggested = mode === "update" && originTemplateId === null;
  if (originTemplateId === null && mode === "reset") {
    throw new TemplateLibraryError(409, {
      error: "This template didn't come from the library.",
    });
  }
  if (suggested) {
    const suggestion = (await suggestionsFor([row])).get(row.id);
    if (!suggestion) {
      throw new TemplateLibraryError(409, {
        error: "This template didn't come from the library.",
      });
    }
    originTemplateId = suggestion.templateId;
    fromVersion = suggestion.version;
  }
  const origin = await currentLibraryVersion(originTemplateId!);
  if (!origin) {
    throw new TemplateLibraryError(409, { error: "There is no newer version to take." });
  }
  if (mode === "update" && origin.currentVersion <= (fromVersion ?? 0)) {
    throw new TemplateLibraryError(409, { error: "There is no newer version to take." });
  }
  const how: UpdateHow =
    mode === "reset" || (suggested && row.editedAt === null)
      ? "replace"
      : row.editedAt !== null
        ? "merge"
        : "take";
  const plan: PlannedUpdate = {
    row,
    kind,
    mode,
    how,
    originTemplateId: originTemplateId!,
    fromVersion,
    suggested,
    origin,
    document: structuredClone(origin.document),
    kept: [],
    fit: { fitStatus: origin.fitStatus, fitReport: origin.fitReport },
    needsFit: false,
    editedAt: undefined,
  };
  if (how === "replace") {
    const history = (await libraryTemplateVersions([plan.originTemplateId])).get(
      plan.originTemplateId,
    );
    const libraryIds = new Set<string>();
    for (const v of history ?? [])
      for (const l of documentLayerIds(v.document, kind)) libraryIds.add(l);
    const reset = withClubAdditions(origin.document, row.adjustments, kind, libraryIds);
    if (reset && reset.kept.length > 0) {
      plan.document = reset.document;
      plan.kept = reset.kept;
      plan.fit = initialFit();
      plan.needsFit = true;
      // The club's own layers are its content: the copy is its own from here.
      plan.editedAt = row.editedAt ?? new Date();
    } else {
      // Exactly the library's version: it follows the library again.
      plan.editedAt = null;
    }
    if (mode === "reset" && sameDesign(plan.document, row.adjustments, kind)) {
      throw new TemplateLibraryError(409, {
        error: "This template already has the library's layout.",
      });
    }
  } else if (how === "merge") {
    const base =
      fromVersion === null
        ? null
        : await libraryVersionDocument(plan.originTemplateId, fromVersion);
    const merged =
      base === null
        ? null
        : threeWayMerge(
            mergeable(row.adjustments, kind),
            mergeable(base, kind),
            mergeable(origin.document, kind),
          );
    plan.document = merged ? merged.document : null;
    plan.fit = initialFit();
    plan.needsFit = true;
  }
  return plan;
}

export type ClubTemplateUpdatePreview = {
  templateId: number;
  version: number;
  fromVersion: number | null;
  /** The library template's name ("Broadcast Classic Milestone"). */
  name: string;
  lookName: string | null;
  suggested: boolean;
  /** "update" or "reset". */
  mode: UpdateMode;
  /** Taking it merges, keeping the club's changes (otherwise it takes the library's version as it is). */
  merges: boolean;
  /** The club's own layers kept alongside the library's version (ids). */
  keptLayers: string[];
  /** What Take update saves, or null when it can't merge. */
  document: unknown;
  /** The library's new version as it is, before the club's changes. */
  libraryDocument: unknown;
  /** Why Take update would be refused, when it would. */
  error: string | null;
};

/**
 * The "See update" and "Reset to library layout" preview (Dec 2026): the
 * same plan Take update saves, for the same copy (the tenant's own, its
 * origin or suggested origin resolved here), without writing anything.
 */
export async function previewUpdate(
  tenantId: number,
  id: number,
  mode: UpdateMode = "update",
): Promise<ClubTemplateUpdatePreview> {
  const plan = await planUpdate(tenantId, id, mode);
  const [t] = await db
    .select({
      name: libraryTemplatesTable.name,
      kind: libraryTemplatesTable.kind,
      lookName: templateLooksTable.name,
    })
    .from(libraryTemplatesTable)
    .leftJoin(templateLooksTable, eq(templateLooksTable.id, libraryTemplatesTable.lookId))
    .where(eq(libraryTemplatesTable.id, plan.originTemplateId));
  return {
    templateId: plan.originTemplateId,
    version: plan.origin.currentVersion,
    fromVersion: plan.fromVersion,
    name: t ? templateDisplayName(t.name, t.kind, t.lookName) : "The library template",
    lookName: t?.lookName ?? null,
    suggested: plan.suggested,
    mode: plan.mode,
    merges: plan.how === "merge",
    keptLayers: plan.kept,
    document: plan.document,
    libraryDocument: plan.origin.document,
    error: plan.document === null ? cantMerge().message : null,
  };
}

/**
 * Take the library's newer version (ADR-011 §3, T6.1), or, with "reset", its
 * current version again (see `planUpdate` for what each copy saves).
 *
 * - An unedited copy takes the document as it is and stays unedited.
 * - An unedited kind default with no recorded origin takes its suggested
 *   origin's current version as it is, plus the club's own added layers, and
 *   records that origin. With no added layers it stays unedited, so it
 *   follows the library from then on; with some it is the club's own.
 * - A copy with the club's own changes merges it (`threeWayMerge` against the
 *   version it came from, or was most likely made from): every layer the club
 *   changed keeps the club's version, layers the club left as the library
 *   made them take the new version, new library layers are added and layers
 *   the club deleted stay deleted. It stays the club's own.
 * - A reset takes the origin's current version as it is, plus the club's own
 *   added layers; with none it is unedited again and follows the library.
 *
 * Either way `origin_version` moves to the current version and the copy's
 * own `version` goes up. A version 1 document is read the renderer's way and
 * saved as version 2. A document the library didn't check gets its own fit check.
 */
export async function takeUpdate(
  tenantId: number,
  id: number,
  baseVersion: number,
  adminId: number | null,
  mode: UpdateMode = "update",
): Promise<CardTemplateRow> {
  const plan = await planUpdate(tenantId, id, mode);
  const { row, kind, suggested, document, fit } = plan;
  if (row.version !== baseVersion) throw await conflict(row);
  if (document === null) throw cantMerge();
  const [saved] = await db
    .update(cardTemplatesTable)
    .set({
      adjustments: document,
      originTemplateId: plan.originTemplateId,
      originVersion: plan.origin.currentVersion,
      version: row.version + 1,
      ...fit,
      ...(plan.editedAt !== undefined ? { editedAt: plan.editedAt } : {}),
      updatedAt: new Date(),
      updatedByAdminId: adminId,
    })
    .where(
      and(
        kindRows(tenantId),
        eq(cardTemplatesTable.id, id),
        eq(cardTemplatesTable.version, row.version),
        suggested
          ? isNull(cardTemplatesTable.originTemplateId)
          : eq(cardTemplatesTable.originTemplateId, row.originTemplateId!),
        row.editedAt !== null
          ? isNotNull(cardTemplatesTable.editedAt)
          : isNull(cardTemplatesTable.editedAt),
      ),
    )
    .returning();
  if (!saved) throw await conflict(await loadCopy(tenantId, id));
  if (plan.needsFit) {
    requestFit(
      { kind: "copy", tenantId, copyId: saved.id, version: saved.version },
      document,
      kind,
    );
  }
  return saved;
}
