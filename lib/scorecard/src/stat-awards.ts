/**
 * Stat awards: a season award decided from a grade's batting or bowling
 * figures, with the club's own qualifying rules.
 *
 * Pure: no React, DOM or database, so the API (ranking, recording the winner)
 * and the admin screen share one set of rules and they can be tested with
 * plain numbers.
 *
 * How a winner is found:
 *   1. "Qualified": players who meet the games rule AND the minimum runs or
 *      wickets, ranked by the award's measure.
 *   2. If nobody qualifies, the rule's fallback decides:
 *        - "aggregate": the most runs (or wickets) among players who meet the
 *          games rule, and failing that, among everyone;
 *        - "nextBest": the same measure, among players who meet the games rule
 *          only, and failing that, among everyone;
 *        - "none": no suggested winner.
 * The full ranked list always comes back, with why each player does or does
 * not qualify, so an admin can still pick someone else.
 */

export type StatAwardMetric = "runs" | "battingAverage" | "wickets" | "bowlingAverage";
export type StatAwardFallback = "aggregate" | "nextBest" | "none";

export const STAT_AWARD_METRICS: readonly StatAwardMetric[] = [
  "runs",
  "battingAverage",
  "wickets",
  "bowlingAverage",
];
export const STAT_AWARD_FALLBACKS: readonly StatAwardFallback[] = ["aggregate", "nextBest", "none"];

export const STAT_AWARD_METRIC_LABEL: Record<StatAwardMetric, string> = {
  runs: "Batting aggregate (most runs)",
  battingAverage: "Batting average (best average)",
  wickets: "Bowling aggregate (most wickets)",
  bowlingAverage: "Bowling average (best average)",
};

export interface StatAwardRule {
  metric: StatAwardMetric;
  /** Count finals matches (for the figures and for the games available). */
  includeFinals: boolean;
  /**
   * Share of the grade's games a player must have played, as a percentage
   * (33.34 is "a third"). Null means no share rule.
   */
  minGamesPercent: number | null;
  /** A fixed minimum number of games. Null means none. */
  minGames: number | null;
  /** Minimum season runs (batting awards). Null means none. */
  minRuns: number | null;
  /** Minimum season wickets (bowling awards). Null means none. */
  minWickets: number | null;
  /** What happens when nobody meets every rule. */
  fallback: StatAwardFallback;
}

export const DEFAULT_STAT_AWARD_RULE: StatAwardRule = {
  metric: "runs",
  includeFinals: false,
  minGamesPercent: null,
  minGames: null,
  minRuns: null,
  minWickets: null,
  fallback: "aggregate",
};

/** One player's season in the grade. */
export interface StatAwardLine {
  /** The player's id in the club's own id space; null when not linked. */
  playerId: number | null;
  name: string;
  games: number;
  innings: number;
  notOuts: number;
  runs: number;
  highScore: number | null;
  highScoreNotOut: boolean;
  wickets: number;
  runsConceded: number;
  /** Legal balls bowled, when known (for the overs in the stat line). */
  ballsBowled: number | null;
}

export type StatAwardTier = "qualified" | "gamesOnly" | "anyone" | "none";

export interface StatAwardCandidate extends StatAwardLine {
  /** 1-based place in the list as ranked; tied players share a place. */
  place: number;
  /** The measure's value: runs, wickets or an average. Null when undefined. */
  value: number | null;
  /** "612 runs", "47.08", "31 wickets", "11.42". */
  valueLabel: string;
  battingAverage: number | null;
  bowlingAverage: number | null;
  meetsGames: boolean;
  meetsMinimum: boolean;
  qualified: boolean;
  /** Whether the player is in the group the suggested winner came from. */
  inPool: boolean;
  /** Plain reasons the player does not qualify; empty when they do. */
  reasons: string[];
  /** What goes on the winner's slide: "612 runs @ 47.08 · HS 104* · 12 games". */
  statLine: string;
}

