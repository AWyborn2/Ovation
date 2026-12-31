import { and, eq, sql } from "drizzle-orm";
import { db, matchesTable, type AwardVoteCountRow } from "@workspace/db";
import {
  linkVoteRounds,
  voteRoundMatchNote,
  type VoteRoundLink,
  type VoteRoundMatch,
} from "@workspace/scorecard/vote-count";
import { getTenantCentralClubId, tenantReadsFromCentral } from "./tenant";

/**
 * A vote count's rounds, each linked to the club's own match for it, so a
 * round with no votes can say why (a bye, a washout, a forfeit). Matches are
 * the tenant's own club's, in the count's grade and season, from the shared
 * scorecards. A club with no shared scorecards gets its rounds back unlinked.
 */
type CountRef = Pick<AwardVoteCountRow, "grade" | "season" | "rounds" | "roundMatches">;

/** The club's matches for a grade's season, in the order played. */
export async function countMatches(
  tenantId: number,
  grade: string,
  season: number,
): Promise<VoteRoundMatch[]> {
  const wanted = grade.trim().toLowerCase();
  let found: VoteRoundMatch[];
  if (await tenantReadsFromCentral(tenantId)) {
    let clubId: number;
    try {
      clubId = await getTenantCentralClubId(tenantId);
    } catch {
      return [];
    }
    const central = await import("@workspace/db/central-queries");
    const all = await central.centralClubMatches(clubId, { season });
    found = all
      .filter((m) => m.grade.toLowerCase() === wanted)
      .map((m) => ({
        id: m.id,
        round: m.round,
        stage: m.stage,
        competition: m.competition,
        opponent: m.opponent,
        matchDate: m.matchDate,
        abandoned: m.abandoned,
        result: m.result,
      }));
  } else {
    // A club on its own match records (the same source its stats read).
    found = await db
      .select({
        id: matchesTable.id,
        round: matchesTable.round,
        stage: matchesTable.stage,
        competition: matchesTable.competition,
        opponent: matchesTable.opponent,
        matchDate: matchesTable.matchDate,
        abandoned: matchesTable.abandoned,
        result: matchesTable.result,
      })
      .from(matchesTable)
      .where(and(eq(matchesTable.season, season), sql`lower(${matchesTable.grade}) = ${wanted}`));
  }
  return found.sort(
    (a, b) =>
      (a.matchDate ?? "9999").localeCompare(b.matchDate ?? "9999") ||
      (a.round ?? 999) - (b.round ?? 999) ||
      a.id - b.id,
  );
}

/** Each count's round links, reading a grade's season once. */
export async function withRoundLinks<T extends CountRef>(
  tenantId: number,
  counts: readonly T[],
): Promise<Array<T & { roundLinks: VoteRoundLink[] }>> {
  const cache = new Map<string, Promise<VoteRoundMatch[]>>();
  const matchesOf = (c: CountRef) => {
    const k = `${c.season}|${c.grade.trim().toLowerCase()}`;
    if (!cache.has(k)) cache.set(k, countMatches(tenantId, c.grade, c.season));
    return cache.get(k)!;
  };
  return Promise.all(
    counts.map(async (c) => ({
      ...c,
      roundLinks: linkVoteRounds(c.rounds, await matchesOf(c), c.roundMatches),
    })),
  );
}

/** A match as the admin's pick list shows it: "Round 5 · v Mandurah · 13/12/2025". */
export function matchOptionLabel(m: VoteRoundMatch): string {
  const t20 = /\bt20\b|\b20 match\b/i.test(m.competition ?? "") ? "T20 " : "";
  const round = m.stage ?? (m.round != null ? `Round ${m.round}` : "Match");
  return `${t20}${round} · ${voteRoundMatchNote(m).note}`;
}
