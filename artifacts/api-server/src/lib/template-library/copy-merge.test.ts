/**
 * Library layers reach club copies (Dec 2026), on the real Clubhouse milestone
 * design: the games stats row (#720, #724) and the sponsor logo plate (#718).
 *
 * - An unedited copy from before them follows the library and gains them.
 * - A copy with the club's own changes gets them by the additive merge when
 *   that is all the library changed: its edits stay, a layer it deleted stays
 *   deleted, and its queued card is redrawn with a revision (a posted card is
 *   untouched).
 * - When the library also restructured existing layers, nothing merges by
 *   itself: "Update available" shows, and "Take update" merges, keeping the
 *   club's edits.
 * - A kind default with no recorded origin whose document is exactly a library
 *   version is recognised and follows.
 *
 * Real-DB test (needs DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../../app";
import {
  db,
  adminsTable,
  cardTemplatesTable,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
  socialDraftRevisionsTable,
  socialDraftsTable,
  templateLooksTable,
  tenantsTable,
} from "@workspace/db";
import { TEMPLATE_BUNDLES } from "@workspace/template-bundles";
import { encodeSession, SESSION_COOKIE } from "../auth";
import { documentCoverage } from "./coverage";
import { followLibraryUpdates } from "./follow";

const STAMP = Date.now();
const KIND = "milestone";

type Layer = Record<string, unknown> & { id: string };
type Doc = { pages: Record<string, { layers: Layer[] }> } & Record<string, unknown>;
const layerIds = (doc: unknown) =>
  Object.values((doc as Doc).pages).flatMap((p) => p.layers.map((l) => l.id));
const layer = (doc: unknown, id: string) =>
  Object.values((doc as Doc).pages)
    .flatMap((p) => p.layers)
    .find((l) => l.id === id);

/** The library's Clubhouse milestone today: stats row and sponsor logo plate in. */
const CURRENT = TEMPLATE_BUNDLES.find((b) => b.slug === "clubhouse")!.templates.find(
  (t) => t.kind === KIND,
)!.file.document as Doc;
const NEW_LAYERS = [
  "card-stats-row",
  "card-sponsor-label",
  "card-sponsor-plate",
  "card-sponsor-logo",
];
const without = (doc: Doc, drop: readonly string[]): Doc => {
  const d = structuredClone(doc);
  for (const page of Object.values(d.pages))
    page.layers = page.layers.filter((l) => !drop.includes(l.id));
  return d;
};
/** Version 2: the same design before the new layers (a purely additive step to version 3). */
const BEFORE = without(CURRENT, NEW_LAYERS);
/** Version 1: before that, the sponsor text line still drew at Portrait (version 3 restructured it). */
const OLDER = (() => {
  const d = structuredClone(BEFORE);
  const sponsor = layer(d, "sponsor-1")!;
  sponsor.sizes = ["square", "portrait", "story"];
  sponsor.geometry = {
    ...(sponsor.geometry as object),
    portrait: { x: 13.41, y: 93.28, w: 43.63, h: 3.52 },
  };
  return d;
})();

/** The club's edits: the headline moved, the hashtag deleted. */
const clubEdits = (doc: Doc): Doc => {
  const d = without(doc, ["hashtag-1"]);
  const headline = layer(d, "headline-1")!;
  headline.geometry = { ...(headline.geometry as object), portrait: { x: 7, y: 80, w: 48, h: 5 } };
  return d;
};

const tenants: number[] = [];
const admins: number[] = [];
const cookies = new Map<number, string>();
let lookId = 0;
let templateId = 0;

async function tenant(n: number): Promise<number> {
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `merge-${n}-${STAMP}`,
      centralClubId: 3_000_000 + (STAMP % 100_000) * 10 + n,
      name: `Merge Club ${n}`,
      plan: "pro",
    })
    .returning();
  tenants.push(t!.id);
  const [a] = await db
    .insert(adminsTable)
    .values({
      tenantId: t!.id,
      username: `merge${n}_${STAMP}`,
      displayName: `Merge ${n}`,
      passwordHash: "x",
    })
    .returning();
  admins.push(a!.id);
  cookies.set(
    t!.id,
    `${SESSION_COOKIE}=${encodeSession({ adminId: a!.id, issuedAt: Date.now() })}`,
  );
  return t!.id;
}

