/**
 * The career stats line on a GAMES milestone card (Dec 2026): under the
 * tribute line, "4,812 runs · 187 wickets · 96 catches", and where the design
 * has room a second, shorter line, "HS 142* · BB 6/23".
 *
 * Only a games milestone shows it: a runs or wickets milestone already leads
 * with its stat. A milestone is a games one when its label names games
 * ("Games", "Career Games", "Club Games", "A Grade Games"). A junior card never
 * shows it (juniors isolation: the career fields are senior club totals, so a
 * junior card is never given them, and this guard keeps a hand-typed one off
 * too).
 *
 * The card fields are the player's club career up to and including the
 * milestone match (`careerRuns`, `careerWickets`, `careerCatches`,
 * `careerStumpings`, `careerHighScore`, `careerBestBowling`), every one
 * editable in Create.
 *
 * Keeper rule: a player with any stumpings is shown by their dismissals
 * (catches + stumpings), the way a keeper's career is told; everyone else by
 * their catches. Run-outs are never counted in either.
 *
 * Drop rules: a zero or empty part is left out (a bowler with no runs shows
 * wickets only), and with nothing left the whole line is empty, so the layer
 * bound to it does not draw.
 */

/** The milestone card fields this line reads. */
export type MilestoneCareerFields = {
  milestoneLabel?: string | null;
  junior?: boolean | null;
  careerRuns?: number | string | null;
  careerWickets?: number | string | null;
  careerCatches?: number | string | null;
  careerStumpings?: number | string | null;
  careerHighScore?: string | number | null;
  careerBestBowling?: string | null;
};

/** The two lines, each empty when it has nothing to say. */
export type MilestoneCareerLines = { statsLine: string; bestLine: string };

const SEP = " · ";

/** Whether a milestone label names games played (not runs, wickets or dismissals). */
export function isGamesMilestone(milestoneLabel: string | null | undefined): boolean {
  return /\bgames?\b/i.test(milestoneLabel ?? "");
}

/** A whole, non-negative count from a card field, or null when it isn't one. */
function count(v: unknown): number | null {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== ""
        ? Number(v.replace(/,/g, "").trim())
        : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** 4812 → "4,812" (thousands separators, whatever the browser's locale). */
export function thousands(n: number): string {
  return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function part(n: number | null, one: string, many: string): string | null {
  if (n === null || n === 0) return null;
  return `${thousands(n)} ${n === 1 ? one : many}`;
}

/** "142*" / "142" as given; "0", "0*" or blank → null (nothing worth showing). */
function highScore(v: unknown): string | null {
  const s = String(v ?? "").trim();
  const m = /^(\d+)(\*?)$/.exec(s);
  if (!m) return null;
  const runs = Number(m[1]);
  return runs > 0 ? `${runs}${m[2]}` : null;
}

/** "6/23" as given; no wickets or blank → null. */
function bestBowling(v: unknown): string | null {
  const s = String(v ?? "").trim();
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (!m) return null;
  return Number(m[1]) > 0 ? `${Number(m[1])}/${Number(m[2])}` : null;
}

/**
 * The card's career lines from its fields, empty for anything but a senior
 * games milestone.
 */
export function milestoneCareerLines(input: MilestoneCareerFields): MilestoneCareerLines {
  const none = { statsLine: "", bestLine: "" };
  if (input.junior || !isGamesMilestone(input.milestoneLabel)) return none;
  const catches = count(input.careerCatches) ?? 0;
  const stumpings = count(input.careerStumpings) ?? 0;
  const fielding =
    stumpings > 0
      ? part(catches + stumpings, "dismissal", "dismissals")
      : part(catches, "catch", "catches");
  const stats = [
    part(count(input.careerRuns), "run", "runs"),
    part(count(input.careerWickets), "wicket", "wickets"),
    fielding,
  ].filter((p): p is string => p !== null);
  const hs = highScore(input.careerHighScore);
  const bb = bestBowling(input.careerBestBowling);
  const best = [hs ? `HS ${hs}` : null, bb ? `BB ${bb}` : null].filter(
    (p): p is string => p !== null,
  );
  return { statsLine: stats.join(SEP), bestLine: best.join(SEP) };
}
