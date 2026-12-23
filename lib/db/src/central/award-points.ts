import { sql } from "drizzle-orm";
import {
  centralDb,
  centralFieldingTable,
  centralMatchBattingTable,
  centralMatchBowlingTable,
  centralMatchRostersTable,
} from "../central";
import { cacheKey, withCentralCache } from "./cache";
import { centralClubMatches } from "./club-matches";
import { centralParticipantMatchLines, type CentralParticipantMatchLine } from "./partials";
import { inList } from "./where";

/**
 * Central-read input for points and 3-2-1 voted awards (awards-night plan U0a, U0d).
 *
 * A points award tallies one grade's matches for one season. The native tally
 * (api-server/src/lib/points.ts) reads `match_player_lines`, which only Halls
 * Head has, so every central-read club got an empty leaderboard. This read
 * gives the same raw material from central: every club line in the grade and
 * season, per participant per match, plus which matches were finals and every
 * (participant, match) pair on a team sheet (a game counts even when the
 * player has no batting, bowling or fielding line).
 *
 * - Senior only: `centralClubMatches` maps central grades to app grades and
 *   drops junior / pathway grades, so a junior match can never score points.
 * - Abandoned matches are left out, like the native tally.
 * - Lines carry each participant's OWN GUID (not folded), so the route can
 *   apply the club's corrections first and fold merges after.
 * - Central has no fill-ins (the `player_id >= 90000` floor is tenant-only).
 * - Nothing here writes to central.
 */
export interface CentralPointsSeasonLines {
  /** The season's non-abandoned club matches in the grade (finals included). */
  matches: Array<{
    id: number;
    round: number | null;
    stage: string | null;
    opponent: string | null;
    matchDate: string | null;
  }>;
  lines: CentralParticipantMatchLine[];
  /** Central match ids that are finals (`stage` set), for `includeFinals`. */
  finalsMatchIds: number[];
  /** Every (participant GUID, match id) seen on a team sheet or scorecard line. */
  appearances: Array<{ participantId: string; matchId: number }>;
}

export async function centralPointsSeasonLines(
  clubId: number,
  appGrade: string,
  seasonStartYear: number,
): Promise<CentralPointsSeasonLines> {
  return withCentralCache(
    cacheKey("centralPointsSeasonLines", [clubId, appGrade, seasonStartYear]),
    () => centralPointsSeasonLinesImpl(clubId, appGrade, seasonStartYear),
  );
}

async function centralPointsSeasonLinesImpl(
  clubId: number,
  appGrade: string,
  seasonStartYear: number,
): Promise<CentralPointsSeasonLines> {
  const matches = (await centralClubMatches(clubId, { grade: appGrade, season: seasonStartYear }))
    .filter((m) => m.grade === appGrade && m.season === seasonStartYear)
    .filter((m) => !m.abandoned);
  const matchIds = matches.map((m) => m.id);
  if (matchIds.length === 0) return { matches: [], lines: [], finalsMatchIds: [], appearances: [] };
  const finalsMatchIds = matches.filter((m) => m.stage != null).map((m) => m.id);

  // Everyone the club fielded in these matches, from every source a player
  // can appear in (a rostered player with no line still played the game).
  const pairs = (
    t:
      | typeof centralMatchBattingTable
      | typeof centralMatchBowlingTable
      | typeof centralFieldingTable
      | typeof centralMatchRostersTable,
  ) => sql`
    select ${t.participantId} as participant_id, ${t.matchId} as match_id
    from ${t}
    where ${t.clubId} = ${clubId}
      and ${inList(t.matchId, matchIds)}
      and ${t.participantId} is not null
      and ${t.participantId} <> ''`;
  const result = await centralDb.execute(sql`
    select distinct participant_id as "participantId", match_id as "matchId" from (
      ${pairs(centralMatchBattingTable)}
      union ${pairs(centralMatchBowlingTable)}
      union ${pairs(centralFieldingTable)}
      union ${pairs(centralMatchRostersTable)}
    ) apps`);
  const appearances = (result.rows as Array<{ participantId: string; matchId: number }>).map(
    (r) => ({ participantId: r.participantId, matchId: Number(r.matchId) }),
  );
  const participantIds = [...new Set(appearances.map((a) => a.participantId))];

  const inSeason = new Set(matchIds);
  const lines = (await centralParticipantMatchLines(clubId, participantIds)).filter((l) =>
    inSeason.has(l.matchId),
  );
  return {
    matches: matches.map((m) => ({
      id: m.id,
      round: m.round,
      stage: m.stage,
      opponent: m.opponent,
      matchDate: m.matchDate,
    })),
    lines,
    finalsMatchIds,
    appearances,
  };
}
