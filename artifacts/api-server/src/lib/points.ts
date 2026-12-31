import { and, eq, isNull, lt } from "drizzle-orm";
import {
  db,
  playersTable,
  matchesTable,
  matchPlayerLinesTable,
  type AwardPointsConfigRow,
} from "@workspace/db";
import { playerName } from "./voting";
import { FILL_IN_THRESHOLD } from "@workspace/scorecard";
import { getTenantCentralClubId, tenantReadsFromCentral } from "./tenant";
import {
  beforeBoundary,
  FILL_IN_ID_FLOOR,
  loadClubOverlay,
  resolveClubCorrections,
} from "./club-overlay";

/** The nine scorable stat categories of a points award. */
export type PointsCategoryKey =
  | "runs"
  | "wickets"
  | "catches"
  | "stumpings"
  | "runOuts"
  | "games"
  | "fifties"
  | "hundreds"
  | "fiveWickets";

export type PointsCategory = { enabled: boolean; value: number };
export type PointsCategories = Record<PointsCategoryKey, PointsCategory>;

export type PointsLeaderboardEntry = {
  playerId: number;
  name: string;
  points: number;
  runs: number;
  wickets: number;
  catches: number;
  stumpings: number;
  runOuts: number;
  games: number;
  fifties: number;
  hundreds: number;
  fiveWickets: number;
};

/** A top scorer to record at finalise. `playerId` is null for a central player the club's crosswalk can't link yet (recorded by name only). */
export type PointsWinner = { playerId: number | null; name: string };

export type ComputedLeaderboard = {
  entries: PointsLeaderboardEntry[];
  winnerPlayerIds: number[];
  /** Every tied leader, linked or not, in leaderboard order. */
  winners: PointsWinner[];
  /** Every tallied player best first, with the id finalise records (never masked). */
  places: Array<{ playerId: number | null; name: string; points: number }>;
};

/** Pull the per-category (enabled, value) pairs off a stored config row. */
export function configCategories(c: AwardPointsConfigRow): PointsCategories {
  return {
    runs: { enabled: c.runsEnabled, value: c.runsValue },
    wickets: { enabled: c.wicketsEnabled, value: c.wicketsValue },
    catches: { enabled: c.catchesEnabled, value: c.catchesValue },
    stumpings: { enabled: c.stumpingsEnabled, value: c.stumpingsValue },
    runOuts: { enabled: c.runOutsEnabled, value: c.runOutsValue },
    games: { enabled: c.gamesEnabled, value: c.gamesValue },
    fifties: { enabled: c.fiftiesEnabled, value: c.fiftiesValue },
    hundreds: { enabled: c.hundredsEnabled, value: c.hundredsValue },
    fiveWickets: { enabled: c.fiveWicketsEnabled, value: c.fiveWicketsValue },
  };
}

type Agg = Omit<PointsLeaderboardEntry, "name" | "points">;

function emptyAgg(playerId: number): Agg {
  return {
    playerId,
    runs: 0,
    wickets: 0,
    catches: 0,
    stumpings: 0,
    runOuts: 0,
    games: 0,
    fifties: 0,
    hundreds: 0,
    fiveWickets: 0,
  };
}

function score(agg: Agg, cats: PointsCategories): number {
  let total = 0;
  if (cats.runs.enabled) total += agg.runs * cats.runs.value;
  if (cats.wickets.enabled) total += agg.wickets * cats.wickets.value;
  if (cats.catches.enabled) total += agg.catches * cats.catches.value;
  if (cats.stumpings.enabled) total += agg.stumpings * cats.stumpings.value;
  if (cats.runOuts.enabled) total += agg.runOuts * cats.runOuts.value;
  if (cats.games.enabled) total += agg.games * cats.games.value;
  if (cats.fifties.enabled) total += agg.fifties * cats.fifties.value;
  if (cats.hundreds.enabled) total += agg.hundreds * cats.hundreds.value;
  if (cats.fiveWickets.enabled) total += agg.fiveWickets * cats.fiveWickets.value;
  return total;
}

/**
 * Tally a points award for the grade fixed on the award (`grade`) and the
 * config's season, from the tenant's own stats source: the native tables for
 * Halls Head while it reads native, the central database (filtered to the
 * club) for everyone else. The decision is the fail-closed
 * `tenantReadsFromCentral`, so a club can never be tallied from another club's
 * native rows. Milestone counts (50s/100s/5-fers) are per innings / spell.
 * Finals are excluded unless `includeFinals`.
 */
export async function computeLeaderboard(
  config: AwardPointsConfigRow,
  grade: string,
  tenantId: number,
): Promise<ComputedLeaderboard> {
  const aggs = (await tenantReadsFromCentral(tenantId))
    ? await centralAggregates(config, grade, tenantId)
    : await nativeAggregates(config, grade);
  return rankAggregates(aggs, configCategories(config));
}

