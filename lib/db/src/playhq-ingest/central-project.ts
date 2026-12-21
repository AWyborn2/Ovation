import type pg from "pg";
import { classifyCentralGrade, finalsStage } from "../central/grades";
import { matchOrgsToClubs } from "./club-names";
import { detectFeats, type DetectedFeat, type FeatBall, type FeatFielding } from "./feats";
import {
  ProjectionSkip,
  scorecardToCentral,
  type CentralProjection,
  type PlayhqMatchRow,
  type RawScorecard,
  givenFirst,
  upgradedDisplayName,
} from "./central-transform";

/**
 * The PlayHQ → central projector: copies finished senior PlayHQ matches into the central stats
 * tables so results, leaderboards, records and careers update after every sync.
 *
 * Plan: docs/plans/2026-10-04-001-feat-playhq-central-projection-plan.md (P3). Guarantees:
 *
 *  - One transaction per match. The match row is upserted on `playhq_match_id` (a builder-loaded
 *    match keeps its `match_id`); its child rows are deleted and re-inserted from the latest
 *    scorecard, so an amended scorecard replaces the old lines exactly (R4).
 *  - New players are inserted; existing names and privacy flags are never overwritten (D4). A
 *    touched player's `matches`, `last_season` and `current_club_id` are recomputed from central.
 *  - Never writes a junior or unclassifiable grade, an ambiguous match (two central rows with the
 *    same PlayHQ id), or a match neither of whose clubs is known. Those are skipped and reported.
 *  - Runs on the dedicated `central_projector` pool only; the caller asserts its scope first.
 *
 * Callers clear the central read caches afterwards (the API's ingest hook does).
 */

/** PlayHQ statuses that are final enough to project. */
export const PROJECTABLE_STATUSES = [
  "COMPLETED",
  "ABANDONED",
  "CANCELLED",
  "FORFEIT",
  "FORFEITED",
] as const;

export interface ProjectOptions {
  /** PlayHQ match ids to project; omit to project every candidate in `season` (backfill). */
  matchIds?: string[];
  /** Restrict a backfill to one PlayHQ season name, e.g. "Summer 2026/27". */
  season?: string;
  /** Restrict to matches involving one PlayHQ organisation. */
  orgId?: string;
  /** Compute everything, write nothing. */
  dryRun?: boolean;
  log?: (msg: string) => void;
}

export interface ProjectSummary {
  dryRun: boolean;
  considered: number;
  created: number;
  updated: number;
  skipped: Array<{ playhqMatchId: string; reason: string }>;
  playersInserted: number;
  /** Initials-only player names replaced by the full name on a scorecard's team sheet. */
  namesUpgraded: number;
  /** Central match ids written (or that would be, in a dry run). */
  matchIds: number[];
  /** Hat-tricks and five-catch innings written (ADR-005). */
  feats: number;
}

type Queryable = Pick<pg.Pool, "query" | "connect">;

interface CandidateRow extends PlayhqMatchRow {
  grade_name: string | null;
  season_name: string | null;
  central_grade: string | null;
  /** A platform decision for this grade name: "map" (central_grade already reflects it) or "ignore". */
  grade_decision: string | null;
  raw: RawScorecard | null;
}

/** A PlayHQ name that hides the player (private on PlayHQ) — inserted private (D4). */
export function isWithheldName(name: string | null | undefined): boolean {
  const s = (name ?? "").trim();
  return !s || /\bprivate\b|\bwithheld\b|\bhidden\b|\bunknown player\b/i.test(s);
}

/**
 * Whether platform grade decisions (public.playhq_grade_decisions, migration 0039) can be read by
 * this role. Production schema changes and the projector's SELECT grant are applied by hand, so a
 * database without them must project exactly as before rather than fail every match.
 */
async function decisionsReadable(c: Queryable): Promise<boolean> {
  try {
    const { rows } = await c.query<{ ok: boolean }>(
      `select case when to_regclass('public.playhq_grade_decisions') is null then false
              else has_table_privilege(current_user, 'public.playhq_grade_decisions', 'select')
              end as ok`,
    );
    return rows[0]?.ok === true;
  } catch {
    return false;
  }
}