async function copy(
  tenantId: number,
  adjustments: Doc,
  opts: { edited: boolean; originVersion: number | null; isDefault?: boolean; origin?: boolean },
) {
  const [row] = await db
    .insert(cardTemplatesTable)
    .values({
      tenantId,
      name: "Milestone",
      source: "kind",
      baseKind: KIND,
      cardKinds: [KIND],
      adjustments,
      version: 4,
      isKindDefault: opts.isDefault ?? false,
      originTemplateId: opts.origin === false ? null : templateId,
      originVersion: opts.originVersion,
      editedAt: opts.edited ? new Date() : null,
    })
    .returning();
  return row!;
}

async function draft(
  tenantId: number,
  copyId: number,
  adjustments: Doc,
  extra: Partial<typeof socialDraftsTable.$inferInsert> = {},
) {
  const [row] = await db
    .insert(socialDraftsTable)
    .values({
      tenantId,
      engine: KIND,
      cardInput: { kind: KIND, playerName: "Cameron Hill", threshold: 200 },
      adjustments,
      templateVersion: 4,
      templateRef: { copyId, version: 4 },
      ...extra,
    })
    .returning();
  return row!;
}

const readCopy = async (id: number) =>
  (await db.select().from(cardTemplatesTable).where(eq(cardTemplatesTable.id, id)))[0]!;
const readDraft = async (id: number) =>
  (await db.select().from(socialDraftsTable).where(eq(socialDraftsTable.id, id)))[0]!;
const as = (tenantId: number) => ({
  get: (p: string) =>
    request(app)
      .get(`/api${p}`)
      .set("Cookie", cookies.get(tenantId)!)
      .set("x-tenant-id", String(tenantId)),
  post: (p: string, body: object = {}) =>
    request(app)
      .post(`/api${p}`)
      .set("Cookie", cookies.get(tenantId)!)
      .set("x-tenant-id", String(tenantId))
      .send(body),
});

beforeAll(async () => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-copy-merge";
  const [look] = await db
    .insert(templateLooksTable)
    .values({ slug: `merge-${STAMP}`, name: "Merge look", origin: "bundle" })
    .returning();
  lookId = look!.id;
  const [t] = await db
    .insert(libraryTemplatesTable)
    .values({
      slug: `merge-${STAMP}/${KIND}`,
      lookId,
      kind: KIND,
      name: "Merge milestone",
      origin: "bundle",
      currentVersion: 3,
      listed: true,
    })
    .returning();
  templateId = t!.id;
  await db.insert(libraryTemplateVersionsTable).values(
    [OLDER, BEFORE, CURRENT].map((document, i) => ({
      templateId,
      version: i + 1,
      document,
      coverage: documentCoverage(document, KIND),
      fitStatus: "pass" as const,
    })),
  );
});

afterAll(async () => {
  await db
    .delete(socialDraftRevisionsTable)
    .where(inArray(socialDraftRevisionsTable.tenantId, tenants));
  await db.delete(socialDraftsTable).where(inArray(socialDraftsTable.tenantId, tenants));
  await db.delete(cardTemplatesTable).where(inArray(cardTemplatesTable.tenantId, tenants));
  await db
    .delete(libraryTemplateVersionsTable)
    .where(eq(libraryTemplateVersionsTable.templateId, templateId));
  await db.delete(libraryTemplatesTable).where(eq(libraryTemplatesTable.id, templateId));
  await db.delete(templateLooksTable).where(eq(templateLooksTable.id, lookId));
  await db.delete(adminsTable).where(inArray(adminsTable.id, admins));
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenants));
});

