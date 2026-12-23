import type {
  CareerThroughBase,
  CareerThroughTotals,
  CentralParticipantMatchLine,
} from "@workspace/db/central-queries";
import { FILL_IN_THRESHOLD } from "@workspace/scorecard";
import {
  beforeBoundary,
  historyFigures,
  loadClubOverlay,
  resolveCorrections,
  type ClubOverlay,
} from "./club-overlay";
import { loadPlayerPremierships, premiershipSeasonLabel } from "./player-premierships";

/**
 * The career stats line on a GAMES milestone card (Dec 2026): a player's club
 * career up to and including the milestone match, for Create's milestone
 * prefill (`GET /milestones`) and the automatic achievement drafts.
 *
 * The figures are the player profile's (central, club side, senior grades
 * only) through `centralCareerLinesThrough` + `foldCareerThrough`, with the
 * club overlay applied the way the profile applies it: matches before a
 * club's boundary are dropped and its pre-boundary club history is carried in
 * (all of it comes before any counted central match, so the bound holds), and
 * the club's corrections are applied to the lines they correct.
 *
 * Never a career for a fill-in (crosswalk id at or above 90000) or a private
 * player (or a merged group with a private GUID). Junior cards never get one:
 * this read is senior only, and junior milestones don't come through here.
 *
 * Each career also carries the player's premierships, the count their player
 * profile shows (`loadPlayerPremierships`, #707: the club's premiership team
 * lists linked by the group's GUIDs or crosswalk ids, each premiership once),
 * for the card's premierships line. Premierships are senior only.
 */

/** A premiership on the card's premierships line. */
export type MilestonePremiership = { grade: string; season: string };

/** A career through the milestone match, with the player's premierships. */
export type MilestoneCareer = CareerThroughTotals & {
  premierships: number;
  premiershipList: MilestonePremiership[];
};

/** One card to fill: its keeper GUID and the match it happened in. */
export type MilestoneCareerRequest = {
  key: string;
  participantId: string;
  throughMatchId: number;
};

/** The card fields a career fills, all null when there is none. */
export type MilestoneCareerCardFields = {
  careerRuns: number | null;
  careerWickets: number | null;
  careerCatches: number | null;
  careerStumpings: number | null;
  careerHighScore: string | null;
  careerBestBowling: string | null;
  careerPremierships: number | null;
  careerPremiershipList: string | null;
};

/** A career as the milestone card's fields. */
export function careerCardFields(c: MilestoneCareer | null | undefined): MilestoneCareerCardFields {
  return {
    careerRuns: c?.runs ?? null,
    careerWickets: c?.wickets ?? null,
    careerCatches: c?.catches ?? null,
    careerStumpings: c?.stumpings ?? null,
    careerHighScore: c?.highScore ?? null,
    careerBestBowling: c?.bestBowling ?? null,
    careerPremierships: c?.premierships ?? null,
    careerPremiershipList: premiershipListText(c?.premiershipList),
  };
}

/** "A Grade 2019/20 · B Grade 2015/16", null with none. */
export function premiershipListText(
  list: readonly MilestonePremiership[] | null | undefined,
): string | null {
  if (!list || list.length === 0) return null;
  return list.map((p) => `${p.grade} ${p.season}`).join(" · ");
}

/** The pre-boundary senior club history a keeper carries in (null with none). */
function historyBase(
  overlay: ClubOverlay,
  keeper: string,
  isSeniorGrade: (grade: string) => boolean,
): CareerThroughBase | null {
  const { identity, data } = overlay;
  let base: CareerThroughBase | null = null;
  for (const r of data.history) {
    if (r.playerId <= 0 || r.playerId >= FILL_IN_THRESHOLD || !isSeniorGrade(r.grade)) continue;
    // Season rows count only before the grade's boundary (central supplies
    // the rest); a career-grain row is all history.
    if (r.grain !== "career" && !beforeBoundary(data.boundaries, r.grade, r.season)) continue;
    if (identity.guidForPlayerId(r.playerId) !== keeper) continue;
    const f = historyFigures(r);
    base ??= { runs: 0, wickets: 0, catches: 0, stumpings: 0, highScore: null, bestBowling: null };
    base.runs += f.runs;
    base.wickets += f.wickets;
    base.catches += f.catches;
    base.stumpings += f.stumpings;
    if (f.highScore !== null) {
      const notOut = f.highScoreNotOut === true;
      const hs = base.highScore;
      if (!hs || f.highScore > hs.runs || (f.highScore === hs.runs && notOut && !hs.notOut))
        base.highScore = { runs: f.highScore, notOut };
    }
    if (f.bestBowlingWickets !== null && f.bestBowlingWickets > 0) {
      const w = f.bestBowlingWickets;
      const runs = f.bestBowlingRuns ?? 0;
      const bb = base.bestBowling;
      if (!bb || w > bb.wickets || (w === bb.wickets && runs < bb.runs))
        base.bestBowling = { wickets: w, runs };
    }
  }
  return base;
}

