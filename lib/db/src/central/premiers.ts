import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  centralDb,
  centralMatchesTable,
  centralMatchBattingTable,
  centralMatchBowlingTable,
  centralMatchRostersTable,
  centralPremiersTable,
  type CentralPremierRow,
} from "../central";
import { appGradeFromCentral, matchStage, parseSeasonStartYear } from "./grades";
import { centralPlayerNames } from "./privacy";
import { clubInvolvedWhere, inList } from "./where";

/** One player on a central premiership team list (club side of the decider). */
export interface CentralPremiershipPlayer {
  participantId: string | null;
  /** Display name, or the scorecard's own player name when central has none. */
  name: string;
  /** FLAG treatment (see ./privacy): the caller masks the name. */
  isPrivate: boolean;
  /** 1-based position on the team list (batting order first, then the rest). */
  order: number;
}

/**
 * Everything the tenant-side premiership seed needs for one `central.premiers`
 * row, assembled from the premier, its decider match and that match's club-side
 * scorecard / roster.
 */
export interface CentralPremiershipSeed {
  premierId: number;
  /** Raw central grade label (e.g. "A Grade: Wyllie Cup"). */
  grade: string | null;
  /** App grade the label rolls up to (e.g. "A Grade"), or null if unmapped. */
  appGrade: string | null;
  format: string | null;
  seasonStartYear: number | null;
  /** "YYYY-MM-DD" when known. */
  matchDate: string | null;
  venue: string | null;
  opponent: string | null;
  confidence: string | null;
  note: string | null;
  /** Resolved decider `central.matches.match_id`, or null when unknown. */
  matchId: number | null;
  clubScore: string | null;
  opponentScore: string | null;
  /** Decider outcome from the club's side; null when there is no decider. */
  outcome: "won" | "lost" | "undecided" | null;
  /** Central `result_text` of the decider (used for washouts/shared titles). */
  matchResultText: string | null;
  players: CentralPremiershipPlayer[];
}

type CentralMatch = typeof centralMatchesTable.$inferSelect;

/** "Pinjarra Cricket Club" → "Pinjarra" for a compact plaque result line. */
export function shortTeamName(name: string | null | undefined): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  const short = trimmed.replace(/\s+(?:cricket\s+club|cricket|c\.?c\.?)$/i, "").trim();
  return short || trimmed;
}

/**
 * Pick the decider for a premier that has no `match_id`: the club's single
 * Grand Final (or generic "Final") in the same season + raw grade, against the
 * recorded opponent when known, on the recorded date when known. Returns null
 * unless exactly one match fits — a wrong scorecard is worse than none.
 */
export function pickDeciderMatch(
  premier: Pick<CentralPremierRow, "season" | "grade" | "matchDate" | "opponentClubId">,
  clubId: number,
  finals: CentralMatch[],
): number | null {
  const candidates = finals.filter((m) => {
    if (m.homeClubId !== clubId && m.awayClubId !== clubId) return false;
    if (matchStage(m) !== "Grand Final") return false;
    if ((m.season ?? "") !== (premier.season ?? "")) return false;
    if ((m.grade ?? "") !== (premier.grade ?? "")) return false;
    if (premier.opponentClubId != null) {
      const opp = m.homeClubId === clubId ? m.awayClubId : m.homeClubId;
      if (opp !== premier.opponentClubId) return false;
    }
    if (premier.matchDate && m.matchDate && premier.matchDate !== m.matchDate) return false;
    return true;
  });
  return candidates.length === 1 ? candidates[0]!.matchId : null;
}

type TeamLine = {
  id: number;
  matchId: number | null;
  participantId: string | null;
  playerName: string | null;
};

/**
 * The club side's team list for one match: batting lines in batting order
 * (these include "did not bat"), then bowling-only, then roster-only players.
 * Privacy is the FLAG treatment: `isPrivate` is set and the caller masks.
 */
