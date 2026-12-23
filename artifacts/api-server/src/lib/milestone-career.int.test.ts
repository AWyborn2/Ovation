/**
 * The career stats line on a GAMES milestone card (Dec 2026), end to end on a
 * seeded central club: Create's milestone prefill (`GET /api/milestones`) and
 * the sweep's achievement draft both carry the player's club career up to and
 * including the milestone match, from the same club-scoped central lines the
 * player profile counts:
 *   - bounded by the match: a later season's runs, wickets and catches never
 *     reach an older milestone's card;
 *   - club side and senior only: a line for the opposition and a junior grade
 *     match add nothing;
 *   - the keeper rule's inputs: catches and stumpings apart;
 *   - a fill-in (crosswalk id 90000 and up) gets no career, and a private
 *     player gets no item at all;
 *   - the player's premierships, the count their player profile shows: the
 *     club's premiership team lists linked by GUID or by player id, each
 *     premiership once (#707).
 * Real-DB integration test (DATABASE_URL, with CENTRAL_DATABASE_URL on the
 * same CI DB); it writes its own central rows under club ids no other suite
 * uses and removes them.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import {
  db,
  milestoneBoardSettingsTable,
  playerIdMapTable,
  premiershipPlayersTable,
  premiershipsTable,
  socialDraftsTable,
  socialSettingsTable,
  tenantsTable,
} from "@workspace/db";
import app from "../app";
import { clearMilestonesCache } from "./milestones-cache";
import { invalidateTenantConfigCache } from "./tenant";
import { draftCentralAchievements } from "./central-achievements";
import { loadMilestoneCareers } from "./milestone-career";

const CLUB = 9971;
const OPP = 9972;
const BASE = 9_700_000 + (Date.now() % 50_000) * 100;
const LINE_BASE = BASE * 10;
const STAMP = Date.now();
const G_STAR = "99710000-0000-4000-8000-000000000001";
const G_FILL = "99710000-0000-4000-8000-000000000002";
const G_PRIV = "99710000-0000-4000-8000-000000000003";
const GUIDS = [G_STAR, G_FILL, G_PRIV];

/** Match ids: 1..49 the 2023/24 season, 50 the milestone (2024/25), 51 later, 60 a junior game. */
const M = (n: number) => BASE + n;
const MILESTONE = M(50);
const LATER = M(51);
const JUNIOR = M(60);

let tenantId: number;
let lineId = LINE_BASE;

async function match(id: number, season: string, grade: string, date: string) {
  await db.execute(sql`
    insert into central.matches (match_id, playhq_match_id, season, grade, grade_id, comp_type, round,
      match_date, venue, status, home_club_id, away_club_id, home_team, away_team, home_score,
      away_score, toss_winner_club_id, winner_club_id, result_text)
    values (${id}, ${`career-${id}`}, ${season}, ${grade}, 'g', 'One Day', '4', ${date},
      'Career Oval', 'Completed', ${CLUB}, ${OPP}, 'Career CC', 'Rivals CC', '7/210', '10/150',
      ${CLUB}, ${CLUB}, 'Career CC won')
  `);
}
const roster = (m: number, guid: string, club = CLUB) =>
  db.execute(sql`
    insert into central.match_rosters (id, match_id, club_id, team_name, participant_id, player_name)
    values (${lineId++}, ${m}, ${club}, 'x', ${guid}, 'x')
  `);
const bat = (m: number, guid: string, runs: number, notOut = false, club = CLUB) =>
  db.execute(sql`
    insert into central.match_batting (id, match_id, innings, club_id, team_name, bat_order,
      participant_id, player_name, runs, balls, fours, sixes, strike_rate, dismissal, dismissal_type, fielder)
    values (${lineId++}, ${m}, 1, ${club}, 'x', 3, ${guid}, 'x', ${runs}, ${runs}, 0, 0, 100,
      ${notOut ? "not out" : "b Bowler"}, ${notOut ? "not out" : "bowled"}, null)
  `);