/**
 * Whether PlayHQ's round lists (`playhq.rounds`, the finals flags) can be read, and whether
 * central.matches has the columns they feed (`is_finals_round`, `stage`). Both come from SQL
 * applied by hand (playhq-schema.sql, central-projector.sql), so a database without them
 * projects exactly as before.
 */
async function finalsSupport(c: Queryable): Promise<{ rounds: boolean; columns: boolean }> {
  try {
    const { rows } = await c.query<{ rounds: boolean; columns: boolean }>(
      `select case when to_regclass('playhq.rounds') is null then false
                   else has_table_privilege(current_user, 'playhq.rounds', 'select') end as rounds,
              (select count(*) = 2 from information_schema.columns
                where table_schema = 'central' and table_name = 'matches'
                  and column_name in ('is_finals_round', 'stage')) as columns`,
    );
    return { rounds: rows[0]?.rounds === true, columns: rows[0]?.columns === true };
  } catch {
    return { rounds: false, columns: false };
  }
}

/**
 * A PlayHQ match's round flags from `playhq.rounds` (alias `rf`, joined on `m.round_id`): the
 * association's finals flag and whether the round is the grade's last finals round.
 */
const ROUND_FLAGS_JOIN = `left join lateral (
    select r.is_finals_round,
           coalesce(r.is_finals_round and r.position = (
             select max(r2.position) from playhq.rounds r2
              where r2.grade_id = r.grade_id and r2.is_finals_round
           ), false) as is_last_finals_round
      from playhq.rounds r
     where r.id = m.round_id
  ) rf on true`;

async function loadCandidates(
  c: Queryable,
  o: ProjectOptions,
  withRounds: boolean,
): Promise<CandidateRow[]> {
  const decisions = await decisionsReadable(c);
  // Finished matches, plus any with a scorecard: the scraper fetches one only once a match has
  // started, so an unfinished match with a scorecard is in progress (a two-day game between its
  // days) and is projected as IN_PROGRESS, then re-projected as it goes on (D2 follow-up).
  const where: string[] = [
    "g.is_junior = false",
    "(m.status = any($1::text[]) or s.match_id is not null)",
  ];
  const params: unknown[] = [[...PROJECTABLE_STATUSES]];
  if (o.matchIds) {
    params.push(o.matchIds);
    where.push(`m.id::text = any($${params.length}::text[])`);
  }
  if (o.season) {
    params.push(o.season);
    where.push(`g.season_name = $${params.length}`);
  }
  if (o.orgId) {
    params.push(o.orgId.toLowerCase());
    where.push(
      `(lower(m.home_org_id::text) = $${params.length} or lower(m.away_org_id::text) = $${params.length})`,
    );
  }
  const { rows } = await c.query<CandidateRow>(
    `select m.id::text as id, m.status, m.match_type, m.round_name, m.start_at,
            m.venue_name, m.surface_name, m.result_text,
            m.home_team_id::text as home_team_id, m.away_team_id::text as away_team_id,
            m.home_team_name, m.away_team_name,
            m.home_org_id::text as home_org_id, m.away_org_id::text as away_org_id,
            m.home_score, m.away_score, m.grade_id::text as grade_id,
            ${
              withRounds
                ? "rf.is_finals_round, rf.is_last_finals_round"
                : "null::boolean as is_finals_round, null::boolean as is_last_finals_round"
            },
            g.name as grade_name, g.season_name,
            ${
              decisions
                ? "coalesce(d.central_grade, gm.central_grade) as central_grade, d.action as grade_decision"
                : "gm.central_grade as central_grade, null::text as grade_decision"
            }, s.raw
       from playhq.matches m
       join playhq.grades g on g.id = m.grade_id
       left join playhq.scorecards s on s.match_id = m.id
       left join central.grade_playhq_map gm on gm.grade_key = central.playhq_grade_key(g.name)
       ${withRounds ? ROUND_FLAGS_JOIN : ""}
       ${
         decisions
           ? `left join lateral (
                select x.action, x.central_grade from public.playhq_grade_decisions x
                 where central.playhq_grade_key(x.grade_name) = central.playhq_grade_key(g.name)
                 order by x.set_at desc limit 1
              ) d on true`
           : ""
       }
      where ${where.join(" and ")}
      order by m.start_at, m.id`,
    params,
  );
  return rows;
}

