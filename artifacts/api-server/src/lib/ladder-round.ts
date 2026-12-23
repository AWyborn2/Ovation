/**
 * The Ladder card's "AFTER ROUND n" (kind × look matrix follow-up, Dec 2026):
 * the latest completed round of a grade's season, from the club's central
 * matches in that grade and season (`centralClubMatches`, read through
 * `@workspace/db/central-queries`).
 */

/** The fields of a central match summary the round reads. */
export interface RoundMatch {
  /** The regular-season round number; null for a final (`matchRoundStage`) or an unnumbered round. */
  round: number | null;
  result: string | null;
  abandoned: boolean;
}

/**
 * The highest numbered round with a finished or abandoned match (an
 * abandoned round still counts on the ladder), or null when none has one. A
 * match still in progress (no result yet) doesn't complete its round, and
 * finals are not numbered rounds.
 */
export function latestCompletedRound(matches: readonly RoundMatch[]): number | null {
  let latest: number | null = null;
  for (const m of matches) {
    if (m.round == null || !Number.isInteger(m.round) || m.round <= 0) continue;
    if (m.result == null && !m.abandoned) continue;
    if (latest === null || m.round > latest) latest = m.round;
  }
  return latest;
}
