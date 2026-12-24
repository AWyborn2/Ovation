import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
  db,
  playersTable,
  matchesTable,
  matchPlayerLinesTable,
  awardBallotsTable,
  type AwardVotingConfigRow,
} from "@workspace/db";
import { tenantPlayerNames } from "./award-recipients";
import { getTenantCentralClubId, tenantReadsFromCentral } from "./tenant";
import { FILL_IN_ID_FLOOR, loadClubIdentity } from "./club-overlay";

export type TallyEntry = {
  playerId: number;
  name: string;
  points: number;
  firstPlaces: number;
  secondPlaces: number;
  thirdPlaces: number;
};

export type ComputedTally = {
  roundsPlayed: number;
  entries: TallyEntry[];
  winnerPlayerIds: number[];
};

export function playerName(p: { givenName: string; surname: string }): string {
  return `${p.givenName} ${p.surname}`.trim();
}

/**
 * Map playerId -> display name for the supplied ids, in the TENANT's player id
 * space: native `players` for Halls Head while it reads native, the club's
 * crosswalk and central names (merges and curated names applied) otherwise.
 */
export async function loadPlayerNames(
  tenantId: number,
  ids: number[],
): Promise<Map<number, string>> {
  return tenantPlayerNames(tenantId, ids);
}

/**
 * Distinct played (non-abandoned) round numbers for the tracked grades+season,
 * from the tenant's own stats source (native for Halls Head while it reads
 * native, central filtered to the club otherwise).
 */
export async function countRoundsPlayed(
  tenantId: number,
  grades: string[],
  season: number,
): Promise<number> {
  if (grades.length === 0) return 0;
  if (await tenantReadsFromCentral(tenantId)) {
    // Like native: distinct round numbers across the tracked grades. Matches
    // only (a cached central read): no identity or name lookups needed.
    const clubId = await getTenantCentralClubId(tenantId);
    const central = await import("@workspace/db/central-queries");
    const rounds = new Set<number>();
    for (const grade of grades) {
      const { matches } = await central.centralPointsSeasonLines(clubId, grade, season);
      for (const m of votableRounds(matches)) rounds.add(m.round);
    }
    return rounds.size;
  }
  const rows = await db
    .select({ round: matchesTable.round })
    .from(matchesTable)
    .where(
      and(
        inArray(matchesTable.grade, grades),
        eq(matchesTable.season, season),
        eq(matchesTable.abandoned, false),
        isNotNull(matchesTable.round),
      ),
    );
  const rounds = new Set<number>();
  for (const r of rows) if (r.round != null) rounds.add(r.round);
  return rounds.size;
}

/** Sum 3-2-1 points across every ballot for a voting config. */
export async function computeTally(
  config: AwardVotingConfigRow,
  tenantId: number,
): Promise<ComputedTally> {
  const ballots = await db
    .select()
    .from(awardBallotsTable)
    .where(eq(awardBallotsTable.configId, config.id));

  type Agg = Omit<TallyEntry, "name">;
  const byPlayer = new Map<number, Agg>();
  const bump = (playerId: number, points: number, place: 1 | 2 | 3) => {
    let a = byPlayer.get(playerId);
    if (!a) {
      a = { playerId, points: 0, firstPlaces: 0, secondPlaces: 0, thirdPlaces: 0 };
      byPlayer.set(playerId, a);
    }
    a.points += points;
    if (place === 1) a.firstPlaces += 1;
    else if (place === 2) a.secondPlaces += 1;
    else a.thirdPlaces += 1;
  };
  for (const b of ballots) {
    bump(b.pick1PlayerId, 3, 1);
    bump(b.pick2PlayerId, 2, 2);
    bump(b.pick3PlayerId, 1, 3);
  }

  const names = await loadPlayerNames(tenantId, [...byPlayer.keys()]);
  const entries: TallyEntry[] = [...byPlayer.values()]
    .map((a) => ({ ...a, name: names.get(a.playerId) ?? `#${a.playerId}` }))
    .sort(
      (x, y) =>
        y.points - x.points || y.firstPlaces - x.firstPlaces || x.name.localeCompare(y.name),
    );

  const top = entries.length > 0 ? entries[0].points : 0;
  const winnerPlayerIds =
    top > 0 ? entries.filter((e) => e.points === top).map((e) => e.playerId) : [];

  const roundsPlayed = await countRoundsPlayed(tenantId, config.grades, config.season);
  return { entries, winnerPlayerIds, roundsPlayed };
}

/** Whether the live tally is publicly visible per the admin's rules. */
export function isTallyVisible(config: AwardVotingConfigRow, roundsPlayed: number): boolean {
  if (!config.votingEnabled || !config.tallyVisible) return false;
  if (config.autoHideAfterRounds != null && roundsPlayed >= config.autoHideAfterRounds) {
    return false;
  }
  return true;
}