describe("library layers reach club copies", () => {
  it("an unedited copy from before the new layers follows and gains them", async () => {
    const club = await tenant(1);
    const unedited = await copy(club, OLDER, { edited: false, originVersion: 1, isDefault: true });
    const queued = await draft(club, unedited.id, OLDER);
    const summary = await followLibraryUpdates([templateId]);
    expect(summary.copies).toBeGreaterThanOrEqual(1);
    const after = await readCopy(unedited.id);
    expect(after.adjustments).toEqual(CURRENT);
    expect(after).toMatchObject({ originVersion: 3, version: 5, editedAt: null });
    for (const id of NEW_LAYERS)
      expect(layerIds((await readDraft(queued.id)).adjustments)).toContain(id);
  });

  it("an edited copy gets the new layers merged, keeps its edits and its deletions", async () => {
    const club = await tenant(2);
    const mine = clubEdits(BEFORE);
    const edited = await copy(club, mine, { edited: true, originVersion: 2, isDefault: true });
    const queued = await draft(club, edited.id, mine);
    const posted = await draft(club, edited.id, mine, { status: "posted" });
    const handEdited = await draft(club, edited.id, mine, { designEditedAt: new Date() });

    const summary = await followLibraryUpdates([templateId]);
    expect(summary.merged).toBeGreaterThanOrEqual(1);

    const after = await readCopy(edited.id);
    for (const id of NEW_LAYERS) expect(layerIds(after.adjustments)).toContain(id);
    // The club's edit stays; its deleted layer stays deleted; nothing else moved.
    expect(layer(after.adjustments, "headline-1")!.geometry).toEqual(
      layer(mine, "headline-1")!.geometry,
    );
    expect(layerIds(after.adjustments)).not.toContain("hashtag-1");
    expect(without(after.adjustments as Doc, NEW_LAYERS)).toEqual(mine);
    // The stats row sits where the library put it: after the layer before it there.
    const ids = layerIds(after.adjustments);
    const libraryIds = layerIds(CURRENT);
    const before = libraryIds[libraryIds.indexOf("card-stats-row") - 1]!;
    expect(ids.indexOf("card-stats-row")).toBe(ids.indexOf(before) + 1);
    expect(after.editedAt).not.toBeNull();
    expect(after).toMatchObject({ originVersion: 3, version: 5 });

    // Its queued card is redrawn, with a revision; posted and hand-edited cards keep theirs.
    const card = await readDraft(queued.id);
    expect(card.adjustments).toEqual(after.adjustments);
    expect(card.templateRef).toEqual({ copyId: edited.id, version: 5 });
    const revisions = await db
      .select()
      .from(socialDraftRevisionsTable)
      .where(eq(socialDraftRevisionsTable.draftId, queued.id));
    expect(revisions.map((r) => r.reason)).toEqual(["template"]);
    expect((await readDraft(posted.id)).adjustments).toEqual(mine);
    expect((await readDraft(handEdited.id)).adjustments).toEqual(mine);

    // Running again changes nothing.
    await followLibraryUpdates([templateId]);
    expect((await readCopy(edited.id)).version).toBe(5);
  });

  it("a restructured update doesn't merge by itself; Take update merges and keeps the edits", async () => {
    const club = await tenant(3);
    const mine = clubEdits(OLDER);
    const edited = await copy(club, mine, { edited: true, originVersion: 1 });
    await followLibraryUpdates([templateId]);
    expect((await readCopy(edited.id)).adjustments).toEqual(mine);

    const list = await as(club).get("/club-templates");
    const summary = (list.body.templates as Array<Record<string, unknown>>).find(
      (t) => t.id === edited.id,
    );
    expect(summary).toMatchObject({ edited: true, updateAvailable: { version: 3 } });

    const taken = await as(club).post(`/club-templates/${edited.id}/update`, { baseVersion: 4 });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({
      edited: true,
      updateAvailable: null,
      version: 5,
      basedOn: { templateId, version: 3 },
    });
    const doc = taken.body.document as Doc;
    for (const id of NEW_LAYERS) expect(layerIds(doc)).toContain(id);
    // The club's edits stay; the sponsor line it never touched takes the library's version.
    expect(layer(doc, "headline-1")!.geometry).toEqual(layer(mine, "headline-1")!.geometry);
    expect(layerIds(doc)).not.toContain("hashtag-1");
    expect(layer(doc, "sponsor-1")).toEqual(layer(CURRENT, "sponsor-1"));
  });

  it("an origin-less default that is exactly a library version is recognised and follows", async () => {
    const club = await tenant(4);
    const orphan = await copy(club, BEFORE, {
      edited: false,
      originVersion: null,
      isDefault: true,
      origin: false,
    });
    // Another club's origin-less default with its own design is left alone.
    const other = await tenant(5);
    const own = await copy(other, clubEdits(BEFORE), {
      edited: false,
      originVersion: null,
      isDefault: true,
      origin: false,
    });
    const summary = await followLibraryUpdates([templateId]);
    expect(summary.adoption.adopted).toBeGreaterThanOrEqual(1);
    const after = await readCopy(orphan.id);
    expect(after).toMatchObject({ originTemplateId: templateId, originVersion: 3, editedAt: null });
    expect(after.adjustments).toEqual(CURRENT);
    const kept = await readCopy(own.id);
    expect(kept).toMatchObject({ originTemplateId: null, originVersion: null, version: 4 });
    expect(kept.adjustments).toEqual(clubEdits(BEFORE));
  });
});

