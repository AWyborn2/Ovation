import { and, eq, isNull, lt } from "drizzle-orm";
import { db, matchesTable, matchPlayerLinesTable, playersTable } from "@workspace/db";
import { FILL_IN_THRESHOLD, oversToBalls } from "@workspace/scorecard";
import {
  rankStatAward,
  type StatAwardCandidate,
  type StatAwardLine,
  type StatAwardResult,
  type StatAwardRule,
} from "@workspace/scorecard/stat-awards";
import { FILL_IN_ID_FLOOR } from "./club-overlay";
import { centralSeasonLinesResolved, type PointsCentralLine } from "./points";
import { tenantReadsFromCentral } from "./tenant";
import { playerName } from "./voting";

/**
 * Stat awards (awards night part 2): a grade's season batting and bowling
 * figures per player, from the tenant's own stats source, ranked under the
 * award's rule by the shared pure engine (@workspace/scorecard/stat-awards).
 *
 * The source decision is the fail-closed `tenantReadsFromCentral`, exactly as
 * for points awards, so a club is never ranked from another club's rows.
 * Fill-ins never appear. A private player keeps their place on the list but
 * is never linked (`playerId` null, name "Private Player").
 */

/** A season line plus whether the player is private (never linked). */
export type SeasonStatLine = StatAwardLine & { hidden?: boolean };

function emptyLine(playerId: number | null, name: string): SeasonStatLine {
  return {
    playerId,
    name,
    games: 0,
    innings: 0,
    notOuts: 0,
    runs: 0,
    highScore: null,
    highScoreNotOut: false,
    wickets: 0,
    runsConceded: 0,
    ballsBowled: 0,
  };
}

/** Add one innings: a not-out score beats the same score out as the high score. */
function addInnings(l: SeasonStatLine, runs: number, notOut: boolean): void {
  l.innings += 1;
  if (notOut) l.notOuts += 1;
  l.runs += runs;
  if (l.highScore == null || runs > l.highScore || (runs === l.highScore && notOut)) {
    l.highScore = runs;
    l.highScoreNotOut = notOut;
  }
}

/** Add one bowling spell. Unknown balls make the season's overs unknown. */
function addSpell(
  l: SeasonStatLine,
  s: { wickets: number; runs: number; balls: number | null },
): void {
  l.wickets += s.wickets;
  l.runsConceded += s.runs;
  l.ballsBowled = l.ballsBowled == null || s.balls == null ? null : l.ballsBowled + s.balls;
}

/**
 * Fold central lines into one season line per keeper. Pure, so the counting
 * rules are tested without a database:
 *  - `canonicalOf` folds a merged-away GUID into its keeper;
 *  - a game is a distinct match the keeper appears in (a line or a team sheet);
 *  - an innings is one the player actually batted in ("dnb" is not one);
 *  - finals are dropped unless `includeFinals`.
 */
export function foldCentralSeason(input: {
  lines: readonly PointsCentralLine[];
  appearances: ReadonlyArray<{ participantId: string; matchId: number }>;
  finalsMatchIds: ReadonlySet<number>;
  includeFinals: boolean;
  canonicalOf: (guid: string) => string;
}): Map<string, SeasonStatLine> {
  const keep = (matchId: number) => input.includeFinals || !input.finalsMatchIds.has(matchId);
  const byKeeper = new Map<string, SeasonStatLine>();
  const games = new Map<string, Set<number>>();
  const lineFor = (guid: string) => {
    const k = input.canonicalOf(guid);
    let l = byKeeper.get(k);
    if (!l) {
      l = emptyLine(null, "");
      byKeeper.set(k, l);
      games.set(k, new Set());
    }
    return { l, matches: games.get(k)! };
  };
  for (const ap of input.appearances) {
    if (keep(ap.matchId)) lineFor(ap.participantId).matches.add(ap.matchId);
  }
  for (const line of input.lines) {
    if (!keep(line.matchId)) continue;
    const { l, matches } = lineFor(line.participantId);
    matches.add(line.matchId);
    for (const b of line.batting) {
      if (b.kind !== "dnb") addInnings(l, b.runs, b.kind === "notout");
    }
    for (const s of line.bowling) {
      addSpell(l, { wickets: s.wickets, runs: s.runs ?? 0, balls: s.balls ?? null });
    }
  }
  for (const [k, l] of byKeeper) l.games = games.get(k)!.size;
  return byKeeper;
}

type Season = { lines: SeasonStatLine[]; teamGames: number };