export interface StatAwardResult {
  /** Games the club played in the grade that season (finals as the rule says). */
  teamGames: number;
  /** Games a player needs under the rule (0 when there is no games rule). */
  gamesNeeded: number;
  /** Which group the suggested winners came from. */
  tier: StatAwardTier;
  /** One line for the admin: how the suggestion was reached. */
  explanation: string;
  /** Everyone, best first: the suggested group first, then the rest. */
  candidates: StatAwardCandidate[];
  /** The suggested winner or tied winners. Empty when there is none. */
  winners: StatAwardCandidate[];
}

/** Games needed under a rule: the larger of the share and the fixed minimum. */
export function gamesNeeded(rule: StatAwardRule, teamGames: number): number {
  const share =
    rule.minGamesPercent != null && rule.minGamesPercent > 0
      ? // A third of 14 is 4.67, so 5 games. The tiny allowance stops 33.34% of
        // 12 (4.0008) from being read as 5.
        Math.ceil((rule.minGamesPercent / 100) * teamGames - 0.01)
      : 0;
  return Math.max(0, share, rule.minGames ?? 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function battingAverage(
  l: Pick<StatAwardLine, "runs" | "innings" | "notOuts">,
): number | null {
  const outs = l.innings - l.notOuts;
  return outs > 0 ? round2(l.runs / outs) : null;
}

export function bowlingAverage(l: Pick<StatAwardLine, "runsConceded" | "wickets">): number | null {
  return l.wickets > 0 ? round2(l.runsConceded / l.wickets) : null;
}

const isBatting = (m: StatAwardMetric) => m === "runs" || m === "battingAverage";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const fixed2 = (n: number) => n.toFixed(2);

/** Legal balls as overs: 62 balls is "10.2". */
export function oversText(balls: number): string {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

/** The season stat line for a slide, for the side of the game the award is about. */
export function statAwardStatLine(l: StatAwardLine, metric: StatAwardMetric): string {
  const games = plural(l.games, "game");
  if (isBatting(metric)) {
    const avg = battingAverage(l);
    const parts = [
      avg == null ? plural(l.runs, "run") : `${plural(l.runs, "run")} @ ${fixed2(avg)}`,
    ];
    if (l.highScore != null) parts.push(`HS ${l.highScore}${l.highScoreNotOut ? "*" : ""}`);
    parts.push(`${l.innings} innings`);
    parts.push(games);
    return parts.join(" · ");
  }
  const avg = bowlingAverage(l);
  const parts = [
    avg == null ? plural(l.wickets, "wicket") : `${plural(l.wickets, "wicket")} @ ${fixed2(avg)}`,
  ];
  if (l.ballsBowled != null && l.ballsBowled > 0) parts.push(`${oversText(l.ballsBowled)} overs`);
  parts.push(games);
  return parts.join(" · ");
}

/**
 * A player's whole season in a grade for a player of the year slide: batting,
 * then bowling when they bowled, then games. Ends like a generated line, so
 * isGeneratedStatLine knows it.
 */
export function seasonAllRoundLine(l: StatAwardLine): string {
  const parts: string[] = [];
  if (l.innings > 0) {
    const avg = battingAverage(l);
    parts.push(avg == null ? plural(l.runs, "run") : `${plural(l.runs, "run")} @ ${fixed2(avg)}`);
    if (l.highScore != null) parts.push(`HS ${l.highScore}${l.highScoreNotOut ? "*" : ""}`);
  }
  if (l.wickets > 0) {
    const avg = bowlingAverage(l);
    parts.push(`${plural(l.wickets, "wicket")}${avg == null ? "" : ` @ ${fixed2(avg)}`}`);
  }
  parts.push(plural(l.games, "game"));
  return parts.join(" · ");
}

function valueOf(l: StatAwardLine, metric: StatAwardMetric): number | null {
  switch (metric) {
    case "runs":
      return l.runs;
    case "wickets":
      return l.wickets;
    case "battingAverage":
      return battingAverage(l);
    case "bowlingAverage":
      return bowlingAverage(l);
  }
}

function labelOf(value: number | null, metric: StatAwardMetric): string {
  if (value == null) return "no average";
  if (metric === "runs") return plural(value, "run");
  if (metric === "wickets") return plural(value, "wicket");
  return fixed2(value);
}

/**
 * Two players on a measure, on the exact figures: negative when `a` is better,
 * zero when they are level. Averages are compared as fractions, never on the
 * two decimals shown (11.7619 and 11.7647 both print 11.76 but are not level).
 * A bowling average is better when it is lower; no average sorts last.
 */
function onMeasure(a: StatAwardLine, b: StatAwardLine, metric: StatAwardMetric): number {
  if (metric === "runs") return b.runs - a.runs;
  if (metric === "wickets") return b.wickets - a.wickets;
  const batting = metric === "battingAverage";
  const [an, ad] = batting ? [a.runs, a.innings - a.notOuts] : [a.runsConceded, a.wickets];
  const [bn, bd] = batting ? [b.runs, b.innings - b.notOuts] : [b.runsConceded, b.wickets];
  if (ad <= 0 || bd <= 0) return ad <= 0 && bd <= 0 ? 0 : ad <= 0 ? 1 : -1;
  const d = an * bd - bn * ad; // sign of a's average minus b's
  return batting ? -d : d;
}

/** Best first for a measure. */
function compare(metric: StatAwardMetric) {
  return (a: StatAwardCandidate, b: StatAwardCandidate): number =>
    onMeasure(a, b, metric) || tieBreak(a, b, metric);
}

/** Level on the measure: more runs (or wickets) first, then the name. */
function tieBreak(a: StatAwardCandidate, b: StatAwardCandidate, metric: StatAwardMetric): number {
  const d = isBatting(metric) ? b.runs - a.runs : b.wickets - a.wickets;
  return d !== 0 ? d : a.name.localeCompare(b.name);
}

/** Whether two players are level on a measure (a shared award). */
function level(a: StatAwardCandidate, b: StatAwardCandidate, metric: StatAwardMetric): boolean {
  return onMeasure(a, b, metric) === 0;
}

/**
 * Whether a stored stat line is one this module wrote (so a fresh one may
 * replace it) and not an admin's own words.
 */
export function isGeneratedStatLine(line: string): boolean {
  const t = line.trim();
  // A vote count's line: "14 votes", or the votes then the season's figures.
  if (/^\d+ votes?$/.test(t)) return true;
  return /^(\d+ votes? · )?(\d+ (runs?|wickets?)( @ \d+\.\d{2})?( · .+)? · )?\d+ games?$/.test(t);
}

/**
 * Rank a grade's season against an award's rule. `teamGames` is how many
 * games the club played in the grade (finals counted as the rule says).
 */
export function rankStatAward(
  rule: StatAwardRule,
  lines: readonly StatAwardLine[],
  teamGames: number,
): StatAwardResult {
  const needed = gamesNeeded(rule, teamGames);
  const batting = isBatting(rule.metric);
  const minimum = batting ? rule.minRuns : rule.minWickets;
  const aggregate: StatAwardMetric = batting ? "runs" : "wickets";

  const all: StatAwardCandidate[] = lines
    // A player who never batted (or bowled) has no place on that award's list.
    .filter((l) =>
      batting
        ? l.innings > 0
        : l.ballsBowled == null
          ? l.wickets > 0 || l.runsConceded > 0
          : l.ballsBowled > 0,
    )
    .map((l) => {
      const value = valueOf(l, rule.metric);
      const meetsGames = l.games >= needed;
      const total = batting ? l.runs : l.wickets;
      const meetsMinimum = minimum == null || total >= minimum;
      const reasons: string[] = [];
      if (!meetsGames) reasons.push(`Played ${plural(l.games, "game")}, needs ${needed}`);
      if (!meetsMinimum) {
        reasons.push(
          batting
            ? `${plural(l.runs, "run")}, needs ${minimum}`
            : `${plural(l.wickets, "wicket")}, needs ${minimum}`,
        );
      }
      if (value == null) {
        reasons.push(batting ? "Never dismissed, so no average" : "No wickets, so no average");
      }
      return {
        ...l,
        place: 0,
        value,
        valueLabel: labelOf(value, rule.metric),
        battingAverage: battingAverage(l),
        bowlingAverage: bowlingAverage(l),
        meetsGames,
        meetsMinimum,
        qualified: meetsGames && meetsMinimum && value != null,
        inPool: false,
        reasons,
        statLine: statAwardStatLine(l, rule.metric),
      };
    });

  // The group the winner comes from, and the measure that ranks it.
  let tier: StatAwardTier = "none";
  let pool: StatAwardCandidate[] = [];
  let by: StatAwardMetric = rule.metric;
  const qualified = all.filter((c) => c.qualified);
  if (qualified.length > 0) {
    tier = "qualified";
    pool = qualified;
  } else if (rule.fallback !== "none") {
    by = rule.fallback === "aggregate" ? aggregate : rule.metric;
    const usable = (c: StatAwardCandidate) => valueOf(c, by) != null && (valueOf(c, by) ?? 0) > 0;
    const games = all.filter((c) => c.meetsGames && usable(c));
    if (games.length > 0) {
      tier = "gamesOnly";
      pool = games;
    } else {
      const anyone = all.filter(usable);
      if (anyone.length > 0) {
        tier = "anyone";
        pool = anyone;
      }
    }
  }

  pool = [...pool].sort(compare(by));
  const inPool = new Set(pool);
  for (const c of pool) c.inPool = true;
  const rest = all.filter((c) => !inPool.has(c)).sort(compare(rule.metric));
  const candidates = [...pool, ...rest];
  // Places: tied players share one, and the next player skips (1, 1, 3).
  candidates.forEach((c, i) => {
    const prev = candidates[i - 1];
    const samePool = prev !== undefined && inPool.has(prev) === inPool.has(c);
    c.place = samePool && level(prev, c, inPool.has(c) ? by : rule.metric) ? prev.place : i + 1;
  });
  const best = pool[0];
  const winners = best ? pool.filter((c) => level(c, best, by)) : [];

  return {
    teamGames,
    gamesNeeded: needed,
    tier,
    explanation: explain(rule, tier, needed, minimum, batting, by),
    candidates,
    winners,
  };
}

function explain(
  rule: StatAwardRule,
  tier: StatAwardTier,
  needed: number,
  minimum: number | null,
  batting: boolean,
  by: StatAwardMetric,
): string {
  const what = batting ? "runs" : "wickets";
  const rules = [
    needed > 0 ? `${plural(needed, "game")} played` : null,
    minimum != null ? `${minimum} ${what}` : null,
  ].filter(Boolean);
  const ruleText = rules.length > 0 ? rules.join(" and ") : "no minimums";
  const measure = STAT_AWARD_METRIC_LABEL[by].replace(/ \(.*\)$/, "").toLowerCase();
  switch (tier) {
    case "qualified":
      return `Ranked by ${measure} among players who meet the rule (${ruleText}).`;
    case "gamesOnly":
      return `Nobody met every rule (${ruleText}), so this is the best ${measure} among players who played enough games.`;
    case "anyone":
      return `Nobody met the rule (${ruleText}), not even on games played, so this is the best ${measure} of everyone in the grade.`;
    case "none":
      return rule.fallback === "none"
        ? `Nobody met the rule (${ruleText}), and this award has no fallback, so there is no suggested winner.`
        : "No figures for this grade and season yet.";
  }
}

/** Check a rule that came from a form or the API; returns the first problem. */
export function statAwardRuleProblem(rule: StatAwardRule): string | null {
  if (!STAT_AWARD_METRICS.includes(rule.metric)) return "Choose what the award is decided on.";
  if (!STAT_AWARD_FALLBACKS.includes(rule.fallback))
    return "Choose what happens when nobody qualifies.";
  const pct = rule.minGamesPercent;
  if (pct != null && !(pct >= 0 && pct <= 100))
    return "The share of games must be between 0 and 100.";
  for (const [label, n] of [
    ["Minimum games", rule.minGames],
    ["Minimum runs", rule.minRuns],
    ["Minimum wickets", rule.minWickets],
  ] as const) {
    if (n != null && !(Number.isInteger(n) && n >= 0 && n <= 100000)) {
      return `${label} must be a whole number of 0 or more.`;
    }
  }
  return null;
}
