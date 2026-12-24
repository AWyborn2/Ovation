import {
  getGetSeniorSeasonTopPerformersQueryKey,
  useGetSeniorSeasonTopPerformers,
  type SeasonLeader,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { formatSeason } from "./helpers";

/** Fill-ins (ids >= 90000) and unlinked players (0) are never suggested. */
const FILL_IN_FLOOR = 90000;
const suggestable = (l: SeasonLeader | undefined) =>
  l && l.playerId > 0 && l.playerId < FILL_IN_FLOOR && l.value > 0 ? l : undefined;

/**
 * "Suggested from stats" for an award with a grade (awards night U1c): the
 * grade's top run scorer and wicket taker for the season, from the same
 * native-or-central read as the public stats pages. Nothing is saved until
 * the admin picks one and saves the winner form.
 */
export function StatSuggestions({
  grade,
  season,
  onPick,
}: {
  grade: string;
  season: number;
  onPick: (leader: SeasonLeader, label: string) => void;
}) {
  const params = { grade, season };
  const { data, isLoading } = useGetSeniorSeasonTopPerformers(params, {
    query: { queryKey: getGetSeniorSeasonTopPerformersQueryKey(params) },
  });
  if (isLoading) return null;
  const runs = suggestable(data?.topRunScorers[0]);
  const wickets = suggestable(data?.topWicketTakers[0]);
  if (!runs && !wickets) return null;

  const row = (leader: SeasonLeader, what: string) => {
    const name = `${leader.givenName} ${leader.surname}`.trim();
    return (
      <li key={`${what}-${leader.playerId}`} className="flex items-center justify-between gap-2">
        <span>
          {what}: <span className="font-semibold">{name}</span>{" "}
          <span className="text-muted-foreground">({leader.value})</span>
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => onPick(leader, name)}>
          Use
        </Button>
      </li>
    );
  };

  return (
    <div className="rounded-md border border-dashed border-border p-3 text-sm">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        Suggested from {grade} stats, {formatSeason(season)}
      </p>
      <ul className="space-y-1">
        {runs && row(runs, "Most runs")}
        {wickets && row(wickets, "Most wickets")}
      </ul>
    </div>
  );
}