/**
 * PlayHQ organisation → central club. The crosswalk (`central.club_playhq_orgs`) is seeded from
 * history, which a database whose PlayHQ landing tables only hold the current season doesn't have;
 * each tenant's own settings (`tenants.playhq_org_id` → `central_club_id`, the pair its sync runs
 * on) fill the gap and win over a history vote. A projector role without the column grant (an
 * older central-projector.sql) still works from the crosswalk alone. Organisations still unmapped
 * — a tenant's opposition — resolve by unambiguous name match (club-names.ts).
 */
async function loadOrgToClub(c: Queryable): Promise<Map<string, number>> {
  const { rows } = await c.query<{ playhq_org_id: string; club_id: number }>(
    `select lower(playhq_org_id) as playhq_org_id, club_id from central.club_playhq_orgs`,
  );
  const map = new Map(rows.map((r) => [r.playhq_org_id, r.club_id]));
  try {
    const tenants = await c.query<{ playhq_org_id: string; club_id: number }>(
      `select lower(playhq_org_id::text) as playhq_org_id, central_club_id as club_id
         from public.tenants
        where playhq_org_id is not null and central_club_id is not null`,
    );
    for (const r of tenants.rows) map.set(r.playhq_org_id, r.club_id);
  } catch (err) {
    const code = (err as { code?: string }).code;
    // 42501: no column grant yet; 42P01: no tenants table (a bare central database).
    if (code !== "42501" && code !== "42P01") throw err;
  }
  // Last, by name, for any organisation still unmapped (a tenant's opposition): see club-names.ts.
  const orgs = await c.query<{ org_id: string; name: string | null }>(
    `select lower(id::text) as org_id, name from playhq.organisations`,
  );
  const unmapped = orgs.rows.filter((o) => !map.has(o.org_id));
  if (unmapped.length) {
    const clubs = await c.query<{ club_id: number; name: string | null; active: boolean }>(
      `select club_id, name, active_to is null as active from central.clubs
        union all
       select h.club_id, h.name, c.active_to is null
         from central.club_name_history h join central.clubs c on c.club_id = h.club_id`,
    );
    const byName = matchOrgsToClubs(
      unmapped.map((o) => ({ orgId: o.org_id, name: o.name })),
      clubs.rows.map((r) => ({ clubId: r.club_id, name: r.name, active: r.active })),
    );
    for (const [org, club] of byName) map.set(org, club);
  }
  return map;
}

async function loadFullNames(c: Queryable, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { rows } = await c.query<{ participant_id: string; full_name: string }>(
    `select participant_id::text as participant_id, full_name
       from playhq.players where participant_id::text = any($1::text[]) and full_name is not null`,
    [ids],
  );
  return new Map(rows.map((r) => [r.participant_id, r.full_name]));
}

const MATCH_COLS = [
  "playhq_match_id",
  "season",
  "grade",
  "grade_id",
  "comp_type",
  "round",
  "match_date",
  "venue",
  "venue_oval",
  "status",
  "home_club_id",
  "away_club_id",
  "home_team",
  "away_team",
  "home_score",
  "away_score",
  "toss_winner_club_id",
  "winner_club_id",
  "result_text",
] as const;

/** Written too once central.matches has them (scripts/sql/central-projector.sql). */
const STAGE_COLS = ["is_finals_round", "stage"] as const;

/** Insert rows into a central child table with ids from the projector's line sequence. */
async function insertLines(
  c: pg.PoolClient,
  table: string,
  matchId: number,
  rows: object[],
  cols: string[],
): Promise<void> {
  if (!rows.length) return;
  const params: unknown[] = [matchId];
  const values = rows.map((r) => {
    const rec = r as Record<string, unknown>;
    const ph = cols.map((col) => {
      params.push(rec[col] ?? null);
      return `$${params.length}`;
    });
    return `(nextval('central.projected_line_id_seq'), $1, ${ph.join(", ")})`;
  });
  await c.query(
    `insert into central.${table} (id, match_id, ${cols.join(", ")}) values ${values.join(", ")}`,
    params,
  );
}