/**
 * One tallied player. `playerId` is their id in the tenant space (null when
 * unlinked) and is what finalise records; `hidden` marks a private player,
 * who keeps their place on the board but is never linked publicly.
 */
type NamedAgg = { agg: Agg; name: string; playerId: number | null; hidden?: boolean };

/** Rank tallied players and pick the tied leaders. Pure. */
export function rankAggregates(aggs: NamedAgg[], cats: PointsCategories): ComputedLeaderboard {
  const ranked = aggs
    .map((a) => ({ ...a, points: score(a.agg, cats) }))
    .sort(
      (x, y) =>
        y.points - x.points ||
        y.agg.runs - x.agg.runs ||
        y.agg.wickets - x.agg.wickets ||
        x.name.localeCompare(y.name),
    );
  const entries: PointsLeaderboardEntry[] = ranked.map((r) => ({
    ...r.agg,
    // The API contract needs an integer; 0 marks a player the board can't link
    // (no club link yet, or private).
    playerId: r.hidden ? 0 : (r.playerId ?? 0),
    name: r.name,
    points: r.points,
  }));
  const top = ranked.length > 0 ? ranked[0].points : 0;
  const leaders = top > 0 ? ranked.filter((r) => r.points === top) : [];
  const winners = leaders.map((r) => ({ playerId: r.playerId, name: r.name }));
  return {
    entries,
    winners,
    places: ranked.map((r) => ({ playerId: r.playerId, name: r.name, points: r.points })),
    winnerPlayerIds: winners.flatMap((w) => (w.playerId == null ? [] : [w.playerId])),
  };
}

/** Halls Head's native match lines (tenant #1 while it reads native). */
async function nativeAggregates(config: AwardPointsConfigRow, grade: string): Promise<NamedAgg[]> {
  // Fill-ins (playerId >= FILL_IN_THRESHOLD) are excluded from every stats derivation
  // (replit.md Gotcha) — a fill-in must never accrue award points.
  const excludeFillIns = lt(matchPlayerLinesTable.playerId, FILL_IN_THRESHOLD);
  const matchWhere = config.includeFinals
    ? and(
        eq(matchesTable.grade, grade),
        eq(matchesTable.season, config.season),
        eq(matchesTable.abandoned, false),
        excludeFillIns,
      )
    : and(
        eq(matchesTable.grade, grade),
        eq(matchesTable.season, config.season),
        eq(matchesTable.abandoned, false),
        isNull(matchesTable.stage),
        excludeFillIns,
      );

  const lines = await db
    .select({
      playerId: matchPlayerLinesTable.playerId,
      runs: matchPlayerLinesTable.runs,
      wickets: matchPlayerLinesTable.wickets,
      catches: matchPlayerLinesTable.catches,
      stumpings: matchPlayerLinesTable.stumpings,
      runOuts: matchPlayerLinesTable.runOuts,
      givenName: playersTable.givenName,
      surname: playersTable.surname,
    })
    .from(matchPlayerLinesTable)
    .innerJoin(matchesTable, eq(matchesTable.id, matchPlayerLinesTable.matchId))
    .innerJoin(playersTable, eq(playersTable.id, matchPlayerLinesTable.playerId))
    .where(matchWhere);

  const byPlayer = new Map<number, NamedAgg>();
  for (const l of lines) {
    let a = byPlayer.get(l.playerId);
    if (!a) {
      a = { agg: emptyAgg(l.playerId), name: playerName(l), playerId: l.playerId };
      byPlayer.set(l.playerId, a);
    }
    const runs = l.runs ?? 0;
    const wickets = l.wickets ?? 0;
    a.agg.runs += runs;
    a.agg.wickets += wickets;
    a.agg.catches += l.catches ?? 0;
    a.agg.stumpings += l.stumpings ?? 0;
    a.agg.runOuts += l.runOuts ?? 0;
    a.agg.games += 1;
    if (runs >= 100) a.agg.hundreds += 1;
    else if (runs >= 50) a.agg.fifties += 1;
    if (wickets >= 5) a.agg.fiveWickets += 1;
  }
  return [...byPlayer.values()];
}

/** One central line, as the tally reads it (see {@link tallyCentralLines}). */
export type PointsCentralLine = {
  participantId: string;
  matchId: number;
  batting: Array<{ runs: number; kind: "out" | "notout" | "dnb" }>;
  /** `runs` conceded and legal `balls` are read by the stat awards only. */
  bowling: Array<{ wickets: number; runs?: number | null; balls?: number | null }>;
  catches: number;
  stumpings: number;
  runOuts: number;
};

/**
 * Fold central lines into per-keeper aggregates. Pure, so the counting rules
 * are tested without a database:
 *  - `canonicalOf` folds a merged-away GUID into its keeper;
 *  - a game is a distinct match the keeper appears in (any line or a team-sheet row);
 *  - fifties / hundreds per innings, five-fors per spell;
 *  - finals are dropped unless `includeFinals`.
 */
