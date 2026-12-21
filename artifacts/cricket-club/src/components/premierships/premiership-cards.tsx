import { useMemo } from "react";
import { Link, useLocation } from "wouter";
import type { Premiership } from "@workspace/api-client-react";
import { sortGradesBySeniority } from "@/components/grade-badge";
import { useSearchParamState } from "@/lib/use-search-param";
import { CardsSkeleton, FilterChips } from "@/components/broadcast";
import { QueryError } from "@/components/data-states";
import { cn } from "@/lib/utils";

/** Fill-in players (id >= 90000) have no profile page to link to. */
const FILL_IN_MIN_ID = 90000;

const RESULT_VERB = /\s(def\.?|defeated|d\.|beat)\s/i;

/** Split "Halls Head 4/191 def Rockingham 185" around its verb for styling. */
export function splitResult(result: string): [string, string, string] | null {
  const m = RESULT_VERB.exec(result);
  if (!m || m.index === undefined) return null;
  return [result.slice(0, m.index), m[1], result.slice(m.index + m[0].length)];
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/**
 * A premiership's decider date as a sortable YYYYMMDD number. `matchDate` is
 * an ISO date for seeded rows ("2026-12-20") and free text for hand-entered
 * ones ("12:00 PM, Saturday, 21 Mar 2026", "21/03/2026"); with no readable
 * date it is `year` followed by 0000, so it sorts before that year's dated wins.
 */
export function premiershipDateKey(p: Pick<Premiership, "year" | "matchDate">): number {
  const d = p.matchDate ?? "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (iso) return +iso[1] * 10000 + +iso[2] * 100 + +iso[3];
  const text = /(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?,?\s+(\d{4})/.exec(d);
  const month = text ? MONTHS[text[2].toLowerCase()] : undefined;
  if (text && month) return +text[3] * 10000 + month * 100 + +text[1];
  const slash = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(d);
  if (slash) return +slash[3] * 10000 + +slash[2] * 100 + +slash[1];
  return p.year * 10000;
}

/**
 * Premierships newest first: by year, then by the decider's date within the
 * year (a December T20 final comes before that year's March grand finals).
 * Ties keep the order they arrived in.
 */
export function newestPremiershipsFirst<T extends Pick<Premiership, "year" | "matchDate">>(
  list: readonly T[],
): T[] {
  return [...list].sort((a, b) => b.year - a.year || premiershipDateKey(b) - premiershipDateKey(a));
}

function fmtDate(d: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d ?? "");
  if (!m) return d ?? null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * A premiership honour card: year, grade pill, venue · date, the result line
 * (verb de-emphasised), the full named side (captain marked, players linked to
 * their profiles) and man of the match. Links to the match when one is recorded.
 */
export function PremiershipCard({ p }: { p: Premiership }) {
  const [, navigate] = useLocation();
  const captain = p.players.find((pl) => pl.isCaptain)?.name ?? null;
  // The named side in batting order (unordered names keep their listed order).
  const team = useMemo(
    () =>
      p.players
        .map((pl, i) => ({ pl, i }))
        .sort(
          (a, b) =>
            (a.pl.battingOrder ?? Number.MAX_SAFE_INTEGER) -
              (b.pl.battingOrder ?? Number.MAX_SAFE_INTEGER) || a.i - b.i,
        )
        .map(({ pl }) => pl),
    [p.players],
  );
  const parts = p.result ? splitResult(p.result) : null;
  const clickable = p.matchId != null;
  const meta = [p.venue, fmtDate(p.matchDate)].filter(Boolean).join(" · ");
  return (
    <article
      role={clickable ? "link" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? () => navigate(`/matches/${p.matchId}`) : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter") navigate(`/matches/${p.matchId}`);
            }
          : undefined
      }
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-4 transition-[transform,border-color,box-shadow] duration-200",
        clickable &&
          "cursor-pointer hover:-translate-y-[3px] hover:border-primary hover:shadow-[var(--shadow-pop)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
      )}
      data-testid="premiership-card"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-serif text-[40px] font-bold leading-none text-primary-text tabular-nums">
          {p.year}
        </span>
        <span className="inline-flex h-6 items-center rounded-full border px-2.5 text-[11.5px] font-bold">
          {p.grade}
        </span>
      </div>
      {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
      {p.result && (
        <div className="font-semibold leading-snug">
          {parts ? (
            <>
              {parts[0]} <span className="font-normal text-muted-foreground">{parts[1]}</span>{" "}
              {parts[2]}
            </>
          ) : (
            p.result
          )}
        </div>
      )}
      {team.length > 0 && (
        <div className="border-t pt-2">
          <div className="mb-1 text-center text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Team
          </div>
          <ol
            className="flex flex-col items-center gap-y-0.5 text-center text-xs"
            data-testid="premiership-team"
          >
            {team.map((pl) => (
              <li key={pl.id} className="leading-snug [overflow-wrap:anywhere]">
                {pl.playerId != null && pl.playerId < FILL_IN_MIN_ID ? (
                  <Link
                    href={`/players/${pl.playerId}`}
                    // Don't also trigger the card's own match navigation.
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="hover:text-primary-text hover:underline"
                  >
                    {pl.name}
                  </Link>
                ) : (
                  pl.name
                )}
                {pl.isCaptain && <span className="font-semibold text-primary-text"> (c)</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {(p.mom || (captain && team.length === 0)) && (
        <dl className="mt-auto flex justify-center gap-6 border-t pt-2 text-center text-xs">
          {captain && team.length === 0 && (
            <div>
              <dt className="text-muted-foreground">Captain</dt>
              <dd className="font-semibold">{captain}</dd>
            </div>
          )}
          {p.mom && (
            <div>
              <dt className="text-muted-foreground">Man of the match</dt>
              <dd className="font-semibold">{p.mom}</dd>
            </div>
          )}
        </dl>
      )}
    </article>
  );
}

/**
 * Premiership card grid with URL-synced grade chips (`?grade=`) and a count.
 */
export function PremiershipGrid({
  premierships,
  isLoading,
  isError,
  onRetry,
  paramName = "grade",
}: {
  premierships: Premiership[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  paramName?: string;
}) {
  const [grade, setGrade] = useSearchParamState(paramName, "all");
  const all = useMemo(() => newestPremiershipsFirst(premierships ?? []), [premierships]);
  const grades = useMemo(() => sortGradesBySeniority(new Set(all.map((p) => p.grade))), [all]);
  const shown = grade === "all" ? all : all.filter((p) => p.grade === grade);

  if (isError) return <QueryError onRetry={onRetry} />;
  if (isLoading) return <CardsSkeleton />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChips
          label="Grade"
          value={grade}
          onChange={setGrade}
          options={[{ value: "all", label: "All" }, ...grades.map((g) => ({ value: g, label: g }))]}
        />
        <span className="text-sm text-muted-foreground" data-testid="premiership-count">
          {shown.length} premiership{shown.length === 1 ? "" : "s"} shown
        </span>
      </div>
      {shown.length === 0 ? (
        <div className="rounded-lg border bg-card p-8 text-center text-muted-foreground">
          No premierships recorded{grade === "all" ? " yet" : ` for ${grade}`}.
        </div>
      ) : (
        <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr))]">
          {shown.map((p) => (
            <PremiershipCard key={p.id} p={p} />
          ))}
        </div>
      )}
    </div>
  );
}
