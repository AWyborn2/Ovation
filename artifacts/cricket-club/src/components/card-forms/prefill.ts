/**
 * Card-forms prefill mappers (U8).
 *
 * Pure transforms from a prefill data source (a stored match, a fixture + team
 * list, or a stats/central query result) into a partial `CardFormState` patch
 * the builder merges over the current editable state. Everything a mapper fills
 * lands in an ordinary editable field, so the admin can always override it (R14).
 *
 * DOM-free and hook-free: the page runs the generated query hooks and hands the
 * already-fetched DTOs here, which keeps these testable in isolation.
 */

import { CLUB_TIME_ZONE } from "@workspace/scorecard/card-content";
import type { CardKind } from "@/lib/share-card";
import type {
  LadderRow,
  TeamListPlayer,
  RoundTeam,
  WeekendWrapMatch,
  ClubLeaderboardLeader,
  ClubLeaderboardCategory,
  GradeResult,
  TeamOfWeekPlayer,
} from "@/lib/share-card";
import type {
  LadderCardRow,
  ClubSeasonGradeLeaders,
  WeekendWrap,
  RoundResults,
  Fixture,
  MilestoneItem,
  Premiership,
  SocialPrefillMoment,
  TeamList as TeamListDto,
  TeamListPlayer as TeamListPlayerDto,
} from "@workspace/api-client-react";
import { gradeTile, groupOfGrade, isJuniorGradeLabel } from "@workspace/scorecard";
import { clubLeaderboardInput } from "@workspace/scorecard/club-leaderboard-input";
import type { CardFormState } from "./logic";

// --------------------------------------------------------------------------
// Small formatting helpers
// --------------------------------------------------------------------------

/** "2024/25" from the season start year. */
export function seasonLabelFromYear(year: number): string {
  const next = (year + 1) % 100;
  return `${year}/${next.toString().padStart(2, "0")}`;
}

/** The surname (last whitespace token) of a display name, upper-cased for the team-list style. */
const isWithheld = (displayName: string) => /^private player$/i.test(displayName.trim());

function surnameOf(displayName: string): string {
  // A withheld player prints whole ("PRIVATE PLAYER"), never just "PLAYER".
  if (isWithheld(displayName)) return "PRIVATE PLAYER";
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  return (parts[parts.length - 1] ?? "").toUpperCase();
}

/**
 * The first initial the team list prints before the surname ("J. YOUNG"), the
 * server builder's rule: none for a one-word name or a withheld player.
 */
export function firstInitialOf(displayName: string): string | undefined {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || isWithheld(displayName)) return undefined;
  return parts[0]!.match(/\p{L}/u)?.[0]?.toUpperCase();
}

function parseDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "SAT 14 DEC" — matches the bundle's match-day date style. */
function formatFixtureDate(iso: string | null | undefined): string {
  const d = parseDate(iso);
  if (!d) return "";
  return d
    .toLocaleDateString("en-AU", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: CLUB_TIME_ZONE,
    })
    .toUpperCase();
}

/** "12:00 PM", in club (Perth) time like the server-built cards, whatever the browser's zone. */
function formatFixtureTime(iso: string | null | undefined): string {
  const d = parseDate(iso);
  if (!d) return "";
  return d
    .toLocaleTimeString("en-AU", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: CLUB_TIME_ZONE,
    })
    .toUpperCase();
}

/** Whole days between now and the fixture start (never below 0). */
function daysUntil(iso: string | null | undefined): string {
  const d = parseDate(iso);
  if (!d) return "";
  const ms = d.getTime() - Date.now();
  return String(Math.max(0, Math.ceil(ms / 86_400_000)));
}

/** "Round 8" from a fixture's round label / opponent line fallback. */
function roundLabelOf(fixture: Fixture): string {
  return (fixture.roundLabel ?? "").toUpperCase();
}

// --------------------------------------------------------------------------
// Match-derived context (senior match → the card's contextual fields)
// --------------------------------------------------------------------------