async function writeMatch(
  c: pg.PoolClient,
  p: CentralProjection,
  withStage: boolean,
): Promise<{
  matchId: number;
  created: boolean;
}> {
  const existing = await c.query<{ match_id: number }>(
    `select match_id from central.matches where playhq_match_id = $1 for update`,
    [p.match.playhq_match_id],
  );
  if (existing.rows.length > 1)
    throw new ProjectionSkip(
      `ambiguous: ${existing.rows.length} central matches carry PlayHQ id ${p.match.playhq_match_id}`,
    );
  const cols: readonly (keyof CentralProjection["match"])[] = withStage
    ? [...MATCH_COLS, ...STAGE_COLS]
    : MATCH_COLS;
  const vals = cols.map((k) => p.match[k]);
  let matchId: number;
  let created = false;
  if (existing.rows[0]) {
    matchId = existing.rows[0].match_id;
    await c.query(
      `update central.matches set ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")}
        where match_id = $1`,
      [matchId, ...vals],
    );
  } else {
    const r = await c.query<{ match_id: number }>(
      `insert into central.matches (match_id, ${cols.join(", ")})
       values (nextval('central.projected_match_id_seq'), ${cols.map((_, i) => `$${i + 1}`).join(", ")})
       returning match_id`,
      vals,
    );
    matchId = r.rows[0]!.match_id;
    created = true;
  }

  for (const t of [
    "match_batting",
    "match_bowling",
    "match_rosters",
    "fall_of_wickets",
    "fielding",
  ])
    await c.query(`delete from central.${t} where match_id = $1`, [matchId]);

  await insertLines(c, "match_batting", matchId, p.batting, [
    "innings",
    "club_id",
    "team_name",
    "bat_order",
    "participant_id",
    "player_name",
    "runs",
    "balls",
    "fours",
    "sixes",
    "strike_rate",
    "dismissal",
    "dismissal_type",
    "fielder",
  ]);
  await insertLines(c, "match_bowling", matchId, p.bowling, [
    "innings",
    "club_id",
    "team_name",
    "participant_id",
    "player_name",
    "overs",
    "maidens",
    "runs",
    "wickets",
    "economy",
    "wides",
    "no_balls",
  ]);
  await insertLines(c, "match_rosters", matchId, p.rosters, [
    "club_id",
    "team_name",
    "participant_id",
    "player_name",
  ]);
  await insertLines(c, "fall_of_wickets", matchId, p.fallOfWickets, [
    "innings",
    "wicket",
    "runs",
    "participant_id",
  ]);
  await insertLines(c, "fielding", matchId, p.fielding, [
    "club_id",
    "participant_id",
    "player_name",
    "kind",
  ]);
  return { matchId, created };
}

/**
 * The match's ball-by-ball and per-innings fielding from `playhq.*`, shaped for the
 * feat detector (ADR-005). Innings numbers come from the raw scorecard's innings ids,
 * else from the balls themselves; a match synced without balls simply has none.
 */
