/**
 * A card's layout for future cards (Studio, Dec 2026): after a layout change,
 * the admin may carry the card's layout (not its data) into the club's
 * template for the kind. New cards, from Create and from the sweep, start from
 * it; cards already made, queued ones included, don't change; follow-library
 * leaves the now-edited copy alone; junior cards never write a template senior
 * cards share; sets stay "this card only"; one club can't write another's.
 * Real-DB integration test (needs DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../app";
import {
  db,
  adminsTable,
  cardTemplatesTable,
  captionTemplatesTable,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
  socialDraftsTable,
  socialSettingsTable,
  templateLooksTable,
  tenantsTable,
} from "@workspace/db";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import { documentCoverage } from "../lib/template-library/coverage";
import { followLibraryUpdates } from "../lib/template-library/follow";
import { upsertDraftByKey } from "../lib/draft-upsert";

const STAMP = Date.now();
const LOOK = `lff-${STAMP}`;
const LOOK_NAME = `Look ${STAMP}`;
const tenantIds: number[] = [];
const adminIds: number[] = [];
const cookies: string[] = [];
let libraryId = 0;

const box = { x: 5, y: 5, w: 90, h: 20 };
const sized = (b = box) => ({ portrait: b, story: b });

/** The library's Milestone design: a heading, a bound value and a photo. */
const libraryDoc = {
  formatVersion: 2,
  pages: {
    card: {
      layers: [
        { id: "head", kind: "text", content: "MILESTONE", geometry: sized() },
        { id: "value", kind: "text", content: "{{currentValue}}", geometry: sized() },
        { id: "pic", kind: "photo", photoFit: "cover", geometry: sized() },
      ],
    },
  },
};

type Layer = Record<string, unknown> & { id: string };
const layersOf = (doc: unknown): Layer[] =>
  (doc as { pages: { card: { layers: Layer[] } } }).pages.card.layers;
const layer = (doc: unknown, id: string) => layersOf(doc).find((l) => l.id === id);

async function makeTenant(n: number) {
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `lff-${n}-${STAMP}`,
      centralClubId: 5_000_000 + (STAMP % 100_000) * 10 + n,
      name: `Future Club ${n}`,
      plan: "pro",
    })
    .returning();
  const [admin] = await db
    .insert(adminsTable)
    .values({ tenantId: t!.id, username: `lff${n}_${STAMP}`, displayName: "A", passwordHash: "x" })
    .returning();
  tenantIds.push(t!.id);
  adminIds.push(admin!.id);
  cookies.push(`${SESSION_COOKIE}=${encodeSession({ adminId: admin!.id, issuedAt: Date.now() })}`);
}

const as = (i: number) => ({
  post: (path: string, body?: object) =>
    request(app)
      .post(`/api${path}`)
      .set("Cookie", cookies[i]!)
      .set("x-tenant-id", String(tenantIds[i]))
      .send(body ?? {}),
  patch: (path: string, body: object) =>
    request(app)
      .patch(`/api${path}`)
      .set("Cookie", cookies[i]!)
      .set("x-tenant-id", String(tenantIds[i]))
      .send(body),
  get: (path: string) =>
    request(app)
      .get(`/api${path}`)
      .set("Cookie", cookies[i]!)
      .set("x-tenant-id", String(tenantIds[i])),
});

const kindTemplate = async (tenantId: number, kind: string) =>
  (
    await db
      .select()
      .from(cardTemplatesTable)
      .where(
        and(
          eq(cardTemplatesTable.tenantId, tenantId),
          eq(cardTemplatesTable.source, "kind"),
          eq(cardTemplatesTable.baseKind, kind),
          eq(cardTemplatesTable.isKindDefault, true),
        ),
      )
  )[0];

const loadDraftRow = async (id: number) =>
  (await db.select().from(socialDraftsTable).where(eq(socialDraftsTable.id, id)))[0]!;

const milestone = (value: number) => ({
  kind: "milestone",
  playerName: "Sam Lee",
  currentValue: value,
});

beforeAll(async () => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-layout-for-future";
  await makeTenant(1);
  await makeTenant(2);
  const [look] = await db
    .insert(templateLooksTable)
    .values({ slug: LOOK, name: LOOK_NAME, origin: "bundle" })
    .returning();
  const [t] = await db
    .insert(libraryTemplatesTable)
    .values({
      slug: `${LOOK}/milestone`,
      lookId: look!.id,
      kind: "milestone",
      name: "Milestone (test)",
      origin: "bundle",
      listed: true,
    })
    .returning();
  libraryId = t!.id;
  await db.insert(libraryTemplateVersionsTable).values({
    templateId: libraryId,
    version: 1,
    document: libraryDoc,
    coverage: documentCoverage(libraryDoc, "milestone"),
    fitStatus: "pass",
  });
  // Both clubs use the library's Milestone as their default ("Use as default").
  for (const i of [0, 1]) {
    const used = await as(i).post("/club-templates", {
      libraryTemplateId: libraryId,
      makeDefault: true,
    });
    expect(used.status).toBe(201);
  }
});

