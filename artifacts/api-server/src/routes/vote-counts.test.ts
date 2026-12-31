import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import ExcelJS from "exceljs";
import { and, eq } from "drizzle-orm";
import app from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  db,
  adminsTable,
  awardsTable,
  awardNomineesTable,
  awardVoteCountsTable,
  matchPlayerLinesTable,
  playerImagesTable,
  playersTable,
  tenantsTable,
} from "@workspace/db";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";
import { invalidateTenantConfigCache } from "../lib/tenant";

const GRADE = "A Grade";
const SEASON = 2097;
const STAMP = Date.now();

async function workbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet(GRADE);
  a.addRow(["PLAYERS", "VOTES", "R1", "R2", "R3"]);
  a.addRow(["WINNER_NAME", 7, 3, 3, 1]);
  a.addRow(["Runner Up *", 5, 2, 0, 3]);
  a.addRow(["Third Place", 9, 1, 0, 2]); // the sheet's total is wrong: 3
  a.addRow(["Total", 21, 6, 3, 6]);
  wb.addWorksheet("Tally").addRow(["Someone", 7]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("vote counts (integration)", () => {
  let scenario: VotingScenario;
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let otherAdminId: number;
  let otherCookie: string;
  let awardId: number;
  let countId: number;
  let winnerName: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-for-vote-counts";
    scenario = await createVotingScenario({
      grade: GRADE,
      season: SEASON,
      playerCount: 2,
      rounds: [1, 2],
    });
    const [p0] = scenario.playerIds;
    const [player] = await db.select().from(playersTable).where(eq(playersTable.id, p0));
    winnerName = `${player.givenName} ${player.surname}`.trim();
    await db
      .update(matchPlayerLinesTable)
      .set({ batted: true, runs: 40, notOut: false })
      .where(eq(matchPlayerLinesTable.playerId, p0));
    await db
      .insert(playerImagesTable)
      .values({ playerId: p0, imageUrl: `/objects/count-${STAMP}.jpg`, isDefault: true });

    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `count_admin_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;
    const [tenant] = await db
      .insert(tenantsTable)
      .values({ slug: `count-other-${STAMP}`, name: "Other Club", centralClubId: 998 })
      .returning();
    otherTenantId = tenant.id;
    const [other] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `count_other_${STAMP}`,
        displayName: "B",
        passwordHash: "x",
      })
      .returning();
    otherAdminId = other.id;
    otherCookie = `${SESSION_COOKIE}=${encodeSession({ adminId: other.id, issuedAt: Date.now() })}`;

    const res = await request(app)
      .post("/api/awards")
      .set("Cookie", cookie)
      .send({ key: `count-${STAMP}`, title: "Club Medal", mechanism: "count" });
    expect(res.status).toBe(201);
    awardId = res.body.id;
  });

  afterAll(async () => {
    if (awardId) await db.delete(awardsTable).where(eq(awardsTable.id, awardId));
    await db
      .delete(playerImagesTable)
      .where(eq(playerImagesTable.imageUrl, `/objects/count-${STAMP}.jpg`));
    await scenario.cleanup();
    await db.delete(adminsTable).where(eq(adminsTable.id, otherAdminId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  let sheet: { name: string; rounds: string[]; rows: { name: string; votes: number[] }[] };

  it("reads a workbook into previews and saves nothing", async () => {
    const res = await request(app)
      .post(`/api/awards/${awardId}/vote-counts/parse`)
      .set("Cookie", cookie)
      .attach("file", await workbook(), "medal.xlsx");
    expect(res.status).toBe(200);
    expect(res.body.skipped).toEqual(["Tally"]);
    expect(res.body.sheets).toHaveLength(1);
    sheet = res.body.sheets[0];
    expect(sheet).toMatchObject({ name: GRADE, rounds: ["R1", "R2", "R3"] });
    expect(sheet.rows[1]).toEqual({ name: "Runner Up", votes: [2, 0, 3] });
    expect(res.body.sheets[0].warnings).toEqual([
      "Third Place: the sheet says 9 votes, the rounds add up to 3.",
    ]);
    const stored = await db
      .select()
      .from(awardVoteCountsTable)
      .where(eq(awardVoteCountsTable.awardId, awardId));
    expect(stored).toHaveLength(0);
  });

  it("reads a PlayHQ csv, and refuses a file with no count", async () => {
    const csv = "Club Medal\nPLAYERS,VOTES,R1,GF\nA One,5,3,2\nTotal,5,3,2\n";
    const res = await request(app)
      .post(`/api/awards/${awardId}/vote-counts/parse`)
      .set("Cookie", cookie)
      .attach("file", Buffer.from(csv), "Wyllie Medal.csv");
    expect(res.body.sheets[0]).toMatchObject({ name: "Club Medal", rounds: ["R1", "GF"] });
    await request(app)
      .post(`/api/awards/${awardId}/vote-counts/parse`)
      .set("Cookie", cookie)
      .attach("file", Buffer.from("a,b\n1,2\n"), "x.csv")
      .expect(400);
  });

  it("saves a count per grade and replaces it on a second save", async () => {
    const rows = sheet.rows.map((r) => (r.name === "WINNER_NAME" ? { ...r, name: winnerName } : r));
    const body = { season: SEASON, grade: GRADE, rounds: sheet.rounds, rows };
    const first = await request(app)
      .put(`/api/awards/${awardId}/vote-counts`)
      .set("Cookie", cookie)
      .send(body);
    expect(first.status).toBe(200);
    countId = first.body.id;
    const second = await request(app)
      .put(`/api/awards/${awardId}/vote-counts`)
      .set("Cookie", cookie)
      .send(body);
    expect(second.body.id).toBe(countId);
    // The grade's spelling does not make a second count.
    const lower = await request(app)
      .put(`/api/awards/${awardId}/vote-counts`)
      .set("Cookie", cookie)
      .send({ ...body, grade: GRADE.toLowerCase() });
    expect(lower.body).toMatchObject({ id: countId, grade: GRADE });
    await request(app)
      .put(`/api/awards/${awardId}/vote-counts`)
      .set("Cookie", cookie)
      .send({ ...body, rows: [{ name: "Short", votes: [1] }] })
      .expect(400);
    const list = await request(app)
      .get(`/api/award-vote-counts?season=${SEASON}`)
      .set("Cookie", cookie);
    expect(list.body.filter((c: { awardId: number }) => c.awardId === awardId)).toMatchObject([
      { id: countId, awardTitle: "Club Medal", grade: GRADE },
    ]);
  });

  it("records the leader with votes, season figures and their photo, and the runners-up", async () => {
    const [p0] = scenario.playerIds;
    const res = await request(app)
      .post(`/api/award-vote-counts/${countId}/finalise`)
      .set("Cookie", cookie)
      .send({});
    expect(res.status).toBe(200);
    const winners = (res.body.winners as Array<Record<string, unknown>>).filter(
      (w) => w.season === SEASON,
    );
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({
      playerId: p0,
      name: winnerName,
      statLineOverride: "7 votes · 80 runs @ 40.00 · HS 40 · 2 games",
      photoUrl: `/objects/count-${STAMP}.jpg`,
    });
    const nominees = await db
      .select()
      .from(awardNomineesTable)
      .where(and(eq(awardNomineesTable.awardId, awardId), eq(awardNomineesTable.season, SEASON)));
    expect(nominees.map((n) => [n.placing, n.name, n.scoreLabel])).toEqual([
      [2, "Runner Up", "5 votes"],
      [3, "Third Place", "3 votes"],
    ]);
  });

  it("links each round to the club's match, and says why a round had no votes", async () => {
    const list = await request(app)
      .get(`/api/award-vote-counts?season=${SEASON}&awardId=${awardId}`)
      .set("Cookie", cookie);
    const links = list.body[0].roundLinks as Array<Record<string, unknown>>;
    // The season has matches for rounds 1 and 2 only. R3 has votes, so it is
    // a match the records lack, never a bye.
    expect(links.map((l) => [l.label, l.status, l.chosen])).toEqual([
      ["Round 1", "played", false],
      ["Round 2", "played", false],
      ["Round 3", "unlinked", false],
    ]);
    const options = await request(app)
      .get(`/api/award-vote-counts/${countId}/matches`)
      .set("Cookie", cookie);
    expect(options.status).toBe(200);
    expect(options.body).toHaveLength(2);
    expect(options.body[0].label).toMatch(/^Round 1 · /);
    const [first, second] = options.body.map((m: { id: number }) => m.id);

    // The admin says round 3 was really the round 1 match, and round 2 a bye.
    const set = await request(app)
      .put(`/api/award-vote-counts/${countId}/round-matches`)
      .set("Cookie", cookie)
      .send({ matchIds: [null, 0, first] });
    expect(set.status).toBe(200);
    expect(
      (set.body.roundLinks as Array<Record<string, unknown>>).map((l) => [
        l.matchId,
        l.status,
        l.chosen,
      ]),
    ).toEqual([
      [first, "played", false],
      [null, "bye", true],
      [first, "played", true],
    ]);

    // One entry per round, and only this club's own matches for the grade.
    await request(app)
      .put(`/api/award-vote-counts/${countId}/round-matches`)
      .set("Cookie", cookie)
      .send({ matchIds: [second] })
      .expect(400);
    await request(app)
      .put(`/api/award-vote-counts/${countId}/round-matches`)
      .set("Cookie", cookie)
      .send({ matchIds: [987654321, null, null] })
      .expect(422);
    // Another club can neither read nor set them.
    await request(app)
      .get(`/api/award-vote-counts/${countId}/matches`)
      .set("x-tenant-id", String(otherTenantId))
      .set("Cookie", otherCookie)
      .expect(404);
    await request(app)
      .put(`/api/award-vote-counts/${countId}/round-matches`)
      .set("x-tenant-id", String(otherTenantId))
      .set("Cookie", otherCookie)
      .send({ matchIds: [null, null, null] })
      .expect(404);

    // Back to the headings.
    const reset = await request(app)
      .put(`/api/award-vote-counts/${countId}/round-matches`)
      .set("Cookie", cookie)
      .send({ matchIds: [null, null, null] });
    expect(reset.body.roundLinks.every((l: { chosen: boolean }) => !l.chosen)).toBe(true);
  });

  it("refreshes the votes on the winner's line when a corrected count is recorded again", async () => {
    const before = await request(app)
      .get(`/api/award-vote-counts?season=${SEASON}&awardId=${awardId}`)
      .set("Cookie", cookie);
    const count = before.body[0];
    const rows = count.rows.map((r: { name: string; votes: number[] }) =>
      r.name === winnerName ? { ...r, votes: [3, 3, 3] } : r,
    );
    await request(app)
      .put(`/api/awards/${awardId}/vote-counts`)
      .set("Cookie", cookie)
      .send({ season: SEASON, grade: GRADE, rounds: count.rounds, rows })
      .expect(200);
    const res = await request(app)
      .post(`/api/award-vote-counts/${countId}/finalise`)
      .set("Cookie", cookie)
      .send({});
    const winners = (res.body.winners as Array<Record<string, unknown>>).filter(
      (w) => w.season === SEASON,
    );
    expect(winners[0].statLineOverride).toBe("9 votes · 80 runs @ 40.00 · HS 40 · 2 games");
  });

  it("records a named player who is not in the club's stats by name only", async () => {
    await request(app)
      .post(`/api/award-vote-counts/${countId}/finalise`)
      .set("Cookie", cookie)
      .send({ names: ["Nobody"] })
      .expect(422);
    const res = await request(app)
      .post(`/api/award-vote-counts/${countId}/finalise`)
      .set("Cookie", cookie)
      .send({ names: ["runner up"] });
    const winners = (res.body.winners as Array<Record<string, unknown>>).filter(
      (w) => w.season === SEASON,
    );
    expect(winners).toMatchObject([{ name: "Runner Up", statLineOverride: "5 votes" }]);
    expect(winners[0].playerId ?? null).toBeNull();
    expect(winners[0].photoUrl ?? null).toBeNull();
  });

  it("keeps another club out, and deletes a count", async () => {
    await request(app).get(`/api/award-vote-counts?season=${SEASON}`).expect(401);
    const as = (r: request.Test) =>
      r.set("x-tenant-id", String(otherTenantId)).set("Cookie", otherCookie);
    const list = await as(request(app).get(`/api/award-vote-counts?season=${SEASON}`));
    expect(list.body).toEqual([]);
    await as(request(app).post(`/api/award-vote-counts/${countId}/finalise`))
      .send({})
      .expect(404);
    await as(request(app).delete(`/api/award-vote-counts/${countId}`)).expect(404);
    await as(request(app).put(`/api/awards/${awardId}/vote-counts`))
      .send({ season: SEASON, grade: GRADE, rounds: ["R1"], rows: [{ name: "X", votes: [1] }] })
      .expect(404);
    await request(app)
      .delete(`/api/award-vote-counts/${countId}`)
      .set("Cookie", cookie)
      .expect(204);
  });
});
