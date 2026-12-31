import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import app from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import { db, adminsTable, awardPresentationsTable, tenantsTable } from "@workspace/db";
import { invalidateTenantConfigCache } from "../lib/tenant";

const STAMP = Date.now();
const SEASON = 2096;

/** Snapshot slides (a vote round, an achievement) and the achievements list. */
describe("awards night extras (integration)", () => {
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let otherAdminId: number;
  let otherCookie: string;
  let deckId: number;

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-for-extras";
    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `extras_admin_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;
    const [tenant] = await db
      .insert(tenantsTable)
      .values({ slug: `extras-other-${STAMP}`, name: "Other Club", centralClubId: 997 })
      .returning();
    otherTenantId = tenant.id;
    const [other] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `extras_other_${STAMP}`,
        displayName: "B",
        passwordHash: "x",
      })
      .returning();
    otherAdminId = other.id;
    otherCookie = `${SESSION_COOKIE}=${encodeSession({ adminId: other.id, issuedAt: Date.now() })}`;
    const res = await request(app)
      .post("/api/awards-nights")
      .set("Cookie", cookie)
      .send({ season: SEASON });
    expect(res.status).toBe(201);
    deckId = res.body.id;
  });

  afterAll(async () => {
    if (deckId) {
      await db.delete(awardPresentationsTable).where(eq(awardPresentationsTable.id, deckId));
    }
    await db.delete(adminsTable).where(eq(adminsTable.id, otherAdminId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  const slide = (over: Record<string, unknown>) => ({
    id: "s_x",
    type: "text",
    awardId: null,
    heading: "H",
    body: null,
    notes: "",
    skip: false,
    ...over,
  });

  it("keeps a snapshot on a vote round, and drops data from any other slide", async () => {
    const data = { kind: "voteRound", title: "Medal", grade: "A Grade", label: "Round 1" };
    const res = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({
        slides: [
          slide({ id: "s_a", type: "voteRound", data }),
          slide({ id: "s_b", type: "text", data: { smuggled: true } }),
          slide({ id: "s_c", type: "achievement", data: { kind: "century", playerName: "P" } }),
        ],
      });
    expect(res.status).toBe(200);
    const saved = res.body.slides as Array<{ id: string; data?: unknown }>;
    expect(saved.find((s) => s.id === "s_a")?.data).toEqual(data);
    expect(saved.find((s) => s.id === "s_b")?.data ?? null).toBeNull();
    expect(saved.find((s) => s.id === "s_c")?.data).toMatchObject({ kind: "century" });

    // The show serves the snapshot as saved.
    const show = await request(app).get(`/api/awards-nights/${deckId}/show`).set("Cookie", cookie);
    expect(
      (show.body.slides as Array<{ id: string; data?: unknown }>).find((s) => s.id === "s_a")?.data,
    ).toEqual(data);
  });

  it("refuses an achievement photo that is not one of the club's own", async () => {
    await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({
        slides: [
          slide({
            type: "achievement",
            data: { kind: "century", playerName: "P", photoUrl: "https://elsewhere.example/x.jpg" },
          }),
        ],
      })
      .expect(422);
  });

  it("refuses a snapshot too large to be a slide", async () => {
    await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides: [slide({ type: "voteRound", data: { blob: "x".repeat(13_000) } })] })
      .expect(400);
  });

  it("lists the season's achievements for the club's own deck only", async () => {
    const res = await request(app)
      .get(`/api/awards-nights/${deckId}/achievements`)
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    await request(app).get(`/api/awards-nights/${deckId}/achievements`).expect(401);
    await request(app)
      .get(`/api/awards-nights/${deckId}/achievements`)
      .set("x-tenant-id", String(otherTenantId))
      .set("Cookie", otherCookie)
      .expect(404);
  });
});
