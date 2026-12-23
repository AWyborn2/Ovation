/**
 * Prefill panels (U8).
 *
 * Per data-source pickers that fetch via the generated hooks and hand the DTOs
 * to the pure mappers in `prefill.ts`, applying the resulting patch to the
 * builder's form state. Everything they fill remains editable in the form (R14).
 */

import { useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  getFixtureTeamList,
  useListMatches,
  getListMatchesQueryKey,
  useListFixtures,
  useGetSocialMatchSummaryPrefill,
  getGetSocialMatchSummaryPrefillQueryKey,
  useGetSocialTeamListPrefill,
  getGetSocialTeamListPrefillQueryKey,
  getGetFixtureTeamListQueryKey,
  useGetSocialLadderPrefill,
  useGetSocialLadderRound,
  getGetSocialLadderPrefillQueryKey,
  getGetSocialLadderRoundQueryKey,
  useGetSocialClubSeasonTotals,
  getGetSocialClubSeasonTotalsQueryKey,
  useGetSocialWeekendWrapPrefill,
  getGetSocialWeekendWrapPrefillQueryKey,
  useGetSocialRoundResultsPrefill,
  getGetSocialRoundResultsPrefillQueryKey,
  useGetMilestonesBoard,
  useListSocialPrefillMoments,
  useListPremierships,
  useListRecentDebutants,
  getListRecentDebutantsQueryKey,
  type DebutEntry,
  type MatchSummary as MatchSummaryDto,
  type MilestoneItem,
  type SocialPrefillMoment,
  type Premiership,
  type Fixture,
} from "@workspace/api-client-react";
import { useClubGrades } from "@/hooks/use-club-grades";
import { useClubShortName } from "@/lib/brand-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2, Sparkles } from "lucide-react";
import { PlayerTypeahead, type SelectedPlayer } from "@/components/player-typeahead";
import { PLAYER_SPONSOR_KINDS, gradeMatchKey } from "@/lib/share-card/sponsor-limit";
import { seasonLabel } from "@/lib/match-summary";
import type { CardKind, ClubLeaderboardCategory } from "@/lib/share-card";
import { initialCardState, type CardFormState } from "./logic";
import { DESCRIPTORS } from "./descriptors";
import { roundText } from "@/lib/utils";
import {
  matchContextPatch,
  fixtureToMatchDayState,
  fixtureToCountdownState,
  fixtureRoundLabel,
  fixtureRoundToState,
  fixtureRoundTeamsToState,
  groupFixturesByRound,
  ROUND_FIXTURES_CAP,
  ladderRowsToState,
  clubSeasonTotalsToState,
  weekendWrapToState,
  roundResultsToResultsState,
  roundResultsToTeamOfWeekState,
  milestoneItemToState,
  MOMENT_KINDS,
  momentLabel,
  momentToBigMomentState,
  premiershipToState,
  premiershipSeasonYear,
} from "./prefill";

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

/** Default season-start year for a cricket season (rolls over in October). */
function defaultSeasonYear(): number {
  const now = new Date();
  return now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
}

type Apply = (patch: CardFormState) => void;

/** A player named "Given Surname" in the shape the player picker shows. */
function splitPlayerName(id: number, name: string) {
  const parts = name.trim().split(/\s+/);
  const surname = parts.length > 1 ? (parts.pop() ?? "") : name.trim();
  return { id, givenName: parts.join(" "), surname };
}

/**
 * A card from the server's content builders (ADR-010 P7) as form state. A key
 * the starting card has and the server's card lacks (a sample headline) is
 * cleared, so the card made here is the one the queue gets. `keep` names keys
 * the form keeps as they are.
 */
function builderCard(
  kind: CardKind,
  input: Record<string, unknown>,
  keep: readonly string[] = [],
): CardFormState {
  const { kind: _kind, ...card } = input;
  const cleared = Object.keys(initialCardState(kind)).filter((k) => !keep.includes(k));
  const out: CardFormState = {
    ...Object.fromEntries(cleared.map((k) => [k, undefined])),
    ...card,
  };
  for (const k of keep) delete out[k];
  return out;
}

