/**
 * The awards night show (plan 2026-12-23-001, Phase 4): rehearsal for admins at
 * any status, and the secret presenter link that serves the show with no
 * sign-in, only while ready or presented, only to its own club, and nothing a
 * slide doesn't print.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app, { logUrl } from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  db,
  adminsTable,
  awardsTable,
  awardWinnersTable,
  awardNomineesTable,
  awardPresentationsTable,
  tenantsTable,
} from "@workspace/db";
import { invalidateTenantConfigCache } from "../lib/tenant";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";

const STAMP = Date.now();
const SEASON = 2096;

type Slide = { id: string; type: string; awardId?: number | null; skip: boolean };

describe("awards night show", () => {
  let scenario: VotingScenario;
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let otherAdminId: number;
  let otherCookie: string;
  let deckId: number;
  let offDeckAwardId: number;
  const created: number[] = [];

  const setStatus = (status: string) =>
    db
      .update(awardPresentationsTable)
      .set({ status })
      .where(eq(awardPresentationsTable.id, deckId));

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-awards-night-show";
    scenario = await createVotingScenario({ playerCount: 2, rounds: [1], season: SEASON });
    await db
      .update(awardsTable)
      .set({ category: "Club awards", published: true, presenterName: "The President" })
      .where(eq(awardsTable.id, scenario.awardId));
    // Not yet on the public website: the show is where it is revealed.
    await db.insert(awardWinnersTable).values({
      awardId: scenario.awardId,
      season: SEASON,
      playerId: scenario.playerIds[0],
      name: "Secret Winner",
      published: false,
      citation: "Carried the side all season.",
    });
    // Another season's winner of the same award: never on this night.
    await db.insert(awardWinnersTable).values({
      awardId: scenario.awardId,
      season: SEASON - 1,
      playerId: scenario.playerIds[1],
      name: "Last Year Winner",
      published: true,
    });
    await db.insert(awardNomineesTable).values({
      awardId: scenario.awardId,
      season: SEASON,
      placing: 2,
      playerId: scenario.playerIds[1],
      name: "Close Second",
    });
    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `awards_show_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;

    const [t] = await db
      .insert(tenantsTable)
      .values({ slug: `awards-show-${STAMP}`, name: "Other", plan: "pro", centralClubId: 9992 })
      .returning();
    otherTenantId = t.id;
    invalidateTenantConfigCache(otherTenantId);
    const [other] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `awards_show_other_${STAMP}`,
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
    created.push(deckId);
    // An award that is made after the deck was built, so on no slide: never in the show.
    const [offDeck] = await db
      .insert(awardsTable)
      .values({ key: `off-deck-${STAMP}`, title: "Off Deck Award", published: false })
      .returning();
    offDeckAwardId = offDeck.id;
    await db.insert(awardWinnersTable).values({
      awardId: offDeckAwardId,
      season: SEASON,
      name: "Off Deck Winner",
      published: false,
    });
  });

  afterAll(async () => {
    if (created.length > 0) {
      await db.delete(awardPresentationsTable).where(inArray(awardPresentationsTable.id, created));
    }
    await db.delete(awardNomineesTable).where(eq(awardNomineesTable.awardId, scenario.awardId));
    await db.delete(awardWinnersTable).where(eq(awardWinnersTable.awardId, offDeckAwardId));
    await db.delete(awardsTable).where(eq(awardsTable.id, offDeckAwardId));
    await scenario.cleanup();
    await db.delete(adminsTable).where(eq(adminsTable.id, otherAdminId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  it("starts with no presenter link", async () => {
    const res = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    expect(res.body.presenterToken).toBeNull();
  });

  it("rehearses a draft for the club's admin, with only what the slides print", async () => {
    // Skip one slide: it must not reach the show.
    const deck = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const slides = (deck.body.slides as Slide[]).map((s) =>
      s.type === "thanks" ? { ...s, skip: true } : s,
    );
    await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides })
      .expect(200);

    const res = await request(app).get(`/api/awards-nights/${deckId}/show`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.status).toBe("draft");
    expect((res.body.slides as Slide[]).some((s) => s.type === "thanks")).toBe(false);
    const award = (res.body.awards as Array<Record<string, unknown>>).find(
      (a) => a.id === scenario.awardId,
    );
    expect(award).toMatchObject({
      title: expect.any(String),
      category: "Club awards",
      presenterName: "The President",
      winners: [expect.objectContaining({ name: "Secret Winner", citation: expect.any(String) })],
      nominees: [{ season: SEASON, placing: 2, name: "Close Second" }],
    });
    // Nothing the slides don't print: no other season, no award that is on no
    // slide, no player ids anywhere, no deck id.
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("Last Year Winner");
    expect(text).not.toContain("Off Deck");
    expect(text).not.toContain("playerId");
    expect(text).not.toContain("presenterToken");
    expect(res.body.id).toBeUndefined();
  });

  it("keeps each slide's animation and serves it to the show", async () => {
    const deck = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const slides = (deck.body.slides as Array<Slide & { transition?: string | null }>).map((s) =>
      s.type === "title" ? { ...s, transition: "zoom" } : s,
    );
    await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides })
      .expect(200);
    const res = await request(app).get(`/api/awards-nights/${deckId}/show`).set("Cookie", cookie);
    const title = (res.body.slides as Array<Slide & { transition?: string }>).find(
      (s) => s.type === "title",
    );
    expect(title?.transition).toBe("zoom");

    // An animation that does not exist is refused.
    const bad = slides.map((s) => (s.type === "title" ? { ...s, transition: "spin" } : s));
    await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides: bad })
      .expect(400);
  });

  it("serves the show from its secret link only while ready or presented", async () => {
    const made = await request(app)
      .post(`/api/awards-nights/${deckId}/presenter-link`)
      .set("Cookie", cookie);
    expect(made.status).toBe(200);
    const token = made.body.presenterToken as string;
    expect(token.length).toBeGreaterThanOrEqual(30);

    // Still a draft: the link answers like a wrong code.
    expect((await request(app).get(`/api/awards-night-show/${token}`)).status).toBe(404);

    await setStatus("ready");
    const live = await request(app).get(`/api/awards-night-show/${token}`);
    expect(live.status).toBe(200);
    expect(live.headers["cache-control"]).toBe("no-store");
    expect(live.headers["referrer-policy"]).toBe("no-referrer");
    expect(JSON.stringify(live.body)).toContain("Secret Winner");

    await setStatus("presented");
    expect((await request(app).get(`/api/awards-night-show/${token}`)).status).toBe(200);
    await setStatus("published");
    expect((await request(app).get(`/api/awards-night-show/${token}`)).status).toBe(404);
    await setStatus("ready");
  });

  it("answers 404 for a wrong, short or other club's code", async () => {
    const deck = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const token = deck.body.presenterToken as string;
    expect((await request(app).get(`/api/awards-night-show/${token}x`)).status).toBe(404);
    expect((await request(app).get(`/api/awards-night-show/abc`)).status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/awards-night-show/${token}`)
          .set("x-tenant-id", String(otherTenantId))
      ).status,
    ).toBe(404);
  });

  it("stops the old link when a new one is made, and turns off", async () => {
    const before = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const oldToken = before.body.presenterToken as string;
    const made = await request(app)
      .post(`/api/awards-nights/${deckId}/presenter-link`)
      .set("Cookie", cookie);
    const newToken = made.body.presenterToken as string;
    expect(newToken).not.toBe(oldToken);
    expect((await request(app).get(`/api/awards-night-show/${oldToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/awards-night-show/${newToken}`)).status).toBe(200);

    const off = await request(app)
      .delete(`/api/awards-nights/${deckId}/presenter-link`)
      .set("Cookie", cookie);
    expect(off.status).toBe(200);
    expect(off.body.presenterToken).toBeNull();
    expect((await request(app).get(`/api/awards-night-show/${newToken}`)).status).toBe(404);
  });

  it("needs an admin, of this club, for links and rehearsal", async () => {
    expect((await request(app).get(`/api/awards-nights/${deckId}/show`)).status).toBe(401);
    expect((await request(app).post(`/api/awards-nights/${deckId}/presenter-link`)).status).toBe(
      401,
    );
    const as = (r: request.Test) =>
      r.set("x-tenant-id", String(otherTenantId)).set("Cookie", otherCookie);
    expect((await as(request(app).get(`/api/awards-nights/${deckId}/show`))).status).toBe(404);
    expect(
      (await as(request(app).post(`/api/awards-nights/${deckId}/presenter-link`))).status,
    ).toBe(404);
    expect(
      (await as(request(app).delete(`/api/awards-nights/${deckId}/presenter-link`))).status,
    ).toBe(404);
    const [row] = await db
      .select()
      .from(awardPresentationsTable)
      .where(eq(awardPresentationsTable.id, deckId));
    expect(row.presenterToken).toBeNull();
  });

  it("leaves out an award slide whose award is gone or another club's", async () => {
    const deck = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    // Written straight to the table, as an older deck might hold them.
    const slides = [
      ...(deck.body.slides as Slide[]),
      { id: "gone", type: "reveal", awardId: 987654321, notes: "", skip: false },
    ];
    await db
      .update(awardPresentationsTable)
      .set({ slides: slides as (typeof awardPresentationsTable.$inferInsert)["slides"] })
      .where(eq(awardPresentationsTable.id, deckId));
    const res = await request(app).get(`/api/awards-nights/${deckId}/show`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect((res.body.slides as Slide[]).some((s) => s.id === "gone")).toBe(false);
    expect((res.body.slides as Slide[]).some((s) => s.awardId === scenario.awardId)).toBe(true);
  });

  it("never writes the presenter code to the request log", () => {
    expect(logUrl("/api/awards-night-show/abcDEF123_-xyz?x=1")).toBe(
      "/api/awards-night-show/[token]",
    );
    expect(logUrl("/present/abcDEF123_-xyz")).toBe("/present/[token]");
    expect(logUrl("/api/awards-nights/12/show")).toBe("/api/awards-nights/12/show");
  });

  it("keeps admin replies out of caches", async () => {
    const res = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
