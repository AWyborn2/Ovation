/**
 * After the night (plan 2026-12-23-001, Phase 6): publishing puts the winners
 * of every award revealed on the night on the website, marks the night
 * published (the presenter link stops), and drafts one announcement per
 * winner for review. Safe to repeat; a skipped reveal stays private; another
 * club can't touch it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import app from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  db,
  adminsTable,
  awardsTable,
  awardWinnersTable,
  awardPresentationsTable,
  socialDraftsTable,
  tenantsTable,
} from "@workspace/db";
import { invalidateTenantConfigCache } from "../lib/tenant";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";
import { winnerCard } from "./awards-nights";

const STAMP = Date.now();
const SEASON = 2095;

type Slide = { id: string; type: string; awardId?: number | null; skip: boolean };

describe("publish an awards night", () => {
  let scenario: VotingScenario;
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let otherAdminId: number;
  let otherCookie: string;
  let skippedAwardId: number;
  let deckId: number;
  const created: number[] = [];

  const winnerRows = (awardId: number) =>
    db
      .select()
      .from(awardWinnersTable)
      .where(and(eq(awardWinnersTable.awardId, awardId), eq(awardWinnersTable.season, SEASON)));
  const drafts = () =>
    db
      .select()
      .from(socialDraftsTable)
      .where(like(socialDraftsTable.sourceKey, `awards-night:${deckId}:%`));
  const publish = () =>
    request(app).post(`/api/awards-nights/${deckId}/publish`).set("Cookie", cookie);

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-awards-publish";
    scenario = await createVotingScenario({ playerCount: 2, rounds: [1], season: SEASON });
    // Kept off the website until the night.
    await db
      .update(awardsTable)
      .set({ published: false, title: "Club Champion" })
      .where(eq(awardsTable.id, scenario.awardId));
    await db.insert(awardWinnersTable).values({
      awardId: scenario.awardId,
      season: SEASON,
      playerId: scenario.playerIds[0],
      name: "Secret Winner",
      published: false,
      citation: "Carried the side all season.",
    });
    // Last season's winner of the same award: never touched by this night.
    await db.insert(awardWinnersTable).values({
      awardId: scenario.awardId,
      season: SEASON - 1,
      name: "Last Season",
      published: false,
    });
    const [skipped] = await db
      .insert(awardsTable)
      .values({ key: `skipped-${STAMP}`, title: "Skipped Award", published: false })
      .returning();
    skippedAwardId = skipped.id;
    await db.insert(awardWinnersTable).values({
      awardId: skippedAwardId,
      season: SEASON,
      name: "Not Tonight",
      published: false,
    });

    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `awards_pub_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;
    const [t] = await db
      .insert(tenantsTable)
      .values({ slug: `awards-pub-${STAMP}`, name: "Other", plan: "pro", centralClubId: 9993 })
      .returning();
    otherTenantId = t.id;
    invalidateTenantConfigCache(otherTenantId);
    const [other] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `awards_pub_other_${STAMP}`,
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
    // The skipped award's reveal was never shown.
    const slides = (res.body.slides as Slide[]).map((s) =>
      s.awardId === skippedAwardId ? { ...s, skip: true } : s,
    );
    await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides })
      .expect(200);
  });

  afterAll(async () => {
    await db
      .delete(socialDraftsTable)
      .where(like(socialDraftsTable.sourceKey, `awards-night:${deckId}:%`));
    if (created.length > 0) {
      await db.delete(awardPresentationsTable).where(inArray(awardPresentationsTable.id, created));
    }
    await db.delete(awardWinnersTable).where(eq(awardWinnersTable.awardId, skippedAwardId));
    await db.delete(awardsTable).where(eq(awardsTable.id, skippedAwardId));
    await scenario.cleanup();
    await db.delete(adminsTable).where(eq(adminsTable.id, otherAdminId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  it("won't publish a night still in draft", async () => {
    const res = await publish();
    expect(res.status).toBe(409);
    expect((await winnerRows(scenario.awardId))[0].published).toBe(false);
  });

  it("won't publish before the night", async () => {
    await db
      .update(awardPresentationsTable)
      .set({ status: "ready", eventDate: "2999-03-20" })
      .where(eq(awardPresentationsTable.id, deckId));
    const res = await publish();
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("2999-03-20");
    await db
      .update(awardPresentationsTable)
      .set({ eventDate: "2000-03-20" })
      .where(eq(awardPresentationsTable.id, deckId));
  });

  it("is invisible to another club's admin", async () => {
    await db
      .update(awardPresentationsTable)
      .set({ status: "presented" })
      .where(eq(awardPresentationsTable.id, deckId));
    const res = await request(app)
      .post(`/api/awards-nights/${deckId}/publish`)
      .set("x-tenant-id", String(otherTenantId))
      .set("Cookie", otherCookie);
    expect(res.status).toBe(404);
    expect((await winnerRows(scenario.awardId))[0].published).toBe(false);
  });

  it("publishes the night's winners and drafts a post for each, for review", async () => {
    const made = await request(app)
      .post(`/api/awards-nights/${deckId}/presenter-link`)
      .set("Cookie", cookie);
    const token = made.body.presenterToken as string;

    const res = await publish();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ winnersPublished: 1, awardsPublished: 1, draftsCreated: 1 });
    expect(res.body.night.status).toBe("published");
    expect((await winnerRows(scenario.awardId))[0].published).toBe(true);
    const [award] = await db.select().from(awardsTable).where(eq(awardsTable.id, scenario.awardId));
    expect(award.published).toBe(true);

    // Last season's winner of the same award is left as it was.
    const lastSeason = await db
      .select()
      .from(awardWinnersTable)
      .where(
        and(
          eq(awardWinnersTable.awardId, scenario.awardId),
          eq(awardWinnersTable.season, SEASON - 1),
        ),
      );
    expect(lastSeason[0].published).toBe(false);
    // The skipped reveal stays private.
    expect((await winnerRows(skippedAwardId))[0].published).toBe(false);
    const [skipped] = await db.select().from(awardsTable).where(eq(awardsTable.id, skippedAwardId));
    expect(skipped.published).toBe(false);

    // One draft, waiting for an admin, never auto-posted.
    const rows = await drafts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      engine: "awards",
      status: "awaiting_review",
      autoReadyAt: null,
      family: "achievements",
      // Linked to the winner's page, which a later photo re-pick reads.
      appPath: `/players/${scenario.playerIds[0]}`,
    });
    expect(rows[0].cardInput).toMatchObject({
      kind: "awardWinner",
      awardTitle: "Club Champion",
      seasonLabel: "2095/96",
      playerName: "Secret Winner",
      line: "Carried the side all season.",
    });

    // The presenter link stops once the night is published.
    expect((await request(app).get(`/api/awards-night-show/${token}`)).status).toBe(404);
  });

  it("is safe to repeat: nothing new, no duplicate drafts", async () => {
    const res = await publish();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ winnersPublished: 0, awardsPublished: 0, draftsCreated: 0 });
    expect(await drafts()).toHaveLength(1);
  });

  it("picks up a winner added since, on a second run", async () => {
    await db.insert(awardWinnersTable).values({
      awardId: scenario.awardId,
      season: SEASON,
      name: "Joint Winner",
      published: false,
      displayOrder: 1,
    });
    const res = await publish();
    expect(res.body).toMatchObject({ winnersPublished: 1, draftsCreated: 1 });
    expect(await drafts()).toHaveLength(2);
  });

  it("writes the card's line from the stat line or a short citation", () => {
    const award = { title: "Best Bowler", category: "Club awards" };
    const w = { name: "A", citation: "x".repeat(200), statLineOverride: null, photoUrl: null };
    expect(winnerCard(award, w, 2026)).toMatchObject({
      kind: "awardWinner",
      seasonLabel: "2026/27",
      category: "Club awards",
      line: null,
    });
    expect(
      winnerCard(
        award,
        {
          ...w,
          citation: "Great year.",
          statLineOverride: "41 wickets",
          photoUrl: "/objects/a.jpg",
        },
        2026,
      ),
    ).toMatchObject({ line: "41 wickets", photoUrl: null });
  });

  it("never brings back a post the admin dismissed", async () => {
    const [first] = await drafts();
    await db
      .update(socialDraftsTable)
      .set({ status: "dismissed" })
      .where(eq(socialDraftsTable.id, first.id));
    const res = await publish();
    expect(res.body.draftsCreated).toBe(0);
    const live = (await drafts()).filter((d) => d.status !== "dismissed");
    expect(live.map((d) => d.sourceKey)).not.toContain(first.sourceKey);
  });

  it("publishes a junior award's winner but drafts no post for it", async () => {
    const [junior] = await db
      .insert(awardsTable)
      .values({
        key: `junior-${STAMP}`,
        title: "Under 14 Champion",
        grade: "Under 14",
        published: false,
      })
      .returning();
    const [kid] = await db
      .insert(awardWinnersTable)
      .values({ awardId: junior.id, season: SEASON, name: "Young Star", published: false })
      .returning();
    const deck = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const slides = [
      ...(deck.body.slides as Slide[]),
      { id: "junior-reveal", type: "reveal", awardId: junior.id, notes: "", skip: false },
    ];
    await db
      .update(awardPresentationsTable)
      .set({ slides: slides as (typeof awardPresentationsTable.$inferInsert)["slides"] })
      .where(eq(awardPresentationsTable.id, deckId));
    try {
      const res = await publish();
      expect(res.body.winnersPublished).toBe(1);
      const [row] = await db
        .select()
        .from(awardWinnersTable)
        .where(eq(awardWinnersTable.id, kid.id));
      expect(row.published).toBe(true);
      expect((await drafts()).some((d) => d.sourceKey?.endsWith(`:winner:${kid.id}`))).toBe(false);
    } finally {
      await db.delete(awardWinnersTable).where(eq(awardWinnersTable.awardId, junior.id));
      await db.delete(awardsTable).where(eq(awardsTable.id, junior.id));
    }
  });

  it("keeps the award's chosen photo as a manual choice", async () => {
    const [w] = await db
      .insert(awardWinnersTable)
      .values({
        awardId: scenario.awardId,
        season: SEASON,
        name: "Photo Winner",
        published: false,
        displayOrder: 5,
        photoUrl: "/objects/club-photos/winner.jpg",
      })
      .returning();
    const res = await publish();
    expect(res.body.draftsCreated).toBe(1);
    const row = (await drafts()).find((d) => d.sourceKey?.endsWith(`:winner:${w.id}`));
    expect(row).toMatchObject({
      photoUrl: "/objects/club-photos/winner.jpg",
      photoSource: "manual",
      // No linked player: the post links to the awards board.
      appPath: "/honour-boards?tab=awards",
    });
    // The card input never carries the photo itself.
    expect((row!.cardInput as { photoUrl?: string | null }).photoUrl ?? null).toBeNull();
  });
});
