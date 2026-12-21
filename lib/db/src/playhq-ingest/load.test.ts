import { describe, expect, it } from "vitest";

import {
  JUNIOR_RE,
  diffFixture,
  dropJuniorGrades,
  oversToBalls,
  rowsFromDump,
  upsertSql,
  type Dump,
  type LoadRows,
} from "./load";

// Shapes below mirror what play.cricket.com.au returned on 22 Sep 2026 (see
// .claude/skills/playcricket-stats-scraper/references/endpoints.md).
const ORG = "4559f1b9-86d8-eb11-a7ad-2818780da0cc";
const PCAI = "c65c0bb8-87d8-eb11-a7ad-2818780da0cc";
const GRADE = "1afe6794-5675-4123-ae59-b7a03e5a03f9";
const SEASON = "a826b403-b813-4318-9805-5bbe4cf7f238";
const MATCH = "36034fa2-724e-40d8-9c40-2a45d0ecb74e";
const INNINGS = "ab3f9756-45d4-4c57-a17e-9c1f22d2aabf";
const HH_TEAM = "7e4a9418-4b7b-4a4a-ac88-687b9f344dfd";
const MCC_TEAM = "11f2fd23-2ab1-4927-a3bc-6dffea033578";
const MANUEL = "e571c273-88b7-46f8-a3e3-ec8fc5013d75";