async function loadFeatInputs(
  c: Pick<pg.PoolClient, "query">,
  playhqMatchId: string,
  raw: RawScorecard | null,
  nameOf: (participantId: string | null) => string | null,
): Promise<{ balls: FeatBall[]; fielding: FeatFielding[] }> {
  const ballRows = await c.query<{
    innings_id: string;
    innings_number: number | null;
    seq: number;
    over_number: number | null;
    bowler_id: string | null;
    bowler_name: string | null;
    is_wicket: boolean;
    dismissal_type: string | null;
    dismissed_id: string | null;
    wides: number | null;
    no_balls: number | null;
  }>(
    `select innings_id::text as innings_id, innings_number, seq, over_number,
            bowler_id::text as bowler_id, bowler_name, is_wicket, dismissal_type,
            dismissed_id::text as dismissed_id, wides, no_balls
       from playhq.balls where match_id = $1::uuid order by innings_number, seq`,
    [playhqMatchId],
  );
  const inningsNumber = new Map<string, number | null>();
  for (const inn of raw?.innings ?? []) {
    const id = (inn as { id?: string | null }).id;
    if (id) inningsNumber.set(id.toLowerCase(), inn.inningsNumber ?? inn.inningsOrder ?? null);
  }
  for (const b of ballRows.rows) {
    if (!inningsNumber.has(b.innings_id.toLowerCase()))
      inningsNumber.set(b.innings_id.toLowerCase(), b.innings_number);
  }
  const balls: FeatBall[] = ballRows.rows.map((b) => ({
    innings: b.innings_number ?? inningsNumber.get(b.innings_id.toLowerCase()) ?? null,
    seq: b.seq,
    overNumber: b.over_number,
    bowlerId: b.bowler_id ? b.bowler_id.toLowerCase() : null,
    bowlerName: b.bowler_name,
    isWicket: b.is_wicket,
    dismissalType: b.dismissal_type,
    dismissedId: b.dismissed_id ? b.dismissed_id.toLowerCase() : null,
    dismissedName: nameOf(b.dismissed_id ? b.dismissed_id.toLowerCase() : null),
    wides: b.wides,
    noBalls: b.no_balls,
  }));
  const inningsIds = [...inningsNumber.keys()];
  const fieldingRows = inningsIds.length
    ? await c.query<{
        innings_id: string;
        participant_id: string;
        short_name: string | null;
        total_catches: number | null;
      }>(
        `select innings_id::text as innings_id, participant_id::text as participant_id, short_name, total_catches
           from playhq.match_fielding where lower(innings_id::text) = any($1::text[])`,
        [inningsIds],
      )
    : { rows: [] };
  const fielding: FeatFielding[] = fieldingRows.rows.map((f) => ({
    innings: inningsNumber.get(f.innings_id.toLowerCase()) ?? null,
    participantId: f.participant_id.toLowerCase(),
    playerName: nameOf(f.participant_id.toLowerCase()) ?? f.short_name,
    totalCatches: f.total_catches,
  }));
  return { balls, fielding };
}

/** Replace a match's feat rows with the ones detected now (idempotent per projection). */
async function writeFeats(
  c: pg.PoolClient,
  matchId: number,
  feats: readonly DetectedFeat[],
  clubOf: (participantId: string) => number | null,
): Promise<number> {
  await c.query(`delete from central.match_feats where match_id = $1`, [matchId]);
  if (!feats.length) return 0;
  const params: unknown[] = [matchId];
  const values = feats.map((f) => {
    params.push(
      f.innings,
      clubOf(f.participantId),
      f.participantId,
      f.playerName,
      f.kind,
      JSON.stringify(f.detail),
    );
    const n = params.length;
    return `($1, $${n - 5}, $${n - 4}, $${n - 3}, $${n - 2}, $${n - 1}, $${n}::jsonb)`;
  });
  await c.query(
    `insert into central.match_feats (match_id, innings, club_id, participant_id, player_name, kind, detail)
     values ${values.join(", ")}`,
    params,
  );
  return feats.length;
}

/** Insert unseen players; never overwrite an existing name or privacy flag. */
async function insertPlayers(c: pg.PoolClient, p: CentralProjection): Promise<number> {
  let inserted = 0;
  for (const pl of p.players) {
    const r = await c.query(
      `insert into central.players
         (participant_id, display_name, is_private, current_club_id, first_season, last_season, matches)
       values ($1, $2, $3, $4, $5, $5, 0)
       on conflict (participant_id) do nothing`,
      [
        pl.participant_id,
        isWithheldName(pl.display_name) ? "Private Player" : pl.display_name,
        isWithheldName(pl.display_name) ? 1 : 0,
        pl.club_id,
        p.match.season,
      ],
    );
    inserted += r.rowCount ?? 0;
  }
  return inserted;
}

/**
 * Replace initials-only names ("C Phelps") with a matching full name ("Phelps, Chris") for
 * these (participant, candidate name) pairs; see `upgradedDisplayName` for the rule. Existing
 * full names, private players and mismatches are left alone. Returns how many changed.
 */
