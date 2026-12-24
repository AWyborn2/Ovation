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
import { asVersion2, sameValue, threeWayMerge } from "./merge";
import {
  exactLibraryMatch,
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

/** The origin's current version, for working out "update available". */
type OriginRow = ClubTemplateOrigin & { currentVersion: number };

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
     * template it is closest to (`suggestedLibraryOrigin`): taking it merges,
     * keeping the club's changes.
     */
    suggested: boolean;
  } | null;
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
    })
    .from(libraryTemplatesTable)
    .leftJoin(templateLooksTable, eq(templateLooksTable.id, libraryTemplatesTable.lookId))
    .leftJoin(tenantsTable, eq(tenantsTable.id, libraryTemplatesTable.authorTenantId))
    .where(inArray(libraryTemplatesTable.id, ids));
  return new Map(
    found.map((t) => [
      t.id,
      {
        templateId: t.id,
        version: 0,
        currentVersion: t.currentVersion,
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
 * no recorded origin that nobody edited (`adoptLibraryOrigins` recognises the
 * exact ones; the rest are offered their closest library template).
 */
const suggestible = (row: CardTemplateRow) =>
  row.originTemplateId === null &&
  row.editedAt === null &&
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
    if (exactLibraryMatch(row.adjustments, row.baseKind!, versions)) continue;
    const suggestion = suggestedLibraryOrigin(row.adjustments, row.baseKind!, versions);
    if (suggestion) out.set(row.id, suggestion);
  }
  return out;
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
    updateAvailable:
      origin && row.originVersion !== null && origin.currentVersion > row.originVersion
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

/** What taking the update would save, worked out without writing anything. */
type PlannedUpdate = {
  row: CardTemplateRow;
  kind: string;
  originTemplateId: number;
  /** The library version the copy came from (or, suggested, is closest to). */
  fromVersion: number | null;
  /** The template recorded no origin; this one is the closest (`suggestedLibraryOrigin`). */
  suggested: boolean;
  /** The club's own changes (or a suggested origin) mean the update merges. */
  merging: boolean;
  origin: NonNullable<Awaited<ReturnType<typeof currentLibraryVersion>>>;
  /** The document taking it saves, or null when the club's changes can't be merged. */
  document: unknown;
  fit: { fitStatus: TemplateFitStatus; fitReport: TemplateFitReportColumn | null };
};

/**
 * Work out the update for one of the tenant's copies, server side: the origin
 * it records or, for an origin-less default, the one suggested for it (never
 * one the client names), the library's current version, and the document
 * taking it would save (the three-way merge for a copy with the club's own
 * changes or a suggested origin). Writes nothing.
 */
async function planUpdate(tenantId: number, id: number): Promise<PlannedUpdate> {
  const row = await loadCopy(tenantId, id);
  const kind = row.baseKind ?? "";
  let originTemplateId = row.originTemplateId;
  let fromVersion = row.originVersion;
  const suggested = originTemplateId === null;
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
  if (!origin || origin.currentVersion <= (fromVersion ?? 0)) {
    throw new TemplateLibraryError(409, { error: "There is no newer version to take." });
  }
  let document: unknown = structuredClone(origin.document);
  let fit: PlannedUpdate["fit"] = { fitStatus: origin.fitStatus, fitReport: origin.fitReport };
  const merging = suggested || row.editedAt !== null;
  if (merging) {
    const base =
      fromVersion === null ? null : await libraryVersionDocument(originTemplateId!, fromVersion);
    const merged =
      base === null
        ? null
        : threeWayMerge(
            mergeable(row.adjustments, kind),
            mergeable(base, kind),
            mergeable(origin.document, kind),
          );
    document = merged ? merged.document : null;
    fit = initialFit();
  }
  return {
    row,
    kind,
    originTemplateId: originTemplateId!,
    fromVersion,
    suggested,
    merging,
    origin,
    document,
    fit,
  };
}

export type ClubTemplateUpdatePreview = {
  templateId: number;
  version: number;
  fromVersion: number | null;
  /** The library template's name ("Broadcast Classic Milestone"). */
  name: string;
  lookName: string | null;
  suggested: boolean;
  merges: boolean;
  /** What Take update saves (the merge, keeping the club's changes), or null when it can't merge. */
  document: unknown;
  /** The library's new version as it is, before the club's changes. */
  libraryDocument: unknown;
  /** Why Take update would be refused, when it would. */
  error: string | null;
};

/**
 * The "See update" preview (Dec 2026): the same plan Take update saves, for the
 * same copy (the tenant's own, its origin or suggested origin resolved here),
 * without writing anything.
 */
export async function previewUpdate(
  tenantId: number,
  id: number,
): Promise<ClubTemplateUpdatePreview> {
  const plan = await planUpdate(tenantId, id);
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
    merges: plan.merging,
    document: plan.document,
    libraryDocument: plan.origin.document,
    error: plan.document === null ? cantMerge().message : null,
  };
}

/**
 * Take the library's newer version (ADR-011 §3, T6.1).
 *
 * - An unedited copy takes the document as it is and stays unedited.
 * - A copy with the club's own changes ("Your design") merges it
 *   (`threeWayMerge` against the version it came from): every layer the club
 *   changed keeps the club's version, layers the club left as the library
 *   made them take the new version, new library layers are added and layers
 *   the club deleted stay deleted. It stays the club's own.
 * - A kind default with no recorded origin is merged the same way against the
 *   library version it is closest to (`suggestedLibraryOrigin`), resolved here
 *   and never taken from the client. It then records that template as its
 *   origin and, holding the club's own differences, counts as the club's own
 *   from then on.
 *
 * Either way `origin_version` moves to the current version and the copy's
 * own `version` goes up. A version 1 document is read the renderer's way and
 * saved as version 2. A merged document is new, so it gets its own fit check.
 */
export async function takeUpdate(
  tenantId: number,
  id: number,
  baseVersion: number,
  adminId: number | null,
): Promise<CardTemplateRow> {
  const plan = await planUpdate(tenantId, id);
  const { row, kind, suggested, merging, document, fit } = plan;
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
      // A suggested origin's merge holds the club's own differences.
      ...(suggested ? { editedAt: new Date() } : {}),
      updatedAt: new Date(),
      updatedByAdminId: adminId,
    })
    .where(
      and(
        kindRows(tenantId),
        eq(cardTemplatesTable.id, id),
        eq(cardTemplatesTable.version, row.version),
        suggested
          ? and(isNull(cardTemplatesTable.originTemplateId), isNull(cardTemplatesTable.editedAt))
          : row.editedAt !== null
            ? isNotNull(cardTemplatesTable.editedAt)
            : isNull(cardTemplatesTable.editedAt),
      ),
    )
    .returning();
  if (!saved) throw await conflict(await loadCopy(tenantId, id));
  if (merging) {
    requestFit(
      { kind: "copy", tenantId, copyId: saved.id, version: saved.version },
      document,
      kind,
    );
  }
  return saved;
}