/** The subset of a match list row the context prefill reads. */
export interface MatchContext {
  opponent?: string | null;
  round?: number | null;
  season: number;
}

/**
 * Fill the contextual (non-performance) fields of a match-driven card from a
 * selected match + the picked grade. Player and performance figures stay for the
 * admin to enter (via the player typeahead / number fields), so nothing false is
 * ever asserted.
 */
export function matchContextPatch(
  kind: CardKind,
  grade: string,
  match: MatchContext,
): CardFormState {
  const opponent = match.opponent ?? "";
  const round = match.round ?? null;
  const season = seasonLabelFromYear(match.season);
  switch (kind) {
    case "century":
    case "fiveFor":
      return { grade, opponent, round };
    case "debut":
      return { grade, opponent, round, season };
    case "gradeLeader":
    case "record":
      return { grade };
    case "player":
      return { gradesPlayed: grade };
    case "bigMoment":
      return { oppositionName: opponent };
    default:
      return {};
  }
}

// --------------------------------------------------------------------------
// Fixture-derived (matchDay / teamList / countdown)
// --------------------------------------------------------------------------

/**
 * A Match Day card from a fixture: the fixture's grade, round, opposition,
 * venue and start. The note is the admin's to write: it starts blank, so the
 * sample's note never reaches the card (a design with a note box draws it
 * only once one is written; kind × look matrix, Dec 2026).
 */
export function fixtureToMatchDayState(fixture: Fixture): CardFormState {
  return {
    grade: fixture.grade,
    roundLabel: roundLabelOf(fixture),
    oppositionName: fixture.opponentName,
    oppositionLogoUrl: fixture.opponentLogoUrl ?? null,
    homeAway: fixture.isHome ? "HOME" : "AWAY",
    venue: fixture.venue ?? "",
    date: formatFixtureDate(fixture.startAt),
    startTime: formatFixtureTime(fixture.startAt),
    noteTitle: "",
    noteBody: "",
  };
}

export function fixtureToCountdownState(fixture: Fixture): CardFormState {
  const date = formatFixtureDate(fixture.startAt);
  const venue = fixture.venue ?? "";
  return {
    daysToGo: daysUntil(fixture.startAt),
    eventLabel:
      roundLabelOf(fixture) || `${fixture.grade} vs ${fixture.opponentName}`.toUpperCase(),
    dateVenue: [date, venue].filter(Boolean).join(" • "),
    fixtureLine: `${fixture.grade} vs ${fixture.opponentName}`,
  };
}

// --------------------------------------------------------------------------
// Round-derived (roundFixtures — game day, every grade this round)
// --------------------------------------------------------------------------

/**
 * Most grades one game-day card lists. A round with more posts as a balanced
 * card set (plan 2026-10-01-001), so the prefill keeps every grade.
 */
export const ROUND_FIXTURES_CAP = 5;

/** One round's fixtures, seniors and juniors kept apart (juniors isolation). */
export interface FixtureRound {
  /** Stable key for a select. */
  key: string;
  /** "ROUND 15", or "" when PlayHQ gave no round label. */
  roundLabel: string;
  /** The weekend's Saturday (local date, YYYY-MM-DD). */
  weekend: string;
  junior: boolean;
  /** Team lists only: whose teams these are (men's and women's post apart). */
  audience?: RoundAudience;
  /** Earliest start first. */
  fixtures: Fixture[];
}

