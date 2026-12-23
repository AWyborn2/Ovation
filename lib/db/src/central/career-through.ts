import { and, eq } from "drizzle-orm";
import {
  centralDb,
  centralFieldingTable,
  centralMatchBattingTable,
  centralMatchBowlingTable,
  centralMatchesTable,
} from "../central";
import { appGradeFromCentral, parseSeasonStartYear } from "./grades";
import { centralOversToBalls } from "./match-innings";
import { canonicalGuid, mergeGroupMembers, type CentralMerges } from "./merges";
import type { CentralParticipantMatchLine } from "./partials";
import { centralPlayerNames } from "./privacy";
import { classifyFieldingKind, classifyInnings } from "./scoring";
import { clubInvolvedWhere, inList } from "./where";

// ---------------------------------------------------------------------------
// A player's club career UP TO AND INCLUDING one match (games milestone career
// line, Dec 2026): runs, wickets, catches, stumpings, high score and best
// bowling, as the player profile counts them (club side only, senior matches
// only), but bounded by the milestone match so a later season never inflates
// an old milestone's card.
//
// Rules this read follows, like the profile reads in players.ts:
//   - Club side only (`club_id` = the club), senior matches only (juniors
//     isolation: a junior / pathway / unmapped grade adds nothing).
//   - Keyed by participant GUID; merged GUIDs fold to their keeper.
//   - Private groups get no career (null), like `centralPlayerSeasons`.
//   - Deliberately UNCACHED, like the drafting-sweep reads: the sweep must see
//     the match that just loaded.
//   - Matches are ordered by (season, match date, match id), so "up to" means
//     the same thing whether or not the player batted, bowled or fielded in
//     the milestone match itself (a games milestone can be a roster-only
//     appearance).
// ---------------------------------------------------------------------------

/** One club match's place in time (and its app grade, null when not senior). */
export interface CareerMatchOrder {
  grade: string | null;
  season: number | null;
  matchDate: string | null;
}

/** Senior club totals carried in before the first counted match (club history). */
export interface CareerThroughBase {
  runs: number;
  wickets: number;
  catches: number;
  stumpings: number;
  highScore: { runs: number; notOut: boolean } | null;
  bestBowling: { wickets: number; runs: number } | null;
}

/** A player's career through one match. */
export interface CareerThroughTotals {
  runs: number;
  wickets: number;
  catches: number;
  stumpings: number;
  /** "142*" (asterisk = not out); null with no innings of a run or more. */
  highScore: string | null;
  /** "6/23"; null with no wicket. */
  bestBowling: string | null;
}

export interface FoldCareerThroughInput {
  /** The player's (merge group's) senior club-match lines, corrections applied. */
  lines: readonly CentralParticipantMatchLine[];
  /** Every club match's order, so the bound works for a match the player has no line in. */
  order: ReadonlyMap<number, CareerMatchOrder>;
  /** The milestone match: lines after it are left out. */
  throughMatchId: number;
  /** True for a (grade, season) central does not supply (before a club's boundary). */
  dropBucket?: (grade: string, season: number | null) => boolean;
  /** Pre-boundary club history totals (all before any counted central match). */
  base?: CareerThroughBase | null;
}

const orderKey = (o: CareerMatchOrder, matchId: number): [number, string, number] => [
  o.season ?? Number.NEGATIVE_INFINITY,
  o.matchDate ?? "",
  matchId,
];

function compareKeys(a: [number, string, number], b: [number, string, number]): number {
  return a[0] - b[0] || a[1].localeCompare(b[1]) || a[2] - b[2];
}

/**
 * The career through `throughMatchId`, folded from the player's lines. Pure.
 * Null when the milestone match isn't one of the club's senior matches (it
 * can't bound anything).
 */