export function tallyCentralLines(input: {
  lines: readonly PointsCentralLine[];
  appearances: ReadonlyArray<{ participantId: string; matchId: number }>;
  finalsMatchIds: ReadonlySet<number>;
  includeFinals: boolean;
  canonicalOf: (guid: string) => string;
}): Map<string, Agg> {
  const keep = (matchId: number) => input.includeFinals || !input.finalsMatchIds.has(matchId);
  const byKeeper = new Map<string, Agg>();
  const games = new Map<string, Set<number>>();
  const aggFor = (guid: string) => {
    const k = input.canonicalOf(guid);
    let a = byKeeper.get(k);
    if (!a) {
      a = emptyAgg(0);
      byKeeper.set(k, a);
      games.set(k, new Set());
    }
    return { a, matches: games.get(k)! };
  };
  for (const ap of input.appearances) {
    if (!keep(ap.matchId)) continue;
    aggFor(ap.participantId).matches.add(ap.matchId);
  }
  for (const l of input.lines) {
    if (!keep(l.matchId)) continue;
    const { a, matches } = aggFor(l.participantId);
    matches.add(l.matchId);
    for (const b of l.batting) {
      if (b.kind === "dnb") continue;
      a.runs += b.runs;
      if (b.runs >= 100) a.hundreds += 1;
      else if (b.runs >= 50) a.fifties += 1;
    }
    for (const s of l.bowling) {
      a.wickets += s.wickets;
      if (s.wickets >= 5) a.fiveWickets += 1;
    }
    a.catches += l.catches;
    a.stumpings += l.stumpings;
    a.runOuts += l.runOuts;
  }
  for (const [k, a] of byKeeper) a.games = games.get(k)!.size;
  return byKeeper;
}

/**
 * A central club's match lines for a grade and season with the club's own
 * corrections applied (merges not yet folded). Null before the club's
 * boundary for the grade: there its own history rows replace central
 * (applyClubOverlay), and those are season totals, not match lines, so an
 * award can't be tallied from them: nothing rather than central figures the
 * club has declared it doesn't use. Shared by the points and stat awards.
 */
export async function centralSeasonLinesResolved(
  tenantId: number,
  grade: string,
  seasonYear: number,
) {
  const clubId = await getTenantCentralClubId(tenantId);
  const overlay = await loadClubOverlay(tenantId);
  if (beforeBoundary(overlay.data.boundaries, grade, seasonYear)) return null;

  const central = await import("@workspace/db/central-queries");
  const season = await central.centralPointsSeasonLines(clubId, grade, seasonYear);

  // The club's corrections replace central's figures for the lines they name
  // (the same resolved lines the scorecard and match log show).
  let lines: readonly PointsCentralLine[] = season.lines;
  if (overlay.data.corrections.length > 0) {
    const resolved = await resolveClubCorrections(overlay, tenantId, clubId);
    const key = (l: { participantId: string; matchId: number }) =>
      `${l.participantId}\u0000${l.matchId}`;
    const after = new Map(resolved.lines.map((c) => [key(c.after), c.after]));
    lines = season.lines.map((l) => after.get(key(l)) ?? l);
  }
  return { season, lines, identity: overlay.identity, central };
}

/**
 * A central club's lines for the grade and season, with the club's own
 * corrections applied, merges folded, names curated and privacy respected.
 */
async function centralAggregates(
  config: AwardPointsConfigRow,
  grade: string,
  tenantId: number,
): Promise<NamedAgg[]> {
  const resolved = await centralSeasonLinesResolved(tenantId, grade, config.season);
  if (!resolved) return [];
  const { season, lines, identity, central } = resolved;

  const byKeeper = tallyCentralLines({
    lines,
    appearances: season.appearances,
    finalsMatchIds: new Set(season.finalsMatchIds),
    includeFinals: config.includeFinals,
    canonicalOf: identity.canonicalOf,
  });
  // Fill-ins (crosswalk ids >= FILL_IN_ID_FLOOR) never accrue award points
  // (replit.md Gotcha), exactly like every other overlay read.
  const keepers = [...byKeeper.keys()].filter(
    (guid) => (identity.intByGuid.get(guid) ?? 0) < FILL_IN_ID_FLOOR,
  );
  const names = await central.centralPlayerNames(keepers, identity.merges);
  return keepers.map((guid) => {
    const p = names.get(guid);
    const playerId = identity.intByGuid.get(guid) ?? null;
    const name = p?.isPrivate
      ? "Private Player"
      : (identity.nameFor(guid, p?.displayName ?? null) ?? "Unknown player");
    const agg = byKeeper.get(guid)!;
    return { agg: { ...agg, playerId: playerId ?? 0 }, name, playerId, hidden: !!p?.isPrivate };
  });
}

/** Whether the live leaderboard should be publicly visible. */
export function isLeaderboardVisible(
  config: AwardPointsConfigRow,
  awardPublished: boolean,
): boolean {
  return awardPublished && config.leaderboardVisible;
}