/**
 * The careers through each request's match, keyed by `key`. A request with no
 * career (fill-in, private, a match that isn't the club's senior match) is
 * left out of the map.
 */
export async function loadMilestoneCareers(
  tenantId: number,
  clubId: number,
  requests: readonly MilestoneCareerRequest[],
  overlayIn?: ClubOverlay,
): Promise<Map<string, MilestoneCareer>> {
  const out = new Map<string, MilestoneCareer>();
  if (requests.length === 0) return out;
  const overlay = overlayIn ?? (await loadClubOverlay(tenantId));
  const { identity } = overlay;
  const keeperOf = (pid: string) => identity.canonicalOf(pid);
  const fillIn = (keeper: string) => (identity.intByGuid.get(keeper) ?? 0) >= FILL_IN_THRESHOLD;

  const wanted = requests.filter((r) => !fillIn(keeperOf(r.participantId)));
  if (wanted.length === 0) return out;
  const central = await import("@workspace/db/central-queries");
  const keepers = [...new Set(wanted.map((r) => keeperOf(r.participantId)))];
  const read = await central.centralCareerLinesThrough(clubId, keepers, identity.merges);

  // The club's corrections, applied to the lines they correct (pure; a
  // correction for anyone else is simply not found among these lines).
  const corrected = new Map<string, CentralParticipantMatchLine>();
  if (overlay.active && overlay.data.corrections.length > 0) {
    const all = [...read.linesByKeeper.values()].flat();
    const resolved = resolveCorrections(overlay.data.corrections, all, {
      canonicalOf: identity.canonicalOf,
      boundaries: overlay.data.boundaries,
    });
    for (const { after } of resolved.lines)
      corrected.set(`${after.participantId}\u0000${after.matchId}`, after);
  }
  const dropBucket = overlay.active
    ? (grade: string, season: number | null) =>
        beforeBoundary(overlay.data.boundaries, grade, season)
    : undefined;

  // Each keeper's premierships, as their profile counts them.
  const premiershipsOf = new Map<string, MilestonePremiership[]>();
  await Promise.all(
    keepers
      .filter((k) => !read.privateKeepers.has(k))
      .map(async (keeper) => {
        const rows = await loadPlayerPremierships(tenantId, {
          participantIds: identity.membersOf(keeper),
          playerIds: identity.intsOf(keeper),
        });
        premiershipsOf.set(
          keeper,
          rows.map((p) => ({ grade: p.grade, season: premiershipSeasonLabel(p) })),
        );
      }),
  );

  for (const r of wanted) {
    const keeper = keeperOf(r.participantId);
    if (read.privateKeepers.has(keeper)) continue;
    const lines = (read.linesByKeeper.get(keeper) ?? []).map(
      (l) => corrected.get(`${l.participantId}\u0000${l.matchId}`) ?? l,
    );
    const totals = central.foldCareerThrough({
      lines,
      order: read.order,
      throughMatchId: r.throughMatchId,
      dropBucket,
      base: overlay.active ? historyBase(overlay, keeper, central.isSeniorAppGrade) : null,
    });
    if (!totals) continue;
    const premiershipList = premiershipsOf.get(keeper) ?? [];
    out.set(r.key, { ...totals, premierships: premiershipList.length, premiershipList });
  }
  return out;
}
