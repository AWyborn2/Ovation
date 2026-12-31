import { sql } from "drizzle-orm";
import {
  centralDb,
  centralMatchBattingTable,
  centralMatchBowlingTable,
  centralMatchFeatsTable,
  centralMatchesTable,
} from "../central";
import { cacheKey, withCentralCache } from "./cache";
import { centralClubMatches } from "./club-matches";
import { classifyInnings } from "./scoring";
import { inList } from "./where";

/**
 * A club's season of achievements for the awards night (part 2): every
 * century, five wicket haul and hat-trick in its senior matches, with the
 * player's innings or spell ball by ball where PlayHQ scored the match that way.
 *
 * - Senior only: `centralClubMatches` drops junior and pathway grades.
 * - Abandoned matches are left out.
 * - Hat-tricks come from `central.match_feats` (the projector finds them in the
 *   ball by ball data); scorecards alone cannot show one.
 * - Ball rows are read from `playhq.balls` for the handful of matches that hold
 *   a feat, never a whole season. A database without that table (or a match
 *   not scored ball by ball) simply gives `overs: null`.
 * - Rows carry each participant's own GUID. Names, privacy, merges and fill-ins
 *   are the caller's job, after the cache. Nothing here writes anywhere.
 */
export interface CentralSeasonFeat {
  kind: "century" | "fiveFor" | "hatTrick";
  participantId: string;
  matchId: number;
  grade: string;
  round: number | null;
  stage: string | null;
  roundName: string | null;
  opponent: string | null;
  /** Century: the innings. */
  runs?: number;
  notOut?: boolean;
  ballsFaced?: number | null;
  fours?: number | null;
  sixes?: number | null;
  /** Five wicket haul and hat-trick: the spell. */
  wickets?: number;
  runsConceded?: number | null;
  oversBowled?: number | null;
  /** One string per over, one mark per ball; null when not scored ball by ball. */
  overs: string[] | null;
}

export interface BallRow {
  matchId: string;
  /** The innings' order in the match (1 to 4), as central numbers innings. */
  innings: number | null;
  /** The innings' number for its batting side (1 or 2), as feats number them. */
  inningsNumber?: number | null;
  seq: number;
  over: number | null;
  strikerId: string | null;
  bowlerId: string | null;
  dismissedId: string | null;
  runsBat: number | null;
  wides: number | null;
  noBalls: number | null;
  isWicket: boolean;
  dismissalType: string | null;
}

const NOT_BOWLERS = /run ?out|retired|obstruct|timed ?out|handled/i;

/**
 * A batter's innings over by over, one mark per ball faced: "." a dot, the runs
 * off the bat, "W" the ball they were out to. A wide is not a ball faced.
 */
export function batterOvers(balls: readonly BallRow[], batterId: string): string[] {
  return groupOvers(
    balls.filter((b) => b.strikerId === batterId && !(b.wides && b.wides > 0)),
    (b) => {
      const out = b.isWicket && (b.dismissedId == null || b.dismissedId === batterId);
      if (out) return "W";
      const runs = b.runsBat ?? 0;
      return runs > 0 ? String(Math.min(runs, 9)) : ".";
    },
  );
}

/**
 * A bowler's spell over by over, one mark per ball bowled: "." a dot, the runs
 * off the bat, "W" a wicket to the bowler, "w" a wide, "n" a no-ball.
 */
export function bowlerOvers(balls: readonly BallRow[], bowlerId: string): string[] {
  return groupOvers(
    balls.filter((b) => b.bowlerId === bowlerId),
    (b) => {
      if (b.isWicket && !NOT_BOWLERS.test(b.dismissalType ?? "")) return "W";
      if (b.wides && b.wides > 0) return "w";
      if (b.noBalls && b.noBalls > 0) return "n";
      const runs = b.runsBat ?? 0;
      return runs > 0 ? String(Math.min(runs, 9)) : ".";
    },
  );
}