function dump(): Dump {
  const at = "2026-09-22T05:15:40.000Z";
  return {
    version: "2.0.0",
    exportedAt: "2026-09-22T05:20:00.000Z",
    records: [
      {
        key: "plan:x",
        kind: "plan",
        id: "2026-09-22T05:15:36.365Z",
        meta: { orgId: ORG },
        fetchedAt: at,
        data: { orgId: ORG, seasons: ["Summer 2025/26"] },
      },
      {
        key: `grade:${GRADE}`,
        kind: "grade",
        id: GRADE,
        meta: { gradeId: GRADE, seasonId: SEASON },
        fetchedAt: at,
        data: {
          gradeId: GRADE,
          gradeName: "A Grade Wyllie Cup",
          seasonId: SEASON,
          seasonName: "Summer 2025/26",
          ownerOrgId: PCAI,
          ownerOrgName: "Peel Cricket Association Inc.",
          ownerOrgShort: "PCAI",
          teamIds: [HH_TEAM],
          teamNames: ["A Grade"],
          viaTeams: true,
        },
      },
      {
        key: `matches:${GRADE}`,
        kind: "matches",
        id: GRADE,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: {
          matches: [
            {
              id: MATCH,
              status: "COMPLETED",
              statusId: 3,
              matchType: "One Day",
              matchTypeId: 2,
              resultText: "MCC Senior Men A Grade won by 6 wickets",
              round: { id: "r1", name: "Round 2", shortName: "R2" },
              matchSchedule: [{ matchDay: 1, startDateTime: "2025-10-11T12:00:00.0000000+08:00" }],
              venue: {
                name: "Peelwood Reserve",
                suburb: "HALLS HEAD",
                stateName: "WA",
                postCode: "6210",
                playingSurface: { name: "Oval 1 - Turf", latitude: -32.5, longitude: 115.7 },
              },
              teams: [
                {
                  id: HH_TEAM,
                  displayName: "Halls Head A Grade",
                  isHome: true,
                  isWinner: false,
                  scoreText: "189",
                  oversBowled: 43.3,
                  owningOrganisation: {
                    id: ORG,
                    name: "Halls Head Cricket Club",
                    shortName: "HHCC",
                  },
                },
                {
                  id: MCC_TEAM,
                  displayName: "MCC Senior Men A Grade",
                  isHome: false,
                  isWinner: true,
                  scoreText: "4-190",
                  oversBowled: 38,
                  owningOrganisation: {
                    id: "634939ca-87d8-eb11-a7ad-2818780da0cc",
                    name: "Mandurah Cricket Club",
                    shortName: "MCC",
                  },
                },
              ],
            },
          ],
        },
      },
      {
        key: `rounds:${GRADE}`,
        kind: "rounds",
        id: GRADE,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: {
          grade: { id: GRADE, name: "A Grade Wyllie Cup", currentRoundId: "r-1" },
          rounds: [
            {
              id: "11111111-0000-4000-8000-000000000001",
              name: "Round 1",
              shortName: "R1",
              isFinalsRound: false,
            },
            {
              id: "11111111-0000-4000-8000-000000000002",
              name: "Semi Final",
              shortName: "SF",
              isFinalsRound: true,
            },
            {
              id: "11111111-0000-4000-8000-000000000003",
              name: "Grand Final",
              shortName: "GF",
              isFinalsRound: true,
            },
            { name: "no id: skipped", isFinalsRound: true },
          ],
        },
      },
      {
        key: `ladder:${GRADE}`,
        kind: "ladder",
        id: GRADE,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: {
          grade: {
            id: GRADE,
            name: "A Grade Wyllie Cup",
            organisation: { id: PCAI, name: "Peel Cricket Association Inc.", shortName: "PCAI" },
          },
          ladders: [
            {
              name: "One Day",
              pools: [
                {
                  teams: [
                    {
                      id: HH_TEAM,
                      displayName: "Halls Head A Grade",
                      rank: 3,
                      includesAdjustments: false,
                      includesUnofficial: false,
                      owningOrganisation: { id: ORG },
                      ladderData: [
                        { id: "played", val: 18 },
                        { id: "competitionPoints", val: 84 },
                        { id: "netRunRate", val: 0.512 },
                        { id: "won", val: 11 },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        key: `batting:${GRADE}`,
        kind: "batting",
        id: GRADE,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: [
          {
            id: MANUEL,
            name: "Manuel, Jack",
            shortName: "J Manuel",
            organisation: { id: ORG, name: "Halls Head Cricket Club" },
            statistics: { matches: 20, battingAggregate: 790 },
          },
        ],
      },
      {
        key: `fielding:${GRADE}`,
        kind: "fielding",
        id: GRADE,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: [
          {
            id: MANUEL,
            name: "Manuel, Jack",
            shortName: "J Manuel",
            organisation: { id: ORG, name: "Halls Head Cricket Club" },
            statistics: { matches: 20, fieldingTotalCatches: 9 },
          },
        ],
      },
      {
        key: `scorecard:${MATCH}`,
        kind: "scorecard",
        id: MATCH,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: {
          id: MATCH,
          status: "COMPLETED",
          isBallByBall: true,
          grade: { id: GRADE, name: "A Grade Wyllie Cup" },
          matchSummary: { resultText: "MCC Senior Men A Grade won by 6 wickets", teams: [] },
          teams: [{ id: HH_TEAM, name: "A Grade" }],
          innings: [
            {
              id: INNINGS,
              name: "1st Innings - Halls Head A Grade",
              inningsNumber: 1,
              inningsOrder: 1,
              battingTeamId: HH_TEAM,
              runsScored: 189,
              numberOfWicketsFallen: 10,
              oversBowled: 43.3,
              isDeclared: false,
              inningsCloseType: "All Out",
              totalExtras: 19,
              batting: [
                {
                  participantId: MANUEL,
                  playerShortName: "J Manuel",
                  batInstance: 1,
                  batOrder: 2,
                  runsScored: 72,
                  ballsFaced: 60,
                  foursScored: 3,
                  sixesScored: 5,
                  strikeRate: "120.00",
                  dismissalText: "c: B Brittain",
                  dismissalType: "Caught",
                  dismissalTypeId: 2,
                },
              ],
              bowling: [
                {
                  participantId: "bowler-1",
                  playerShortName: "B Brittain",
                  bowlOrder: 1,
                  oversBowled: 8.4,
                  maidensBowled: 1,
                  runsConceded: 30,
                  wicketsTaken: 2,
                  economy: "3.46",
                  wideBalls: 2,
                  noBalls: 0,
                },
              ],
              fielding: [
                {
                  participantId: "bowler-1",
                  playerShortName: "B Brittain",
                  catches: 1,
                  wicketKeeperCatches: 0,
                  totalCatches: 1,
                  stumpings: 0,
                  runOuts: 0,
                  assistedRunOuts: 0,
                  unassistedRunOuts: 0,
                },
              ],
              fallOfWickets: [
                { order: 1, participantId: MANUEL, playerShortName: "J Manuel", runs: 72 },
              ],
            },
          ],
        },
      },
      {
        key: `balls:${MATCH}`,
        kind: "balls",
        id: MATCH,
        meta: { gradeId: GRADE },
        fetchedAt: at,
        data: {
          teams: [
            { id: HH_TEAM, displayName: "Halls Head A Grade", owningOrganisation: { id: ORG } },
          ],
          innings: [
            {
              id: INNINGS,
              inningsNumber: 1,
              battingTeamId: HH_TEAM,
              balls: [
                {
                  id: "ball-1",
                  overNumber: 0,
                  ballNumber: 1,
                  ballDisplayNumber: 1,
                  strikerParticipantId: MANUEL,
                  bowlerParticipantId: "bowler-1",
                  runsBat: 4,
                  wides: 0,
                  progressRuns: 4,
                  progressWickets: 0,
                  progressScore: "0-4",
                  shortDescription: "4",
                },
                {
                  id: "ball-2",
                  overNumber: 9,
                  ballNumber: 4,
                  ballDisplayNumber: 4,
                  strikerParticipantId: MANUEL,
                  bowlerParticipantId: "bowler-1",
                  runsBat: 0,
                  dismissedParticipantId: MANUEL,
                  dismissalType: "Caught",
                  dismissalTypeId: 2,
                  fielderParticipantId: "bowler-1",
                  progressRuns: 72,
                  progressWickets: 1,
                  progressScore: "1-72",
                  shortDescription: "W",
                  highlight: { highlightUrl: "https://highlights.example/x.m3u8" },
                },
              ],
            },
          ],
        },
      },
    ],
  };
}

describe("oversToBalls", () => {
  it("reads cricket notation, not decimals", () => {
    expect(oversToBalls(43.3)).toBe(261);
    expect(oversToBalls("8.4")).toBe(52);
    expect(oversToBalls(7)).toBe(42);
    expect(oversToBalls(null)).toBeNull();
    expect(oversToBalls("abc")).toBeNull();
  });
});

describe("rowsFromDump", () => {
  const rows = rowsFromDump(dump(), "test.json");

  it("collects organisations from every payload that names one", () => {
    const ids = rows.organisations.map((o) => o.id).sort();
    expect(ids).toEqual([ORG, "634939ca-87d8-eb11-a7ad-2818780da0cc", PCAI].sort());
    expect(rows.organisations.find((o) => o.id === PCAI)?.short_name).toBe("PCAI");
  });

  it("builds a grade with its season, owner and junior flag", () => {
    expect(rows.grades).toHaveLength(1);
    expect(rows.grades[0]).toMatchObject({
      id: GRADE,
      season_id: SEASON,
      owner_org_id: PCAI,
      source_org_id: ORG,
      is_junior: false,
    });
    expect(rows.seasons).toEqual([
      { id: SEASON, org_id: ORG, name: "Summer 2025/26", start_date: null, is_current: null },
    ]);
  });

  it("flags junior grades with the shared classifier, including Girls League", () => {
    const named = (gradeName: string) => {
      const d = dump();
      const g = d.records.find((r) => r.kind === "grade")!;
      g.data = { ...(g.data as Record<string, unknown>), gradeName };
      return rowsFromDump(d, "test.json").grades[0]!.is_junior;
    };
    expect(named("Peel Girls League")).toBe(true);
    expect(named("Year 7 Gold")).toBe(true);
    expect(named("U13 Boys")).toBe(true);
    expect(named("A Grade Wyllie Cup")).toBe(false);
    // Unclassified grades are not junior: senior handling stays as it was.
    expect(named("Mixed Social Twilight")).toBe(false);
  });

  it("flattens a match into home/away columns with UTC timestamps", () => {
    expect(rows.matches).toHaveLength(1);
    const m = rows.matches[0];
    expect(m).toMatchObject({
      id: MATCH,
      grade_id: GRADE,
      status: "COMPLETED",
      home_team_id: HH_TEAM,
      away_team_id: MCC_TEAM,
      winner_team_id: MCC_TEAM,
      home_score: "189",
      away_score: "4-190",
      surface_name: "Oval 1 - Turf",
      latitude: -32.5,
    });
    expect(m.start_at).toBe("2025-10-11T04:00:00.000Z");
    expect(m.match_days).toBe(1);
  });

  it("keeps each grade's rounds in PlayHQ's order with the finals flag", () => {
    expect(rows.rounds).toEqual([
      expect.objectContaining({
        id: "11111111-0000-4000-8000-000000000001",
        grade_id: GRADE,
        name: "Round 1",
        short_name: "R1",
        is_finals_round: false,
        position: 1,
      }),
      expect.objectContaining({ name: "Semi Final", is_finals_round: true, position: 2 }),
      expect.objectContaining({ name: "Grand Final", is_finals_round: true, position: 3 }),
    ]);
    expect(rows.rounds[0]!.fetched_at).toBe("2026-09-22T05:15:40.000Z");
  });

  it("pivots ladderData into columns", () => {
    expect(rows.ladders).toHaveLength(1);
    expect(rows.ladders[0]).toMatchObject({
      grade_id: GRADE,
      ladder_name: "One Day",
      team_id: HH_TEAM,
      rank: 3,
      played: 18,
      competition_points: 84,
      net_run_rate: 0.512,
      won: 11,
      lost: null,
    });
  });

  it("unions batting/bowling/fielding reports per participant and derives players", () => {
    expect(rows.player_grade_stats).toHaveLength(1);
    const s = rows.player_grade_stats[0];
    expect(s).toMatchObject({
      grade_id: GRADE,
      participant_id: MANUEL,
      full_name: "Manuel, Jack",
      matches: 20,
    });
    expect(s.batting).toEqual({ matches: 20, battingAggregate: 790 });
    expect(s.fielding).toEqual({ matches: 20, fieldingTotalCatches: 9 });
    expect(s.bowling).toBeNull();
    expect(rows.players).toEqual([
      {
        participant_id: MANUEL,
        full_name: "Manuel, Jack",
        short_name: "J Manuel",
        last_org_id: ORG,
        last_org_name: "Halls Head Cricket Club",
      },
    ]);
  });

  it("normalises a scorecard into innings and line tables", () => {
    expect(rows.scorecards[0]).toMatchObject({
      match_id: MATCH,
      grade_id: GRADE,
      is_ball_by_ball: true,
    });
    expect(rows.match_innings[0]).toMatchObject({
      innings_id: INNINGS,
      match_id: MATCH,
      runs: 189,
      wickets: 10,
      overs_text: "43.3",
      balls_bowled: 261,
      close_type: "All Out",
    });
    expect(rows.match_batting[0]).toMatchObject({
      innings_id: INNINGS,
      participant_id: MANUEL,
      bat_instance: 1,
      runs: 72,
      strike_rate: 120,
      dismissal_type_id: 2,
    });
    expect(rows.match_bowling[0]).toMatchObject({
      innings_id: INNINGS,
      participant_id: "bowler-1",
      overs_text: "8.4",
      balls_bowled: 52,
      economy: 3.46,
    });
    expect(rows.match_fielding[0]).toMatchObject({
      innings_id: INNINGS,
      participant_id: "bowler-1",
      total_catches: 1,
    });
    expect(rows.fall_of_wickets[0]).toEqual({
      innings_id: INNINGS,
      wicket: 1,
      participant_id: MANUEL,
      short_name: "J Manuel",
      runs: 72,
    });
  });

  it("keeps ball order via seq and flags wickets", () => {
    expect(rows.balls).toHaveLength(2);
    expect(rows.balls[0]).toMatchObject({
      ball_id: "ball-1",
      match_id: MATCH,
      innings_id: INNINGS,
      seq: 0,
      is_wicket: false,
      runs_bat: 4,
    });
    expect(rows.balls[1]).toMatchObject({
      ball_id: "ball-2",
      seq: 1,
      is_wicket: true,
      dismissal_type: "Caught",
      dismissed_id: MANUEL,
      fielder_id: "bowler-1",
      highlight_url: "https://highlights.example/x.m3u8",
    });
  });

  it("records the plan as a scrape run", () => {
    expect(rows.runs).toHaveLength(1);
    expect(rows.runs[0]).toMatchObject({
      source_file: "test.json",
      org_id: ORG,
      exported_at: "2026-09-22T05:20:00.000Z",
    });
  });

  it("registers teams from grade discovery, matches, ladders and scorecards", () => {
    const ids = rows.teams.map((t) => t.id).sort();
    expect(ids).toEqual([HH_TEAM, MCC_TEAM].sort());
    expect(rows.teams.find((t) => t.id === HH_TEAM)).toMatchObject({
      grade_id: GRADE,
      name: "A Grade",
      display_name: "Halls Head A Grade",
      org_id: ORG,
    });
  });
});

describe("diffFixture", () => {
  it("reports only fixture-facing fields that changed, normalising Dates", () => {
    const existing = {
      id: MATCH,
      grade_id: GRADE,
      status: "UPCOMING",
      start_at: new Date("2026-10-10T03:45:00.000Z"),
      venue_name: "Stan Twight Reserve",
      raw: { ignored: true },
    };
    const incoming = {
      id: MATCH,
      grade_id: GRADE,
      status: "UPCOMING",
      start_at: "2026-10-10T04:00:00.000Z",
      venue_name: "Stan Twight Reserve",
      raw: { ignored: false },
    };
    expect(diffFixture(existing, incoming)).toEqual([
      {
        match_id: MATCH,
        grade_id: GRADE,
        field: "start_at",
        old_value: "2026-10-10T03:45:00.000Z",
        new_value: "2026-10-10T04:00:00.000Z",
      },
    ]);
    expect(diffFixture(incoming, incoming)).toEqual([]);
  });
});

describe("upsertSql", () => {
  it("casts jsonb columns and updates every non-key column", () => {
    const sql = upsertSql("playhq.matches", ["id", "status", "raw"], ["id"], 2, ["first_seen_at"]);
    expect(sql).toBe(
      "insert into playhq.matches (id,status,raw) values ($1,$2,$3::jsonb),($4,$5,$6::jsonb) on conflict (id) do update set status = excluded.status, raw = excluded.raw",
    );
  });
  it("uses do nothing when only key columns exist, and no conflict clause for append-only tables", () => {
    expect(upsertSql("t", ["a", "b"], ["a", "b"], 1)).toContain("do nothing");
    expect(upsertSql("t", ["a"], [], 1)).toBe("insert into t (a) values ($1) ");
  });
});

describe("JUNIOR_RE", () => {
  it("flags PCA and WA junior/pathway labels and leaves senior ones alone", () => {
    for (const j of [
      "Year 6 Boys",
      "Year 10-11 Boys South West",
      "Ted Hussey Shield (Male Under 17s)",
      "John Inverarity Shield (Male Under 13s)",
      "Female Youth League Under 14s",
      "U15 Boys",
    ])
      expect(JUNIOR_RE.test(j), j).toBe(true);
    for (const s of [
      "A Grade Wyllie Cup",
      "Men's First Grade",
      "Men's Colts League",
      "Female B Grade",
      "Men's Premier T20's",
    ])
      expect(JUNIOR_RE.test(s), s).toBe(false);
  });
});

describe("dropJuniorGrades", () => {
  const empty = (): LoadRows => ({
    organisations: [],
    seasons: [],
    grades: [],
    teams: [],
    matches: [],
    ladders: [],
    players: [],
    player_grade_stats: [],
    scorecards: [],
    match_innings: [],
    match_batting: [],
    match_bowling: [],
    match_fielding: [],
    fall_of_wickets: [],
    balls: [],
    match_lineups: [],
    rounds: [],
    runs: [{ org_id: "org" }],
  });
  const CLUB = "4559f1b9-86d8-eb11-a7ad-2818780da0cc";
  const ASSOC = "c65c0bb8-87d8-eb11-a7ad-2818780da0cc";
  const rows = (): LoadRows => ({
    ...empty(),
    grades: [
      { id: "gs", name: "A Grade", is_junior: false, owner_org_id: ASSOC, source_org_id: CLUB },
      {
        id: "gj",
        name: "Year 8 Boys",
        is_junior: true,
        owner_org_id: ASSOC,
        source_org_id: CLUB,
      },
    ],
    teams: [
      { id: "ts", grade_id: "gs" },
      { id: "tj", grade_id: "gj" },
      { id: "tx", grade_id: null },
    ],
    matches: [
      { id: "ms", grade_id: "gs" },
      { id: "mj", grade_id: "gj" },
      { id: "mk", grade_id: "gk" },
    ],
    ladders: [{ grade_id: "gs" }, { grade_id: "gj" }],
    player_grade_stats: [
      { grade_id: "gs", participant_id: "senior" },
      { grade_id: "gj", participant_id: "both" },
      { grade_id: "gs", participant_id: "both" },
      { grade_id: "gj", participant_id: "kid" },
    ],
    players: [{ participant_id: "senior" }, { participant_id: "both" }, { participant_id: "kid" }],
    scorecards: [
      { match_id: "ms", grade_id: "gs" },
      { match_id: "mj", grade_id: "gj" },
    ],
    match_innings: [
      { innings_id: "is", match_id: "ms" },
      { innings_id: "ij", match_id: "mj" },
    ],
    match_batting: [{ innings_id: "is" }, { innings_id: "ij" }],
    match_bowling: [{ innings_id: "ij" }],
    match_fielding: [{ innings_id: "ij" }],
    fall_of_wickets: [{ innings_id: "is" }, { innings_id: "ij" }],
    balls: [{ match_id: "ms" }, { match_id: "mj" }],
    match_lineups: [{ match_id: "ms" }, { match_id: "mj" }],
    rounds: [
      { id: "rs", grade_id: "gs" },
      { id: "rj", grade_id: "gj" },
    ],
  });

  it("drops a junior grade and everything hanging off it", () => {
    const { rows: out, droppedGradeIds } = dropJuniorGrades(rows());
    expect(droppedGradeIds).toEqual(["gj"]);
    expect(out.grades.map((g) => g.id)).toEqual(["gs"]);
    expect(out.teams.map((t) => t.id)).toEqual(["ts", "tx"]);
    expect(out.matches.map((m) => m.id)).toEqual(["ms", "mk"]);
    expect(out.ladders).toEqual([{ grade_id: "gs" }]);
    expect(out.scorecards.map((r) => r.match_id)).toEqual(["ms"]);
    expect(out.match_innings.map((r) => r.innings_id)).toEqual(["is"]);
    expect(out.match_batting).toEqual([{ innings_id: "is" }]);
    expect(out.match_bowling).toEqual([]);
    expect(out.match_fielding).toEqual([]);
    expect(out.fall_of_wickets).toEqual([{ innings_id: "is" }]);
    expect(out.balls).toEqual([{ match_id: "ms" }]);
    expect(out.rounds).toEqual([{ id: "rs", grade_id: "gs" }]);
    expect(out.runs).toEqual([{ org_id: "org" }]);
  });

  it("keeps a player who also plays senior grades; drops a junior-only one", () => {
    const { rows: out } = dropJuniorGrades(rows());
    expect(out.players.map((p) => p.participant_id)).toEqual(["senior", "both"]);
    expect(out.player_grade_stats.every((r) => r.grade_id === "gs")).toBe(true);
  });

  it("also drops grades already known to be junior that this dump has no grade record for", () => {
    const { rows: out, droppedGradeIds } = dropJuniorGrades(rows(), [
      { id: "gk", ownerOrgId: ASSOC, sourceOrgId: CLUB },
    ]);
    expect(droppedGradeIds.sort()).toEqual(["gj", "gk"]);
    expect(out.matches.map((m) => m.id)).toEqual(["ms"]);
  });

  it("drops exactly as before when no organisation is enabled (AE1)", () => {
    const before = dropJuniorGrades(rows(), [{ id: "gk", ownerOrgId: ASSOC, sourceOrgId: CLUB }]);
    const other = dropJuniorGrades(
      rows(),
      [{ id: "gk", ownerOrgId: ASSOC, sourceOrgId: CLUB }],
      new Set(["99999999-0000-0000-0000-000000000000"]),
    );
    expect(other).toEqual(before);
    expect(other.keptJuniorGradeIds).toEqual([]);
  });

  it("keeps an enabled organisation's junior grade with its matches, lineups and scorecards (AE1)", () => {
    const {
      rows: out,
      droppedGradeIds,
      keptJuniorGradeIds,
    } = dropJuniorGrades(rows(), [], new Set([CLUB]));
    expect(droppedGradeIds).toEqual([]);
    expect(keptJuniorGradeIds).toEqual(["gj"]);
    expect(out.grades.map((g) => g.id)).toEqual(["gs", "gj"]);
    expect(out.teams.map((t) => t.id)).toEqual(["ts", "tj", "tx"]);
    expect(out.matches.map((m) => m.id)).toEqual(["ms", "mj", "mk"]);
    expect(out.scorecards.map((r) => r.match_id)).toEqual(["ms", "mj"]);
    expect(out.match_innings.map((r) => r.innings_id)).toEqual(["is", "ij"]);
    expect(out.match_bowling).toEqual([{ innings_id: "ij" }]);
    expect(out.match_fielding).toEqual([{ innings_id: "ij" }]);
    expect(out.balls).toEqual([{ match_id: "ms" }, { match_id: "mj" }]);
    expect(out.match_lineups).toEqual([{ match_id: "ms" }, { match_id: "mj" }]);
  });

  it("matches the enabled organisation case-insensitively, by owner or source", () => {
    expect(dropJuniorGrades(rows(), [], new Set([CLUB.toUpperCase()])).keptJuniorGradeIds).toEqual([
      "gj",
    ]);
    expect(dropJuniorGrades(rows(), [], new Set([ASSOC])).keptJuniorGradeIds).toEqual(["gj"]);
  });

  it("keeps an enabled organisation's junior-only players; drops a disabled one's", () => {
    expect(dropJuniorGrades(rows()).rows.players.map((p) => p.participant_id)).toEqual([
      "senior",
      "both",
    ]);
    expect(
      dropJuniorGrades(rows(), [], new Set([CLUB])).rows.players.map((p) => p.participant_id),
    ).toEqual(["senior", "both", "kid"]);
  });

  it("keeps a scorecard-only dump for a known junior grade of an enabled organisation", () => {
    const scorecardOnly: LoadRows = {
      ...empty(),
      scorecards: [{ match_id: "mk", grade_id: "gk" }],
      match_innings: [{ innings_id: "ik", match_id: "mk" }],
      match_batting: [{ innings_id: "ik" }],
    };
    const known = [{ id: "gk", ownerOrgId: ASSOC, sourceOrgId: CLUB }];
    const kept = dropJuniorGrades(scorecardOnly, known, new Set([CLUB]));
    expect(kept.droppedGradeIds).toEqual([]);
    expect(kept.keptJuniorGradeIds).toEqual(["gk"]);
    expect(kept.rows.scorecards).toEqual(scorecardOnly.scorecards);
    expect(kept.rows.match_batting).toEqual([{ innings_id: "ik" }]);

    const dropped = dropJuniorGrades(scorecardOnly, known);
    expect(dropped.droppedGradeIds).toEqual(["gk"]);
    expect(dropped.rows.scorecards).toEqual([]);
    expect(dropped.rows.match_batting).toEqual([]);
  });

  it("drops a known junior grade whose organisations are unknown, even with others enabled", () => {
    const { droppedGradeIds } = dropJuniorGrades(
      rows(),
      [{ id: "gk", ownerOrgId: null, sourceOrgId: null }],
      new Set([CLUB]),
    );
    expect(droppedGradeIds).toEqual(["gk"]);
  });

  it("returns the rows untouched when nothing is junior", () => {
    const input = { ...empty(), matches: [{ id: "ms", grade_id: "gs" }] };
    const { rows: out, droppedGradeIds } = dropJuniorGrades(input);
    expect(out).toBe(input);
    expect(droppedGradeIds).toEqual([]);
  });
});