export function foldCareerThrough(input: FoldCareerThroughInput): CareerThroughTotals | null {
  const through = input.order.get(input.throughMatchId);
  if (!through?.grade) return null;
  const limit = orderKey(through, input.throughMatchId);
  const base = input.base;
  const t = {
    runs: base?.runs ?? 0,
    wickets: base?.wickets ?? 0,
    catches: base?.catches ?? 0,
    stumpings: base?.stumpings ?? 0,
    hs: base?.highScore ? { ...base.highScore } : null,
    bb: base?.bestBowling ? { ...base.bestBowling } : null,
  };
  for (const l of input.lines) {
    const o = input.order.get(l.matchId);
    if (!o?.grade) continue; // senior only
    if (input.dropBucket?.(l.grade, l.season)) continue;
    if (compareKeys(orderKey(o, l.matchId), limit) > 0) continue; // after the milestone
    t.catches += l.catches;
    t.stumpings += l.stumpings;
    for (const b of l.batting) {
      if (b.kind === "dnb") continue;
      t.runs += b.runs;
      const notOut = b.kind === "notout";
      if (!t.hs || b.runs > t.hs.runs || (b.runs === t.hs.runs && notOut && !t.hs.notOut))
        t.hs = { runs: b.runs, notOut };
    }
    for (const w of l.bowling) {
      t.wickets += w.wickets;
      if (w.wickets <= 0) continue;
      if (!t.bb || w.wickets > t.bb.wickets || (w.wickets === t.bb.wickets && w.runs < t.bb.runs))
        t.bb = { wickets: w.wickets, runs: w.runs };
    }
  }
  return {
    runs: t.runs,
    wickets: t.wickets,
    catches: t.catches,
    stumpings: t.stumpings,
    highScore: t.hs && t.hs.runs > 0 ? `${t.hs.runs}${t.hs.notOut ? "*" : ""}` : null,
    bestBowling: t.bb && t.bb.wickets > 0 ? `${t.bb.wickets}/${t.bb.runs}` : null,
  };
}

/** What {@link centralCareerLinesThrough} reads for a set of players. */
export interface CentralCareerLines {
  /** Every club match's order (senior and not). */
  order: Map<number, CareerMatchOrder>;
  /** Each keeper's merge group's senior club-match lines (members' own GUIDs). */
  linesByKeeper: Map<string, CentralParticipantMatchLine[]>;
  /** Keepers that are private (or have a private GUID merged in): no career. */
  privateKeepers: Set<string>;
}

/**
 * The club's match order and the senior club-match lines of `keepers` (and the
 * GUIDs merged into them), in the shape the club overlay's corrections work
 * on. Uncached (the sweep must see the match it just loaded). Club side only.
 */