const bowl = (m: number, guid: string, wickets: number, runs: number) =>
  db.execute(sql`
    insert into central.match_bowling (id, match_id, innings, club_id, team_name, participant_id,
      player_name, overs, maidens, runs, wickets, economy, wides, no_balls)
    values (${lineId++}, ${m}, 2, ${CLUB}, 'x', ${guid}, 'x', 8, 1, ${runs}, ${wickets}, 3.0, 0, 0)
  `);
const field = (m: number, guid: string, kind: "caught" | "stumped") =>
  db.execute(sql`
    insert into central.fielding (id, match_id, club_id, participant_id, player_name, kind)
    values (${lineId++}, ${m}, ${CLUB}, ${guid}, 'x', ${kind})
  `);

beforeAll(async () => {
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `career-${STAMP}`,
      centralClubId: CLUB,
      readsFromCentral: true,
      name: "Career Club",
      plan: "pro",
    })
    .returning();
  tenantId = t.id;
  invalidateTenantConfigCache(tenantId);
  // The board's games ladder starts at 50, as the sweep's does.
  await db.insert(milestoneBoardSettingsTable).values({
    tenantId,
    gamesTiers: [50],
    runsTiers: [100000],
    wicketsTiers: [100000],
  });
  await db.insert(playerIdMapTable).values([
    { tenantId, participantId: G_STAR, playerId: 41 },
    { tenantId, participantId: G_FILL, playerId: 90001 },
    { tenantId, participantId: G_PRIV, playerId: 43 },
  ]);
  for (const [guid, name, priv] of [
    [G_STAR, "Sam Keeper", 0],
    [G_FILL, "Fill In", 0],
    [G_PRIV, "Pat Private", 1],
  ] as const) {
    await db.execute(sql`
      insert into central.players (participant_id, display_name, is_private, current_club_id, first_season, last_season, matches)
      values (${guid}, ${name}, ${priv}, ${CLUB}, '2023/24', '2025/26', 51)
      on conflict (participant_id) do nothing
    `);
  }
  // 49 games in 2023/24, then the 50th (the milestone) in 2024/25.
  for (let n = 1; n <= 49; n++) {
    const day = String(((n - 1) % 28) + 1).padStart(2, "0");
    const month = n <= 28 ? "11" : "12";
    await match(M(n), "2023/24", "A Grade", `2023-${month}-${day}`);
    for (const g of GUIDS) await roster(M(n), g);
  }
  await match(MILESTONE, "2024/25", "A Grade", "2024-11-02");
  await match(LATER, "2025/26", "A Grade", "2025-11-01");
  await match(JUNIOR, "2023/24", "Under 16", "2023-10-01");
  for (const g of GUIDS) await roster(MILESTONE, g);
  // The keeper's career up to the milestone: 75*, 40, 12; 4/20 and 4/18;
  // three catches and a stumping before it, one catch in it.
  await bat(M(1), G_STAR, 75, true);
  await bat(M(2), G_STAR, 40);
  await bowl(M(3), G_STAR, 4, 20);
  await field(M(3), G_STAR, "caught");
  await bowl(M(4), G_STAR, 4, 18);
  await field(M(5), G_STAR, "stumped");
  await field(M(5), G_STAR, "caught");
  await field(M(5), G_STAR, "caught");
  await bat(MILESTONE, G_STAR, 12);
  await field(MILESTONE, G_STAR, "caught");
  // After the milestone: never on its card.
  await roster(LATER, G_STAR);
  await bat(LATER, G_STAR, 150, true);
  await bowl(LATER, G_STAR, 6, 10);
  await field(LATER, G_STAR, "caught");
  // Not the club's senior side: a junior game, and a line for the opposition.
  await roster(JUNIOR, G_STAR);
  await bat(JUNIOR, G_STAR, 99);
  await bat(M(6), G_STAR, 200, false, OPP);
  // The fill-in and the private player score too (never shown).
  await bat(M(7), G_FILL, 60);
  await bat(M(7), G_PRIV, 70);
  // Premierships on the club's own board: one listing the keeper by GUID, one
  // by player id (a hand-curated list), one by both (still one premiership),
  // and one the private player won (never read for anyone else).
  const prems = await db
    .insert(premiershipsTable)
    .values([
      { tenantId, year: 2020, grade: "A Grade", competition: "Peel", matchDate: "2020-03-15" },
      { tenantId, year: 2017, grade: "B Grade", competition: "Peel", matchDate: "2017-03-12" },
      { tenantId, year: 2016, grade: "A Grade", competition: "Peel", matchDate: null },
      { tenantId, year: 2015, grade: "A Grade", competition: "Peel", matchDate: null },
    ])
    .returning({ id: premiershipsTable.id });
  await db.insert(premiershipPlayersTable).values([
    { tenantId, premiershipId: prems[0]!.id, participantId: G_STAR, name: "Sam Keeper" },
    { tenantId, premiershipId: prems[1]!.id, playerId: 41, name: "Sam Keeper" },
    { tenantId, premiershipId: prems[2]!.id, participantId: G_STAR, name: "Sam Keeper" },
    { tenantId, premiershipId: prems[2]!.id, playerId: 41, name: "Sam Keeper", isCaptain: true },
    { tenantId, premiershipId: prems[3]!.id, participantId: G_PRIV, name: "Pat Private" },
  ]);
});

