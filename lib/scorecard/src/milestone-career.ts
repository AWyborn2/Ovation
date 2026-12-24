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

// ── The stats row (Ash, Dec 2026) ──────────────────────────────────────────

/**
 * The stats row under the player's name on a GAMES milestone card, at Portrait
 * and Story: small accent labels over the values, spread evenly across the
 * card.
 *
 *   RUNS   WKTS  CTS  ST  HS    BB
 *   2,454  4     140  14  107*  3/49
 *
 * It replaces the career line's two lines in the library looks (the old
 * `careerLine` / `careerBestLine` tokens stay bound for club copies that still
 * draw them). Unlike that line, catches and stumpings are separate columns:
 * CTS is the catches, ST shows only when the player has a stumping.
 *
 * Drop rules: a column with no value (blank or 0) is left out, and the design's
 * row closes up so the rest spread evenly. When the row is crowded (more value
 * characters than `STATS_ROW_TIGHT_CHARS`), BB goes first, then HS: the career
 * totals always stay. A junior card or any other milestone has no row.
 */
export type StatsColumnKey =
  "runs" | "wickets" | "catches" | "stumpings" | "highScore" | "bestBowling";

export type StatsColumn = { key: StatsColumnKey; label: string; value: string };

/** The row's columns in the order they draw, with their labels. */
export const STATS_ROW_COLUMNS: readonly { key: StatsColumnKey; label: string }[] = [
  { key: "runs", label: "RUNS" },
  { key: "wickets", label: "WKTS" },
  { key: "catches", label: "CTS" },
  { key: "stumpings", label: "ST" },
  { key: "highScore", label: "HS" },
  { key: "bestBowling", label: "BB" },
];

/**
 * The most value characters the row holds before it drops the bests: "2,454 4
 * 140 14 107* 3/49" is 19; a keeper's five-figure career ("12,345 1,234 456
 * 78 287* 10/100", 26) loses BB and keeps HS (20).
 */
export const STATS_ROW_TIGHT_CHARS = 20;

/** The stats row's columns, in order; empty for anything but a senior games milestone. */
export function milestoneStatsRow(input: MilestoneCareerFields): StatsColumn[] {
  if (input.junior || !isGamesMilestone(input.milestoneLabel)) return [];
  const n = (v: unknown) => {
    const c = count(v);
    return c === null || c === 0 ? null : thousands(c);
  };
  const values: Record<StatsColumnKey, string | null> = {
    runs: n(input.careerRuns),
    wickets: n(input.careerWickets),
    catches: n(input.careerCatches),
    stumpings: n(input.careerStumpings),
    highScore: highScore(input.careerHighScore),
    bestBowling: bestBowling(input.careerBestBowling),
  };
  let cols = STATS_ROW_COLUMNS.filter((c) => values[c.key] !== null).map((c) => ({
    ...c,
    value: values[c.key]!,
  }));
  const chars = () => cols.reduce((sum, c) => sum + c.value.length, 0);
  for (const drop of ["bestBowling", "highScore"] as const)
    if (chars() > STATS_ROW_TIGHT_CHARS) cols = cols.filter((c) => c.key !== drop);
  return cols;
}

/**
 * The stats row as one plain line ("RUNS 2,454 · WKTS 4 · CTS 140"), empty when
 * the row has nothing: what a design that draws the row shows it by, and a
 * one-line fallback for a design that has no row.
 */
export function milestoneStatsLine(cols: readonly StatsColumn[]): string {
  return cols.map((c) => `${c.label} ${c.value}`).join(SEP);
}

/**
 * Whether a milestone card's small tier label above the big number only repeats
 * the milestone, so Portrait and Story leave it out (Ash, Dec 2026: the
 * milestone shows at most twice, the big number with its label and the tribute
 * line). Every senior games milestone ("200 Games", "Club Milestone"); a runs
 * or wickets milestone when its tier names the milestone's own number ("5000
 * Runs", "10K Runs" over 10,000). A named tier ("Ten Thousand Club") and every
 * junior card keep theirs.
 */
export function milestoneTierRepeats(
  input: MilestoneCareerFields & {
    tierLabel?: string | null;
    currentValue?: number | string | null;
    threshold?: number | string | null;
  },
): boolean {
  if (input.junior) return false;
  if (isGamesMilestone(input.milestoneLabel)) return true;
  const m = /^\s*([\d,]+(?:\.\d+)?)\s*(k)?\b/i.exec(input.tierLabel ?? "");
  if (!m) return false;
  const tier = Number(m[1]!.replace(/,/g, "")) * (m[2] ? 1000 : 1);
  return [input.threshold, input.currentValue].some((v) => {
    const c = count(v);
    return c !== null && c > 0 && c === tier;
  });
}

/** The premierships line's fields on a games milestone card. */
export type MilestonePremierships = {
  /** "3", empty at 0 or with no count (the line then hides). */
  count: string;
  /** "A Grade 2019/20 · B Grade 2015/16", empty with no list. */
  list: string;
};

/**
 * The player's premierships on a senior games milestone card: the count the
 * player's profile shows (`careerPremierships`) and the optional list. Empty
 * (so the line hides) at 0, with no count, on a junior card or any other
 * milestone.
 */
export function milestonePremierships(
  input: MilestoneCareerFields & {
    careerPremierships?: number | string | null;
    careerPremiershipList?: string | null;
  },
): MilestonePremierships {
  const none = { count: "", list: "" };
  if (input.junior || !isGamesMilestone(input.milestoneLabel)) return none;
  const c = count(input.careerPremierships);
  if (c === null || c === 0) return none;
  return { count: String(c), list: String(input.careerPremiershipList ?? "").trim() };
}
