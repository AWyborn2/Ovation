import { useBrand } from "@/lib/brand-context";
import { useListJuniorAwards } from "@workspace/api-client-react";
import { Award } from "lucide-react";
import { JUNIOR_ACCENT } from "@/lib/juniors";
import { ListSkeleton, QueryError, EmptyState } from "@/components/data-states";

function formatSeason(year: number): string {
  const next = (year + 1) % 100;
  return `${year}/${next.toString().padStart(2, "0")}`;
}

/**
 * The public junior awards honour board (awards night plan, Phase 7e). Kept
 * completely separate from the senior awards. The server sends only published
 * awards and winners, names in the club's junior name style ("Private Player"
 * for a private child), and no player ids, so nothing here links to a child.
 */
export default function JuniorsAwards() {
  const brand = useBrand();
  const { data: awards, isLoading, isError, refetch } = useListJuniorAwards();
  const shown = (awards ?? []).filter((a) => a.winners.length > 0);

  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary-text">
          Juniors
        </div>
        <h1 className="text-[clamp(38px,4.6vw,64px)] leading-none flex items-center gap-2">
          <Award className="h-7 w-7 text-primary-text" /> Junior Awards
        </h1>
        <p className="text-muted-foreground mt-1">
          {brand.name} junior award winners, season by season.
        </p>
      </div>

      {isError ? (
        <QueryError onRetry={() => refetch()} />
      ) : isLoading ? (
        <ListSkeleton />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No junior awards yet"
          message="No junior award winners have been published yet."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {shown.map((a) => (
            <section key={a.id} className="rounded-lg border bg-card overflow-hidden">
              <div
                className="px-4 py-3 font-serif text-lg font-bold uppercase leading-tight text-white md:px-6"
                style={{ background: "var(--juniors-accent)" }}
              >
                <h2>{a.title}</h2>
                {(a.ageGroup || a.category) && (
                  <p className="text-xs font-sans font-semibold normal-case opacity-90">
                    {[a.ageGroup, a.category].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <ul className="p-4 md:p-6 space-y-2">
                {a.winners.map((w) => (
                  <li
                    key={w.id}
                    className={`flex items-baseline justify-between gap-4 border-b ${JUNIOR_ACCENT.borderSoft} pb-2 last:border-0`}
                  >
                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground tabular-nums">
                      {formatSeason(w.season)}
                    </span>
                    <span className="font-semibold text-foreground text-right">{w.name}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
