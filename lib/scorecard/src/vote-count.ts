/**
 * Vote counts (awards night part 2): a club's own count night, read from the
 * spreadsheet it keeps (a PlayHQ award export or its own workbook). One grid
 * per grade: a PLAYERS column, one column per round, and often a VOTES total.
 *
 * Pure: the server turns a file into grids of cell text, this module turns a
 * grid into rounds and rows, and builds the round by round ladder the slides
 * show. The sheet's own totals are never trusted: totals are summed here and a
 * difference is reported as a warning.
 */

/** One player's votes, one entry per round. null: no match that round ("-"). */
export interface VoteCountRow {
  name: string;
  votes: (number | null)[];
}

export interface ParsedVoteSheet {
  /** Round labels as the sheet has them ("R1", "GF", "Match Day 3"). */
  rounds: string[];
  rows: VoteCountRow[];
  /** Plain notes for the admin: totals that differ, rows skipped, and so on. */
  warnings: string[];
}

const TOTAL_HEADER = /^(votes?|totals?|final tally|tally)$/i;
const NAME_HEADER = /^(players?|names?)$/i;
/** Columns that sit beside the rounds and are not votes. */
const NOT_A_ROUND = /^(#|no\.?|pos(ition)?|rank|games?|matches|played|club|team|grade|notes?)$/i;
const cell = (row: readonly unknown[] | undefined, c: number): string =>
  row?.[c] == null ? "" : String(row[c]).trim();

/** "Jo Phelps *" is Jo Phelps: scorers mark players with a trailing star. */
export function cleanVoteName(raw: string): string {
  return raw
    .replace(/[*\u2020#]+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Read one sheet. Returns null when the sheet has no PLAYERS header (a tally
 * or notes sheet), so the caller can leave it out.
 */
export function parseVoteSheet(grid: readonly (readonly unknown[])[]): ParsedVoteSheet | null {
  let headerAt = -1;
  let nameCol = -1;
  for (let r = 0; r < Math.min(grid.length, 15) && headerAt < 0; r++) {
    const row = grid[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      if (NAME_HEADER.test(cell(row, c))) {
        headerAt = r;
        nameCol = c;
        break;
      }
    }
  }
  if (headerAt < 0) return null;

  const header = grid[headerAt] ?? [];
  const width = Math.max(...grid.slice(headerAt).map((r) => r.length), 0);
  const roundCols: number[] = [];
  let totalCol = -1;
  for (let c = 0; c < width; c++) {
    if (c === nameCol) continue;
    const h = cell(header, c);
    if (h === "") continue; // an unnamed column holds a subtotal: never a round
    if (TOTAL_HEADER.test(h)) totalCol = c;
    else if (!NOT_A_ROUND.test(h)) roundCols.push(c);
  }
  // No VOTES column: a trailing unnamed column usually holds the totals.
  if (totalCol < 0) {
    const last = roundCols[roundCols.length - 1] ?? nameCol;
    for (let c = width - 1; c > last; c--) {
      if (grid.slice(headerAt + 1).some((r) => /^\d+$/.test(cell(r, c)))) {
        totalCol = c;
        break;
      }
    }
  }
  const warnings: string[] = [];
  if (roundCols.length === 0) return null;
  // Say so when a column with no heading holds numbers and was not counted.
  const body = grid.slice(headerAt + 1).filter((r) => !/^totals?\b/i.test(cell(r, nameCol)));
  let unnamed = 0;
  for (let c = 0; c < width; c++) {
    if (c === nameCol || c === totalCol || cell(header, c) !== "") continue;
    if (body.some((r) => /^\d+(\.\d+)?$/.test(cell(r, c)) && Number(cell(r, c)) > 0)) unnamed += 1;
  }
  if (unnamed > 0) {
    warnings.push(
      `${unnamed} column${unnamed === 1 ? "" : "s"} with no heading ${unnamed === 1 ? "holds" : "hold"} numbers and ${unnamed === 1 ? "was" : "were"} not counted (usually a subtotal). Give a column a heading if it is a round.`,
    );
  }

  const rows: VoteCountRow[] = [];
  const seen = new Map<string, VoteCountRow>();
  for (let r = headerAt + 1; r < grid.length; r++) {
    const row = grid[r];
    const rawName = cell(row, nameCol);
    if (rawName === "") continue;
    if (NAME_HEADER.test(rawName)) {
      warnings.push("A second table further down the sheet was left out.");
      break;
    }
    if (/^totals?\b/i.test(rawName)) continue;
    const name = cleanVoteName(rawName);
    if (name === "") continue;
    let bad = 0;
    let rounded = 0;
    const votes = roundCols.map((c) => {
      const v = cell(row, c);
      if (v === "") return 0;
      if (/^[-\u2013\u2014]$/.test(v)) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 99) {
        bad += 1;
        return 0;
      }
      if (!Number.isInteger(n)) rounded += 1;
      return Math.round(n);
    });
    if (rounded > 0) warnings.push(`${name}: part votes were rounded to whole votes.`);
    if (bad > 0)
      warnings.push(`${name}: ${bad} cell${bad === 1 ? "" : "s"} could not be read as votes.`);
    const sum = votes.reduce<number>((a, v) => a + (v ?? 0), 0);
    if (totalCol >= 0) {
      const stated = cell(row, totalCol);
      if (/^\d+(\.\d+)?$/.test(stated) && Number(stated) !== sum) {
        warnings.push(`${name}: the sheet says ${stated} votes, the rounds add up to ${sum}.`);
      }
    }
    const key = name.toLowerCase();
    const before = seen.get(key);
    if (before) {
      // The same player twice: add the lines together and say so.
      before.votes = before.votes.map((v, i) =>
        v == null && votes[i] == null ? null : (v ?? 0) + (votes[i] ?? 0),
      );
      warnings.push(`${name} is on the sheet twice; the two lines were added together.`);
      continue;
    }
    const line = { name, votes };
    seen.set(key, line);
    rows.push(line);
  }

  // Rounds nobody polled in (a bye, a washout, a forfeit) are kept, so each can
  // be linked to its match and say why.
  const empty = roundCols.filter((_, i) => !rows.some((row) => (row.votes[i] ?? 0) > 0)).length;
  if (empty > 0 && rows.length > 0) {
    warnings.push(
      `${empty} round${empty === 1 ? " has" : "s have"} no votes (a bye, a washout or a forfeit). ${empty === 1 ? "It is" : "They are"} kept, with no slide on the night.`,
    );
  }
  return {
    rounds: roundCols.map((c) => cell(header, c)),
    rows: rows.filter((row) => row.votes.some((v) => (v ?? 0) > 0)),
    warnings,
  };
}

/** "R5" reads "Round 5" on the big screen; a club's own label is kept. */
export function voteRoundLabel(raw: string): string {
  const t = raw.trim();
  const t20 = /^t20[\s:-]*(.+)$/i.exec(t);
  if (t20) return `T20 ${voteRoundLabel(t20[1]!)}`;
  let m = /^(?:r|rd|round)\s*(\d+)$/i.exec(t);
  if (m) return `Round ${m[1]}`;
  m = /^fr\s*(\d+)$/i.exec(t);
  if (m) return `Finals Round ${m[1]}`;
  const finals: Record<string, string> = {
    qf: "Quarter Final",
    ef: "Elimination Final",
    sf: "Semi Final",
    pf: "Preliminary Final",
    gf: "Grand Final",
    f: "Final",
  };
  return finals[t.toLowerCase()] ?? t;
}

export interface VoteLadderEntry {
  name: string;
  total: number;
  /** Shared when level: 1, 1, 3. */
  rank: number;
  /** Position in the list before this round, from 0; null when new to it. */
  previousIndex: number | null;
  /** Votes polled this round. */
  gained: number;
}

export interface VoteRoundSummary {
  round: string;
  label: string;
  /** Who polled this round, most votes first. */
  votes: { name: string; votes: number }[];
  /** The ladder after this round, leaders first, cut to `top`. */
  ladder: VoteLadderEntry[];
  /** Who was on the ladder before this round and fell off it. */
  dropped: { name: string; total: number; previousIndex: number }[];
  final: boolean;
  /** Nobody polled: a bye, a washout, a forfeit. No slide on the night. */
  empty: boolean;
}

function standings(rows: readonly VoteCountRow[], upTo: number) {
  return rows
    .map((r) => ({
      name: r.name,
      total: r.votes.slice(0, upTo + 1).reduce<number>((a, v) => a + (v ?? 0), 0),
    }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** Every round's votes and the ladder after it, for the count night slides. */
export function voteCountRounds(
  rounds: readonly string[],
  rows: readonly VoteCountRow[],
  top = 10,
): VoteRoundSummary[] {
  const polled = (i: number) => rows.some((r) => (r.votes[i] ?? 0) > 0);
  const last = rounds.reduce((at, _, i) => (polled(i) ? i : at), -1);
  return rounds.map((round, i) => {
    const before = i === 0 ? [] : standings(rows, i - 1);
    const after = standings(rows, i);
    const ladder = after.slice(0, top).map((r, at) => {
      const first = after.findIndex((o) => o.total === r.total);
      const prev = before.findIndex((o) => o.name === r.name);
      return {
        name: r.name,
        total: r.total,
        rank: first + 1,
        previousIndex: prev >= 0 && prev < top ? prev : null,
        gained: rows.find((row) => row.name === r.name)?.votes[i] ?? 0,
        _at: at,
      };
    });
    return {
      round,
      label: voteRoundLabel(round),
      votes: rows
        .map((r) => ({ name: r.name, votes: r.votes[i] ?? 0 }))
        .filter((r) => r.votes > 0)
        .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name)),
      ladder: ladder.map(({ _at, ...e }) => e),
      dropped: before
        .slice(0, top)
        .map((r, previousIndex) => ({ name: r.name, total: r.total, previousIndex }))
        .filter((r) => !ladder.some((l) => l.name === r.name)),
      final: i === last,
      empty: !polled(i),
    };
  });
}

/** The leaders of a finished count (level players share it). */
export function voteCountLeaders(rows: readonly VoteCountRow[]): { name: string; total: number }[] {
  const table = standings(rows, Number.MAX_SAFE_INTEGER);
  return table.filter((r) => r.total === table[0]?.total);
}

/** The whole table of a finished count, leaders first. */
export function voteCountTable(rows: readonly VoteCountRow[]): { name: string; total: number }[] {
  return standings(rows, Number.MAX_SAFE_INTEGER);
}

/** What a round's heading says about its match: "T20 SF", "Match Day 12 (B-E Round 8)". */
export interface VoteRoundRef {
  t20: boolean;
  round: number | null;
  /** "Semi Final", "Grand Final" and so on. */
  stage: string | null;
}

/** Read a round heading. Null when it names neither a round number nor a final. */
export function parseVoteRoundRef(raw: string): VoteRoundRef | null {
  // A bracket says which competition round a match day was: it wins.
  const inner = /\(([^)]+)\)/.exec(raw)?.[1] ?? raw;
  const t20 = /\bt20\b/i.test(inner);
  const rest = inner
    .replace(/\bt20\b[\s:-]*/i, "")
    .replace(/^[a-z](?:\s*-\s*[a-z])?\s+(?=r)/i, "") // "B-E Round 8"
    .trim();
  const label = voteRoundLabel(rest);
  let m = /^Round (\d+)$/.exec(label);
  if (m) return { t20, round: Number(m[1]), stage: null };
  m = /^(?:rd|round)\.?\s*(\d+)$/i.exec(rest);
  if (m) return { t20, round: Number(m[1]), stage: null };
  if (/final/i.test(label) && label !== rest) return { t20, round: null, stage: label };
  if (/^(quarter|elimination|semi|preliminary|grand)?\s*-?\s*final$/i.test(rest)) {
    return { t20, round: null, stage: rest };
  }
  return null;
}

/** A club match a round can be linked to. */
export interface VoteRoundMatch {
  id: number;
  round: number | null;
  stage: string | null;
  /** The competition's own name, which says whether it is the T20 one. */
  competition: string | null;
  opponent: string | null;
  matchDate: string | null;
  abandoned: boolean;
  result: string | null;
  /** The source's own status where it has one: COMPLETED, FORFEIT, CANCELLED. */
  status?: string | null;
}

export type VoteRoundStatus = "played" | "abandoned" | "forfeit" | "bye" | "unlinked";

export interface VoteRoundLink {
  round: string;
  label: string;
  matchId: number | null;
  status: VoteRoundStatus;
  /** "v Mandurah · 13/12/2025", or why there was no match. */
  note: string | null;
  /** Set by an admin, not worked out from the heading. */
  chosen: boolean;
}

const stageKey = (s: string) => {
  const k = s.toLowerCase().replace(/[^a-z]/g, "");
  return k === "final" ? "grandfinal" : k;
};
const isT20 = (competition: string | null) => /\bt20\b|\b20 match\b/i.test(competition ?? "");

function matchDay(date: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/** A match as a round's note, and whether it was played. Pure. */
export function voteRoundMatchNote(m: VoteRoundMatch): { status: VoteRoundStatus; note: string } {
  const said = `${m.status ?? ""} ${m.result ?? ""}`;
  const cancelled = /cancel/i.test(m.status ?? "");
  const status: VoteRoundStatus = /forfeit/i.test(said)
    ? "forfeit"
    : m.abandoned || cancelled || /abandon|wash/i.test(m.status ?? "")
      ? "abandoned"
      : "played";
  const why =
    status === "forfeit"
      ? "forfeit"
      : status === "abandoned"
        ? cancelled
          ? "cancelled"
          : "abandoned"
        : null;
  return {
    status,
    note: [m.opponent ? `v ${m.opponent}` : "Match", matchDay(m.matchDate), why]
      .filter(Boolean)
      .join(" · "),
  };
}

/**
 * Link each round of a count to the club's match for it. `chosen[i]` is the
 * admin's own pick: a match id, 0 for "no match (a bye)", or null to work it
 * out from the heading (the same competition, the same round or final). A
 * round nobody polled in, numbered before the competition's last round, with
 * no match of its own, reads as a bye; a round with votes (`polled[i]`) or one
 * past the last match played never does. Pure.
 */
export function linkVoteRounds(
  rounds: readonly string[],
  matches: readonly VoteRoundMatch[],
  chosen: readonly (number | null)[] | null = null,
  polled: readonly boolean[] | null = null,
): VoteRoundLink[] {
  const byId = new Map(matches.map((m) => [m.id, m]));
  return rounds.map((round, i) => {
    const base = { round, label: voteRoundLabel(round) };
    const pick = chosen?.[i] ?? null;
    if (pick === 0) {
      return { ...base, matchId: null, status: "bye", note: "Bye, no match", chosen: true };
    }
    const picked = pick == null ? undefined : byId.get(pick);
    if (picked) return { ...base, matchId: picked.id, ...voteRoundMatchNote(picked), chosen: true };
    const ref = parseVoteRoundRef(round);
    const sameFormat = ref ? matches.filter((m) => isT20(m.competition) === ref.t20) : [];
    // A grade that is all T20 heads its rounds plainly: "R1".
    const pool = ref && !ref.t20 && sameFormat.length === 0 ? matches : sameFormat;
    const found = !ref
      ? []
      : pool.filter((m) =>
          ref.round != null
            ? m.round === ref.round && m.stage == null
            : m.stage != null && stageKey(m.stage) === stageKey(ref.stage ?? ""),
        );
    if (found.length === 1) {
      return { ...base, matchId: found[0]!.id, ...voteRoundMatchNote(found[0]!), chosen: false };
    }
    const lastRound = Math.max(0, ...pool.map((m) => m.round ?? 0));
    if (ref?.round != null && found.length === 0 && ref.round < lastRound && !polled?.[i]) {
      return { ...base, matchId: null, status: "bye", note: "Bye, no match", chosen: false };
    }
    return { ...base, matchId: null, status: "unlinked", note: null, chosen: false };
  });
}