export async function centralCareerLinesThrough(
  clubId: number,
  keepers: readonly string[],
  merges?: CentralMerges | null,
): Promise<CentralCareerLines> {
  const want = [...new Set(keepers.filter(Boolean))];
  const out: CentralCareerLines = {
    order: new Map(),
    linesByKeeper: new Map(),
    privateKeepers: new Set(),
  };
  if (want.length === 0) return out;

  const matchRows = await centralDb
    .select({
      matchId: centralMatchesTable.matchId,
      grade: centralMatchesTable.grade,
      season: centralMatchesTable.season,
      matchDate: centralMatchesTable.matchDate,
      playhqMatchId: centralMatchesTable.playhqMatchId,
    })
    .from(centralMatchesTable)
    .where(clubInvolvedWhere(clubId));
  const phq = new Map<number, string | null>();
  for (const m of matchRows) {
    out.order.set(m.matchId, {
      grade: appGradeFromCentral(m.grade),
      season: parseSeasonStartYear(m.season),
      matchDate: m.matchDate,
    });
    phq.set(m.matchId, m.playhqMatchId);
  }
  const seniorIds = [...out.order].filter(([, o]) => o.grade !== null).map(([id]) => id);

  const ids = mergeGroupMembers(want, merges);
  const [batting, bowling, fielding, names] = await Promise.all([
    seniorIds.length === 0
      ? []
      : centralDb
          .select({
            participantId: centralMatchBattingTable.participantId,
            matchId: centralMatchBattingTable.matchId,
            runs: centralMatchBattingTable.runs,
            balls: centralMatchBattingTable.balls,
            fours: centralMatchBattingTable.fours,
            sixes: centralMatchBattingTable.sixes,
            dismissal: centralMatchBattingTable.dismissal,
            dismissalType: centralMatchBattingTable.dismissalType,
          })
          .from(centralMatchBattingTable)
          .where(
            and(
              eq(centralMatchBattingTable.clubId, clubId),
              inList(centralMatchBattingTable.participantId, ids),
              inList(centralMatchBattingTable.matchId, seniorIds),
            ),
          )
          .orderBy(centralMatchBattingTable.id),
    seniorIds.length === 0
      ? []
      : centralDb
          .select({
            participantId: centralMatchBowlingTable.participantId,
            matchId: centralMatchBowlingTable.matchId,
            overs: centralMatchBowlingTable.overs,
            maidens: centralMatchBowlingTable.maidens,
            runs: centralMatchBowlingTable.runs,
            wickets: centralMatchBowlingTable.wickets,
            wides: centralMatchBowlingTable.wides,
            noBalls: centralMatchBowlingTable.noBalls,
          })
          .from(centralMatchBowlingTable)
          .where(
            and(
              eq(centralMatchBowlingTable.clubId, clubId),
              inList(centralMatchBowlingTable.participantId, ids),
              inList(centralMatchBowlingTable.matchId, seniorIds),
            ),
          )
          .orderBy(centralMatchBowlingTable.id),
    seniorIds.length === 0
      ? []
      : centralDb
          .select({
            participantId: centralFieldingTable.participantId,
            matchId: centralFieldingTable.matchId,
            kind: centralFieldingTable.kind,
          })
          .from(centralFieldingTable)
          .where(
            and(
              eq(centralFieldingTable.clubId, clubId),
              inList(centralFieldingTable.participantId, ids),
              inList(centralFieldingTable.matchId, seniorIds),
            ),
          ),
    centralPlayerNames(want, merges),
  ]);
  for (const k of want) if (names.get(k)?.isPrivate) out.privateKeepers.add(k);

  const lines = new Map<string, CentralParticipantMatchLine>();
  const lineFor = (pid: string | null, matchId: number | null) => {
    if (!pid || matchId === null) return null;
    const o = out.order.get(matchId);
    if (!o?.grade) return null;
    const key = `${pid}\u0000${matchId}`;
    let l = lines.get(key);
    if (!l) {
      l = {
        participantId: pid,
        matchId,
        playhqMatchId: phq.get(matchId) ?? null,
        grade: o.grade,
        season: o.season,
        matchDate: o.matchDate,
        batting: [],
        bowling: [],
        catches: 0,
        stumpings: 0,
        runOuts: 0,
      };
      lines.set(key, l);
    }
    return l;
  };
  for (const b of batting) {
    lineFor(b.participantId, b.matchId)?.batting.push({
      runs: b.runs ?? 0,
      balls: b.balls,
      fours: b.fours ?? 0,
      sixes: b.sixes ?? 0,
      kind: classifyInnings(b.dismissalType, b.dismissal),
    });
  }
  for (const b of bowling) {
    lineFor(b.participantId, b.matchId)?.bowling.push({
      balls: centralOversToBalls(b.overs),
      maidens: b.maidens,
      runs: b.runs ?? 0,
      wickets: b.wickets ?? 0,
      wides: b.wides ?? 0,
      noBalls: b.noBalls ?? 0,
    });
  }
  for (const f of fielding) {
    const cls = classifyFieldingKind(f.kind);
    if (!cls) continue;
    const l = lineFor(f.participantId, f.matchId);
    if (!l) continue;
    if (cls === "catch") l.catches += 1;
    else if (cls === "stumping") l.stumpings += 1;
    else l.runOuts += 1;
  }
  for (const k of want) out.linesByKeeper.set(k, []);
  for (const l of lines.values()) {
    const keeper = canonicalGuid(l.participantId, merges);
    out.linesByKeeper.get(keeper)?.push(l);
  }
  return out;
}
