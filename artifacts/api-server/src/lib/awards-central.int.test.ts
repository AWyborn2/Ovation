/**
 * Points and voted awards for a central-read club (awards-night plan U0a,
 * U0b, U0d). Before this, the points tally, the voting rounds and the player
 * names all read the native tables, so every club except Halls Head got an
 * empty leaderboard, no players to vote for and "#id" names. Real-DB integration test (DATABASE_URL, with
 * CENTRAL_DATABASE_URL on the same CI DB); it writes its own central rows
 * under club ids no other suite uses and removes them.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  db,
  clubHistoryBoundariesTable,
  playerIdMapTable,
  tenantsTable,
  type AwardPointsConfigRow,
} from "@workspace/db";
import { invalidateTenantConfigCache } from "./tenant";
import { computeLeaderboard } from "./points";
import { countRoundsPlayed, loadPlayerNames, loadRoundsForGrade } from "./voting";

const CLUB = 9961;
const OPP = 9962;
const BASE = 9_600_000 + (Date.now() % 50_000) * 10;
const STAMP = Date.now();
const G_LINKED = "99610000-0000-4000-8000-000000000001";
const G_UNLINKED = "99610000-0000-4000-8000-000000000002";
const G_PRIVATE = "99610000-0000-4000-8000-000000000003";
const G_ROSTER = "99610000-0000-4000-8000-000000000004";
const G_OPP = "99610000-0000-4000-8000-000000000005";
const G_FILLIN = "99610000-0000-4000-8000-000000000006";
const ALL = [G_LINKED, G_UNLINKED, G_PRIVATE, G_ROSTER, G_OPP, G_FILLIN];

let tenantId: number;
let lineId = BASE * 10;

async function match(id: number, round: string, status: string) {
  await db.execute(sql`
    insert into central.matches (match_id, playhq_match_id, season, grade, grade_id, comp_type, round,
      match_date, venue, status, home_club_id, away_club_id, home_team, away_team, home_score,
      away_score, toss_winner_club_id, winner_club_id, result_text)
    values (${id}, ${`pts-${id}`}, '2026/27', 'A Grade', 'grade-a', 'One Day', ${round}, '2026-11-01',
      'Points Oval', ${status}, ${CLUB}, ${OPP}, 'Points CC', 'Rivals CC', '7/210', '10/150', ${CLUB},
      ${CLUB}, 'Points CC won')
  `);
}

async function bat(matchId: number, club: number, guid: string, runs: number) {
  await db.execute(sql`
    insert into central.match_batting (id, match_id, innings, club_id, team_name, bat_order,
      participant_id, player_name, runs, balls, fours, sixes, strike_rate, dismissal, dismissal_type, fielder)
    values (${lineId++}, ${matchId}, 1, ${club}, 'x', 1, ${guid}, 'x', ${runs}, ${runs}, 0, 0, 100,
      'bowled', 'bowled', null)
  `);
}

async function bowl(matchId: number, guid: string, wickets: number) {
  await db.execute(sql`
    insert into central.match_bowling (id, match_id, innings, club_id, team_name, participant_id, player_name,
      overs, maidens, runs, wickets, economy, wides, no_balls)
    values (${lineId++}, ${matchId}, 2, ${CLUB}, 'x', ${guid}, 'x', 10, 0, 40, ${wickets}, 4, 0, 0)
  `);
}

const config = (over: Partial<AwardPointsConfigRow> = {}): AwardPointsConfigRow => ({
  id: 1,
  awardId: 1,
  season: 2026,
  includeFinals: false,
  leaderboardVisible: true,
  runsEnabled: true,
  runsValue: 1,
  wicketsEnabled: true,
  wicketsValue: 20,
  catchesEnabled: false,
  catchesValue: 0,
  stumpingsEnabled: false,
  stumpingsValue: 0,
  runOutsEnabled: false,
  runOutsValue: 0,
  gamesEnabled: false,
  gamesValue: 0,
  fiftiesEnabled: false,
  fiftiesValue: 0,
  hundredsEnabled: false,
  hundredsValue: 0,
  fiveWicketsEnabled: false,
  fiveWicketsValue: 0,
  finalisedAt: null,
  createdAt: new Date(),
  ...over,
});

beforeAll(async () => {
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `points-${STAMP}`,
      centralClubId: CLUB,
      readsFromCentral: true,
      name: "Points Club",
      plan: "pro",
    })
    .returning();
  tenantId = t.id;
  invalidateTenantConfigCache(tenantId);
  await db.insert(playerIdMapTable).values([
    { tenantId, participantId: G_LINKED, playerId: 51 },
    { tenantId, participantId: G_PRIVATE, playerId: 53 },
    { tenantId, participantId: G_ROSTER, playerId: 54 },
    // A fill-in (crosswalk id >= 90000): never earns points or votes.
    { tenantId, participantId: G_FILLIN, playerId: 90_001 },
  ]);
  for (const [guid, name, priv] of [
    [G_LINKED, "Lee Linked", 0],
    [G_UNLINKED, "Una Unlinked", 0],
    [G_PRIVATE, "Pat Private", 1],
    [G_ROSTER, "Rory Roster", 0],
    [G_OPP, "Otto Opponent", 0],
    [G_FILLIN, "Fil Fillin", 0],
  ] as const) {
    await db.execute(sql`
      insert into central.players (participant_id, display_name, is_private, current_club_id, first_season, last_season, matches)
      values (${guid}, ${name}, ${priv}, ${CLUB}, '2026/27', '2026/27', 1)
      on conflict (participant_id) do nothing
    `);
  }

  // Round 1: the regular-season match that counts.
  await match(BASE, "1", "Completed");
  await bat(BASE, CLUB, G_LINKED, 60);
  await bowl(BASE, G_LINKED, 5);
  await bat(BASE, CLUB, G_UNLINKED, 120);
  await bat(BASE, CLUB, G_PRIVATE, 10);
  await bat(BASE, OPP, G_OPP, 300); // the other side: never this club's points
  await bat(BASE, CLUB, G_FILLIN, 250); // would top the board if fill-ins counted
  await db.execute(sql`
    insert into central.match_rosters (id, match_id, club_id, team_name, participant_id, player_name)
    values (${lineId++}, ${BASE}, ${CLUB}, 'x', ${G_ROSTER}, 'x')
  `);
  // A Grand Final: counts only with includeFinals.
  await match(BASE + 1, "Grand Final", "Completed");
  await bat(BASE + 1, CLUB, G_LINKED, 80);
  // An abandoned match: never counts.
  await match(BASE + 2, "2", "Abandoned");
  await bat(BASE + 2, CLUB, G_UNLINKED, 200);
});

afterAll(async () => {
  for (const t of ["match_batting", "match_bowling", "match_rosters", "matches"]) {
    await db.execute(
      sql.raw(`delete from central.${t} where match_id >= ${BASE} and match_id < ${BASE + 10}`),
    );
  }
  await db.execute(
    sql`delete from central.players where participant_id in ${sql.raw(
      `(${ALL.map((g) => `'${g}'`).join(", ")})`,
    )}`,
  );
  await db.delete(playerIdMapTable).where(eq(playerIdMapTable.tenantId, tenantId));
  await db
    .delete(clubHistoryBoundariesTable)
    .where(eq(clubHistoryBoundariesTable.tenantId, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  invalidateTenantConfigCache(tenantId);
});

describe("computeLeaderboard for a central-read club", () => {
  it("tallies the club's own lines, skipping finals, abandoned matches and the opposition", async () => {
    const { entries, winners, winnerPlayerIds } = await computeLeaderboard(
      config(),
      "A Grade",
      tenantId,
    );
    const byName = new Map(entries.map((e) => [e.name, e]));

    // 60 runs + 5 wickets x 20 = 160.
    expect(byName.get("Lee Linked")).toMatchObject({
      playerId: 51,
      points: 160,
      runs: 60,
      wickets: 5,
      games: 1,
      fifties: 1,
      fiveWickets: 1,
    });
    // The abandoned 200 never counts.
    expect(byName.get("Una Unlinked")).toMatchObject({ playerId: 0, runs: 120, hundreds: 1 });
    // A private player keeps their place but not their name, and is never linked.
    expect(byName.get("Private Player")).toMatchObject({ playerId: 0, runs: 10 });
    expect(byName.has("Pat Private")).toBe(false);
    // On the team sheet with no line: a game, no points.
    expect(byName.get("Rory Roster")).toMatchObject({ playerId: 54, games: 1, points: 0 });
    expect(byName.has("Otto Opponent")).toBe(false);
    expect(byName.has("Fil Fillin")).toBe(false);

    expect(winners).toEqual([{ playerId: 51, name: "Lee Linked" }]);
    expect(winnerPlayerIds).toEqual([51]);
  });

  it("adds finals when the config includes them", async () => {
    const { entries } = await computeLeaderboard(
      config({ includeFinals: true }),
      "A Grade",
      tenantId,
    );
    const lee = entries.find((e) => e.name === "Lee Linked")!;
    expect([lee.runs, lee.games, lee.points]).toEqual([140, 2, 240]);
  });

  it("returns an unlinked leader by name, outside the id-space check", async () => {
    const { winners, winnerPlayerIds } = await computeLeaderboard(
      config({ wicketsEnabled: false }),
      "A Grade",
      tenantId,
    );
    expect(winners).toEqual([{ playerId: null, name: "Una Unlinked" }]);
    expect(winnerPlayerIds).toEqual([]);
  });

  it("tallies nothing before the club's history boundary", async () => {
    // Central from 2027 on: 2026 comes from the club's own season totals,
    // which can't be tallied match by match.
    await db
      .insert(clubHistoryBoundariesTable)
      .values({ tenantId, grade: null, startSeason: 2027 });
    try {
      const { entries } = await computeLeaderboard(config(), "A Grade", tenantId);
      expect(entries).toEqual([]);
    } finally {
      await db
        .delete(clubHistoryBoundariesTable)
        .where(eq(clubHistoryBoundariesTable.tenantId, tenantId));
    }
  });

  it("is empty for a grade the club didn't play", async () => {
    const { entries } = await computeLeaderboard(config(), "B Grade", tenantId);
    expect(entries).toEqual([]);
  });
});

describe("3-2-1 voting for a central-read club", () => {
  it("lists regular-season rounds with the club's linked players only", async () => {
    const rounds = await loadRoundsForGrade(tenantId, "A Grade", 2026);
    // The Grand Final (no round number) and the abandoned round 2 are not votable.
    expect(rounds.map((r) => r.round)).toEqual([1]);
    expect(rounds[0].matchId).toBe(BASE);
    // Unlinked and opposition players have no club id to vote for.
    expect(rounds[0].players).toEqual([
      { playerId: 51, name: "Lee Linked" },
      { playerId: 53, name: "Private Player" },
      { playerId: 54, name: "Rory Roster" },
    ]);
  });

  it("counts played rounds from central", async () => {
    expect(await countRoundsPlayed(tenantId, ["A Grade"], 2026)).toBe(1);
    expect(await countRoundsPlayed(tenantId, ["B Grade"], 2026)).toBe(0);
  });

  it("names players from the club's identity space, never the native table", async () => {
    const names = await loadPlayerNames(tenantId, [51, 53, 999_999]);
    expect(names.get(51)).toBe("Lee Linked");
    expect(names.get(53)).toBe("Private Player");
    expect(names.has(999_999)).toBe(false);
  });
});