async function upgradeNames(
  c: Pick<pg.PoolClient, "query">,
  candidates: ReadonlyArray<readonly [string, string | null]>,
): Promise<number> {
  const byId = new Map<string, string>();
  for (const [id, name] of candidates) if (id && name) byId.set(id, name);
  if (!byId.size) return 0;
  const { rows } = await c.query<{ participant_id: string; display_name: string | null }>(
    `select participant_id, display_name from central.players
      where participant_id = any($1::text[]) and coalesce(is_private, 0) = 0`,
    [[...byId.keys()]],
  );
  let changed = 0;
  for (const r of rows) {
    const next = upgradedDisplayName(r.display_name, byId.get(r.participant_id));
    if (!next) continue;
    await c.query(`update central.players set display_name = $2 where participant_id = $1`, [
      r.participant_id,
      next,
    ]);
    changed++;
  }
  return changed;
}

/**
 * Store every central name given name first: "Phelps, Chris" (the WA load's and PlayHQ's
 * report format) becomes "Chris Phelps", the way scorecard names and the PCA history are kept.
 * Idempotent and cheap once done (only names with a comma are read). Returns how many changed.
 */
export async function normaliseCentralNames(
  pool: Queryable,
  opts: { dryRun?: boolean } = {},
): Promise<number> {
  const { rows } = await pool.query<{ participant_id: string; display_name: string }>(
    `select participant_id, display_name from central.players
      where display_name like '%,%' and display_name <> 'Private Player'`,
  );
  const changes = rows
    .map((r) => [r.participant_id, givenFirst(r.display_name)] as const)
    .filter((c, i): c is readonly [string, string] => !!c[1] && c[1] !== rows[i]!.display_name);
  if (!changes.length || opts.dryRun) return 0;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `update central.players p set display_name = v.name
         from unnest($1::text[], $2::text[]) as v(id, name)
        where p.participant_id = v.id`,
      [changes.map((c) => c[0]), changes.map((c) => c[1])],
    );
    await client.query("commit");
    return changes.length;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Upgrade every initials-only central name for which PlayHQ's grade stats reports gave a full
 * name (`playhq.players`, filled by the weekly plan and the one-off names backfill). One
 * transaction; idempotent. Returns how many names changed (0 in a dry run).
 */