/** Halls Head's native match lines (tenant #1 while it reads native). */
async function nativeSeason(
  grade: string,
  season: number,
  includeFinals: boolean,
): Promise<Season> {
  const matchWhere = and(
    eq(matchesTable.grade, grade),
    eq(matchesTable.season, season),
    eq(matchesTable.abandoned, false),
    ...(includeFinals ? [] : [isNull(matchesTable.stage)]),
  );
  const [matches, rows] = await Promise.all([
    db.select({ id: matchesTable.id }).from(matchesTable).where(matchWhere),
    db
      .select({
        playerId: matchPlayerLinesTable.playerId,
        batted: matchPlayerLinesTable.batted,
        notOut: matchPlayerLinesTable.notOut,
        runs: matchPlayerLinesTable.runs,
        bowled: matchPlayerLinesTable.bowled,
        overs: matchPlayerLinesTable.overs,
        runsConceded: matchPlayerLinesTable.runsConceded,
        wickets: matchPlayerLinesTable.wickets,
        givenName: playersTable.givenName,
        surname: playersTable.surname,
      })
      .from(matchPlayerLinesTable)
      .innerJoin(matchesTable, eq(matchesTable.id, matchPlayerLinesTable.matchId))
      .innerJoin(playersTable, eq(playersTable.id, matchPlayerLinesTable.playerId))
      // Fill-ins are excluded from every stats derivation (replit.md Gotcha).
      .where(and(matchWhere, lt(matchPlayerLinesTable.playerId, FILL_IN_THRESHOLD))),
  ]);
  const byPlayer = new Map<number, SeasonStatLine>();
  for (const r of rows) {
    let l = byPlayer.get(r.playerId);
    if (!l) {
      l = emptyLine(r.playerId, playerName(r));
      byPlayer.set(r.playerId, l);
    }
    l.games += 1;
    if (r.batted) addInnings(l, r.runs ?? 0, r.notOut);
    if (r.bowled) {
      addSpell(l, {
        wickets: r.wickets ?? 0,
        runs: r.runsConceded ?? 0,
        balls: oversToBalls(r.overs),
      });
    }
  }
  return { lines: [...byPlayer.values()], teamGames: matches.length };
}

/** A central club's season, corrected, merged, named and privacy-safe. */
async function centralSeason(
  tenantId: number,
  grade: string,
  seasonYear: number,
  includeFinals: boolean,
): Promise<Season> {
  const resolved = await centralSeasonLinesResolved(tenantId, grade, seasonYear);
  if (!resolved) return { lines: [], teamGames: 0 };
  const { season, lines, identity, central } = resolved;
  const finals = new Set(season.finalsMatchIds);
  const byKeeper = foldCentralSeason({
    lines,
    appearances: season.appearances,
    finalsMatchIds: finals,
    includeFinals,
    canonicalOf: identity.canonicalOf,
  });
  const keepers = [...byKeeper.keys()].filter(
    (guid) => (identity.intByGuid.get(guid) ?? 0) < FILL_IN_ID_FLOOR,
  );
  const names = await central.centralPlayerNames(keepers, identity.merges);
  return {
    teamGames: season.matches.filter((m) => includeFinals || !finals.has(m.id)).length,
    lines: keepers.map((guid) => {
      const p = names.get(guid);
      const hidden = !!p?.isPrivate;
      return {
        ...byKeeper.get(guid)!,
        playerId: hidden ? null : (identity.intByGuid.get(guid) ?? null),
        name: hidden
          ? "Private Player"
          : (identity.nameFor(guid, p?.displayName ?? null) ?? "Unknown player"),
        hidden,
      };
    }),
  };
}

/** A candidate with the key an admin passes back to record them. */
export type KeyedCandidate = StatAwardCandidate & { key: string; suggested: boolean };
export type StatAwardBoard = Omit<StatAwardResult, "candidates" | "winners"> & {
  candidates: KeyedCandidate[];
};

/**
 * A stable key per candidate on one list: the linked player, else the name
 * with a counter (two unlinked players can share a name).
 */
export function keyCandidates(result: StatAwardResult): KeyedCandidate[] {
  const suggested = new Set(result.winners);
  const seen = new Map<string, number>();
  return result.candidates.map((c) => {
    const base = c.playerId != null ? `p:${c.playerId}` : `n:${c.name}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...c, key: n === 1 ? base : `${base}#${n}`, suggested: suggested.has(c) };
  });
}

/** A grade's season lines per player, from the tenant's own stats source. */
export async function gradeSeasonLines(
  tenantId: number,
  grade: string,
  season: number,
  includeFinals: boolean,
): Promise<SeasonStatLine[]> {
  const data = (await tenantReadsFromCentral(tenantId))
    ? await centralSeason(tenantId, grade, season, includeFinals)
    : await nativeSeason(grade, season, includeFinals);
  return data.lines;
}

/** Rank a grade's season for a stat award, from the tenant's own stats source. */
export async function statAwardBoard(
  tenantId: number,
  grade: string,
  season: number,
  rule: StatAwardRule,
): Promise<StatAwardBoard> {
  const data = (await tenantReadsFromCentral(tenantId))
    ? await centralSeason(tenantId, grade, season, rule.includeFinals)
    : await nativeSeason(grade, season, rule.includeFinals);
  const result = rankStatAward(rule, data.lines, data.teamGames);
  const { candidates: _c, winners: _w, ...rest } = result;
  return { ...rest, candidates: keyCandidates(result) };
}