/** Dispatch to the right prefill panel for a kind, or nothing when form-only. */
export function PrefillPanel({
  kind,
  onApply,
  onPlayer,
}: {
  kind: CardKind;
  onApply: Apply;
  /** The player a prefill is about (a career milestone), for their sponsors. */
  onPlayer?: (player: { id: number; givenName: string; surname: string }) => void;
}) {
  const source = DESCRIPTORS[kind].prefill;
  if (source === "moment")
    // A recent century / five-for the engine found, or any match by hand.
    return (
      <>
        <MomentPrefillPanel kind={kind} onApply={onApply} onPlayer={onPlayer} />
        <MatchPrefillPanel kind={kind} onApply={onApply} onPlayer={onPlayer} />
      </>
    );
  if (source === "match")
    return <MatchPrefillPanel kind={kind} onApply={onApply} onPlayer={onPlayer} />;
  if (source === "fixture") return <FixturePrefillPanel kind={kind} onApply={onApply} />;
  if (source === "round") return <RoundPrefillPanel onApply={onApply} />;
  if (source === "teamlists") return <RoundTeamListsPrefillPanel onApply={onApply} />;
  if (source === "milestone")
    return <MilestonePrefillPanel onApply={onApply} onPlayer={onPlayer} />;
  if (source === "premiership") return <PremiershipPrefillPanel onApply={onApply} />;
  if (source === "stats") {
    if (kind === "ladder") return <LadderPrefillPanel onApply={onApply} />;
    if (kind === "clubLeaderboard") return <ClubTotalsPrefillPanel onApply={onApply} />;
    if (kind === "weekendWrap") return <WeekendWrapPrefillPanel onApply={onApply} />;
  }
  if (source === "results") return <RoundResultsPrefillPanel kind={kind} onApply={onApply} />;
  return null;
}

/* --------------------------------------------------------------- From match */

/**
 * The cards a match prefill must name a player for (Ash, 23 Dec 2026): a debut
 * card is about its debutant and a player card about its player, so their
 * Apply waits for one. The other player cards a match fills (century,
 * five-for, Big Moment) offer the same pick but can go without.
 */
const MATCH_PLAYER_REQUIRED: ReadonlySet<CardKind> = new Set(["debut", "player"]);

/** The match's debutants on the cap register (same grade, season and round). */
function matchDebutants(debuts: readonly DebutEntry[], match: MatchSummaryDto | null) {
  if (!match || match.round == null) return [];
  const grade = gradeMatchKey(match.grade);
  return debuts.filter(
    (d) => gradeMatchKey(d.grade) === grade && d.season === match.season && d.round === match.round,
  );
}

