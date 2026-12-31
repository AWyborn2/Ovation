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
import { centralOversToBalls } from "./match-innings";
import { classifyFieldingKind, classifyInnings } from "./scoring";
import { inList } from "./where";

/**
 * Central-read input for points and 3-2-1 voted awards (awards-night plan
 * U0a, U0d).
 *
 * A points award tallies one grade's matches for one season; a voted award's
 * rounds and eligible players come from the same matches. The native code
 * (api-server/src/lib/points.ts, voting.ts) reads `match_player_lines`, which
 * only Halls Head has. This read gives the same raw material from central:
 * the season's matches, every (participant, match) pair on a team sheet or
 * scorecard (a game counts even with no batting, bowling or fielding line),
 * and each participant's per-match figures.
 *
 * - Senior only: `centralClubMatches` maps central grades to app grades and
 *   drops junior / pathway grades, so a junior match never counts.
 * - Abandoned matches are left out, like the native code.
 * - Every figure query is bounded to the season's match ids (a few dozen),
 *   never a player's whole career.
 * - Lines carry each participant's OWN GUID (not folded), so the API can apply
 *   the club's corrections first and fold merges after. Fill-ins are a tenant
 *   crosswalk concept (ids >= 90000) and are dropped by the API, not here.
 * - The cache key holds no tenant data: identity, corrections and privacy are
 *   applied by the caller, after the cache.
 * - Nothing here writes to central.
 */
export interface CentralSeasonLine {
  participantId: string;
  matchId: number;
  batting: Array<{ runs: number; kind: "out" | "notout" | "dnb" }>;
  /** `runs` conceded and legal `balls` (null when unknown) feed the stat awards. */
  bowling: Array<{ wickets: number; runs: number; balls: number | null }>;
  catches: number;
  stumpings: number;
  runOuts: number;
}

export interface CentralPointsSeasonLines {
  /** The season's non-abandoned club matches in the grade (finals included). */
  matches: Array<{
    id: number;
    round: number | null;
    stage: string | null;
    opponent: string | null;
    matchDate: string | null;
  }>;
  lines: CentralSeasonLine[];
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

  const ofClub = (
    t:
      | typeof centralMatchBattingTable
      | typeof centralMatchBowlingTable
      | typeof centralFieldingTable
      | typeof centralMatchRostersTable,
  ) =>
    sql`${t.clubId} = ${clubId}
      and ${inList(t.matchId, matchIds)}
      and ${t.participantId} is not null
      and ${t.participantId} <> ''`;

  const [batting, bowling, fielding, rosters] = await Promise.all([
    centralDb
      .select({
        participantId: centralMatchBattingTable.participantId,
        matchId: centralMatchBattingTable.matchId,
        runs: centralMatchBattingTable.runs,
        dismissal: centralMatchBattingTable.dismissal,
        dismissalType: centralMatchBattingTable.dismissalType,
      })
      .from(centralMatchBattingTable)
      .where(ofClub(centralMatchBattingTable))
      .orderBy(centralMatchBattingTable.id),
    centralDb
      .select({
        participantId: centralMatchBowlingTable.participantId,
        matchId: centralMatchBowlingTable.matchId,
        wickets: centralMatchBowlingTable.wickets,
        runs: centralMatchBowlingTable.runs,
        overs: centralMatchBowlingTable.overs,
      })
      .from(centralMatchBowlingTable)
      .where(ofClub(centralMatchBowlingTable))
      .orderBy(centralMatchBowlingTable.id),
    centralDb
      .select({
        participantId: centralFieldingTable.participantId,
        matchId: centralFieldingTable.matchId,
        kind: centralFieldingTable.kind,
      })
      .from(centralFieldingTable)
      .where(ofClub(centralFieldingTable)),
    centralDb
      .selectDistinct({
        participantId: centralMatchRostersTable.participantId,
        matchId: centralMatchRostersTable.matchId,
      })
      .from(centralMatchRostersTable)
      .where(ofClub(centralMatchRostersTable)),
  ]);

  const lines = new Map<string, CentralSeasonLine>();
  const appearances = new Map<string, { participantId: string; matchId: number }>();
  const keyOf = (pid: string, matchId: number) => `${pid}\u0000${matchId}`;
  const appear = (pid: string | null, matchId: number | null) => {
    if (!pid || matchId == null) return;
    appearances.set(keyOf(pid, matchId), { participantId: pid, matchId });
  };
  const lineFor = (pid: string | null, matchId: number | null) => {
    if (!pid || matchId == null) return null;
    appear(pid, matchId);
    const k = keyOf(pid, matchId);
    let l = lines.get(k);
    if (!l) {
      l = {
        participantId: pid,
        matchId,
        batting: [],
        bowling: [],
        catches: 0,
        stumpings: 0,
        runOuts: 0,
      };
      lines.set(k, l);
    }
    return l;
  };

  for (const b of batting) {
    lineFor(b.participantId, b.matchId)?.batting.push({
      runs: b.runs ?? 0,
      kind: classifyInnings(b.dismissalType, b.dismissal),
    });
  }
  for (const b of bowling) {
    lineFor(b.participantId, b.matchId)?.bowling.push({
      wickets: b.wickets ?? 0,
      runs: b.runs ?? 0,
      balls: centralOversToBalls(b.overs),
    });
  }
  for (const f of fielding) {
    const cls = classifyFieldingKind(f.kind);
    if (!cls) continue;
    const l = lineFor(f.participantId, f.matchId);
    if (!l) continue;
    if (cls === "catch") l.catches += 1;
    else if (cls === "stumping") l.stumpings += 1;
    else l.runOuts += 1;
  }
  for (const r of rosters) appear(r.participantId, r.matchId);

  return {
    matches: matches.map((m) => ({
      id: m.id,
      round: m.round,
      stage: m.stage,
      opponent: m.opponent,
      matchDate: m.matchDate,
    })),
    lines: [...lines.values()],
    finalsMatchIds,
    appearances: [...appearances.values()],
  };
}
