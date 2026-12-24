/**
 * Template library and club template API (ADR-011 T3.5–T3.11), with tenant
 * isolation and the junior rule for previews. Real-DB integration test
 * (needs DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import app from "../app";
import {
  db,
  adminsTable,
  cardTemplatesTable,
  libraryTemplatesTable,
  socialDraftRevisionsTable,
  socialDraftsTable,
  templateLooksTable,
  tenantsTable,
} from "@workspace/db";
import { KIND_KEY_IN_NAME, placeholderDocument } from "@workspace/scorecard/kind-templates";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import { ensureKindTemplate } from "../lib/kind-templates";
import { syncBundles } from "../lib/template-library/bundles";
import {
  fixtureBundle,
  fixtureTemplate,
  v2Document,
} from "../lib/template-library/bundles.test-helpers";

const STAMP = Date.now();
const LOOK = `rt-${STAMP}`;
const OTHER_LOOK = `rt-${STAMP}-b`;
let tenantId: number;
let otherTenantId: number;
const adminIds: number[] = [];
let cookie: string;
let otherCookie: string;
let lookId: number;
const libIds: Record<string, number> = {};

async function makeAdmin(tenant: number, name: string): Promise<string> {
  const [admin] = await db
    .insert(adminsTable)
    .values({
      tenantId: tenant,
      username: `${name}_${STAMP}`,
      displayName: name,
      passwordHash: "x",
    })
    .returning();
  adminIds.push(admin!.id);
  return `${SESSION_COOKIE}=${encodeSession({ adminId: admin!.id, issuedAt: Date.now() })}`;
}

beforeAll(async () => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-template-library";
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `tpl-lib-${STAMP}`,
      centralClubId: 3_000_000 + (STAMP % 100_000) * 2,
      name: "Library Club",
      plan: "pro",
    })
    .returning();
  const [o] = await db
    .insert(tenantsTable)
    .values({
      slug: `tpl-lib-other-${STAMP}`,
      centralClubId: 3_000_001 + (STAMP % 100_000) * 2,
      name: "Other Club",
      plan: "pro",
    })
    .returning();
  tenantId = t!.id;
  otherTenantId = o!.id;
  cookie = await makeAdmin(tenantId, "LibEditor");
  otherCookie = await makeAdmin(otherTenantId, "LibOutsider");
  await syncBundles([
    fixtureBundle(LOOK, [fixtureTemplate("milestone"), fixtureTemplate("matchDay")], "Test Look"),
    fixtureBundle(OTHER_LOOK, [
      fixtureTemplate("milestone", { name: "Other milestone" }),
      fixtureTemplate("record", { listed: false }),
    ]),
  ]);
  const rows = await db
    .select({ id: libraryTemplatesTable.id, slug: libraryTemplatesTable.slug })
    .from(libraryTemplatesTable)
    .where(like(libraryTemplatesTable.slug, `rt-${STAMP}%`));
  for (const r of rows) libIds[r.slug!] = r.id;
  const [look] = await db
    .select()
    .from(templateLooksTable)
    .where(eq(templateLooksTable.slug, LOOK));
  lookId = look!.id;
});

afterAll(async () => {
  const tenants = [tenantId, otherTenantId];
  await db
    .delete(socialDraftRevisionsTable)
    .where(inArray(socialDraftRevisionsTable.tenantId, tenants));
  await db.delete(socialDraftsTable).where(inArray(socialDraftsTable.tenantId, tenants));
  await db.delete(cardTemplatesTable).where(inArray(cardTemplatesTable.tenantId, tenants));
  await db.delete(libraryTemplatesTable).where(like(libraryTemplatesTable.slug, `rt-${STAMP}%`));
  await db.delete(templateLooksTable).where(like(templateLooksTable.slug, `rt-${STAMP}%`));
  await db.delete(adminsTable).where(inArray(adminsTable.id, adminIds));
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenants));
});

const as = (c: string, tenant: number) => ({
  get: (p: string) =>
    request(app).get(`/api${p}`).set("Cookie", c).set("x-tenant-id", String(tenant)),
  put: (p: string, body: object) =>
    request(app).put(`/api${p}`).set("Cookie", c).set("x-tenant-id", String(tenant)).send(body),
  post: (p: string, body: object = {}) =>
    request(app).post(`/api${p}`).set("Cookie", c).set("x-tenant-id", String(tenant)).send(body),
  del: (p: string) =>
    request(app).delete(`/api${p}`).set("Cookie", c).set("x-tenant-id", String(tenant)),
});
const me = () => as(cookie, tenantId);
const them = () => as(otherCookie, otherTenantId);

const kindCopies = (tenant: number, kind: string) =>
  db
    .select()
    .from(cardTemplatesTable)
    .where(
      and(
        eq(cardTemplatesTable.tenantId, tenant),
        eq(cardTemplatesTable.source, "kind"),
        eq(cardTemplatesTable.baseKind, kind),
      ),
    );

describe("browsing the library", () => {
  it("needs an admin", async () => {
    expect((await request(app).get("/api/template-library")).status).toBe(401);
  });

  it("lists listed templates, filtered by kind, size and look, never club rows", async () => {
    // A club copy exists for the other tenant; it must not show up as a library template.
    await ensureKindTemplate(otherTenantId, "milestone", null);
    const res = await me().get(`/template-library?look=${LOOK}`);
    expect(res.status).toBe(200);
    expect(res.body.templates.map((t: { slug: string }) => t.slug).sort()).toEqual([
      `${LOOK}/matchDay`,
      `${LOOK}/milestone`,
    ]);
    const clubIds = (await db.select({ id: cardTemplatesTable.id }).from(cardTemplatesTable)).map(
      (r) => r.id,
    );
    for (const t of res.body.templates) {
      expect(Object.values(libIds)).toContain(t.id);
      expect(t.authorName).toBe("Ovation");
      expect(t.look).toMatchObject({ slug: LOOK, name: "Test Look" });
    }
    expect(clubIds.length).toBeGreaterThan(0);

    const byKind = await me().get(`/template-library?kind=milestone&look=${OTHER_LOOK}`);
    expect(byKind.body.templates.map((t: { name: string }) => t.name)).toEqual(["Other milestone"]);
    const size = res.body.templates[0].coverage.sizes[0];
    const bySize = await me().get(`/template-library?size=${size}&look=${LOOK}`);
    expect(bySize.body.templates.length).toBeGreaterThan(0);
    // An unlisted template is not browsable.
    expect((await me().get(`/template-library/${libIds[`${OTHER_LOOK}/record`]}`)).status).toBe(
      404,
    );
  });

  it("searches by every word across the name, the kind and the look's name", async () => {
    const words = async (q: string) =>
      (await me().get(`/template-library?look=${OTHER_LOOK}&q=${encodeURIComponent(q)}`)).body
        .templates as { name: string }[];
    expect((await words("other")).map((t) => t.name)).toEqual(["Other milestone"]);
    expect((await words("MILESTONE")).map((t) => t.name)).toEqual(["Other milestone"]);
    expect(await words("milestone nope")).toEqual([]);
    // A LIKE wildcard is a literal character, not "match anything".
    expect(await words("%")).toEqual([]);
    const byLook = await me().get(`/template-library?q=${encodeURIComponent("test look")}`);
    const ours = (byLook.body.templates as { slug: string }[])
      .map((t) => t.slug)
      .filter((slug) => slug.startsWith(`rt-${STAMP}`));
    expect(ours.sort()).toEqual([`${LOOK}/matchDay`, `${LOOK}/milestone`]);
  });

  it("lists looks with the kinds each covers", async () => {
    const res = await me().get("/template-library/looks");
    const look = res.body.looks.find((l: { slug: string }) => l.slug === LOOK);
    expect(look.templates.map((t: { kind: string }) => t.kind).sort()).toEqual([
      "matchDay",
      "milestone",
    ]);
    const other = res.body.looks.find((l: { slug: string }) => l.slug === OTHER_LOOK);
    expect(other.templates.map((t: { kind: string }) => t.kind)).toEqual(["milestone"]);
  });
});

describe("club templates", () => {
  it("uses a library template as a new, unedited, non-default copy", async () => {
    const res = await me().post("/club-templates", {
      libraryTemplateId: libIds[`${LOOK}/milestone`],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: "milestone",
      isDefault: false,
      edited: false,
      version: 1,
      basedOn: { templateId: libIds[`${LOOK}/milestone`], version: 1, authorName: "Ovation" },
    });
    expect(res.body.document).toEqual(placeholderDocument("milestone"));
  });

  it("'Use as default' switches the kind's default in one step", async () => {
    await ensureKindTemplate(tenantId, "milestone", null);
    const res = await me().post("/club-templates", {
      libraryTemplateId: libIds[`${OTHER_LOOK}/milestone`],
      makeDefault: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.isDefault).toBe(true);
    const defaults = (await kindCopies(tenantId, "milestone")).filter((r) => r.isKindDefault);
    expect(defaults.map((r) => r.id)).toEqual([res.body.id]);
  });

  it("lists the club's copies, defaults first", async () => {
    const res = await me().get("/club-templates?kind=milestone");
    expect(res.status).toBe(200);
    expect(res.body.templates.length).toBe(3);
    expect(res.body.templates[0].isDefault).toBe(true);
  });

  it("a document save makes it the club's own; a rename doesn't", async () => {
    const created = await me().post("/club-templates", {
      libraryTemplateId: libIds[`${LOOK}/matchDay`],
    });
    const id = created.body.id;
    const renamed = await me().put(`/club-templates/${id}`, {
      baseVersion: 1,
      name: "Our match day",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ name: "Our match day", edited: false, version: 2 });
    // The library's own document sent back unchanged (key order aside) isn't an edit.
    const same = await me().get(`/club-templates/${id}`);
    const resent = await me().put(`/club-templates/${id}`, {
      baseVersion: 2,
      document: JSON.parse(JSON.stringify(same.body.document)),
    });
    expect(resent.status).toBe(200);
    expect(resent.body).toMatchObject({ edited: false, version: 3 });
    const doc = placeholderDocument("matchDay");
    doc.layers[0]!.geometry.portrait!.y = 12;
    const saved = await me().put(`/club-templates/${id}`, { baseVersion: 3, document: doc });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ edited: true, version: 4, fitStatus: "pass" });
    const stale = await me().put(`/club-templates/${id}`, { baseVersion: 3, name: "Late" });
    expect(stale.status).toBe(409);
    expect(stale.body.currentVersion).toBe(4);
    const bad = await me().put(`/club-templates/${id}`, {
      baseVersion: 4,
      document: { layers: "no" },
    });
    expect(bad.status).toBe(400);
  });

  it("takes a big template body past 100 KB, and still refuses one over the cap (413)", async () => {
    const created = await me().post("/club-templates", {
      libraryTemplateId: libIds[`${LOOK}/matchDay`],
    });
    const id = created.body.id;
    // A rename carrying 500 KB of padding: read in full (not a 413), then answered on its merits.
    const padded = await me().put(`/club-templates/${id}`, {
      baseVersion: 1,
      name: "Big",
      padding: "x".repeat(500 * 1024),
    });
    expect(padded.status).not.toBe(413);
    const over = await me().put(`/club-templates/${id}`, {
      baseVersion: 1,
      name: "Too big",
      padding: "x".repeat(4 * 1024 * 1024),
    });
    expect(over.status).toBe(413);
    // Leave no unedited copy behind for the look adoption tests.
    expect((await me().del(`/club-templates/${id}`)).status).toBeLessThan(300);
  });

  it("saves a format v2 document, and refuses one the v2 rules don't allow (T3.6, L1-B)", async () => {
    const created = await me().post("/club-templates", {
      libraryTemplateId: libIds[`${LOOK}/matchDay`],
    });
    const id = created.body.id;
    const saved = await me().put(`/club-templates/${id}`, {
      baseVersion: 1,
      document: v2Document("matchDay", ["title"]),
    });
    expect(saved.status).toBe(200);
    expect(saved.body.coverage.pages).toEqual(expect.arrayContaining(["fixture", "title"]));
    const doc = v2Document("matchDay") as { pages: { fixture: { layers: object[] } } };
    doc.pages.fixture.layers[0] = { ...doc.pages.fixture.layers[0], showWhen: { field: "nope" } };
    const bad = await me().put(`/club-templates/${id}`, { baseVersion: 2, document: doc });
    expect(bad.status).toBe(400);
    expect(bad.body.problems).toEqual([expect.stringMatching(/showWhen\.field/)]);
    const notAPage = await me().put(`/club-templates/${id}`, {
      baseVersion: 2,
      document: { formatVersion: 2, pages: { card: { layers: [] } } },
    });
    expect(notAPage.status).toBe(400);
  });

  it("duplicates, refuses to delete a default, and deletes the rest", async () => {
    const [def] = (await kindCopies(tenantId, "milestone")).filter((r) => r.isKindDefault);
    const dup = await me().post(`/club-templates/${def!.id}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body.isDefault).toBe(false);
    expect(dup.body.name).toMatch(/\(copy\)$/);
    expect((await me().del(`/club-templates/${def!.id}`)).status).toBe(400);
    expect((await me().del(`/club-templates/${dup.body.id}`)).status).toBe(204);
    expect((await me().get(`/club-templates/${dup.body.id}`)).status).toBe(404);
  });

  it("won't make a copy the default while its fit check is pending", async () => {
    const created = await me().post("/club-templates", {
      libraryTemplateId: libIds[`${LOOK}/milestone`],
    });
    await db
      .update(cardTemplatesTable)
      .set({ fitStatus: "pending" })
      .where(eq(cardTemplatesTable.id, created.body.id));
    expect((await me().post(`/club-templates/${created.body.id}/default`)).status).toBe(409);
    await db
      .update(cardTemplatesTable)
      .set({ fitStatus: "fail" })
      .where(eq(cardTemplatesTable.id, created.body.id));
    const res = await me().post(`/club-templates/${created.body.id}/default`);
    expect(res.status).toBe(200);
    expect(res.body.isDefault).toBe(true);
  });

  it("applies a template to its kind's waiting drafts and records the template on each", async () => {
    const [def] = (await kindCopies(tenantId, "milestone")).filter((r) => r.isKindDefault);
    const [draft] = await db
      .insert(socialDraftsTable)
      .values({ tenantId, engine: "milestone", cardInput: { kind: "milestone", playerName: "A" } })
      .returning();
    const [theirs] = await db
      .insert(socialDraftsTable)
      .values({
        tenantId: otherTenantId,
        engine: "milestone",
        cardInput: { kind: "milestone", playerName: "B" },
      })
      .returning();
    // A design edited by hand keeps it (full draft editor plan, D5).
    const handEdited = { formatVersion: 2, pages: { card: { layers: [] } } };
    const [edited] = await db
      .insert(socialDraftsTable)
      .values({
        tenantId,
        engine: "milestone",
        cardInput: { kind: "milestone", playerName: "C" },
        adjustments: handEdited,
        templateVersion: 1,
        designEditedAt: new Date(),
      })
      .returning();
    const res = await me().post(`/club-templates/${def!.id}/apply`, {
      version: def!.version,
      expectedDrafts: 2,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ changed: 1, skipped: 0, edited: 1 });
    const [keptEdit] = await db
      .select()
      .from(socialDraftsTable)
      .where(eq(socialDraftsTable.id, edited!.id));
    expect(keptEdit!.adjustments).toEqual(handEdited);
    expect(keptEdit!.templateRef).toBeNull();
    const [after] = await db
      .select()
      .from(socialDraftsTable)
      .where(eq(socialDraftsTable.id, draft!.id));
    expect(after!.templateRef).toEqual({ copyId: def!.id, version: def!.version });
    expect(after!.packId).toBe("blank");
    const [untouched] = await db
      .select()
      .from(socialDraftsTable)
      .where(eq(socialDraftsTable.id, theirs!.id));
    expect(untouched!.templateRef).toBeNull();
  });
});

describe("adopting a look", () => {
  it("makes the look's templates the defaults, reusing unedited copies, and only for its kinds", async () => {
    await ensureKindTemplate(tenantId, "record", null);
    const [recordBefore] = (await kindCopies(tenantId, "record")).filter((r) => r.isKindDefault);
    const res = await me().post(`/template-library/looks/${lookId}/adopt`);
    expect(res.status).toBe(200);
    const touched = [...res.body.changed, ...res.body.unchanged].map(
      (c: { kind: string }) => c.kind,
    );
    expect(touched.sort()).toEqual(["matchDay", "milestone"]);
    // The club's match day copy of this look was edited, so a fresh copy was made.
    expect(res.body.changed).toContainEqual(
      expect.objectContaining({ kind: "matchDay", created: true }),
    );
    for (const kind of ["matchDay", "milestone"]) {
      const [def] = (await kindCopies(tenantId, kind)).filter((r) => r.isKindDefault);
      expect(def!.originTemplateId).toBe(libIds[`${LOOK}/${kind}`]);
      expect(def!.editedAt).toBeNull();
    }
    const [recordAfter] = (await kindCopies(tenantId, "record")).filter((r) => r.isKindDefault);
    expect(recordAfter!.id).toBe(recordBefore!.id);

    const again = await me().post(`/template-library/looks/${lookId}/adopt`);
    expect(again.body.changed).toEqual([]);
    expect(again.body.unchanged).toHaveLength(2);
    // The other club is untouched.
    expect((await kindCopies(otherTenantId, "matchDay")).length).toBe(0);
  });
});

describe("tenant isolation (T3.11)", () => {
  it("another club can't read or change this club's copies", async () => {
    const [mine] = await kindCopies(tenantId, "milestone");
    const id = mine!.id;
    expect((await them().get(`/club-templates/${id}`)).status).toBe(404);
    expect(
      (await them().put(`/club-templates/${id}`, { baseVersion: mine!.version, name: "x" })).status,
    ).toBe(404);
    expect((await them().del(`/club-templates/${id}`)).status).toBe(404);
    expect((await them().post(`/club-templates/${id}/default`)).status).toBe(404);
    expect((await them().post(`/club-templates/${id}/duplicate`)).status).toBe(404);
    expect(
      (await them().post(`/club-templates/${id}/apply`, { version: mine!.version })).status,
    ).toBe(404);
    const list = await them().get("/club-templates");
    expect(list.body.templates.every((t: { id: number }) => t.id !== id)).toBe(true);
    const [unchanged] = await db
      .select()
      .from(cardTemplatesTable)
      .where(eq(cardTemplatesTable.id, id));
    expect(unchanged!.name).toBe(mine!.name);
  });

  it("an unlisted library template opens only for a club holding a copy of it", async () => {
    const id = libIds[`${LOOK}/matchDay`]!;
    await db
      .update(libraryTemplatesTable)
      .set({ listed: false })
      .where(eq(libraryTemplatesTable.id, id));
    try {
      expect((await me().get(`/template-library/${id}`)).status).toBe(200);
      expect((await them().get(`/template-library/${id}`)).status).toBe(404);
      expect((await them().post("/club-templates", { libraryTemplateId: id })).status).toBe(404);
    } finally {
      await db
        .update(libraryTemplatesTable)
        .set({ listed: true })
        .where(eq(libraryTemplatesTable.id, id));
    }
  });
});

describe("carousel assembly preview (T5.17)", () => {
  it("needs an admin, and refuses a page templates don't have", async () => {
    const body = { setType: "matchDay", pages: ["fixture"] };
    expect(
      (await request(app).post("/api/template-library/carousel-assembly").send(body)).status,
    ).toBe(401);
    const bad = await me().post("/template-library/carousel-assembly", {
      setType: "matchDay",
      pages: ["nope"],
    });
    expect(bad.status).toBe(400);
  });

  it("draws a set with a picked template of another kind as a 400", async () => {
    const res = await me().post("/template-library/carousel-assembly", {
      setType: "matchDay",
      pages: ["fixture"],
      templateRef: { libraryTemplateId: libIds[`${LOOK}/milestone`], version: 1 },
    });
    expect(res.status).toBe(400);
  });
});

describe("preview input (T3.10)", () => {
  it("is the latest senior draft of the kind, never a junior one", async () => {
    const [senior] = await db
      .insert(socialDraftsTable)
      .values({
        tenantId,
        engine: "matchSummary",
        cardInput: { kind: "matchSummary", headline: "Senior result" },
      })
      .returning();
    await db.insert(socialDraftsTable).values([
      {
        tenantId,
        engine: "matchSummary",
        sourceMatchIsJunior: true,
        cardInput: { kind: "matchSummary", headline: "Junior match" },
      },
      {
        tenantId,
        engine: "matchday",
        cardInput: { kind: "matchSummary", slides: [{ junior: true, headline: "Junior slide" }] },
      },
      {
        tenantId,
        engine: "ondemand",
        cardInput: { kind: "matchSummary", weekendCarousel: { version: 2, slides: [] } },
      },
    ]);
    const res = await me().get("/template-library/preview-input?kind=matchSummary");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: "draft", draftId: senior!.id });
    expect(res.body.input.headline).toBe("Senior result");
    // Another club sees its own (none): the sample.
    const other = await them().get("/template-library/preview-input?kind=matchSummary");
    expect(other.body).toEqual({ kind: "matchSummary", source: "sample", input: null });
    expect((await me().get("/template-library/preview-input?kind=nope")).status).toBe(404);
  });

  it("falls back to the sample when only junior drafts exist", async () => {
    await db.insert(socialDraftsTable).values({
      tenantId: otherTenantId,
      engine: "teamlist",
      sourceMatchIsJunior: true,
      cardInput: { kind: "teamList", title: "Juniors" },
    });
    const res = await them().get("/template-library/preview-input?kind=teamList");
    expect(res.body.source).toBe("sample");
  });
});

describe("template names made from the kind key (retest 4)", () => {
  it("shows a server-named 'tradingCard template' as 'Trading Card template'", async () => {
    const [row] = await db
      .insert(cardTemplatesTable)
      .values({
        tenantId,
        name: "tradingCard template",
        source: "kind",
        baseKind: "tradingCard",
        cardKinds: ["tradingCard"],
        isKindDefault: true,
        adjustments: placeholderDocument("tradingCard"),
        version: 1,
        updatedAt: new Date(),
      })
      .returning({ id: cardTemplatesTable.id });
    const res = await me().get("/club-templates?kind=tradingCard");
    expect(res.status).toBe(200);
    const mine = (res.body.templates as { id: number; name: string }[]).find(
      (t) => t.id === row!.id,
    );
    expect(mine?.name).toBe("Trading Card template");
  });

  it("lists a bundle's '<Look> <kind>' template under the kind's label", async () => {
    const slug = `rt-${STAMP}-names`;
    await syncBundles([
      fixtureBundle(
        slug,
        [
          fixtureTemplate("weekendWrap", { name: "Names Look weekendWrap" }),
          fixtureTemplate("ladder", { name: "Our own ladder" }),
        ],
        "Names Look",
      ),
    ]);
    const names = (
      await db
        .select({ name: libraryTemplatesTable.name })
        .from(libraryTemplatesTable)
        .where(like(libraryTemplatesTable.slug, `${slug}/%`))
    )
      .map((r) => r.name)
      .sort();
    expect(names).toEqual(["Names Look Weekend Wrap", "Our own ladder"]);
  });
});

describe("no template title shows a kind key (retest 5, I)", () => {
  /** Every `name` anywhere in a response body. */
  const namesIn = (body: unknown): string[] => {
    if (Array.isArray(body)) return body.flatMap(namesIn);
    if (body && typeof body === "object") {
      return Object.entries(body).flatMap(([k, v]) =>
        k === "name" && typeof v === "string" ? [v] : namesIn(v),
      );
    }
    return [];
  };

  it("reads stored legacy names, library and club, with the kind's label on every route", async () => {
    // A library row synced before #668 kept the bundle file's raw name.
    const [legacyLib] = await db
      .insert(libraryTemplatesTable)
      .values({
        slug: `rt-${STAMP}-legacy/teamOfWeek`,
        lookId,
        kind: "teamOfWeek",
        name: "Test Look teamOfWeek",
        origin: "bundle",
        currentVersion: 1,
        listed: false,
      })
      .returning({ id: libraryTemplatesTable.id });
    const copy = (name: string, kind: string, originTemplateId: number | null = null) => ({
      tenantId,
      source: "kind",
      isKindDefault: false,
      version: 1,
      updatedAt: new Date(),
      name,
      baseKind: kind,
      cardKinds: [kind],
      adjustments: placeholderDocument(kind),
      originTemplateId,
      originVersion: originTemplateId ? 1 : null,
    });
    // Club copies taken before the library named templates readably.
    const rows = await db
      .insert(cardTemplatesTable)
      .values([
        copy("Bold Type teamList", "teamList"),
        copy("Broadcast Dark matchSummary", "matchSummary"),
        copy("Bold Type teamList (copy)", "teamList"),
        copy("Test Look milestone", "milestone", libIds[`${LOOK}/milestone`]!),
        copy("Test Look teamOfWeek", "teamOfWeek", legacyLib!.id),
      ])
      .returning({ id: cardTemplatesTable.id });
    const ids = rows.map((r) => r.id);

    const list = await me().get("/club-templates?includeSets=true");
    expect(list.status).toBe(200);
    const byId = new Map(
      (list.body.templates as { id: number; name: string }[]).map((t) => [t.id, t.name]),
    );
    expect(ids.map((id) => byId.get(id))).toEqual([
      "Bold Type Team List",
      "Broadcast Dark Match Summary",
      "Bold Type Team List (copy)",
      "Test Look Milestone",
      "Test Look Team of the Week",
    ]);

    const one = await me().get(`/club-templates/${ids[4]}`);
    expect(one.body.name).toBe("Test Look Team of the Week");
    expect(one.body.basedOn?.name).toBe("Test Look Team of the Week");

    // A duplicate stores the readable name, not the legacy one.
    const dup = await me().post(`/club-templates/${ids[0]}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body.name).toBe("Bold Type Team List (copy)");
    const [stored] = await db
      .select({ name: cardTemplatesTable.name })
      .from(cardTemplatesTable)
      .where(eq(cardTemplatesTable.id, dup.body.id as number));
    expect(stored?.name).toBe("Bold Type Team List (copy)");

    const bodies = await Promise.all([
      me().get("/club-templates?includeSets=true"),
      me().get("/template-library"),
      me().get("/template-library/looks"),
      me().get(`/template-library/${libIds[`${LOOK}/milestone`]}`),
      ...ids.map((id) => me().get(`/club-templates/${id}`)),
    ]);
    const names = bodies.flatMap((r) => namesIn(r.body));
    expect(names.length).toBeGreaterThan(ids.length);
    expect(names.filter((n) => KIND_KEY_IN_NAME.test(n))).toEqual([]);
  });
});
