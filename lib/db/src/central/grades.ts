// ---------------------------------------------------------------------------
// Grade / season / round label parsing for the central PCA database. Central
// `matches.grade`, `.season` and `.round` are free text; every read maps them
// to the app's grade names, integer start-years and MatchStage values through
// the pure functions here. No database access in this module.
// ---------------------------------------------------------------------------

/**
 * Resolve a central `matches.grade` label to the app's grade name plus an
 * optional attributable `note` (sub-competition folding, divisions, sponsor
 * labels, deliberate exclusions). The note is for the comparison script's
 * output so mismatches are explainable.
 *
 * Built from the dump's ground-truth distinct labels. App grades:
 * "A Grade".."H Grade" (G Grade is new in 2026/27), "Female A Grade", "Female B Grade", "PPL", "Colts", and the age-based "Over 40s"/"Over 45s"/"Over 50s"/…
 * grades (non-PCA veterans competitions, counted as senior).
 * `appGrade: null` means deliberately unmapped (charity one-offs, Female C the
 * app doesn't have, junior / pathway grades). "Ladies T20", the Female B
 * predecessor, maps to "Female B Grade".
 */
// ---------------------------------------------------------------------------
// WA Premier Cricket (second association, Phase 3). Its grade vocabulary is
// numbered ("1st Grade"…"10th Grade", "Men's First Grade"), U-age shields
// ("Tony Mann Shield (Premier U15)"), One-Day grades and Masters — none of
// which occur in PCA labels, so these rules sit safely beside the PCA ones.
// Junior/pathway competitions are deliberately EXCLUDED from the senior central
// read (juniors-isolation invariant: junior data is never blended into senior
// stats); they stay in the data for a later juniors pass.
// ---------------------------------------------------------------------------
const WA_JUNIOR_RE =
  /\bu1[0-9]s?\b|\bunder\s*1\d\b|\byear\s*\d|\byr\s*\d|\bjunior\b|\bprimary\b|\bschool\b/;
const WA_ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};
/**
 * "Over 40s" / "over 45's" / "Over 50" → age 35–79 in capture 1. The optional
 * trailing "s" (with or without an apostrophe) is what the plain `over \d{2}`
 * Masters rule missed. Does not match "40 Over" (a 40-over format) or "30 OVERS".
 */