export async function upgradeNamesFromPlayhq(
  pool: Queryable,
  opts: { dryRun?: boolean } = {},
): Promise<number> {
  const { rows } = await pool.query<{ participant_id: string; full_name: string }>(
    `select p.participant_id, x.full_name
       from central.players p
       join playhq.players x on x.participant_id::text = p.participant_id
      where x.full_name is not null and coalesce(p.is_private, 0) = 0
        and p.display_name !~ '^[A-Za-z]{3,} [A-Za-z]'`,
  );
  if (!rows.length) return 0;
  const client = await pool.connect();
  try {
    await client.query("begin");
    const changed = await upgradeNames(
      client,
      rows.map((r) => [r.participant_id, r.full_name] as const),
    );
    await client.query(opts.dryRun ? "rollback" : "commit");
    return opts.dryRun ? 0 : changed;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Recompute derived player fields from central for the touched participants: match count
 * (rosters), the club and season of their most recent match, and the earliest season.
 */
async function refreshPlayers(c: pg.PoolClient, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await c.query(
    `with appearances as (
       select r.participant_id, r.club_id, m.match_id, m.season, m.match_date
         from central.match_rosters r join central.matches m on m.match_id = r.match_id
        where r.participant_id = any($1::text[])
     ), agg as (
       select participant_id,
              count(distinct match_id) as matches,
              (array_agg(club_id order by match_date desc nulls last, match_id desc))[1] as club_id,
              (array_agg(season order by match_date desc nulls last, match_id desc))[1] as last_season,
              (array_agg(season order by match_date asc nulls last, match_id asc))[1] as first_season
         from appearances group by participant_id
     )
     update central.players p
        set matches = agg.matches,
            current_club_id = coalesce(agg.club_id, p.current_club_id),
            last_season = coalesce(agg.last_season, p.last_season),
            first_season = coalesce(p.first_season, agg.first_season)
       from agg
      where p.participant_id = agg.participant_id`,
    [ids],
  );
}

/**
 * Apply platform-admin privacy overrides (`public.player_privacy_overrides`, D4/P8) to
 * `central.players.is_private` — for the given participants, or every override when omitted.
 * An override is the only thing that lowers the flag. Returns the number of players changed.
 */
export async function applyPrivacyOverrides(
  c: Pick<pg.Pool, "query">,
  participantIds?: string[],
): Promise<number> {
  if (participantIds && !participantIds.length) return 0;
  // Before migration 0026 (or the role's grant on it) there are no overrides to apply; checked
  // up front because a failed statement would abort the caller's per-match transaction.
  const ready = await c.query<{ ok: boolean }>(
    `select case when to_regclass('public.player_privacy_overrides') is null then false
                 else has_table_privilege('public.player_privacy_overrides', 'select') end as ok`,
  );
  if (!ready.rows[0]?.ok) return 0;
  const r = await c.query(
    `update central.players p
        set is_private = case when o.is_private then 1 else 0 end
       from public.player_privacy_overrides o
      where o.participant_id = p.participant_id
        and p.is_private is distinct from (case when o.is_private then 1 else 0 end)
        ${participantIds ? "and p.participant_id = any($1::text[])" : ""}`,
    participantIds ? [participantIds] : [],
  );
  return r.rowCount ?? 0;
}

/**
 * Project PlayHQ matches into central. `pool` must be the central_projector pool (scope already
 * asserted by the caller). Each match is its own transaction: one failure never blocks the rest.
 */
export async function projectToCentral(
  pool: Queryable,
  opts: ProjectOptions = {},
): Promise<ProjectSummary> {
  const log = opts.log ?? (() => {});
  const summary: ProjectSummary = {
    dryRun: !!opts.dryRun,
    considered: 0,
    created: 0,
    updated: 0,
    skipped: [],
    playersInserted: 0,
    namesUpgraded: 0,
    matchIds: [],
    feats: 0,
  };
  if (opts.matchIds && opts.matchIds.length === 0) return summary;

  const finals = await finalsSupport(pool);
  const candidates = await loadCandidates(pool, opts, finals.rounds && finals.columns);
  summary.considered = candidates.length;
  if (!candidates.length) return summary;
  const orgToClub = await loadOrgToClub(pool);
  const allIds = [
    ...new Set(
      candidates.flatMap((m) =>
        (m.raw?.teams ?? []).flatMap((t) => (t.players ?? []).map((p) => p.participantId ?? "")),
      ),
    ),
  ].filter(Boolean);
  const fullNames = await loadFullNames(pool, allIds);

  for (const m of candidates) {
    const centralGrade = m.central_grade ?? m.grade_name;
    if (m.grade_decision === "ignore") {
      summary.skipped.push({
        playhqMatchId: m.id,
        reason: `grade "${centralGrade}" ignored by platform decision`,
      });
      continue;
    }
    const cls = classifyCentralGrade(centralGrade);
    if (!cls.appGrade) {
      summary.skipped.push({
        playhqMatchId: m.id,
        reason: `grade "${centralGrade}" not projected (${cls.note ?? "unclassified grade"})`,
      });
      continue;
    }
    let projection: CentralProjection;
    try {
      projection = scorecardToCentral(m, m.raw, {
        gradeName: m.grade_name,
        centralGrade: m.central_grade,
        seasonName: m.season_name,
        orgToClub,
        fullNames,
      });
    } catch (err) {
      if (!(err instanceof ProjectionSkip)) throw err;
      summary.skipped.push({ playhqMatchId: m.id, reason: err.message });
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query("begin");
      const { matchId, created } = await writeMatch(client, projection, finals.columns);
      // Feats (hat-tricks, five catches) from the match's balls and fielding (ADR-005).
      const lines = [...projection.batting, ...projection.bowling, ...projection.rosters];
      const nameOf = (pid: string | null) =>
        pid ? (lines.find((l) => l.participant_id === pid)?.player_name ?? null) : null;
      const clubOf = (pid: string) => lines.find((l) => l.participant_id === pid)?.club_id ?? null;
      const inputs = await loadFeatInputs(client, m.id, m.raw, nameOf);
      const feats = await writeFeats(
        client,
        matchId,
        detectFeats(inputs.balls, inputs.fielding),
        clubOf,
      );
      summary.feats += feats;
      const inserted = await insertPlayers(client, projection);
      const renamed = await upgradeNames(
        client,
        projection.players.map((pl) => [pl.participant_id, pl.display_name] as const),
      );
      const touched = [
        ...new Set(projection.rosters.map((r) => r.participant_id).filter((x): x is string => !!x)),
      ];
      await refreshPlayers(client, touched);
      await applyPrivacyOverrides(client, touched);
      if (opts.dryRun) await client.query("rollback");
      else await client.query("commit");
      summary.matchIds.push(matchId);
      summary.playersInserted += inserted;
      summary.namesUpgraded += renamed;
      if (created) summary.created++;
      else summary.updated++;
      log(
        `${opts.dryRun ? "[dry] " : ""}${created ? "created" : "updated"} central match ${matchId} ← PlayHQ ${m.id} (${projection.batting.length} batting, ${projection.bowling.length} bowling, ${inserted} new players)`,
      );
    } catch (err) {
      await client.query("rollback").catch(() => {});
      if (err instanceof ProjectionSkip) {
        summary.skipped.push({ playhqMatchId: m.id, reason: err.message });
        continue;
      }
      summary.skipped.push({
        playhqMatchId: m.id,
        reason: `error: ${(err as Error).message}`,
      });
    } finally {
      client.release();
    }
  }
  return summary;
}

/** One central match's stored finals fields against what PlayHQ's round list says now. */
export interface RestageRow {
  match_id: number;
  round: string | null;
  is_finals_round: boolean | null;
  stage: string | null;
  /** From `playhq.rounds` now (null when the match's round isn't in the list). */
  flag: boolean | null;
  last: boolean | null;
}

/**
 * Pure: the central matches whose finals flag or stage differ from what PlayHQ's round list
 * gives now. A match whose round isn't in the list keeps what it has.
 */
export function planRestage(
  rows: RestageRow[],
): Array<{ matchId: number; isFinalsRound: boolean; stage: string | null }> {
  const out: Array<{ matchId: number; isFinalsRound: boolean; stage: string | null }> = [];
  for (const r of rows) {
    if (r.flag == null) continue;
    const stage = finalsStage(r.round, r.flag, r.last === true);
    if (r.is_finals_round === r.flag && (r.stage ?? null) === stage) continue;
    out.push({ matchId: r.match_id, isFinalsRound: r.flag, stage });
  }
  return out;
}

/**
 * Re-derive the finals flag and stage of every central match in `gradeIds` (PlayHQ grade
 * GUIDs) from their current round lists. Run after a sync loads round lists: an association
 * often creates its Grand Final round only once the earlier finals are fixed, so a match
 * projected before then is corrected here. `pool` must be the central_projector pool. Returns
 * how many matches changed (0, writing nothing, on a database without the tables/columns).
 */
export async function restageCentralGrades(
  pool: Queryable,
  gradeIds: string[],
  opts: { dryRun?: boolean } = {},
): Promise<number> {
  if (gradeIds.length === 0) return 0;
  const finals = await finalsSupport(pool);
  if (!finals.rounds || !finals.columns) return 0;
  const { rows } = await pool.query<RestageRow>(
    `select cm.match_id, cm.round, cm.is_finals_round, cm.stage,
            rf.is_finals_round as flag, rf.is_last_finals_round as last
       from central.matches cm
       join playhq.matches m on m.id::text = cm.playhq_match_id
       ${ROUND_FLAGS_JOIN}
      where m.grade_id::text = any($1::text[])`,
    [gradeIds],
  );
  const changes = planRestage(rows);
  if (!changes.length || opts.dryRun) return changes.length;
  await pool.query(
    `update central.matches cm
        set is_finals_round = x.flag, stage = x.stage
       from unnest($1::int[], $2::boolean[], $3::text[]) as x(match_id, flag, stage)
      where cm.match_id = x.match_id`,
    [
      changes.map((c) => c.matchId),
      changes.map((c) => c.isFinalsRound),
      changes.map((c) => c.stage),
    ],
  );
  return changes.length;
}