function teamList(
  matchId: number,
  batting: (TeamLine & { innings: number | null; batOrder: number | null })[],
  bowling: TeamLine[],
  rosters: TeamLine[],
  names: ReadonlyMap<string, { displayName: string | null; isPrivate: boolean }>,
): CentralPremiershipPlayer[] {
  const seen = new Set<string>();
  const team: CentralPremiershipPlayer[] = [];
  const add = (participantId: string | null, playerName: string | null) => {
    const key = participantId ?? `name:${(playerName ?? "").trim().toLowerCase()}`;
    if (seen.has(key)) return;
    const known = participantId ? names.get(participantId) : undefined;
    const name = known?.displayName?.trim() || playerName?.trim();
    if (!name) return;
    seen.add(key);
    team.push({
      participantId,
      name,
      isPrivate: known?.isPrivate ?? false,
      order: team.length + 1,
    });
  };
  batting
    .filter((b) => b.matchId === matchId)
    .sort(
      (a, b) =>
        (a.innings ?? 0) - (b.innings ?? 0) ||
        (a.batOrder ?? 99) - (b.batOrder ?? 99) ||
        a.id - b.id,
    )
    .forEach((b) => add(b.participantId, b.playerName));
  bowling
    .filter((b) => b.matchId === matchId)
    .sort((a, b) => a.id - b.id)
    .forEach((b) => add(b.participantId, b.playerName));
  rosters
    .filter((r) => r.matchId === matchId)
    .sort((a, b) => a.id - b.id)
    .forEach((r) => add(r.participantId, r.playerName));
  return team;
}

/**
 * Premierships a central club won, each with its decider's scores and the
 * club's team list, for seeding the tenant-side honour board
 * (`@workspace/db/premierships-seed`).
 *
 * Team list = the club side of the decider: batting lines in batting order
 * (these include "did not bat"), then any bowling-only or roster-only players.
 * `match_rosters` alone is used when the match has no scorecard. Privacy is the
 * FLAG treatment: `isPrivate` is set and the caller masks the name.
 *
 * Not cached: this is an onboarding / re-seed read, never a request-path read,
 * and it should always see the latest central data.
 */
export async function centralClubPremierships(clubId: number): Promise<CentralPremiershipSeed[]> {
  const premiers = await centralDb
    .select()
    .from(centralPremiersTable)
    .where(eq(centralPremiersTable.clubId, clubId));
  if (premiers.length === 0) return [];

  // Deciders: the premiers' explicit match ids, plus the club's finals for
  // premiers that have none (resolved by pickDeciderMatch).
  const explicitIds = [
    ...new Set(premiers.map((p) => p.matchId).filter((id): id is number => id != null)),
  ];
  const needsFallback = premiers.some((p) => p.matchId == null);
  const [explicitMatches, finals] = await Promise.all([
    explicitIds.length > 0
      ? centralDb
          .select()
          .from(centralMatchesTable)
          .where(inList(centralMatchesTable.matchId, explicitIds))
      : Promise.resolve([] as CentralMatch[]),
    needsFallback
      ? centralDb
          .select()
          .from(centralMatchesTable)
          .where(
            and(
              clubInvolvedWhere(clubId),
              or(
                sql`${centralMatchesTable.round} ~* 'final'`,
                eq(centralMatchesTable.isFinalsRound, true),
              ),
            ),
          )
      : Promise.resolve([] as CentralMatch[]),
  ]);
  const matchById = new Map<number, CentralMatch>();
  for (const m of [...explicitMatches, ...finals]) matchById.set(m.matchId, m);

  const deciderOf = new Map<number, CentralMatch>();
  for (const p of premiers) {
    let m: CentralMatch | undefined;
    if (p.matchId != null) {
      m = matchById.get(p.matchId);
      // A match id that doesn't involve the club would link another club's
      // scorecard (and 404 on the tenant's /matches/:id) — drop it.
      if (m && m.homeClubId !== clubId && m.awayClubId !== clubId) m = undefined;
    } else {
      const id = pickDeciderMatch(p, clubId, finals);
      m = id != null ? matchById.get(id) : undefined;
    }
    if (m) deciderOf.set(p.id, m);
  }

  const deciderIds = [...new Set([...deciderOf.values()].map((m) => m.matchId))];
  const [batting, bowling, rosters] =
    deciderIds.length > 0
      ? await Promise.all([
          centralDb
            .select()
            .from(centralMatchBattingTable)
            .where(
              and(
                eq(centralMatchBattingTable.clubId, clubId),
                inArray(centralMatchBattingTable.matchId, deciderIds),
              ),
            ),
          centralDb
            .select()
            .from(centralMatchBowlingTable)
            .where(
              and(
                eq(centralMatchBowlingTable.clubId, clubId),
                inArray(centralMatchBowlingTable.matchId, deciderIds),
              ),
            ),
          centralDb
            .select()
            .from(centralMatchRostersTable)
            .where(
              and(
                eq(centralMatchRostersTable.clubId, clubId),
                inArray(centralMatchRostersTable.matchId, deciderIds),
              ),
            ),
        ])
      : [[], [], []];

  const guids = [
    ...new Set(
      [...batting, ...bowling, ...rosters]
        .map((l) => l.participantId)
        .filter((id): id is string => !!id),
    ),
  ];
  const names = await centralPlayerNames(guids);

  const teamFor = (matchId: number) => teamList(matchId, batting, bowling, rosters, names);

  return premiers
    .sort((a, b) => a.id - b.id)
    .map((p): CentralPremiershipSeed => {
      const m = deciderOf.get(p.id);
      const isHome = m ? m.homeClubId === clubId : false;
      const outcome: CentralPremiershipSeed["outcome"] = !m
        ? null
        : m.winnerClubId == null
          ? "undecided"
          : m.winnerClubId === clubId
            ? "won"
            : "lost";
      return {
        premierId: p.id,
        grade: p.grade,
        appGrade: appGradeFromCentral(p.grade),
        format: p.format,
        seasonStartYear: parseSeasonStartYear(p.season),
        matchDate: p.matchDate ?? m?.matchDate ?? null,
        venue: p.venue ?? m?.venue ?? null,
        opponent: p.opponent ?? (m ? (isHome ? m.awayTeam : m.homeTeam) : null),
        confidence: p.confidence,
        note: p.note,
        matchId: m?.matchId ?? null,
        clubScore: m ? (isHome ? m.homeScore : m.awayScore) : null,
        opponentScore: m ? (isHome ? m.awayScore : m.homeScore) : null,
        outcome,
        matchResultText: m?.resultText ?? null,
        players: m ? teamFor(m.matchId) : [],
      };
    });
}