/**
 * Origin-less defaults stored as version 1 documents (a flat `layers` list),
 * like Halls Head's milestone template 2211: an older Broadcast Classic
 * milestone, without the signatures and names the library's version 2 files
 * carry.
 */
describe("origin-less flat-layer defaults", () => {
  const BC_CURRENT = TEMPLATE_BUNDLES.find((b) => b.slug === "broadcast-classic")!.templates.find(
    (t) => t.kind === KIND,
  )!.file.document as Doc;
  const BC_NEW = [
    "card-stats-row",
    "tier-1-ps",
    "headline-1-ps",
    "card-sponsor-text-ps",
    "card-sponsor-label",
    "card-sponsor-plate",
    "card-sponsor-logo",
  ];
  /** The library's older version 2 file. */
  const BC_OLD = without(BC_CURRENT, BC_NEW);
  /** The same design stored the pilot's way: flat layers, no signatures or layer names. */
  const flat = (doc: Doc) => ({
    layers: doc.pages.card!.layers.map(({ sig: _sig, name: _name, ...l }) => l),
  });
  let bcLook = 0;
  let bcTemplate = 0;

  beforeAll(async () => {
    const [look] = await db
      .insert(templateLooksTable)
      .values({ slug: `merge-bc-${STAMP}`, name: "Flat Classic", origin: "bundle" })
      .returning();
    bcLook = look!.id;
    const [t] = await db
      .insert(libraryTemplatesTable)
      .values({
        slug: `merge-bc-${STAMP}/${KIND}`,
        lookId: bcLook,
        kind: KIND,
        name: "Flat Classic Milestone",
        origin: "bundle",
        currentVersion: 2,
        listed: true,
      })
      .returning();
    bcTemplate = t!.id;
    await db.insert(libraryTemplateVersionsTable).values(
      [BC_OLD, BC_CURRENT].map((document, i) => ({
        templateId: bcTemplate,
        version: i + 1,
        document,
        coverage: documentCoverage(document, KIND),
        fitStatus: "pass" as const,
      })),
    );
  });

  afterAll(async () => {
    await db
      .delete(libraryTemplateVersionsTable)
      .where(eq(libraryTemplateVersionsTable.templateId, bcTemplate));
    await db.delete(libraryTemplatesTable).where(eq(libraryTemplatesTable.id, bcTemplate));
    await db.delete(templateLooksTable).where(eq(templateLooksTable.id, bcLook));
  });

  const orphan = async (tenantId: number, adjustments: unknown, isDefault = true) => {
    const [row] = await db
      .insert(cardTemplatesTable)
      .values({
        tenantId,
        name: "milestone template",
        source: "kind",
        baseKind: KIND,
        cardKinds: [KIND],
        adjustments,
        version: 6,
        isKindDefault: isDefault,
        originTemplateId: null,
        originVersion: null,
      })
      .returning();
    return row!;
  };
  const flatDraft = async (tenantId: number, copyId: number, adjustments: unknown) => {
    const [row] = await db
      .insert(socialDraftsTable)
      .values({
        tenantId,
        engine: KIND,
        cardInput: { kind: KIND, playerName: "Cameron Hill", threshold: 200 },
        adjustments,
        templateVersion: 6,
        templateRef: { copyId, version: 6 },
        subjectPlayerId: 25,
      })
      .returning();
    return row!;
  };

  it("a flat default equal to an old library version is adopted, then follows to current", async () => {
    const club = await tenant(6);
    const doc = flat(BC_OLD);
    const def = await orphan(club, doc);
    const waiting = await flatDraft(club, def.id, doc);
    const summary = await followLibraryUpdates([bcTemplate]);
    expect(summary.adoption.adopted).toBeGreaterThanOrEqual(1);
    const after = await readCopy(def.id);
    expect(after).toMatchObject({
      originTemplateId: bcTemplate,
      originVersion: 2,
      version: 7,
      editedAt: null,
    });
    expect(after.adjustments).toEqual(BC_CURRENT);
    // Its waiting card (not posted, not edited by hand) is redrawn.
    const card = await readDraft(waiting.id);
    expect(card.adjustments).toEqual(BC_CURRENT);
    expect(card.templateRef).toEqual({ copyId: def.id, version: 7 });
  });

  it("a customised flat default isn't adopted; it is offered the update and Take update merges", async () => {
    const club = await tenant(7);
    const doc = flat(BC_OLD);
    const player = doc.layers.find((l) => l.id === "player-1")!;
    player.style = { ...(player.style as object), color: "#123456" };
    const def = await orphan(club, doc);
    await followLibraryUpdates([bcTemplate]);
    const kept = await readCopy(def.id);
    expect(kept).toMatchObject({ originTemplateId: null, version: 6, editedAt: null });
    expect(kept.adjustments).toEqual(doc);

    const list = await as(club).get("/club-templates");
    const row = (list.body.templates as Array<Record<string, unknown>>).find(
      (t) => t.id === def.id,
    );
    expect(row).toMatchObject({
      edited: false,
      basedOn: null,
      updateAvailable: {
        version: 2,
        templateId: bcTemplate,
        lookName: "Flat Classic",
        suggested: true,
      },
    });

    const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({
      edited: true,
      updateAvailable: null,
      version: 7,
      basedOn: { templateId: bcTemplate, version: 2 },
    });
    const merged = taken.body.document as Doc;
    // Saved as version 2, with the library's new layers and the club's change kept.
    expect(merged.formatVersion).toBe(2);
    for (const id of BC_NEW) expect(layerIds(merged)).toContain(id);
    expect((layer(merged, "player-1")!.style as { color: string }).color).toBe("#123456");
    // A layer the club never changed is now the library's current one.
    expect(layer(merged, "sponsor-1")).toEqual(layer(BC_CURRENT, "sponsor-1"));
  });

  it("leaves origin-less templates that aren't defaults alone (the legacy pack rows)", async () => {
    const club = await tenant(8);
    const doc = flat(BC_OLD);
    const legacy = await orphan(club, doc, false);
    await followLibraryUpdates([bcTemplate]);
    const after = await readCopy(legacy.id);
    expect(after).toMatchObject({ originTemplateId: null, originVersion: null, version: 6 });
    expect(after.adjustments).toEqual(doc);
    const list = await as(club).get("/club-templates");
    const row = (list.body.templates as Array<Record<string, unknown>>).find(
      (t) => t.id === legacy.id,
    );
    expect(row).toMatchObject({ updateAvailable: null });
  });

  it("See update previews the merge for a flagged default without writing, for its own club's admins only", async () => {
    const club = await tenant(9);
    const other = await tenant(10);
    const doc = flat(BC_OLD);
    const player = doc.layers.find((l) => l.id === "player-1")!;
    player.style = { ...(player.style as object), color: "#abcdef" };
    const def = await orphan(club, doc);
    // The suggested origin needn't be listed with a passing check: the club
    // holds no copy that records it, so the library read answers 404 (the
    // production bug), and the preview doesn't depend on it.
    await db
      .update(libraryTemplatesTable)
      .set({ listed: false })
      .where(eq(libraryTemplatesTable.id, bcTemplate));
    try {
      expect((await as(club).get(`/template-library/${bcTemplate}`)).status).toBe(404);
      const before = await readCopy(def.id);
      const res = await as(club).get(`/club-templates/${def.id}/update-preview`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        templateId: bcTemplate,
        version: 2,
        fromVersion: 1,
        name: "Flat Classic Milestone",
        lookName: "Flat Classic",
        suggested: true,
        merges: true,
        error: null,
      });
      expect(res.body.libraryDocument).toEqual(BC_CURRENT);
      const merged = res.body.document as Doc;
      for (const id of BC_NEW) expect(layerIds(merged)).toContain(id);
      expect((layer(merged, "player-1")!.style as { color: string }).color).toBe("#abcdef");
      // Nothing written.
      expect(await readCopy(def.id)).toEqual(before);

      // Another club's id, and no admin, get nothing.
      expect((await as(other).get(`/club-templates/${def.id}/update-preview`)).status).toBe(404);
      const anon = await request(app)
        .get(`/api/club-templates/${def.id}/update-preview`)
        .set("x-tenant-id", String(club));
      expect(anon.status).toBe(401);
      expect(await readCopy(def.id)).toEqual(before);

      // Take update saves exactly what the preview showed.
      const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
      expect(taken.status).toBe(200);
      expect(taken.body.document).toEqual(res.body.document);
    } finally {
      await db
        .update(libraryTemplatesTable)
        .set({ listed: true })
        .where(eq(libraryTemplatesTable.id, bcTemplate));
    }
  });

  it("Take update on a flagged default records the origin, bumps the version, and follow then merges it as the club's own", async () => {
    const club = await tenant(11);
    const doc = flat(BC_OLD);
    const player = doc.layers.find((l) => l.id === "player-1")!;
    player.style = { ...(player.style as object), color: "#654321" };
    const def = await orphan(club, doc);
    const waiting = await flatDraft(club, def.id, doc);

    const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({
      version: 7,
      edited: true,
      isDefault: true,
      waitingDrafts: 1,
      updateAvailable: null,
      basedOn: { templateId: bcTemplate, version: 2 },
    });
    const saved = await readCopy(def.id);
    expect(saved).toMatchObject({ originTemplateId: bcTemplate, originVersion: 2, version: 7 });
    expect(saved.editedAt).not.toBeNull();
    // The waiting card is offered, then applied, at the new version.
    const applied = await as(club).post(`/club-templates/${def.id}/apply`, {
      version: 7,
      expectedDrafts: 1,
    });
    expect(applied.status).toBe(200);
    expect(applied.body.changed).toBe(1);
    expect((await readDraft(waiting.id)).templateRef).toEqual({ copyId: def.id, version: 7 });

    // A later library version that only adds a layer reaches it by the edited
    // copy's additive merge, keeping the club's change.
    const extra = structuredClone(BC_CURRENT);
    const base = extra.pages.card!.layers[0]!;
    extra.pages.card!.layers.push({ ...base, id: "flagged-follow-new" });
    await db.insert(libraryTemplateVersionsTable).values({
      templateId: bcTemplate,
      version: 3,
      document: extra,
      coverage: documentCoverage(extra, KIND),
      fitStatus: "pass",
    });
    await db
      .update(libraryTemplatesTable)
      .set({ currentVersion: 3 })
      .where(eq(libraryTemplatesTable.id, bcTemplate));
    const summary = await followLibraryUpdates([bcTemplate]);
    expect(summary.merged).toBeGreaterThanOrEqual(1);
    const after = await readCopy(def.id);
    expect(after).toMatchObject({ originTemplateId: bcTemplate, originVersion: 3, version: 8 });
    expect(after.editedAt).not.toBeNull();
    expect(layerIds(after.adjustments)).toContain("flagged-follow-new");
    expect((layer(after.adjustments, "player-1")!.style as { color: string }).color).toBe(
      "#654321",
    );
  });
});