export type EligiblePlayer = { playerId: number; name: string };
export type MatchRound = {
  round: number;
  matchId: number;
  opponent: string | null;
  matchDate: string | null;
  players: EligiblePlayer[];
};

/**
 * Played (non-abandoned) regular-season rounds for a grade+season with the
 * club's players in each, from the tenant's own stats source. Player ids are
 * in the tenant's id space, so a ballot's picks pass assertPlayerInTenantSpace.
 */
export async function loadRoundsForGrade(
  tenantId: number,
  grade: string,
  season: number,
): Promise<MatchRound[]> {
  if (await tenantReadsFromCentral(tenantId)) {
    return centralRoundsForGrade(tenantId, grade, season);
  }
  return nativeRoundsForGrade(grade, season);
}

/** Regular-season rounds with a number: finals (stage set) are never votable. */
function votableRounds<T extends { round: number | null; stage: string | null }>(
  matches: readonly T[],
): Array<T & { round: number }> {
  return matches.filter((m): m is T & { round: number } => m.round != null && m.stage == null);
}

/**
 * Central rounds: each regular-season match's team sheet and scorecard lines,
 * merges folded, mapped to the club's crosswalk ids. A player the crosswalk
 * can't link yet has no id to vote for, so is left off the list.
 */
async function centralRoundsForGrade(
  tenantId: number,
  grade: string,
  season: number,
): Promise<MatchRound[]> {
  const clubId = await getTenantCentralClubId(tenantId);
  const central = await import("@workspace/db/central-queries");
  // Identity only (crosswalk + merges + curated names): voting needs no
  // corrections or history, so skip the full overlay load.
  const identity = await loadClubIdentity(tenantId);
  const data = await central.centralPointsSeasonLines(clubId, grade, season);
  const rounds = votableRounds(data.matches);
  if (rounds.length === 0) return [];

  const keepers = [...new Set(data.appearances.map((a) => identity.canonicalOf(a.participantId)))];
  const names = await central.centralPlayerNames(keepers, identity.merges);
  const playersByMatch = new Map<number, Map<number, EligiblePlayer>>();
  for (const a of data.appearances) {
    const keeper = identity.canonicalOf(a.participantId);
    const playerId = identity.intByGuid.get(keeper);
    // Unlinked players have no id to vote for; fill-ins never poll votes.
    if (playerId == null || playerId >= FILL_IN_ID_FLOOR) continue;
    const p = names.get(keeper);
    const name = p?.isPrivate
      ? "Private Player"
      : (identity.nameFor(keeper, p?.displayName ?? null) ?? "Unknown player");
    if (!playersByMatch.has(a.matchId)) playersByMatch.set(a.matchId, new Map());
    playersByMatch.get(a.matchId)!.set(playerId, { playerId, name });
  }
  return rounds
    .map((m) => ({
      round: m.round,
      matchId: m.id,
      opponent: m.opponent,
      matchDate: m.matchDate,
      players: [...(playersByMatch.get(m.id)?.values() ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    }))
    .sort((a, b) => a.round - b.round);
}

async function nativeRoundsForGrade(grade: string, season: number): Promise<MatchRound[]> {
  const matches = await db
    .select({
      id: matchesTable.id,
      round: matchesTable.round,
      opponent: matchesTable.opponent,
      matchDate: matchesTable.matchDate,
    })
    .from(matchesTable)
    .where(
      and(
        eq(matchesTable.grade, grade),
        eq(matchesTable.season, season),
        eq(matchesTable.abandoned, false),
        isNotNull(matchesTable.round),
      ),
    );
  if (matches.length === 0) return [];

  const lines = await db
    .select({
      matchId: matchPlayerLinesTable.matchId,
      playerId: matchPlayerLinesTable.playerId,
      givenName: playersTable.givenName,
      surname: playersTable.surname,
    })
    .from(matchPlayerLinesTable)
    .innerJoin(playersTable, eq(playersTable.id, matchPlayerLinesTable.playerId))
    .where(
      inArray(
        matchPlayerLinesTable.matchId,
        matches.map((m) => m.id),
      ),
    );

  const playersByMatch = new Map<number, EligiblePlayer[]>();
  for (const l of lines) {
    if (!playersByMatch.has(l.matchId)) playersByMatch.set(l.matchId, []);
    playersByMatch.get(l.matchId)!.push({ playerId: l.playerId, name: playerName(l) });
  }
  for (const arr of playersByMatch.values()) {
    arr.sort((a, b) => a.name.localeCompare(b.name));
  }

  return matches
    .filter((m) => m.round != null)
    .map((m) => ({
      round: m.round as number,
      matchId: m.id,
      opponent: m.opponent,
      matchDate: m.matchDate,
      players: playersByMatch.get(m.id) ?? [],
    }))
    .sort((a, b) => a.round - b.round);
}
