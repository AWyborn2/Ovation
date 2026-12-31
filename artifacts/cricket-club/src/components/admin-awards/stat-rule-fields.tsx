import type { StatAwardRule } from "@workspace/api-client-react";
import { STAT_AWARD_METRIC_LABEL, STAT_AWARD_METRICS } from "@workspace/scorecard/stat-awards";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Common shares of a season, so "a third" is one click and not 33.34. */
const SHARE_OPTIONS: { label: string; value: number | null }[] = [
  { label: "No share rule", value: null },
  { label: "A quarter of the games", value: 25 },
  { label: "A third of the games", value: 33.34 },
  { label: "Half of the games", value: 50 },
  { label: "Two thirds of the games", value: 66.67 },
  { label: "Three quarters of the games", value: 75 },
];

const FALLBACK_LABEL: Record<StatAwardRule["fallback"], (batting: boolean) => string> = {
  aggregate: (b) => `Give it to the most ${b ? "runs" : "wickets"} among players with enough games`,
  nextBest: () => "Give it to the next best among players with enough games",
  none: () => "Leave it with no suggested winner",
};

const wholeOrNull = (v: string): number | null => {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

/**
 * The qualifying rule of a stat award: what decides it, how many games a
 * player needs, a minimum of runs or wickets, and what happens when nobody
 * qualifies. Plain words throughout: a club secretary fills this in.
 */
export function StatRuleFields({
  rule,
  onChange,
  problem,
}: {
  rule: StatAwardRule;
  onChange: (rule: StatAwardRule) => void;
  problem: string | null;
}) {
  const batting = rule.metric === "runs" || rule.metric === "battingAverage";
  const set = (patch: Partial<StatAwardRule>) => onChange({ ...rule, ...patch });
  const select = "block w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
  const knownShare = SHARE_OPTIONS.some((o) => o.value === rule.minGamesPercent);

  return (
    <fieldset className="space-y-3 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium">Who wins, and who qualifies</legend>
      <div className="space-y-2">
        <Label htmlFor="stat-metric">Decided on</Label>
        <select
          id="stat-metric"
          value={rule.metric}
          onChange={(e) => set({ metric: e.target.value as StatAwardRule["metric"] })}
          className={select}
        >
          {STAT_AWARD_METRICS.map((m) => (
            <option key={m} value={m}>
              {STAT_AWARD_METRIC_LABEL[m]}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="stat-share">Games played (share of the season)</Label>
          <select
            id="stat-share"
            value={knownShare ? String(rule.minGamesPercent ?? "") : "custom"}
            onChange={(e) =>
              set({ minGamesPercent: e.target.value === "" ? null : Number(e.target.value) })
            }
            className={select}
          >
            {SHARE_OPTIONS.map((o) => (
              <option key={o.label} value={o.value ?? ""}>
                {o.label}
              </option>
            ))}
            {!knownShare && <option value="custom">{rule.minGamesPercent}% of the games</option>}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="stat-min-games">Minimum number of games</Label>
          <Input
            id="stat-min-games"
            type="number"
            min={0}
            value={rule.minGames ?? ""}
            placeholder="No minimum"
            onChange={(e) => set({ minGames: wholeOrNull(e.target.value) })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="stat-min-total">
            {batting ? "Minimum runs for the season" : "Minimum wickets for the season"}
          </Label>
          <Input
            id="stat-min-total"
            type="number"
            min={0}
            value={(batting ? rule.minRuns : rule.minWickets) ?? ""}
            placeholder="No minimum"
            onChange={(e) =>
              set(
                batting
                  ? { minRuns: wholeOrNull(e.target.value) }
                  : { minWickets: wholeOrNull(e.target.value) },
              )
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="stat-fallback">If nobody qualifies</Label>
          <select
            id="stat-fallback"
            value={rule.fallback}
            onChange={(e) => set({ fallback: e.target.value as StatAwardRule["fallback"] })}
            className={select}
          >
            {(["aggregate", "nextBest", "none"] as const).map((f) => (
              <option key={f} value={f}>
                {FALLBACK_LABEL[f](batting)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={rule.includeFinals}
          onChange={(e) => set({ includeFinals: e.target.checked })}
        />
        Count finals matches
      </label>
      <p className="text-xs text-muted-foreground">
        When a share and a number of games are both set, a player needs the larger of the two. You
        always see the full ranked list and can record someone else.
      </p>
      {problem && <p className="text-sm text-destructive">{problem}</p>}
    </fieldset>
  );
}
