import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  db,
  adminsTable,
  awardsTable,
  awardNomineesTable,
  awardWinnersTable,
  matchPlayerLinesTable,
  playerImagesTable,
  tenantsTable,
} from "@workspace/db";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";
import { invalidateTenantConfigCache } from "../lib/tenant";

const GRADE = "A Grade";
const SEASON = 2098;
const STAMP = Date.now();

/**
 * Stat awards end to end on the native read (tenant 1): six rounds, four
 * players. Batting, [runs per round] (a "*" is not out, "-" did not play):
 *   p0 Opener : 60 50 40 70 30 50   = 300 runs, 6 inns, avg 50.00
 *   p1 Cameo  : 90* 80  -  -  -  -  = 170 runs, 2 inns, 1 out, avg 170.00
 *   p2 Steady : 30* 40* 20 30 20 40 = 180 runs, 6 inns, 4 outs, avg 45.00
 *   p3 Bowler : took 3 wickets for 30 off 10 overs every round.
 */
describe("stat awards (integration)", () => {
  let scenario: VotingScenario;
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let otherAdminId: number;
  let otherCookie: string;
  let awardId: number;

  const rule = (over: Record<string, unknown> = {}) => ({
    metric: "battingAverage",
    includeFinals: false,
    minGamesPercent: 33.34,
    minGames: null,
    minRuns: 100,
    minWickets: null,
    fallback: "aggregate",
    ...over,
  });

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-for-stat-awards";
    scenario = await createVotingScenario({
      grade: GRADE,
      season: SEASON,
      playerCount: 4,
      rounds: [1, 2, 3, 4, 5, 6],
    });
    const [p0, p1, p2, p3] = scenario.playerIds;
    const bat: Array<[number, Array<[number, boolean] | null>]> = [
      [
        p0,
        [
          [60, false],
          [50, false],
          [40, false],
          [70, false],
          [30, false],
          [50, false],
        ],
      ],
      [p1, [[90, true], [80, false], null, null, null, null]],
      [
        p2,
        [
          [30, true],
          [40, true],
          [20, false],
          [30, false],
          [20, false],
          [40, false],
        ],
      ],
    ];
    for (const [playerId, scores] of bat) {
      for (const [i, score] of scores.entries()) {
        const where = and(
          eq(matchPlayerLinesTable.matchId, scenario.matchIds[i]),
          eq(matchPlayerLinesTable.playerId, playerId),
        );
        if (!score) await db.delete(matchPlayerLinesTable).where(where);
        else {
          await db
            .update(matchPlayerLinesTable)
            .set({ batted: true, runs: score[0], notOut: score[1] })
            .where(where);
        }
      }
    }
    await db
      .update(matchPlayerLinesTable)
      .set({ bowled: true, overs: "10", runsConceded: 30, wickets: 3 })
      .where(eq(matchPlayerLinesTable.playerId, p3));

    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `stat_admin_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;

    const [tenant] = await db
      .insert(tenantsTable)
      .values({ slug: `stat-other-${STAMP}`, name: "Other Club", centralClubId: 999 })
      .returning();
    otherTenantId = tenant.id;
    const [other] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `stat_other_${STAMP}`,
        displayName: "B",
        passwordHash: "x",
      })
      .returning();
    otherAdminId = other.id;
    otherCookie = `${SESSION_COOKIE}=${encodeSession({ adminId: other.id, issuedAt: Date.now() })}`;
  });

  afterAll(async () => {
    if (awardId) await db.delete(awardsTable).where(eq(awardsTable.id, awardId));
    await db
      .delete(playerImagesTable)
      .where(inArray(playerImagesTable.playerId, scenario.playerIds));
    await scenario.cleanup();
    await db.delete(adminsTable).where(eq(adminsTable.id, otherAdminId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  it("creates a stat award with its rule, and refuses a bad or missing rule", async () => {
    const base = { key: `stat-${STAMP}`, title: "Batting Average", mechanism: "stat" };
    await request(app).post("/api/awards").set("Cookie", cookie).send(base).expect(400);
    await request(app)
      .post("/api/awards")
      .set("Cookie", cookie)
      .send({ ...base, pointsGrade: GRADE, statRule: rule({ minGamesPercent: 400 }) })
      .expect(400);
    const res = await request(app)
      .post("/api/awards")
      .set("Cookie", cookie)
      .send({ ...base, pointsGrade: GRADE, statRule: rule() });
    expect(res.status).toBe(201);
    expect(res.body.statRule).toMatchObject({ metric: "battingAverage", minRuns: 100 });
    awardId = res.body.id;
  });

  it("ranks the season under the rule and explains who misses out", async () => {
    const res = await request(app)
      .get(`/api/awards/${awardId}/stat-leaderboard?season=${SEASON}`)
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ teamGames: 6, gamesNeeded: 2, tier: "qualified" });
    const list = res.body.candidates as Array<Record<string, unknown>>;
    // Cameo's 170.00 qualifies (2 games of the 2 needed, 170 runs): best average.
    expect(list.map((c) => c.value)).toEqual([170, 50, 45]);
    expect(list[0]).toMatchObject({ suggested: true, qualified: true, innings: 2, notOuts: 1 });
    expect(list[1].statLine).toBe("300 runs @ 50.00 · HS 70 · 6 innings · 6 games");
    // The bowler never batted, so is not on a batting list.
    expect(list).toHaveLength(3);
  });

  it("applies a changed rule: half the games keeps the two-game average out", async () => {
    await request(app)
      .patch(`/api/awards/${awardId}`)
      .set("Cookie", cookie)
      .send({ statRule: rule({ minGamesPercent: 50 }) })
      .expect(200);
    const res = await request(app)
      .get(`/api/awards/${awardId}/stat-leaderboard?season=${SEASON}`)
      .set("Cookie", cookie);
    expect(res.body.gamesNeeded).toBe(3);
    const list = res.body.candidates as Array<Record<string, unknown>>;
    expect(list.map((c) => [c.value, c.suggested])).toEqual([
      [50, true],
      [45, false],
      [170, false],
    ]);
    expect(list[2].reasons).toEqual(["Played 2 games, needs 3"]);
  });

  it("records the suggested winner with a stat line and runners-up, and keeps admin text", async () => {
    const [p0] = scenario.playerIds;
    // The winner has two photos; their default one goes on the slide.
    await db.insert(playerImagesTable).values([
      { playerId: p0, imageUrl: `/objects/stat-${STAMP}-a.jpg`, sortOrder: 0 },
      { playerId: p0, imageUrl: `/objects/stat-${STAMP}-b.jpg`, sortOrder: 1, isDefault: true },
    ]);
    const res = await request(app)
      .post(`/api/awards/${awardId}/stat-finalise`)
      .set("Cookie", cookie)
      .send({ season: SEASON });
    expect(res.status).toBe(200);
    const winners = (res.body.winners as Array<Record<string, unknown>>).filter(
      (w) => w.season === SEASON,
    );
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({
      playerId: p0,
      statLineOverride: "300 runs @ 50.00 · HS 70 · 6 innings · 6 games",
      photoUrl: `/objects/stat-${STAMP}-b.jpg`,
    });
    const nominees = await db
      .select()
      .from(awardNomineesTable)
      .where(eq(awardNomineesTable.awardId, awardId));
    // Only players who qualify are runners-up: the two-game 170.00 is not one.
    expect(nominees.map((n) => [n.placing, n.scoreLabel])).toEqual([[2, "45.00"]]);

    // A stat line this route wrote earlier is refreshed when recording again.
    await db
      .update(awardWinnersTable)
      .set({ statLineOverride: "250 runs @ 41.67 · HS 70 · 5 innings · 5 games" })
      .where(eq(awardWinnersTable.awardId, awardId));
    await request(app)
      .post(`/api/awards/${awardId}/stat-finalise`)
      .set("Cookie", cookie)
      .send({ season: SEASON, candidateKeys: [`p:${p0}`, `p:${p0}`] })
      .expect(200);
    const refreshed = await db
      .select()
      .from(awardWinnersTable)
      .where(eq(awardWinnersTable.awardId, awardId));
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0].statLineOverride).toBe("300 runs @ 50.00 · HS 70 · 6 innings · 6 games");

    // An admin's own words survive recording again.
    await db
      .update(awardWinnersTable)
      .set({ citation: "A fine season.", statLineOverride: "My own line" })
      .where(eq(awardWinnersTable.awardId, awardId));
    await request(app)
      .post(`/api/awards/${awardId}/stat-finalise`)
      .set("Cookie", cookie)
      .send({ season: SEASON })
      .expect(200);
    const [again] = await db
      .select()
      .from(awardWinnersTable)
      .where(eq(awardWinnersTable.awardId, awardId));
    expect(again).toMatchObject({ citation: "A fine season.", statLineOverride: "My own line" });
  });

  it("records the admin's own pick from the list, and refuses a key that is not on it", async () => {
    const [, , p2] = scenario.playerIds;
    await request(app)
      .post(`/api/awards/${awardId}/stat-finalise`)
      .set("Cookie", cookie)
      .send({ season: SEASON, candidateKeys: ["p:999999999"] })
      .expect(422);
    const res = await request(app)
      .post(`/api/awards/${awardId}/stat-finalise`)
      .set("Cookie", cookie)
      .send({ season: SEASON, candidateKeys: [`p:${p2}`] });
    expect(res.status).toBe(200);
    const winners = (res.body.winners as Array<Record<string, unknown>>).filter(
      (w) => w.season === SEASON,
    );
    expect(winners.map((w) => w.playerId)).toEqual([p2]);
    // No photo of this player: the slide shows the name only.
    expect(winners[0].photoUrl ?? null).toBeNull();
  });

  it("ranks a bowling award from the same season", async () => {
    await request(app)
      .patch(`/api/awards/${awardId}`)
      .set("Cookie", cookie)
      .send({ statRule: rule({ metric: "wickets", minRuns: null, minWickets: 10 }) })
      .expect(200);
    const res = await request(app)
      .get(`/api/awards/${awardId}/stat-leaderboard?season=${SEASON}`)
      .set("Cookie", cookie);
    const list = res.body.candidates as Array<Record<string, unknown>>;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      value: 18,
      suggested: true,
      statLine: "18 wickets @ 10.00 · 60.0 overs · 6 games",
    });
  });

  it("clears the rule when the award stops being a stat award", async () => {
    const res = await request(app)
      .patch(`/api/awards/${awardId}`)
      .set("Cookie", cookie)
      .send({ mechanism: "manual" });
    expect(res.body.statRule).toBeNull();
    await request(app)
      .get(`/api/awards/${awardId}/stat-leaderboard?season=${SEASON}`)
      .set("Cookie", cookie)
      .expect(409);
  });

  it("needs an admin of this club", async () => {
    await request(app).get(`/api/awards/${awardId}/stat-leaderboard?season=${SEASON}`).expect(401);
    // Another club's admin, in their own club, cannot see or record this award.
    const as = (r: request.Test) =>
      r.set("x-tenant-id", String(otherTenantId)).set("Cookie", otherCookie);
    await as(request(app).get(`/api/awards/${awardId}/stat-leaderboard?season=${SEASON}`)).expect(
      404,
    );
    await as(request(app).post(`/api/awards/${awardId}/stat-finalise`))
      .send({ season: SEASON })
      .expect(404);
  });
});