/** YYYY-MM-DD (local) of the weekend a start falls in: Sunday → the day before, else the coming Saturday. */
function weekendOf(d: Date): string {
  const day = d.getDay();
  const shift = day === 0 ? -1 : (6 - day + 7) % 7;
  const sat = new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${sat.getFullYear()}-${pad(sat.getMonth() + 1)}-${pad(sat.getDate())}`;
}

/**
 * Group fixtures into rounds: the same round label on the same weekend (a
 * round's grades can span Friday night to Sunday). Senior and junior grades
 * never share a group, so a game-day card never blends them. Rounds come
 * back in date order.
 */
export function groupFixturesByRound(
  fixtures: readonly Fixture[],
  /** Team lists: men's and women's teams apart too (each posts as its own set). */
  opts: { byAudience?: boolean } = {},
): FixtureRound[] {
  const groups = new Map<string, FixtureRound>();
  for (const f of fixtures) {
    const d = parseDate(f.startAt);
    if (!d) continue;
    const weekend = weekendOf(d);
    const roundLabel = roundLabelOf(f);
    const junior = isJuniorGradeLabel(f.grade);
    const audience = opts.byAudience ? audienceOfGrade(f.grade) : undefined;
    const section = junior ? "junior" : audience === "women" ? "women" : "senior";
    const key = `${weekend}|${roundLabel}|${section}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, roundLabel, weekend, junior, ...(audience ? { audience } : {}), fixtures: [] };
      groups.set(key, g);
    }
    g.fixtures.push(f);
  }
  const start = (f: Fixture) => parseDate(f.startAt)?.getTime() ?? 0;
  const out = [...groups.values()];
  for (const g of out) g.fixtures.sort((a, b) => start(a) - start(b) || a.id - b.id);
  const rank = (g: FixtureRound) => (g.junior ? 2 : g.audience === "women" ? 1 : 0);
  return out.sort((a, b) => start(a.fixtures[0]) - start(b.fixtures[0]) || rank(a) - rank(b));
}

export type RoundAudience = "men" | "women" | "junior";

/** Whose team a grade is: women's and girls' grades apart, everything else senior is men's. */
export function audienceOfGrade(grade: string): RoundAudience {
  const g = groupOfGrade(grade);
  return g === "junior" ? "junior" : g === "women" ? "women" : "men";
}

/** The cover's word for an audience ("MEN'S TEAMS NAMED"). */
export const AUDIENCE_LABEL: Record<RoundAudience, string> = {
  men: "MEN'S",
  women: "WOMEN'S",
  junior: "JUNIOR",
};

export { gradeTile };

/** "SATURDAY 14 FEB". */
function formatRoundDate(iso: string | null | undefined): string {
  const d = parseDate(iso);
  if (!d) return "";
  return d
    .toLocaleDateString("en-AU", {
      weekday: "long",
      day: "numeric",
      month: "short",
      timeZone: CLUB_TIME_ZONE,
    })
    .replace(",", "")
    .toUpperCase();
}

/** A round's fixtures → the game-day card's fields (every grade; a long round becomes a set). */
export function fixtureRoundToState(round: FixtureRound): CardFormState {
  const first = round.fixtures[0];
  return {
    roundLabel: round.roundLabel,
    date: formatRoundDate(first?.startAt),
    fixtures: round.fixtures.map((f) => ({
      grade: gradeTile(f.grade),
      opponent: f.opponentName,
      venue: f.venue || (f.isHome ? "Home" : "Away"),
      startTime: formatFixtureTime(f.startAt),
    })),
    junior: round.junior,
  };
}