afterAll(async () => {
  await db.delete(socialDraftsTable).where(inArray(socialDraftsTable.tenantId, tenantIds));
  await db.delete(cardTemplatesTable).where(inArray(cardTemplatesTable.tenantId, tenantIds));
  await db.delete(socialSettingsTable).where(inArray(socialSettingsTable.tenantId, tenantIds));
  await db.delete(captionTemplatesTable).where(inArray(captionTemplatesTable.tenantId, tenantIds));
  await db.delete(libraryTemplatesTable).where(eq(libraryTemplatesTable.id, libraryId));
  await db.delete(templateLooksTable).where(eq(templateLooksTable.slug, LOOK));
  await db.delete(adminsTable).where(inArray(adminsTable.id, adminIds));
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenantIds));
});

describe("a card's layout for future cards", () => {
  let edited = 0;
  let queued = 0;
  let queuedBefore: unknown;
  const moved = { ...box, y: 60 };

  it("is offered for a senior single card, naming the kind and the look", async () => {
    const made = await as(0).post("/social-drafts", { cardInput: milestone(100) });
    expect(made.status).toBe(201);
    edited = made.body.id;
    const other = await as(0).post("/social-drafts", { cardInput: milestone(200) });
    queued = other.body.id;
    queuedBefore = (await loadDraftRow(queued)).adjustments;

    const res = await as(0).get(`/social-drafts/${edited}/layout-for-future`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      eligible: true,
      kind: "milestone",
      kindLabel: "Milestone",
      lookName: LOOK_NAME,
      reason: null,
    });
  });

  it("writes the layout, not the card's data, into the club's template and marks it edited", async () => {
    const before = await kindTemplate(tenantIds[0]!, "milestone");
    expect(before!.editedAt).toBeNull();
    // The card's own edits: a moved and restyled heading, typed wording, a
    // baked value, a new layer, this card's Photo position and sponsor setting.
    const design = structuredClone(libraryDoc) as Record<string, unknown>;
    design.sponsorShow = "text";
    const head = layer(design, "head")!;
    head.geometry = sized(moved);
    head.content = "WHAT A KNOCK";
    head.style = { color: "#ff0000" };
    layer(design, "value")!.content = "100";
    const pic = layer(design, "pic")!;
    pic.photoFade = { bottom: 12 };
    pic.photoPosition = { portrait: { focalX: 0.2, focalY: 0.3, zoom: 1.5 } };
    layersOf(design).push({ id: "extra", kind: "shape", geometry: sized() });
    const saved = await as(0).patch(`/social-drafts/${edited}`, { adjustments: design });
    expect(saved.status).toBe(200);

    const res = await as(0).post(`/social-drafts/${edited}/layout-for-future`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ kind: "milestone", templateId: before!.id });
    expect(res.body.version).toBe(before!.version + 1);

    const after = await kindTemplate(tenantIds[0]!, "milestone");
    expect(after!.id).toBe(before!.id);
    expect(after!.editedAt).not.toBeNull();
    expect(after!.updatedByAdminId).toBe(adminIds[0]);
    const doc = after!.adjustments as Record<string, unknown>;
    // Layout: the move, the style, the fade, the new layer.
    expect(layer(doc, "head")).toMatchObject({
      geometry: sized(moved),
      style: { color: "#ff0000" },
      content: "MILESTONE",
    });
    expect(layer(doc, "pic")).toMatchObject({ photoFit: "cover", photoFade: { bottom: 12 } });
    expect(layer(doc, "extra")).toMatchObject({ kind: "shape" });
    // Not the card's data: bound stays bound, no Photo position, no sponsor setting.
    expect(layer(doc, "value")!.content).toBe("{{currentValue}}");
    expect(layer(doc, "pic")).not.toHaveProperty("photoPosition");
    expect(doc).not.toHaveProperty("sponsorShow");
  });

  it("leaves cards already made alone, the queued one included", async () => {
    const row = await loadDraftRow(queued);
    expect(row.adjustments).toEqual(queuedBefore);
    expect(layer(row.adjustments, "head")!.geometry).toEqual(sized());
  });

  it("starts new cards from the layout, from Create and from the sweep", async () => {
    const created = await as(0).post("/social-drafts", { cardInput: milestone(300) });
    expect(created.status).toBe(201);
    expect(layer(created.body.adjustments, "head")!.geometry).toEqual(sized(moved));
    expect(layer(created.body.adjustments, "value")!.content).toBe("{{currentValue}}");

    const { draft } = await upsertDraftByKey({
      tenantId: tenantIds[0]!,
      engine: "milestone",
      family: "milestone",
      sourceKey: `lff:${STAMP}:sweep`,
      cardInput: milestone(400),
      appPath: "/records",
    });
    expect(layer(draft.adjustments, "head")!.geometry).toEqual(sized(moved));
    expect(layer(draft.adjustments, "extra")).toBeDefined();
  });

  it("follow-library no longer replaces the edited copy, or touches queued cards", async () => {
    const next = { ...libraryDoc, pages: { card: { layers: [layersOf(libraryDoc)[0]!] } } };
    await db.insert(libraryTemplateVersionsTable).values({
      templateId: libraryId,
      version: 2,
      document: next,
      coverage: documentCoverage(next, "milestone"),
      fitStatus: "pass",
    });
    await db
      .update(libraryTemplatesTable)
      .set({ currentVersion: 2 })
      .where(eq(libraryTemplatesTable.id, libraryId));
    const before = await kindTemplate(tenantIds[0]!, "milestone");
    await followLibraryUpdates([libraryId]);
    const after = await kindTemplate(tenantIds[0]!, "milestone");
    expect(after!.version).toBe(before!.version);
    expect(after!.adjustments).toEqual(before!.adjustments);
    expect((await loadDraftRow(queued)).adjustments).toEqual(queuedBefore);
    // The other club's unedited copy still follows: only an edit stops it.
    const otherClub = await kindTemplate(tenantIds[1]!, "milestone");
    expect(otherClub!.originVersion).toBe(2);
  });

  it("another club can neither read nor write with this club's card", async () => {
    const theirs = await kindTemplate(tenantIds[1]!, "milestone");
    expect((await as(1).get(`/social-drafts/${edited}/layout-for-future`)).status).toBe(404);
    expect((await as(1).post(`/social-drafts/${edited}/layout-for-future`)).status).toBe(404);
    const after = await kindTemplate(tenantIds[1]!, "milestone");
    expect(after!.version).toBe(theirs!.version);
    expect(after!.editedAt).toBeNull();
  });

  it("needs an admin", async () => {
    const res = await request(app)
      .post(`/api/social-drafts/${edited}/layout-for-future`)
      .set("x-tenant-id", String(tenantIds[0]));
    expect(res.status).toBe(401);
  });
});

