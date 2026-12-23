import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { db, premiershipPlayersTable, premiershipsTable } from "@workspace/db";

/**
 * A player's premierships, one per premiership: a player can be on one team
 * list twice when an admin linked them by GUID and an older row links them by
 * player id. Captain when any of their rows says so; first-seen order kept.
 */
export function onePerPremiership<T extends { id: number; isCaptain: boolean }>(
  rows: readonly T[],
): T[] {
  const byId = new Map<number, T>();
  for (const r of rows) {
    const seen = byId.get(r.id);
    if (!seen) byId.set(r.id, r);
    else if (r.isCaptain && !seen.isCaptain) byId.set(r.id, { ...seen, isCaptain: true });
  }
  return [...byId.values()];
}

/** One premiership a player played in, as the player profile lists it. */
export type PlayerPremiershipRow = {
  id: number;
  year: number;
  grade: string;
  competition: string;
  venue: string | null;
  matchDate: string | null;
  result: string | null;
  mom: string | null;
  isCaptain: boolean;
};

/**
 * A central-backed player's premierships on the tenant's own board (#707):
 * team-list rows that link the player by central GUID (seeded, or linked by a
 * central-backed admin) OR by one of the tenant's player ids (hand-curated
 * rows, e.g. Halls Head's board from before its cut-over to central reads),
 * each premiership once, newest first. This tenant's lists only. The player
 * profile's `premierships` / `premiershipsWon` and the games milestone card's
 * premierships line both read this.
 *
 * Premierships are senior: junior premierships live in their own tables and
 * are never read here (juniors isolation).
 */
export async function loadPlayerPremierships(
  tenantId: number,
  link: { participantIds: readonly string[]; playerIds: readonly number[] },
): Promise<PlayerPremiershipRow[]> {
  const conditions = [
    link.participantIds.length > 0
      ? inArray(premiershipPlayersTable.participantId, [...link.participantIds])
      : undefined,
    link.playerIds.length > 0
      ? inArray(premiershipPlayersTable.playerId, [...link.playerIds])
      : undefined,
  ].filter((c) => c !== undefined);
  if (conditions.length === 0) return [];
  const rows = await db
    .select({
      id: premiershipsTable.id,
      year: premiershipsTable.year,
      grade: premiershipsTable.grade,
      competition: premiershipsTable.competition,
      venue: premiershipsTable.venue,
      matchDate: premiershipsTable.matchDate,
      result: premiershipsTable.result,
      mom: premiershipsTable.mom,
      isCaptain: premiershipPlayersTable.isCaptain,
    })
    .from(premiershipPlayersTable)
    .innerJoin(premiershipsTable, eq(premiershipsTable.id, premiershipPlayersTable.premiershipId))
    .where(and(eq(premiershipsTable.tenantId, tenantId), or(...conditions)))
    .orderBy(desc(premiershipsTable.year), asc(premiershipsTable.grade));
  return onePerPremiership(rows);
}

/** Season start year of a premiership won in calendar `year` (finals Jan–Jun close the previous season). */
export function premiershipSeasonStart(p: { year: number; matchDate: string | null }): number {
  const m = /^(\d{4})-(\d{2})/.exec(p.matchDate ?? "");
  if (m) return Number(m[2]) >= 7 ? Number(m[1]) : Number(m[1]) - 1;
  return p.year - 1;
}

/** "2019/20" for the season starting in 2019. */
export function premiershipSeasonLabel(p: { year: number; matchDate: string | null }): string {
  const start = premiershipSeasonStart(p);
  return `${start}/${String((start + 1) % 100).padStart(2, "0")}`;
}