/** A match's details from the club's side, for a premiership plaque. */
export interface CentralDeciderDetails {
  matchId: number;
  /** Raw central grade label and season, to sanity-check the pick. */
  grade: string | null;
  season: string | null;
  matchDate: string | null;
  venue: string | null;
  opponent: string | null;
  clubScore: string | null;
  opponentScore: string | null;
  outcome: "won" | "lost" | "undecided";
  matchResultText: string | null;
  players: CentralPremiershipPlayer[];
}

/**
 * One match's plaque details from the club's side (an admin linking a
 * premiership to its grand final when the seed couldn't pick it): date, venue,
 * opponent, scores, outcome and the club's team list. Null when the match
 * doesn't exist or the club didn't play in it. Uncached: an admin action.
 */
export async function centralDeciderDetails(
  clubId: number,
  matchId: number,
): Promise<CentralDeciderDetails | null> {
  const [m] = await centralDb
    .select()
    .from(centralMatchesTable)
    .where(eq(centralMatchesTable.matchId, matchId));
  if (!m || (m.homeClubId !== clubId && m.awayClubId !== clubId)) return null;
  const line = and(
    eq(centralMatchBattingTable.clubId, clubId),
    eq(centralMatchBattingTable.matchId, matchId),
  );
  const [batting, bowling, rosters] = await Promise.all([
    centralDb.select().from(centralMatchBattingTable).where(line),
    centralDb
      .select()
      .from(centralMatchBowlingTable)
      .where(
        and(
          eq(centralMatchBowlingTable.clubId, clubId),
          eq(centralMatchBowlingTable.matchId, matchId),
        ),
      ),
    centralDb
      .select()
      .from(centralMatchRostersTable)
      .where(
        and(
          eq(centralMatchRostersTable.clubId, clubId),
          eq(centralMatchRostersTable.matchId, matchId),
        ),
      ),
  ]);
  const guids = [
    ...new Set(
      [...batting, ...bowling, ...rosters]
        .map((l) => l.participantId)
        .filter((id): id is string => !!id),
    ),
  ];
  const names = await centralPlayerNames(guids);
  const isHome = m.homeClubId === clubId;
  return {
    matchId: m.matchId,
    grade: m.grade,
    season: m.season,
    matchDate: m.matchDate,
    venue: m.venue,
    opponent: isHome ? m.awayTeam : m.homeTeam,
    clubScore: isHome ? m.homeScore : m.awayScore,
    opponentScore: isHome ? m.awayScore : m.homeScore,
    outcome: m.winnerClubId == null ? "undecided" : m.winnerClubId === clubId ? "won" : "lost",
    matchResultText: m.resultText,
    players: teamList(matchId, batting, bowling, rosters, names),
  };
}