describe("junior cards and sets", () => {
  it("a junior card of a kind senior cards share keeps its layout on the card", async () => {
    const made = await as(1).post("/social-drafts", {
      cardInput: { ...milestone(50), junior: true },
    });
    expect(made.status).toBe(201);
    const before = await kindTemplate(tenantIds[1]!, "milestone");
    const offer = await as(1).get(`/social-drafts/${made.body.id}/layout-for-future`);
    expect(offer.body).toMatchObject({ eligible: false, kind: "milestone" });
    expect(offer.body.reason).toMatch(/senior/);
    const res = await as(1).post(`/social-drafts/${made.body.id}/layout-for-future`);
    expect(res.status).toBe(400);
    const after = await kindTemplate(tenantIds[1]!, "milestone");
    expect(after!.version).toBe(before!.version);
    expect(after!.adjustments).toEqual(before!.adjustments);
  });

  it("a junior card updates the junior-only template, never a senior one", async () => {
    const made = await as(1).post("/social-drafts", {
      cardInput: { kind: "juniorHighlights", junior: true, highlights: [] },
    });
    expect(made.status).toBe(201);
    const id = made.body.id as number;
    const offer = await as(1).get(`/social-drafts/${id}/layout-for-future`);
    expect(offer.body).toMatchObject({ eligible: true, kind: "juniorHighlights" });
    const senior = await kindTemplate(tenantIds[1]!, "milestone");
    const row = await loadDraftRow(id);
    const design = structuredClone(row.adjustments) as Record<string, unknown>;
    // A shape the card added, and a club photo that isn't approved junior stock.
    const list = (design.layers ?? layersOf(design)) as Layer[];
    list.push(
      { id: "j-shape", kind: "shape", geometry: sized() },
      {
        id: "j-photo",
        kind: "image",
        content: `/api/storage/objects/library/not-junior-${STAMP}.jpg`,
        geometry: sized(),
      },
    );
    await db
      .update(socialDraftsTable)
      .set({ adjustments: design })
      .where(eq(socialDraftsTable.id, id));
    const res = await as(1).post(`/social-drafts/${id}/layout-for-future`);
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe("juniorHighlights");
    const junior = await kindTemplate(tenantIds[1]!, "juniorHighlights");
    const text = JSON.stringify(junior!.adjustments);
    expect(text).toContain("j-shape");
    expect(text).not.toContain("not-junior");
    // The senior template didn't move.
    const seniorAfter = await kindTemplate(tenantIds[1]!, "milestone");
    expect(seniorAfter!.version).toBe(senior!.version);
  });

  it("a set keeps its layout on the card only", async () => {
    const [row] = await db
      .insert(socialDraftsTable)
      .values({
        tenantId: tenantIds[0]!,
        engine: "adhoc",
        status: "awaiting_review",
        cardInput: { kind: "matchSummary" },
        family: "matchSummary",
        packId: "blank",
        adjustments: { formatVersion: 2, set: "results", pages: [] },
      })
      .returning();
    const offer = await as(0).get(`/social-drafts/${row!.id}/layout-for-future`);
    expect(offer.body).toMatchObject({ eligible: false });
    expect(offer.body.reason).toMatch(/set/i);
    expect((await as(0).post(`/social-drafts/${row!.id}/layout-for-future`)).status).toBe(400);
  });
});