function MatchPrefillPanel({
  kind,
  onApply,
  onPlayer,
}: {
  kind: CardKind;
  onApply: Apply;
  onPlayer?: (player: { id: number; givenName: string; surname: string }) => void;
}) {
  // The club's own grades (central-backed for a central-data club), never a
  // fixed list — a picker must not offer a grade the club doesn't play.
  const { grades } = useClubGrades();
  const [pickedGrade, setGrade] = useState<string>("");
  const grade = pickedGrade || grades[0] || "";
  const [season, setSeason] = useState<number | null>(null);
  const [matchId, setMatchId] = useState<number | null>(null);

  const params = useMemo(() => ({ grade }), [grade]);
  const matchesQ = useListMatches(params, {
    query: { enabled: grade !== "", queryKey: getListMatchesQueryKey(params) },
  });
  const matches = (matchesQ.data ?? []) as MatchSummaryDto[];

  const seasons = useMemo(() => {
    const set = new Set<number>();
    matches.forEach((m) => set.add(m.season));
    return [...set].sort((a, b) => b - a);
  }, [matches]);
  const effectiveSeason = season ?? seasons[0] ?? null;

  const filtered = useMemo(
    () => matches.filter((m) => m.season === effectiveSeason),
    [matches, effectiveSeason],
  );
  const selected = filtered.find((m) => m.id === matchId) ?? null;

  // Who the card is about: a player card of a kind that follows its player
  // (sponsors, photo). `undefined` until the admin picks or unlinks, so a
  // debut card links the match's one debutant by itself.
  const picksPlayer = PLAYER_SPONSOR_KINDS.has(kind);
  const needsPlayer = MATCH_PLAYER_REQUIRED.has(kind);
  const [pickedPlayer, setPickedPlayer] = useState<SelectedPlayer | null | undefined>(undefined);
  const debutsQ = useListRecentDebutants({
    query: { enabled: kind === "debut", queryKey: getListRecentDebutantsQueryKey() },
  });
  const debutants = useMemo(
    () => (kind === "debut" ? matchDebutants(debutsQ.data ?? [], selected) : []),
    [kind, debutsQ.data, selected],
  );
  const onlyDebutant = debutants.length === 1 ? debutants[0]! : null;
  const player: SelectedPlayer | null =
    pickedPlayer !== undefined
      ? pickedPlayer
      : onlyDebutant
        ? splitPlayerName(onlyDebutant.playerId, onlyDebutant.name)
        : null;
  const pickMatch = (id: number | null) => {
    setMatchId(id);
    setPickedPlayer(undefined);
  };

  // The Match Result card comes from the server's content builder (ADR-010
  // P7): the card the results sweep would queue for this match.
  const detailQ = useGetSocialMatchSummaryPrefill(matchId ?? 0, {
    query: {
      enabled: kind === "matchSummary" && matchId != null,
      queryKey: getGetSocialMatchSummaryPrefillQueryKey(matchId ?? 0),
    },
  });

  const matchLabel = (m: MatchSummaryDto) => {
    const round = m.stage ?? roundText(m.round) ?? "Match";
    return `${round} — vs ${m.opponent ?? "Unknown"}${m.result ? ` (${m.result})` : ""}`;
  };

  const apply = () => {
    if (kind === "matchSummary") {
      if (!detailQ.data) return;
      onApply(builderCard("matchSummary", detailQ.data.input));
      return;
    }
    if (!selected) return;
    const patch = matchContextPatch(kind, grade, selected);
    if (picksPlayer && player) {
      patch.playerName = `${player.givenName} ${player.surname}`.trim();
      // The debutant's cap number, when the cap register names them for this match.
      const debut = debutants.find((d) => d.playerId === player.id);
      if (debut) patch.capNumber = debut.capNumber;
    }
    // One click: the card's fields, then its player (Create builds on the fill).
    onApply(patch);
    if (picksPlayer && player) onPlayer?.(player);
  };

  const needsDetail = kind === "matchSummary";
  const disabled =
    matchId == null ||
    (needsDetail && (detailQ.isLoading || !detailQ.data)) ||
    (needsPlayer && player == null);

  return (
    <PrefillCard
      title="Prefill from a match"
      hint={
        needsDetail
          ? "Loads the full scorecard: the same card your results queue gets for this match."
          : picksPlayer
            ? "Fills the match context (grade, opponent, round) and the player the card is about."
            : "Fills the match context (grade, opponent, round); enter the player and figures below."
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <SelectField
          label="Grade"
          value={grade}
          onChange={(v) => {
            setGrade(v);
            setSeason(null);
            pickMatch(null);
          }}
        >
          {grades.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Season"
          value={effectiveSeason == null ? "" : String(effectiveSeason)}
          disabled={seasons.length === 0}
          onChange={(v) => {
            setSeason(v ? Number(v) : null);
            pickMatch(null);
          }}
        >
          {seasons.length === 0 && <option value="">No matches</option>}
          {seasons.map((s) => (
            <option key={s} value={s}>
              {seasonLabel(s)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Match"
          value={matchId == null ? "" : String(matchId)}
          disabled={filtered.length === 0}
          onChange={(v) => pickMatch(v ? Number(v) : null)}
        >
          <option value="">{filtered.length === 0 ? "No matches" : "Select a match…"}</option>
          {filtered.map((m) => (
            <option key={m.id} value={m.id}>
              {matchLabel(m)}
            </option>
          ))}
        </SelectField>
      </div>
      {picksPlayer && (
        <div className="space-y-1">
          <Label>{kind === "debut" ? "Debutant" : "Who is the card about?"}</Label>
          <PlayerTypeahead
            value={player}
            onChange={setPickedPlayer}
            placeholder={kind === "debut" ? "Search for the debutant…" : "Search players…"}
          />
          {kind === "debut" && pickedPlayer === undefined && debutants.length > 1 && (
            <p className="text-xs text-muted-foreground">
              {`Debuts in this match: ${debutants.map((d) => d.name).join(", ")}. Search for the one this card is about.`}
            </p>
          )}
        </div>
      )}
      <ApplyButton onClick={apply} disabled={disabled} loading={needsDetail && detailQ.isLoading} />
    </PrefillCard>
  );
}

/* ------------------------------------------------------------- From fixture */

function FixturePrefillPanel({ kind, onApply }: { kind: CardKind; onApply: Apply }) {
  const { grades } = useClubGrades();
  const [grade, setGrade] = useState<string>("");
  const [fixtureId, setFixtureId] = useState<number | null>(null);

  const params = useMemo(() => (grade ? { grade } : {}), [grade]);
  const fixturesQ = useListFixtures(params);
  const fixtures = (fixturesQ.data ?? []) as Fixture[];
  const selected = fixtures.find((f) => f.id === fixtureId) ?? null;

  // The team list card comes from the server's content builder (ADR-010 P7):
  // the card the team list sweep would queue for this fixture.
  const teamListQ = useGetSocialTeamListPrefill(fixtureId ?? 0, {
    query: {
      enabled: kind === "teamList" && fixtureId != null,
      queryKey: getGetSocialTeamListPrefillQueryKey(fixtureId ?? 0),
    },
  });

  const apply = () => {
    if (!selected) return;
    if (kind === "matchDay") return onApply(fixtureToMatchDayState(selected));
    if (kind === "countdown") return onApply(fixtureToCountdownState(selected));
    if (kind === "teamList") {
      if (!teamListQ.data) return;
      // No saved list: the heading only, so the players already in the form stay.
      const { players } = teamListQ.data.input;
      const listed = Array.isArray(players) && players.length > 0;
      return onApply(builderCard("teamList", teamListQ.data.input, listed ? [] : ["players"]));
    }
  };

  const label = (f: Fixture) =>
    `${f.roundLabel ? `${f.roundLabel} — ` : ""}${f.grade} vs ${f.opponentName}`;

  return (
    <PrefillCard
      title="Prefill from a fixture"
      hint={
        kind === "teamList"
          ? "Pulls the fixture heading and the saved team list, as your team list queue would (fill-in players excluded)."
          : kind === "matchDay"
            ? "Fills the fixture's grade, round and details; the note starts blank for you to write."
            : "Fills the fixture details; the hype lines stay for you to write."
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SelectField
          label="Grade"
          value={grade}
          onChange={(v) => {
            setGrade(v);
            setFixtureId(null);
          }}
        >
          <option value="">All grades</option>
          {grades.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Fixture"
          value={fixtureId == null ? "" : String(fixtureId)}
          disabled={fixtures.length === 0}
          onChange={(v) => setFixtureId(v ? Number(v) : null)}
        >
          <option value="">{fixtures.length === 0 ? "No fixtures" : "Select a fixture…"}</option>
          {fixtures.map((f) => (
            <option key={f.id} value={f.id}>
              {label(f)}
            </option>
          ))}
        </SelectField>
      </div>
      <ApplyButton
        onClick={apply}
        disabled={fixtureId == null || (kind === "teamList" && !teamListQ.data)}
        loading={kind === "teamList" && teamListQ.isLoading}
      />
    </PrefillCard>
  );
}

/* ---------------------------------------------------------- From a round */

/**
 * Game day (roundFixtures): pick an upcoming round and every grade the club
 * plays in it fills the card. Senior and junior grades are separate rounds,
 * so one card never blends them.
 */
function RoundPrefillPanel({ onApply }: { onApply: Apply }) {
  const params = useMemo(() => ({ upcomingOnly: true }), []);
  const fixturesQ = useListFixtures(params);
  const rounds = useMemo(
    () => groupFixturesByRound((fixturesQ.data ?? []) as Fixture[]),
    [fixturesQ.data],
  );
  const [key, setKey] = useState<string>("");
  const selected = rounds.find((r) => r.key === key) ?? rounds[0] ?? null;
  const slides = selected ? Math.ceil(selected.fixtures.length / ROUND_FIXTURES_CAP) : 0;

  return (
    <PrefillCard
      title="Prefill from this round's fixtures"
      hint="Every grade playing that round, earliest start first."
    >
      <SelectField
        label="Round"
        value={selected?.key ?? ""}
        disabled={rounds.length === 0}
        onChange={setKey}
      >
        {rounds.length === 0 && (
          <option value="">{fixturesQ.isLoading ? "Loading…" : "No upcoming fixtures"}</option>
        )}
        {rounds.map((r) => (
          <option key={r.key} value={r.key}>
            {fixtureRoundLabel(r)}
          </option>
        ))}
      </SelectField>
      {slides > 1 && (
        <p className="text-xs text-muted-foreground">
          {selected!.fixtures.length} grades: this posts as a set of even cards (no card more than
          one grade fuller than another), with a cover.
        </p>
      )}
      <ApplyButton
        onClick={() => selected && onApply(fixtureRoundToState(selected))}
        disabled={!selected}
      />
    </PrefillCard>
  );
}

/**
 * Round team lists (teamListRound): pick an upcoming round and every grade's
 * published XI fills the card, one team per slide. Unpublished lists stay
 * off the card until the team is published.
 */
function RoundTeamListsPrefillPanel({ onApply }: { onApply: Apply }) {
  const params = useMemo(() => ({ upcomingOnly: true }), []);
  const fixturesQ = useListFixtures(params);
  const rounds = useMemo(
    // Men's and women's teams post as their own sets, each with its own cover.
    () => groupFixturesByRound((fixturesQ.data ?? []) as Fixture[], { byAudience: true }),
    [fixturesQ.data],
  );
  const [key, setKey] = useState<string>("");
  const selected = rounds.find((r) => r.key === key) ?? rounds[0] ?? null;
  const fixtures = selected?.fixtures ?? [];
  const listsQ = useQueries({
    queries: fixtures.map((f) => ({
      queryKey: getGetFixtureTeamListQueryKey(f.id),
      queryFn: () => getFixtureTeamList(f.id),
    })),
  });
  const loading = listsQ.some((q) => q.isLoading);
  const lists = new Map(fixtures.map((f, i) => [f.id, listsQ[i]?.data ?? null]));
  const state = selected && !loading ? fixtureRoundTeamsToState(selected, lists) : null;
  const named = state?.teams.length ?? 0;
  const missing = fixtures.length - named;

  return (
    <PrefillCard
      title="Prefill from this round's published team lists"
      hint="Each grade with a published team list gets its own slide, after a cover."
    >
      <SelectField
        label="Round"
        value={selected?.key ?? ""}
        disabled={rounds.length === 0}
        onChange={setKey}
      >
        {rounds.length === 0 && (
          <option value="">{fixturesQ.isLoading ? "Loading…" : "No upcoming fixtures"}</option>
        )}
        {rounds.map((r) => (
          <option key={r.key} value={r.key}>
            {fixtureRoundLabel(r)}
          </option>
        ))}
      </SelectField>
      {state && missing > 0 && (
        <p className="text-xs text-muted-foreground">
          {named === 0
            ? "No team lists for this round are published yet."
            : `${missing} grade${missing === 1 ? " has" : "s have"} no published team list yet and ${missing === 1 ? "is" : "are"} left off.`}
        </p>
      )}
      <ApplyButton
        onClick={() => state && named > 0 && onApply(state)}
        disabled={!state || named === 0}
        loading={loading}
      />
    </PrefillCard>
  );
}

/* --------------------------------------------------------------- From stats */

function LadderPrefillPanel({ onApply }: { onApply: Apply }) {
  const { grades } = useClubGrades();
  const [pickedGrade, setGrade] = useState<string>("");
  const grade = pickedGrade || grades[0] || "";
  const [seasonYear, setSeasonYear] = useState<number>(defaultSeasonYear());

  const params = useMemo(() => ({ grade, season: seasonYear }), [grade, seasonYear]);
  const q = useGetSocialLadderPrefill(params, {
    query: { enabled: false, queryKey: getGetSocialLadderPrefillQueryKey(params) },
  });
  // The grade's latest completed round, for "AFTER ROUND n" (none known: the line drops).
  const roundQ = useGetSocialLadderRound(params, {
    query: { enabled: false, queryKey: getGetSocialLadderRoundQueryKey(params) },
  });

  const apply = async () => {
    const [res, round] = await Promise.all([q.refetch(), roundQ.refetch()]);
    if (res.data) onApply(ladderRowsToState(grade, res.data, round.data?.round ?? null));
  };

  return (
    <PrefillCard
      title="Prefill from the ladder"
      hint="Loads the current standings for the grade, and the latest round played."
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SelectField label="Grade" value={grade} onChange={setGrade}>
          {grades.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </SelectField>
        <YearField value={seasonYear} onChange={setSeasonYear} />
      </div>
      <ApplyButton
        onClick={apply}
        disabled={q.isFetching || roundQ.isFetching}
        loading={q.isFetching || roundQ.isFetching}
      />
    </PrefillCard>
  );
}

function ClubTotalsPrefillPanel({ onApply }: { onApply: Apply }) {
  const [seasonYear, setSeasonYear] = useState<number>(defaultSeasonYear());
  const [category, setCategory] = useState<ClubLeaderboardCategory>("Runs");

  const params = useMemo(() => ({ season: seasonYear }), [seasonYear]);
  const q = useGetSocialClubSeasonTotals(params, {
    query: { enabled: false, queryKey: getGetSocialClubSeasonTotalsQueryKey(params) },
  });

  const apply = async () => {
    const res = await q.refetch();
    if (res.data) onApply(clubSeasonTotalsToState(seasonYear, category, res.data));
  };

  return (
    <PrefillCard title="Prefill club leaders" hint="Loads the top player per grade for the season.">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <YearField value={seasonYear} onChange={setSeasonYear} />
        <SelectField
          label="Category"
          value={category}
          onChange={(v) => setCategory(v as ClubLeaderboardCategory)}
        >
          <option value="Runs">Runs</option>
          <option value="Wickets">Wickets</option>
          <option value="Catches">Catches</option>
          <option value="Dismissals">Dismissals</option>
        </SelectField>
      </div>
      <ApplyButton onClick={apply} disabled={q.isFetching} loading={q.isFetching} />
    </PrefillCard>
  );
}

function WeekendWrapPrefillPanel({ onApply }: { onApply: Apply }) {
  const [seasonYear, setSeasonYear] = useState<number>(defaultSeasonYear());
  const [round, setRound] = useState<number>(1);

  const params = useMemo(() => ({ season: seasonYear, round }), [seasonYear, round]);
  const q = useGetSocialWeekendWrapPrefill(params, {
    query: { enabled: false, queryKey: getGetSocialWeekendWrapPrefillQueryKey(params) },
  });

  const apply = async () => {
    const res = await q.refetch();
    if (res.data) onApply(weekendWrapToState(res.data));
  };

  return (
    <PrefillCard title="Prefill the weekend wrap" hint="Loads each grade's result for the round.">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <YearField value={seasonYear} onChange={setSeasonYear} />
        <div className="space-y-1">
          <Label>Round</Label>
          <Input
            type="number"
            value={String(round)}
            onChange={(e) => setRound(Number(e.target.value) || 1)}
          />
        </div>
      </div>
      <ApplyButton onClick={apply} disabled={q.isFetching} loading={q.isFetching} />
    </PrefillCard>
  );
}

/**
 * A round's results (results summary) or its standout performers (team of the
 * week), from the club's matches in that round. Seniors only.
 */
function RoundResultsPrefillPanel({ kind, onApply }: { kind: CardKind; onApply: Apply }) {
  const [seasonYear, setSeasonYear] = useState<number>(defaultSeasonYear());
  const [round, setRound] = useState<number>(1);
  const clubName = useClubShortName();

  const params = useMemo(() => ({ season: seasonYear, round }), [seasonYear, round]);
  const q = useGetSocialRoundResultsPrefill(params, {
    query: { enabled: false, queryKey: getGetSocialRoundResultsPrefillQueryKey(params) },
  });

  const apply = async () => {
    const res = await q.refetch();
    if (!res.data) return;
    onApply(
      kind === "teamOfWeek"
        ? roundResultsToTeamOfWeekState(res.data)
        : roundResultsToResultsState(res.data, clubName.toUpperCase()),
    );
  };

  return (
    <PrefillCard
      title={kind === "teamOfWeek" ? "Pick the team of the week" : "Prefill the round's results"}
      hint={
        kind === "teamOfWeek"
          ? "Ranks the round's best performances across your grades; edit before posting."
          : "Loads each grade's scores and its best batters and bowlers."
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <YearField value={seasonYear} onChange={setSeasonYear} />
        <div className="space-y-1">
          <Label>Round</Label>
          <Input
            type="number"
            value={String(round)}
            onChange={(e) => setRound(Number(e.target.value) || 1)}
          />
        </div>
      </div>
      <ApplyButton onClick={apply} disabled={q.isFetching} loading={q.isFetching} />
    </PrefillCard>
  );
}

/* ------------------------------------------- From milestones / premierships */

/** Career-tier crossings from the club's milestone feed (central-backed where the club is). */
function MilestonePrefillPanel({
  onApply,
  onPlayer,
}: {
  onApply: Apply;
  onPlayer?: (player: { id: number; givenName: string; surname: string }) => void;
}) {
  const q = useGetMilestonesBoard();
  const items = useMemo(
    () => ((q.data?.items ?? []) as MilestoneItem[]).filter((i) => i.kind === "career"),
    [q.data],
  );
  const [id, setId] = useState<string>("");
  const selected = items.find((i) => i.id === id) ?? null;

  const label = (i: MilestoneItem) =>
    `${i.playerName} — ${i.label}${i.season != null ? ` (${seasonLabel(i.season)})` : ""}`;

  return (
    <PrefillCard
      title="Prefill from a career milestone"
      hint="Picks a career total a player has passed; the figures stay editable."
    >
      <SelectField label="Milestone" value={id} disabled={items.length === 0} onChange={setId}>
        <option value="">
          {q.isLoading
            ? "Loading milestones…"
            : items.length === 0
              ? "No career milestones yet"
              : "Select a milestone…"}
        </option>
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {label(i)}
          </option>
        ))}
      </SelectField>
      <ApplyButton
        onClick={() => {
          if (!selected) return;
          onApply(milestoneItemToState(selected));
          // The milestone's player becomes the card's player (their sponsors).
          onPlayer?.(splitPlayerName(selected.playerId, selected.playerName));
        }}
        disabled={!selected}
      />
    </PrefillCard>
  );
}

/**
 * A recent century or five-for the achievements engine found (Ash, 28 Oct
 * 2026), like the milestone prefill: one pick fills the card with the engine's
 * figures and match, and makes its player the card's player (their sponsors).
 */
function MomentPrefillPanel({
  kind,
  onApply,
  onPlayer,
}: {
  kind: CardKind;
  onApply: Apply;
  onPlayer?: (player: { id: number; givenName: string; surname: string }) => void;
}) {
  const q = useListSocialPrefillMoments();
  const takes = MOMENT_KINDS[kind] ?? [];
  const items = useMemo(
    () => ((q.data ?? []) as SocialPrefillMoment[]).filter((m) => takes.includes(m.kind)),
    [q.data, takes],
  );
  const [id, setId] = useState<string>("");
  const selected = items.find((m) => String(m.id) === id) ?? null;
  const [noun, plural] =
    kind === "century"
      ? ["century", "centuries"]
      : kind === "fiveFor"
        ? ["five-wicket haul", "five-wicket hauls"]
        : ["big moment", "centuries or five-fors"];

  return (
    <PrefillCard
      title={`Prefill from a recent ${noun}`}
      hint="Picks one the club's stats found in the last few months; the figures stay editable."
    >
      <SelectField label="Recent moment" value={id} disabled={items.length === 0} onChange={setId}>
        <option value="">
          {q.isLoading
            ? "Loading recent moments…"
            : items.length === 0
              ? `No recent ${plural} found`
              : "Select one…"}
        </option>
        {items.map((m) => (
          <option key={m.id} value={String(m.id)}>
            {momentLabel(m)}
          </option>
        ))}
      </SelectField>
      <ApplyButton
        onClick={() => {
          if (!selected) return;
          onApply(
            kind === "bigMoment"
              ? momentToBigMomentState(selected)
              : // The engine's own card, the photo choice kept.
                builderCard(kind, selected.input as Record<string, unknown>, ["photoUrl"]),
          );
          if (selected.playerId != null)
            onPlayer?.(splitPlayerName(selected.playerId, selected.playerName));
        }}
        disabled={!selected}
      />
    </PrefillCard>
  );
}

/** One of the club's premierships (seeded from the association's records for a central-data club). */
function PremiershipPrefillPanel({ onApply }: { onApply: Apply }) {
  const q = useListPremierships();
  const prems = (q.data ?? []) as Premiership[];
  const [id, setId] = useState<number | null>(null);
  const selected = prems.find((p) => p.id === id) ?? null;

  return (
    <PrefillCard
      title="Prefill from a premiership"
      hint="Fills the grade, season, competition and result; add a team photo below."
    >
      <SelectField
        label="Premiership"
        value={id == null ? "" : String(id)}
        disabled={prems.length === 0}
        onChange={(v) => setId(v ? Number(v) : null)}
      >
        <option value="">
          {q.isLoading
            ? "Loading premierships…"
            : prems.length === 0
              ? "No premierships yet"
              : "Select a premiership…"}
        </option>
        {prems.map((p) => (
          <option key={p.id} value={p.id}>
            {`${seasonLabel(premiershipSeasonYear(p))} ${p.grade} — ${p.competition}`}
          </option>
        ))}
      </SelectField>
      <ApplyButton
        onClick={() => selected && onApply(premiershipToState(selected))}
        disabled={!selected}
      />
    </PrefillCard>
  );
}

/* ------------------------------------------------------------------ Shared */

function PrefillCard({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

function SelectField({
  label,
  value,
  onChange,
  disabled,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <select
        className={selectClass}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

function YearField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1">
      <Label>Season start year</Label>
      <Input
        type="number"
        value={String(value)}
        onChange={(e) => onChange(Number(e.target.value) || value)}
      />
    </div>
  );
}

function ApplyButton({
  onClick,
  disabled,
  loading,
}: {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <div className="flex justify-end">
      <Button size="sm" onClick={onClick} disabled={disabled}>
        {loading ? (
          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4 mr-2" />
        )}
        Prefill
      </Button>
    </div>
  );
}