afterAll(async () => {
  for (const t of ["match_batting", "match_bowling", "match_rosters", "fielding"]) {
    await db.execute(
      sql.raw(`delete from central.${t} where id >= ${LINE_BASE} and id < ${LINE_BASE + 10_000}`),
    );
  }
  await db.execute(
    sql.raw(`delete from central.matches where match_id >= ${BASE} and match_id < ${BASE + 100}`),
  );
  await db.execute(
    sql`delete from central.players where participant_id in (${G_STAR}, ${G_FILL}, ${G_PRIV})`,
  );
  await db.delete(premiershipPlayersTable).where(eq(premiershipPlayersTable.tenantId, tenantId));
  await db.delete(premiershipsTable).where(eq(premiershipsTable.tenantId, tenantId));
  await db.delete(socialDraftsTable).where(eq(socialDraftsTable.tenantId, tenantId));
  await db.delete(socialSettingsTable).where(eq(socialSettingsTable.tenantId, tenantId));
  await db
    .delete(milestoneBoardSettingsTable)
    .where(eq(milestoneBoardSettingsTable.tenantId, tenantId));
  await db.delete(playerIdMapTable).where(eq(playerIdMapTable.tenantId, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
});

/** The keeper's career through the milestone match. */
const THROUGH_MILESTONE = {
  runs: 127,
  wickets: 8,
  catches: 4,
  stumpings: 1,
  highScore: "75*",
  bestBowling: "4/18",
};
/** The keeper's premierships, newest first (a final in March closes the season before). */
const PREMIERSHIPS = {
  premierships: 3,
  premiershipList: [
    { grade: "A Grade", season: "2019/20" },
    { grade: "B Grade", season: "2016/17" },
    { grade: "A Grade", season: "2015/16" },
  ],
};

describe("a games milestone's career, through the milestone match", () => {
  it("Create's milestone prefill: the board's games crossing carries the bounded career", async () => {
    clearMilestonesCache();
    const res = await request(app)
      .get("/api/milestones")
      .set("x-tenant-id", String(tenantId))
      .expect(200);
    const items = res.body.items as Array<Record<string, unknown>>;
    const star = items.find((i) => i.kind === "career" && i.playerName === "Sam Keeper");
    expect(star).toMatchObject({
      boardKey: "games",
      threshold: 50,
      value: 50,
      matchId: MILESTONE,
      playerId: 41,
      career: { ...THROUGH_MILESTONE, ...PREMIERSHIPS },
    });
    // A fill-in's crossing has no career; a private player has no item at all.
    const fill = items.find((i) => i.kind === "career" && i.playerId === 90001);
    if (fill) expect(fill.career).toBeNull();
    expect(items.some((i) => i.playerName === "Pat Private")).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain(G_PRIV);
  });

  it("the sweep's milestone draft carries the same career as card fields", async () => {
    const r = await draftCentralAchievements(tenantId, CLUB, [MILESTONE], new Date());
    expect(r.drafted).toBeGreaterThan(0);
    const drafts = await db
      .select()
      .from(socialDraftsTable)
      .where(eq(socialDraftsTable.tenantId, tenantId));
    const milestone = drafts.find(
      (d) =>
        d.subjectPlayerId === 41 && (d.cardInput as Record<string, unknown>).kind === "milestone",
    );
    expect(milestone, "the 50 games draft").toBeTruthy();
    expect(milestone!.cardInput).toMatchObject({
      kind: "milestone",
      milestoneLabel: "Games",
      currentValue: 50,
      careerRuns: 127,
      careerWickets: 8,
      careerCatches: 4,
      careerStumpings: 1,
      careerHighScore: "75*",
      careerBestBowling: "4/18",
      careerPremierships: 3,
      careerPremiershipList: "A Grade 2019/20 · B Grade 2016/17 · A Grade 2015/16",
    });
    // No draft for the fill-in or the private player.
    expect(drafts.some((d) => d.subjectPlayerId === 90001)).toBe(false);
    expect(drafts.some((d) => d.subjectPlayerId === 43)).toBe(false);
    expect(JSON.stringify(drafts)).not.toMatch(/Fill In|Pat Private/);
  });

  it("bounds by the match: through the later match the career grows; fill-ins and private players get none", async () => {
    const careers = await loadMilestoneCareers(tenantId, CLUB, [
      { key: "milestone", participantId: G_STAR, throughMatchId: MILESTONE },
      { key: "later", participantId: G_STAR, throughMatchId: LATER },
      { key: "early", participantId: G_STAR, throughMatchId: M(2) },
      { key: "junior", participantId: G_STAR, throughMatchId: JUNIOR },
      { key: "fill", participantId: G_FILL, throughMatchId: MILESTONE },
      { key: "private", participantId: G_PRIV, throughMatchId: MILESTONE },
    ]);
    expect(careers.get("milestone")).toEqual({ ...THROUGH_MILESTONE, ...PREMIERSHIPS });
    expect(careers.get("later")).toEqual({
      ...PREMIERSHIPS,
      runs: 277,
      wickets: 14,
      catches: 5,
      stumpings: 1,
      highScore: "150*",
      bestBowling: "6/10",
    });
    expect(careers.get("early")).toEqual({
      ...PREMIERSHIPS,
      runs: 115,
      wickets: 0,
      catches: 0,
      stumpings: 0,
      highScore: "75*",
      bestBowling: null,
    });
    // A junior match bounds nothing; fill-ins and private players have no career.
    expect(careers.has("junior")).toBe(false);
    expect(careers.has("fill")).toBe(false);
    expect(careers.has("private")).toBe(false);
  });
});

describe("the premierships line's count", () => {
  it("is the count the player's profile shows", async () => {
    const profile = await request(app)
      .get("/api/players/41")
      .set("x-tenant-id", String(tenantId))
      .expect(200);
    const careers = await loadMilestoneCareers(tenantId, CLUB, [
      { key: "milestone", participantId: G_STAR, throughMatchId: MILESTONE },
    ]);
    expect(profile.body.premiershipsWon).toBe(3);
    expect(careers.get("milestone")!.premierships).toBe(profile.body.premiershipsWon);
    expect(careers.get("milestone")!.premiershipList.map((p) => p.grade)).toEqual(
      profile.body.premierships.map((p: { grade: string }) => p.grade),
    );
  });
});