/** The select label for a round: "ROUND 15 · SAT 14 FEB · 4 grades (juniors)". */
export function fixtureRoundLabel(round: FixtureRound): string {
  const n = round.fixtures.length;
  return [
    round.roundLabel || "Round",
    formatFixtureDate(round.fixtures[0]?.startAt),
    `${n} grade${n === 1 ? "" : "s"}${
      round.junior
        ? " (juniors)"
        : round.audience === "women"
          ? " (women's)"
          : round.audience === "men"
            ? " (men's)"
            : ""
    }`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The team-list meta fields (heading/competition/venue line) derived from a fixture. */
export function fixtureToTeamListMeta(fixture: Fixture): CardFormState {
  const round = roundLabelOf(fixture);
  const date = formatFixtureDate(fixture.startAt);
  const time = formatFixtureTime(fixture.startAt);
  const venue = fixture.venue ?? "";
  return {
    gradeRound: [fixture.grade.toUpperCase(), round].filter(Boolean).join(" — "),
    competitionLine: fixture.grade,
    venueDateTime: [venue, date, time].filter(Boolean).join(" • "),
    // The team's grade (its own sponsor) and the match in parts (Starting XI).
    grade: fixture.grade,
    roundLabel: round,
    opponent: fixture.opponentName,
    venue,
    date,
    startTime: time,
  };
}

/**
 * Map a stored team list's players into the card's row shape, excluding fill-in
 * players (`playerId >= 90000`) which never appear on published cards.
 */
export function teamListPlayersToState(
  players: TeamListPlayerDto[],
  /** Players the match records say are debuting; an admin's `debut` wins. */
  autoDebutIds: readonly number[] = [],
): {
  players: TeamListPlayer[];
} {
  const auto = new Set(autoDebutIds);
  const rows: TeamListPlayer[] = players
    .filter((p) => p.playerId == null || p.playerId < 90000)
    .map((p) => {
      const debut = p.debut ?? (p.playerId != null && auto.has(p.playerId));
      const firstInitial = firstInitialOf(p.displayName);
      return {
        order: p.order,
        surname: surnameOf(p.displayName),
        ...(firstInitial ? { firstInitial } : {}),
        role: p.role,
        ...(debut ? { debut: true } : {}),
        // The published snapshot's overseas mark (ADR-009); a withheld player has none.
        ...(p.overseas ? { overseas: true } : {}),
      };
    });
  return { players: rows };
}

/**
 * A round's PUBLISHED team lists → the round team-lists card (`teamListRound`):
 * one team per fixture whose XI is saved and published, in start order. Each
 * team carries exactly what that fixture's single team-list card would, so a
 * set's team slide matches the card posted on its own. Unpublished or missing
 * lists are left out; fill-ins are excluded as on every card.
 */
export function fixtureRoundTeamsToState(
  round: FixtureRound,
  lists: ReadonlyMap<number, TeamListDto | null | undefined>,
): { roundLabel: string; date: string; teams: RoundTeam[]; audience?: string } {
  const teams: RoundTeam[] = [];
  for (const f of round.fixtures) {
    const list = lists.get(f.id);
    if (!list || !list.isPublished) continue;
    const { players } = teamListPlayersToState(list.players, list.debutPlayerIds ?? []);
    if (players.length === 0) continue;
    const meta = fixtureToTeamListMeta(f) as Omit<RoundTeam, "grade" | "players">;
    teams.push({ ...meta, grade: f.grade, players });
  }
  return {
    roundLabel: round.roundLabel,
    date: formatRoundDate(round.fixtures[0]?.startAt),
    ...(round.audience ? { audience: AUDIENCE_LABEL[round.audience] } : {}),
    teams,
  };
}

// --------------------------------------------------------------------------
// Stats-derived (ladder / clubLeaderboard / weekendWrap)
// --------------------------------------------------------------------------

/** "AFTER ROUND 9" for the latest completed round, or "" when none is known. */
export function ladderAsOfLabel(round: number | null | undefined): string {
  return typeof round === "number" && Number.isInteger(round) && round > 0
    ? `AFTER ROUND ${round}`
    : "";
}

/**
 * A Ladder card from the grade's standings. `round` is the grade's latest
 * completed round that season (`GET /social-prefill/ladder-round`): the card
 * says "AFTER ROUND n", and with no round known the line is left blank, so
 * the design drops it rather than print the sample's round.
 */
export function ladderRowsToState(
  grade: string,
  rows: LadderCardRow[],
  round?: number | null,
): { competitionName: string; gradeLabel: string; asOfLabel: string; rows: LadderRow[] } {
  const gradeLabel = grade.toUpperCase();
  return {
    competitionName: gradeLabel,
    gradeLabel,
    asOfLabel: ladderAsOfLabel(round),
    rows: rows.map((r) => ({
      pos: r.pos,
      team: r.team,
      played: r.played,
      won: r.won,
      lost: r.lost,
      points: r.points,
      isClub: r.isClub,
    })),
  };
}

export function clubSeasonTotalsToState(
  seasonYear: number,
  category: ClubLeaderboardCategory,
  grades: ClubSeasonGradeLeaders[],
): {
  title: string;
  subtitle: string;
  season: string;
  category: ClubLeaderboardCategory;
  leaders: ClubLeaderboardLeader[];
} {
  // Shared with the Posting Plan's leaderboard carousel, so both build the same card.
  const { kind: _kind, ...state } = clubLeaderboardInput(seasonYear, category, grades);
  return state;
}

const WRAP_OUTCOME: Record<string, WeekendWrapMatch["outcome"]> = {
  WON: "won",
  LOST: "lost",
  "": "draw",
};

export function weekendWrapToState(wrap: WeekendWrap): {
  roundLabel: string;
  dateRange: string;
  matches: WeekendWrapMatch[];
} {
  return {
    roundLabel: wrap.roundLabel,
    dateRange: wrap.dateRange,
    matches: wrap.matches.map((m: WeekendWrap["matches"][number]) => ({
      gradeLabel: m.gradeLabel,
      resultLine: m.resultLine,
      performers: m.performers,
      outcome: WRAP_OUTCOME[m.outcome] ?? "draw",
    })),
  };
}

/** A round's results → a results-summary card's state, speaking as `clubName`. */
export function roundResultsToResultsState(
  round: RoundResults,
  clubName: string,
): { dateLabel: string; roundLabel: string; results: GradeResult[] } {
  return {
    dateLabel: round.dateLabel,
    roundLabel: round.roundLabel.toUpperCase(),
    results: round.results.map((r) => {
      const [bat1, bat2] = r.batters;
      const [bowl1, bowl2] = r.bowlers;
      return {
        grade: r.grade.toUpperCase(),
        clubName,
        clubScore: r.clubScore,
        oppName: r.oppName,
        oppScore: r.oppScore,
        outcome: r.note ? "noResult" : (WRAP_OUTCOME[r.outcome] ?? "draw"),
        ...(r.note ? { note: r.note } : {}),
        bat1Name: bat1?.name ?? "",
        bat1Figure: bat1?.figure ?? "",
        bat2Name: bat2?.name ?? "",
        bat2Figure: bat2?.figure ?? "",
        bowl1Name: bowl1?.name ?? "",
        bowl1Figure: bowl1?.figure ?? "",
        bowl2Name: bowl2?.name ?? "",
        bowl2Figure: bowl2?.figure ?? "",
      };
    }),
  };
}

/** A round's standout performers → a team-of-the-week card's state. */
export function roundResultsToTeamOfWeekState(round: RoundResults): {
  dateLabel: string;
  players: TeamOfWeekPlayer[];
} {
  return {
    // "SATURDAY 10TH OCTOBER 2026" → "10TH OCTOBER 2026" (the card names the week).
    dateLabel: round.dateLabel.replace(/^[A-Z]+DAY\s+/, ""),
    players: round.teamOfWeek.map((p) => ({
      name: p.name,
      figure: p.figure,
      grade: p.grade.toUpperCase(),
      photoUrl: p.photoUrl ?? null,
    })),
  };
}

// --------------------------------------------------------------------------
// Milestone / premiership (the club's own milestone feed and premierships)
// --------------------------------------------------------------------------

const BOARD_LABEL: Record<string, string> = {
  games: "Games",
  runs: "Runs",
  wickets: "Wickets",
  dismissals: "Dismissals",
};

/**
 * A career-tier crossing from the club's milestone feed (`GET /milestones`,
 * central-backed for a central-data club) → the Milestone card's fields.
 */
export function milestoneItemToState(item: MilestoneItem): CardFormState {
  const key = item.boardKey ?? "games";
  const label = BOARD_LABEL[key] ?? key;
  const threshold = item.threshold ?? item.value;
  // A games milestone's stats row and premierships line: the player's club
  // career up to and including the milestone match (the feed's `career`).
  // Every other milestone clears the fields, so a previous pick's figures
  // never carry over.
  const career = key === "games" ? (item.career ?? null) : null;
  return {
    playerName: item.playerName,
    tierLabel: `${threshold} ${label}`,
    tierIndex: Math.min(Math.max(item.tierIndex ?? 0, 0), 6),
    milestoneLabel: `Career ${label}`,
    currentValue: item.value,
    threshold,
    headline: `${threshold} career ${label.toLowerCase()}`,
    careerRuns: career?.runs ?? null,
    careerWickets: career?.wickets ?? null,
    careerCatches: career?.catches ?? null,
    careerStumpings: career?.stumpings ?? null,
    careerHighScore: career?.highScore ?? null,
    careerBestBowling: career?.bestBowling ?? null,
    // The premierships line: the count the player's profile shows.
    careerPremierships: career?.premierships ?? null,
    careerPremiershipList:
      career?.premiershipList && career.premiershipList.length > 0
        ? career.premiershipList.map((p) => `${p.grade} ${p.season}`).join(" · ")
        : null,
  };
}

/** Season start year of a premiership won in calendar `year` (finals Jan–Jun close the previous season). */
export function premiershipSeasonYear(p: Pick<Premiership, "year" | "matchDate">): number {
  const m = /^(\d{4})-(\d{2})/.exec(p.matchDate ?? "");
  if (m) return Number(m[2]) >= 7 ? Number(m[1]) : Number(m[1]) - 1;
  return p.year - 1;
}

/** One of the club's premierships → the Premiership card's fields. */
export function premiershipToState(p: Premiership): CardFormState {
  return {
    grade: p.grade,
    year: premiershipSeasonYear(p),
    competition: p.competition,
    result: p.result ?? "",
    mom: p.mom ?? "",
  };
}

// --------------------------------------------------------------------------
// Moments (a century or five-for the achievements engine found)
// --------------------------------------------------------------------------

/** The card kinds a recent century / five-for can prefill, and which moments each takes. */
export const MOMENT_KINDS: Readonly<Record<string, readonly SocialPrefillMoment["kind"][]>> = {
  century: ["century"],
  fiveFor: ["fiveFor"],
  bigMoment: ["century", "fiveFor"],
};

const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** "Zachary Dreckow — 104* (98) · A Grade Rd 4 vs Mandurah", for the picker. */
export function momentLabel(m: SocialPrefillMoment): string {
  const i = m.input as Record<string, unknown>;
  const feat =
    m.kind === "century"
      ? `${num(i.runs) ?? "100+"}${i.notOut ? "*" : ""}${num(i.balls) ? ` (${num(i.balls)})` : ""}`
      : (text(i.figures) ?? `${num(i.wickets) ?? 5} wickets`);
  const where = [m.grade, m.round != null ? `Rd ${m.round}` : null].filter(Boolean).join(" ");
  return `${m.playerName} — ${feat}${where ? ` · ${where}` : ""}${m.opponent ? ` vs ${m.opponent}` : ""}`;
}

/**
 * A moment as a Big Moment card: the label, the player, the figures and the
 * match the engine found. Everything stays editable.
 */
export function momentToBigMomentState(m: SocialPrefillMoment): CardFormState {
  const i = m.input as Record<string, unknown>;
  const century = m.kind === "century";
  const overs = text(i.overs);
  return {
    momentLabel: century ? "CENTURY" : "FIVE-WICKET HAUL",
    playerName: m.playerName,
    runs: century ? num(i.runs) : null,
    balls: century ? num(i.balls) : null,
    boundaryDetail: null,
    oppositionName: m.opponent,
    inningsLabel:
      [m.grade, m.round != null ? `Round ${m.round}` : null].filter(Boolean).join(" · ") || null,
    liveScore: null,
    oversChaseLine: null,
    equation: century
      ? i.notOut
        ? "Not out"
        : null
      : `${text(i.figures) ?? `${num(i.wickets) ?? 5} wickets`}${overs ? ` off ${overs} overs` : ""}`,
    match: i.match ?? null,
  };
}
