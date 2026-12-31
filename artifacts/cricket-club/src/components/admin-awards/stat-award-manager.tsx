import { useState } from "react";
import {
  useFinaliseStatAward,
  useGetStatAwardLeaderboard,
  getGetStatAwardLeaderboardQueryKey,
} from "@workspace/api-client-react";
import type { Award, StatAwardCandidate } from "@workspace/api-client-react";
import { STAT_AWARD_METRIC_LABEL } from "@workspace/scorecard/stat-awards";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { handleAdminMutationError } from "@/lib/admin-auth";
import { LoadingState, QueryError } from "@/components/data-states";
import { useConfirm } from "@/components/confirm-dialog";
import { currentSeasonStart, formatSeason } from "./helpers";

/**
 * A stat award's season: the ranked list under the award's rule, who
 * qualifies and why not, and one button to record the winner (with their
 * season stat line, ready for the awards night slide). The admin can record
 * anyone on the list instead of the suggestion.
 */
export function StatAwardManager({
  award,
  onAwardChanged,
}: {
  award: Award;
  onAwardChanged: () => void;
}) {
  const [season, setSeason] = useState(currentSeasonStart());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const confirm = useConfirm();
  const ready = !!award.pointsGrade && !!award.statRule;
  const params = { season };
  const seasonOk = season >= 1800 && season <= 3000;
  const board = useGetStatAwardLeaderboard(award.id, params, {
    query: {
      // The rule and grade are part of the key: saving a changed rule shows a
      // fresh ranking, never the old one beside a "Record" button.
      queryKey: [
        ...getGetStatAwardLeaderboardQueryKey(award.id, params),
        award.pointsGrade,
        JSON.stringify(award.statRule),
      ],
      enabled: ready && seasonOk,
    },
  });
  const finalise = useFinaliseStatAward();

  const recorded = award.winners.filter((w) => w.season === season);
  // Always by key, so the player recorded is the one named on screen.
  const record = async (picks: StatAwardCandidate[]) => {
    if (picks.length === 0) return;
    const names = picks.map((c) => c.name).join(" and ");
    if (recorded.length > 0) {
      const ok = await confirm({
        title: `Replace the ${formatSeason(season)} winner?`,
        description: `${recorded.map((w) => w.name).join(" and ")} is recorded for ${formatSeason(season)}. This records ${names} instead. A citation or photo already written for the same player is kept.`,
        confirmText: "Replace",
      });
      if (!ok) return;
    }
    setError(null);
    setSaved(null);
    finalise.mutate(
      {
        id: award.id,
        data: { season, candidateKeys: picks.map((c) => c.key) },
      },
      {
        onSuccess: () => {
          setSaved(`${names} recorded for ${formatSeason(season)}.`);
          onAwardChanged();
          void board.refetch();
        },
        onError: (e) => {
          const msg = handleAdminMutationError(e);
          if (msg) setError(msg);
        },
      },
    );
  };

  const data = board.data;
  const suggested = (data?.candidates ?? []).filter((c) => c.suggested);
  const batting = award.statRule?.metric === "runs" || award.statRule?.metric === "battingAverage";

  return (
    <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary-text">
          {award.statRule ? STAT_AWARD_METRIC_LABEL[award.statRule.metric] : "Stats"}
          {award.pointsGrade ? ` · ${award.pointsGrade}` : ""}
        </h4>
        <div className="space-y-1">
          <Label htmlFor="stat-season" className="text-xs">
            Season (start year)
          </Label>
          <Input
            id="stat-season"
            type="number"
            className="w-32"
            value={season}
            onChange={(e) => {
              setSaved(null);
              setSeason(parseInt(e.target.value, 10) || 0);
            }}
          />
        </div>
      </div>

      {!ready && (
        <p className="text-sm text-destructive">
          Set this award's grade and rule above, then save, to see the season's ranking.
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {saved && (
        <p className="text-sm text-emerald-600" role="status">
          {saved} It is ready for the awards night.
        </p>
      )}

      {!ready ? null : !seasonOk ? (
        <p className="text-sm text-muted-foreground">Enter the season's start year.</p>
      ) : board.isLoading ? (
        <LoadingState label="Working out the season…" className="py-4" />
      ) : board.isError || !data ? (
        <QueryError
          message="We couldn't work out this season. Please try again."
          onRetry={() => board.refetch()}
        />
      ) : (
        <>
          <p className="text-sm">
            {formatSeason(season)}: {data.teamGames} {data.teamGames === 1 ? "game" : "games"}{" "}
            played
            {data.gamesNeeded > 0 ? `, so a player needs ${data.gamesNeeded}.` : "."}{" "}
            {data.explanation}
          </p>
          {data.candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No {batting ? "batting" : "bowling"} figures for this grade and season.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border bg-background">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Player</th>
                    <th className="px-3 py-2">Season</th>
                    <th className="px-3 py-2">Qualifies</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {data.candidates.map((c) => (
                    <tr
                      key={c.key}
                      className={`border-t border-border ${c.suggested ? "bg-primary/10" : ""}`}
                    >
                      <td className="px-3 py-2 tabular-nums">{c.place}</td>
                      <td className="px-3 py-2 font-medium">
                        {c.name}
                        {c.suggested && (
                          <span className="ml-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground">
                            Suggested
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">{c.statLine}</td>
                      <td className="px-3 py-2">
                        {c.qualified ? (
                          "Yes"
                        ) : (
                          <span className="text-muted-foreground">{c.reasons.join("; ")}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {!c.suggested && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={finalise.isPending}
                            aria-label={`Record ${c.name} instead`}
                            onClick={() => record([c])}
                          >
                            Record instead
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              disabled={finalise.isPending || suggested.length === 0}
              onClick={() => record(suggested)}
            >
              {finalise.isPending
                ? "Recording…"
                : suggested.length > 0
                  ? `Record ${suggested.map((c) => c.name).join(" and ")} as the winner`
                  : "No suggested winner"}
            </Button>
            <p className="text-xs text-muted-foreground">
              Recording saves the winner with their season stat line and the next two as runners-up,
              for the awards night slides.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