function groupOvers(balls: readonly BallRow[], mark: (b: BallRow) => string): string[] {
  const overs: string[] = [];
  let last: string | null = null;
  for (const b of [...balls].sort((x, y) => (x.innings ?? 0) - (y.innings ?? 0) || x.seq - y.seq)) {
    const key = `${b.innings ?? 0}:${b.over ?? -1}`;
    if (key !== last) {
      overs.push("");
      last = key;
    }
    overs[overs.length - 1] += mark(b);
  }
  // A slide holds a long hundred, not an unbounded list.
  return overs.slice(0, 80).map((o) => o.slice(0, 14));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BALL_LIMIT = 20000;

async function ballsFor(
  playhqMatchIds: readonly string[],
  participantIds: readonly string[],
): Promise<BallRow[]> {
  const uuids = (xs: readonly string[]) =>
    xs.map((x) => x.toLowerCase()).filter((x) => UUID.test(x));
  const matches = uuids(playhqMatchIds);
  const people = uuids(participantIds);
  if (matches.length === 0 || people.length === 0) return [];
  // Bound, typed parameters: the uuid indexes on match, striker and bowler apply.
  const list = (xs: readonly string[]) =>
    sql.join(
      xs.map((x) => sql`${x}::uuid`),
      sql`, `,
    );
  try {
    const res = await centralDb.execute(sql`
      select b.match_id::text as "matchId",
             coalesce(mi.innings_order, b.innings_number) as "innings",
             b.innings_number as "inningsNumber", b.seq,
             b.over_number as "over", b.striker_id::text as "strikerId",
             b.bowler_id::text as "bowlerId", b.dismissed_id::text as "dismissedId",
             b.runs_bat as "runsBat", b.wides, b.no_balls as "noBalls",
             b.is_wicket as "isWicket", b.dismissal_type as "dismissalType"
        from playhq.balls b
        left join playhq.match_innings mi on mi.innings_id = b.innings_id
       where b.match_id in (${list(matches)})
         and (b.striker_id in (${list(people)}) or b.bowler_id in (${list(people)}))
       order by b.match_id, coalesce(mi.innings_order, b.innings_number), b.seq
       limit ${BALL_LIMIT}
    `);
    // A cut-off read could show half an innings: show figures only instead.
    if (res.rows.length >= BALL_LIMIT) return [];
    return res.rows as unknown as BallRow[];
  } catch (e) {
    // No ball by ball tables here, or this connection may not read them:
    // figures only. Anything else is a real fault.
    const code =
      (e as { code?: string; cause?: { code?: string } }).code ??
      (e as { cause?: { code?: string } }).cause?.code;
    if (code === "42P01" || code === "42501" || code === "3F000") {
      console.warn(`centralSeasonFeats: ball by ball not readable (${code}); figures only`);
      return [];
    }
    throw e;
  }
}

export async function centralSeasonFeats(
  clubId: number,
  seasonStartYear: number,
): Promise<CentralSeasonFeat[]> {
  return withCentralCache(cacheKey("centralSeasonFeats", [clubId, seasonStartYear]), () =>
    centralSeasonFeatsImpl(clubId, seasonStartYear),
  );
}

async function centralSeasonFeatsImpl(
  clubId: number,
  seasonStartYear: number,
): Promise<CentralSeasonFeat[]> {
  const matches = (await centralClubMatches(clubId, { season: seasonStartYear })).filter(
    (m) => m.season === seasonStartYear && !m.abandoned,
  );
  const byId = new Map(matches.map((m) => [m.id, m]));
  const matchIds = [...byId.keys()];
  if (matchIds.length === 0) return [];
  const has = (pid: string | null): pid is string => pid != null && pid !== "";

  const [batting, bowling, feats] = await Promise.all([
    centralDb
      .select()
      .from(centralMatchBattingTable)
      .where(
        sql`${centralMatchBattingTable.clubId} = ${clubId}
          and ${inList(centralMatchBattingTable.matchId, matchIds)}
          and ${centralMatchBattingTable.runs} >= 100`,
      ),
    centralDb
      .select()
      .from(centralMatchBowlingTable)
      .where(
        sql`${centralMatchBowlingTable.clubId} = ${clubId}
          and ${inList(centralMatchBowlingTable.matchId, matchIds)}
          and ${centralMatchBowlingTable.wickets} >= 5`,
      ),
    centralDb
      .select()
      .from(centralMatchFeatsTable)
      .where(
        sql`${centralMatchFeatsTable.clubId} = ${clubId}
          and ${inList(centralMatchFeatsTable.matchId, matchIds)}
          and ${centralMatchFeatsTable.kind} = 'hatTrick'`,
      ),
  ]);

  const featMatchIds = [
    ...new Set([...batting, ...bowling, ...feats].map((r) => r.matchId)),
  ].filter((id): id is number => id != null);
  if (featMatchIds.length === 0) return [];
  const ids = await centralDb
    .select({ id: centralMatchesTable.matchId, playhq: centralMatchesTable.playhqMatchId })
    .from(centralMatchesTable)
    .where(inList(centralMatchesTable.matchId, featMatchIds));
  const playhqOf = new Map(ids.map((r) => [r.id, r.playhq?.toLowerCase() ?? null]));
  const people = [
    ...new Set([...batting, ...bowling, ...feats].map((r) => r.participantId).filter(has)),
  ];
  const balls = await ballsFor(
    [...new Set([...playhqOf.values()].filter((v): v is string => !!v))],
    people,
  );
  /**
   * One player's balls in one innings of a match. `pick` says which innings by
   * the right numbering; when it names none of the player's innings, a player
   * seen in a single innings is still shown, and one seen in several is not
   * (two innings run together would be wrong).
   */
  const ballsOf = (
    matchId: number,
    mine: (b: BallRow) => boolean,
    pick: (b: BallRow) => boolean,
  ): BallRow[] => {
    const phq = playhqOf.get(matchId);
    if (!phq) return [];
    const rows = balls.filter((b) => b.matchId.toLowerCase() === phq && mine(b));
    const picked = rows.filter(pick);
    if (picked.length > 0) return picked;
    return new Set(rows.map((b) => b.innings)).size === 1 ? rows : [];
  };
  // Every spell of the hat-trick bowlers (a hat-trick spell can be 3 or 4 wickets).
  const featPeople = [...new Set(feats.map((f) => f.participantId).filter(has))];
  const featSpells =
    featPeople.length === 0
      ? []
      : await centralDb
          .select()
          .from(centralMatchBowlingTable)
          .where(
            sql`${centralMatchBowlingTable.clubId} = ${clubId}
              and ${inList(centralMatchBowlingTable.matchId, [
                ...new Set(feats.map((f) => f.matchId)),
              ])}
              and ${inList(centralMatchBowlingTable.participantId, featPeople)}`,
          );
  const meta = (matchId: number) => {
    const m = byId.get(matchId)!;
    return {
      matchId,
      grade: m.grade,
      round: m.round,
      stage: m.stage,
      roundName: m.roundName,
      opponent: m.opponent,
    };
  };
  const orNull = (overs: string[]) => (overs.length > 0 ? overs : null);

  const out: CentralSeasonFeat[] = [];
  for (const r of batting) {
    if (!has(r.participantId) || r.matchId == null || !byId.has(r.matchId)) continue;
    const pid = r.participantId.toLowerCase();
    out.push({
      kind: "century",
      participantId: r.participantId,
      ...meta(r.matchId),
      runs: r.runs ?? 0,
      notOut: classifyInnings(r.dismissalType, r.dismissal) === "notout",
      ballsFaced: r.balls,
      fours: r.fours,
      sixes: r.sixes,
      overs: orNull(
        batterOvers(
          ballsOf(
            r.matchId,
            (b) => b.strikerId === pid,
            (b) => b.innings === r.innings,
          ),
          pid,
        ),
      ),
    });
  }
  for (const r of bowling) {
    if (!has(r.participantId) || r.matchId == null || !byId.has(r.matchId)) continue;
    out.push({
      kind: "fiveFor",
      participantId: r.participantId,
      ...meta(r.matchId),
      wickets: r.wickets ?? 0,
      runsConceded: r.runs,
      oversBowled: r.overs,
      overs: orNull(
        bowlerOvers(
          ballsOf(
            r.matchId,
            (b) => b.bowlerId === r.participantId!.toLowerCase(),
            (b) => b.innings === r.innings,
          ),
          r.participantId.toLowerCase(),
        ),
      ),
    });
  }
  for (const f of feats) {
    if (!has(f.participantId) || !byId.has(f.matchId)) continue;
    const pid = f.participantId.toLowerCase();
    // Feats number an innings per batting side; the bowler only bowls in the
    // other side's innings, so that number and the bowler pick one innings.
    const spellBalls = ballsOf(
      f.matchId,
      (b) => b.bowlerId === pid,
      (b) => (b.inningsNumber ?? b.innings) === f.innings,
    );
    const order = spellBalls[0]?.innings ?? null;
    const candidates = featSpells.filter(
      (b) => b.matchId === f.matchId && b.participantId === f.participantId,
    );
    const spell =
      candidates.length === 1
        ? candidates[0]
        : candidates.find((b) => order != null && b.innings === order);
    out.push({
      kind: "hatTrick",
      participantId: f.participantId,
      ...meta(f.matchId),
      wickets: spell?.wickets ?? 3,
      runsConceded: spell?.runs ?? null,
      oversBowled: spell?.overs ?? null,
      overs: orNull(bowlerOvers(spellBalls, pid)),
    });
  }
  return out;
}