const OVER_AGE_RE = /\bover\s*(3[5-9]|[4-7]\d)\s*(?:['’]?s)?\b/;
const WA_WOMENS_RE = /\bwomen'?s?\b|\bfemale\b|\bladies\b|\bgirls\b/;

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** "1st grade" / "men's first grade" → "1st Grade" (women's → "Women's 1st Grade"). */
function waNumberedGrade(lower: string): string | null {
  let n: number | null = null;
  const num = /\b(\d{1,2})(?:st|nd|rd|th)\s*grade\b/.exec(lower);
  if (num) n = Number(num[1]);
  else {
    const word =
      /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s*grade\b/.exec(lower);
    if (word) n = WA_ORDINAL_WORDS[word[1] ?? ""] ?? null;
  }
  if (n === null) return null;
  const base = `${ordinal(n)} Grade`;
  return WA_WOMENS_RE.test(lower) ? `Women's ${base}` : base;
}

export interface CentralGradeMapping {
  appGrade: string | null;
  note?: string;
}

export function classifyCentralGrade(centralGrade: string | null): CentralGradeMapping {
  if (!centralGrade) return { appGrade: null };
  const raw = centralGrade.trim();
  if (!raw) return { appGrade: null };
  const lower = raw.toLowerCase();

  // Format caveats — these comps were ingested into the base grade's season in
  // the HH app (per-match workbooks), so they belong to the base grade but are
  // worth flagging when numbers diverge.
  const thorny = /thorny devil/.test(lower);
  const midYear = /mid-?year/.test(lower);
  const t20 = /\bt20\b/.test(lower) || /\b20 match\b/.test(lower);
  const formatNote = thorny
    ? "Thorny Devil Mid-Year T20 — ingested into the base grade's season in the app"
    : midYear
      ? "Mid-Year T20 — ingested into the base grade's season in the app"
      : t20
        ? "T20 sub-competition — folded into the base grade in the app"
        : undefined;

  // Deliberate exclusion: charity one-offs.
  if (/charity/.test(lower) || /glen dehring/.test(lower)) {
    return { appGrade: null, note: "excluded: charity one-off" };
  }

  // --- WA Premier Cricket labels (see the WA block above) ------------------
  if (WA_JUNIOR_RE.test(lower)) {
    return {
      appGrade: null,
      note: "WA junior/pathway grade — excluded from the senior central read",
    };
  }
  // Age-based veterans competitions ("Over 40s A Grade", "Focus Cup Over 45s",
  // "Over 45's - Focus Cup"). Each is its own app grade ("Over 40s"…), matched
  // BEFORE the generic "<letter> Grade" rule — which would otherwise file
  // "Over 40s A Grade" under A Grade — and before the Masters catch-all below.
  const overAge = OVER_AGE_RE.exec(lower);
  if (overAge) {
    return {
      appGrade: `Over ${overAge[1]}s`,
      note: "age-based veterans competition — its own grade, not the lettered grade in its name",
    };
  }
  const waNumbered = waNumberedGrade(lower);
  if (waNumbered) return { appGrade: waNumbered, note: formatNote };
  const waOneDay = /\bone\s*day\s*grade\s*(\d)\b/.exec(lower);
  if (waOneDay) return { appGrade: `One Day Grade ${waOneDay[1]}` };
  if (/\bmasters?\b|\bveterans?\b|\bvets\b|\bover\s*\d{2}\b/.test(lower)) {
    return { appGrade: "Masters" };
  }
  // WA senior T20 competitions ("Senior Men T20 Div1", "T20 Division 1"). Kept
  // deliberately specific so PCA "T20: B Grade" etc. still reach the letter rule.
  if (/\bt20\s*div(?:ision)?\s*\d\b|\bsenior\s*men\s*t20\b/.test(lower)) {
    return { appGrade: "T20" };
  }

  // PPL / Premier League, including the RetraVision/Retravision sponsor labels.
  if (
    /\bppl\b/.test(lower) ||
    /retravision/.test(lower) ||
    /peel premier/.test(lower) ||
    (/premier/.test(lower) && /league/.test(lower))
  ) {
    return {
      appGrade: "PPL",
      note: "PPL — the app recorded PPL as A Grade before 2019/20 (replit.md)",
    };
  }

  // Colts (incl. sponsor-prefixed "ID Athletic PCA Colts Competition").
  if (/\bcolts?\b/.test(lower)) return { appGrade: "Colts" };

  // Female grades — MUST precede the generic "<letter> Grade" matcher, since
  // "Female A Grade" contains "A Grade".
  if (/\bfemale\s*a\b/.test(lower)) {
    return { appGrade: "Female A Grade", note: formatNote };
  }
  // Ladies T20 (PCA 2017/18–2022/23) is the competition that became Senior
  // Female B Grade, so it counts as Female B Grade for every central club —
  // exactly as the native Halls Head app already recorded it.
  if (/\bladies\s*t20\b/.test(lower)) {
    return {
      appGrade: "Female B Grade",
      note: "Ladies T20 — the Female B Grade predecessor, counted as Female B Grade",
    };
  }
  if (/\bfemale\s*b\b/.test(lower)) {
    return { appGrade: "Female B Grade", note: formatNote };
  }
  if (/\bfemale\s*c\b/.test(lower)) {
    return { appGrade: null, note: "app has no Female C Grade (unmapped)" };
  }

  // C1 / C2 divisions — the generic matcher won't catch "C1 Grade" / "C2 Grade".
  if (/\bc1\s*grade\b/.test(lower)) {
    return { appGrade: "C Grade", note: "C1 division → C Grade" };
  }
  if (/\bc2\s*grade\b/.test(lower)) {
    return {
      appGrade: "C Grade",
      note: "C2 division → C Grade — verify the app didn't treat it separately",
    };
  }

  // Generic "<letter> Grade", with or without a cup suffix or sponsor prefix
  // ("A Grade", "A Grade: Wyllie Cup", "D Grade Ritchie Cup", "T20: B Grade").
  const labelled = /\b([a-h])\s*grade\b/.exec(lower);
  if (labelled) {
    return { appGrade: `${(labelled[1] ?? "").toUpperCase()} Grade`, note: formatNote };
  }
  // Bare single-letter grade code ("A", "B", …) with no "Grade" word.
  if (/^[a-h]$/.test(lower)) {
    return { appGrade: `${lower.toUpperCase()} Grade`, note: formatNote };
  }

  return { appGrade: null };
}

/**
 * The app grade a central `matches.grade` label rolls up to, or null when it
 * doesn't map (which excludes it from the central read). Thin wrapper over
 * {@link classifyCentralGrade} used for the leaderboard's grade filter.
 */
export function appGradeFromCentral(centralGrade: string | null): string | null {
  return classifyCentralGrade(centralGrade).appGrade;
}

/**
 * True when `grade` is an app grade a SENIOR central read can produce — the
 * guard the club overlay (hybrid stats plan U10, R8) applies to club history
 * rows, which carry a free-text app grade rather than a central label. A grade
 * is senior when the classifier maps it to itself ("A Grade", "Female B
 * Grade", "1st Grade", "Colts" …); junior / pathway / unmapped labels ("Under
 * 15", "Female C Grade") and un-normalised aliases ("Ladies T20", which is
 * stored as "Female B Grade") are not. "T20" is the one app grade the
 * classifier only reaches through a longer WA label, so it is listed.
 */
export function isSeniorAppGrade(grade: string | null | undefined): boolean {
  if (!grade) return false;
  const g = grade.trim();
  if (g === "T20") return true;
  return appGradeFromCentral(g) === g;
}

/**
 * True when a grade is a women's grade: an app grade ("Female A Grade", WA "Women's 1st
 * Grade") or a raw PlayHQ / central label ("Ladies T20", "Women's First Grade"). Decides
 * which senior shirt-number register (men / female) a fixture's team list feeds
 * (admin-menu-consolidation, migration 0047). Women play in men's grades too, so this
 * only ever says which register a FIXTURE belongs to, never which a person does.
 */
export function isWomensGrade(grade: string | null | undefined): boolean {
  if (!grade) return false;
  const lower = grade.trim().toLowerCase();
  if (WA_WOMENS_RE.test(lower)) return true;
  const app = appGradeFromCentral(grade);
  return app !== null && /^(female|women's)\b/i.test(app);
}

/**
 * True when a central `matches.season` text (e.g. "Summer 2002/03") belongs to
 * the app's integer start-year season (2002). Used only by the optional
 * season-scoped comparison; the live endpoint aggregates all seasons (career).
 */
export function centralSeasonMatchesStartYear(
  centralSeason: string | null,
  startYear: number,
): boolean {
  if (!centralSeason) return false;
  const yy = String((startYear + 1) % 100).padStart(2, "0");
  // Match "<startYear>/<yy>" (e.g. "2002/03"); fall back to a bare year token.
  return (
    centralSeason.includes(`${startYear}/${yy}`) ||
    new RegExp(`\\b${startYear}\\b`).test(centralSeason)
  );
}

/** Parse a central season text ("Summer 2002/03") to the app's int start year. */
export function parseSeasonStartYear(season: string | null): number | null {
  if (!season) return null;
  const m = /(\d{4})/.exec(season);
  return m ? Number(m[1]) : null;
}

/** Inverse of {@link parseSeasonStartYear} for display: 2002 → "2002/03". */
export function seasonLabelFromStartYear(startYear: number): string {
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, "0")}`;
}

/** Parse a central round text to an int round, or null for finals/unparseable. */
export function parseRound(round: string | null): number | null {
  if (!round) return null;
  if (/final|semi|grand|qualif|elimin|prelim/i.test(round)) return null;
  const m = /(\d+)/.exec(round);
  return m ? Number(m[1]) : null;
}

/**
 * The finals stage a round's name states outright ("Semi Final", "Grand Final", …), or null.
 * Unlike {@link parseStage} a bare "Final" is not read as the Grand Final.
 */
export function namedStage(text: string | null): string | null {
  if (!text) return null;
  if (/grand\s*final/i.test(text)) return "Grand Final";
  if (/qualif/i.test(text)) return "Qualifying Final";
  // Before "elimin": "Preliminary" contains it.
  if (/prelim/i.test(text)) return "Preliminary Final";
  if (/elimin/i.test(text)) return "Elimination Final";
  if (/semi/i.test(text)) return "Semi Final";
  return null;
}

/**
 * Map a central round/comp text to the app's MatchStage, or null for non-finals. A guess from
 * the name alone: matches projected from PlayHQ carry the association's own finals flag, which
 * {@link matchStage} prefers.
 */
export function parseStage(text: string | null): string | null {
  if (!text) return null;
  const named = namedStage(text);
  if (named) return named;
  if (/\bfinal\b/i.test(text)) return "Grand Final";
  return null;
}

/**
 * A PlayHQ match's finals stage from the association's own round list (`playhq.rounds`):
 *
 *  - `isFinalsRound` null (the round list isn't known): the name guess, {@link parseStage}.
 *  - PlayHQ's flag decides WHETHER it's a final: a round it doesn't flag is a regular round,
 *    whatever its name ("Cup Final Qualifier").
 *  - Among finals rounds, a name that states the stage wins ("Semi Final"), so a semi played
 *    before the association has created its Grand Final round is never called the decider.
 *  - Otherwise the grade's LAST finals round is the Grand Final, and an earlier finals round
 *    with a generic name ("Finals Week 1") gets no stage rather than a guessed one.
 */
export function finalsStage(
  roundName: string | null,
  isFinalsRound: boolean | null,
  isLastFinalsRound: boolean,
): string | null {
  if (isFinalsRound == null) return parseStage(roundName);
  if (!isFinalsRound) return null;
  return namedStage(roundName) ?? (isLastFinalsRound ? "Grand Final" : null);
}

/**
 * The stage to show and test for a central match: the stored PlayHQ-flag stage when the
 * projector knew the round list (`isFinalsRound` set), else the name guess. Builder-loaded
 * history has no flag and keeps the name guess.
 */
export function matchStage(m: {
  round: string | null;
  isFinalsRound?: boolean | null;
  stage?: string | null;
}): string | null {
  return m.isFinalsRound == null ? parseStage(m.round) : (m.stage ?? null);
}

/**
 * A central match's round number and finals stage, kept exclusive (the MatchStage contract: a
 * finals match has a stage and no round) even when PlayHQ names a finals round "Round 16".
 */
export function matchRoundStage(m: {
  round: string | null;
  isFinalsRound?: boolean | null;
  stage?: string | null;
}): { round: number | null; stage: string | null } {
  const stage = matchStage(m);
  return { round: stage ? null : parseRound(m.round), stage };
}
