import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListVoteCountsQueryKey,
  useDeleteVoteCount,
  useFinaliseVoteCount,
  useListVoteCounts,
  useParseVoteCountFile,
  useSaveVoteCount,
} from "@workspace/api-client-react";
import type { Award, VoteCount, VoteSheetPreview } from "@workspace/api-client-react";
import { voteCountTable } from "@workspace/scorecard/vote-count";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { handleAdminMutationError } from "@/lib/admin-auth";
import { LoadingState } from "@/components/data-states";
import { useConfirm } from "@/components/confirm-dialog";
import { currentSeasonStart, formatSeason } from "./helpers";
import { VoteCountRounds } from "./vote-count-rounds";

type Draft = VoteSheetPreview & { grade: string; include: boolean };

const leadersText = (rows: VoteCount["rows"], take = 3) =>
  voteCountTable(rows)
    .slice(0, take)
    .map((r) => `${r.name} ${r.total}`)
    .join(", ");

/**
 * An award decided by a vote count the club keeps in a spreadsheet. Upload the
 * file, check what was read (one count per sheet, named for its grade), save,
 * and record the winner. The awards night builder turns a saved count into
 * round by round slides.
 */
export function VoteCountManager({
  award,
  onAwardChanged,
}: {
  award: Award;
  onAwardChanged: () => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [season, setSeason] = useState(currentSeasonStart());
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const seasonOk = season >= 1800 && season <= 3000;
  const params = { season, awardId: award.id };
  const counts = useListVoteCounts(params, {
    query: { queryKey: getListVoteCountsQueryKey(params), enabled: seasonOk },
  });
  const parse = useParseVoteCountFile();
  const save = useSaveVoteCount();
  const remove = useDeleteVoteCount();
  const finalise = useFinaliseVoteCount();
  const refresh = () => qc.invalidateQueries({ queryKey: getListVoteCountsQueryKey(params) });
  const fail = (e: unknown) => {
    const msg = handleAdminMutationError(e);
    if (msg) setError(msg);
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setSaved(null);
    parse.mutate(
      { id: award.id, data: { file } },
      {
        onSuccess: (result) => {
          setSkipped(result.skipped);
          setDrafts(result.sheets.map((s) => ({ ...s, grade: s.name, include: true })));
        },
        onError: fail,
      },
    );
  };

  const chosen = (drafts ?? []).filter((d) => d.include);
  const grades = chosen.map((d) => d.grade.trim().toLowerCase());
  const problem =
    chosen.length === 0
      ? "Tick at least one sheet."
      : grades.some((g) => g === "")
        ? "Every sheet needs a grade name."
        : new Set(grades).size !== grades.length
          ? "Two sheets have the same grade name."
          : null;

  const saveAll = async () => {
    setError(null);
    const existing = new Set((counts.data ?? []).map((c) => c.grade.toLowerCase()));
    const replacing = chosen.filter((d) => existing.has(d.grade.trim().toLowerCase()));
    if (replacing.length > 0) {
      const ok = await confirm({
        title: "Replace the saved count?",
        description: `${replacing.map((d) => d.grade.trim()).join(", ")} already ${replacing.length === 1 ? "has" : "have"} a saved count for ${formatSeason(season)}. This replaces it.`,
        confirmText: "Replace",
      });
      if (!ok) return;
    }
    try {
      for (const d of chosen) {
        await save.mutateAsync({
          id: award.id,
          data: { season, grade: d.grade.trim(), rounds: d.rounds, rows: d.rows },
        });
      }
      setDrafts(null);
      setSaved(
        `${chosen.length} count${chosen.length === 1 ? "" : "s"} saved for ${formatSeason(season)}.`,
      );
    } catch (e) {
      fail(e);
    }
    void refresh();
  };

  const record = async (count: VoteCount) => {
    const table = voteCountTable(count.rows);
    const leaders = table.filter((r) => r.total === table[0]?.total);
    const names = leaders.map((l) => l.name).join(" and ");
    const before = award.winners.filter((w) => w.season === count.season);
    const ok = await confirm({
      title: `Record ${names} as the winner?`,
      description:
        before.length > 0
          ? `${before.map((w) => w.name).join(" and ")} is recorded for ${formatSeason(count.season)}. This records ${names} (${count.grade}) instead.`
          : `${names} led the ${count.grade} count with ${leaders[0]?.total ?? 0} votes.`,
      confirmText: "Record winner",
    });
    if (!ok) return;
    setError(null);
    finalise.mutate(
      { countId: count.id, data: { names: leaders.map((l) => l.name) } },
      {
        onSuccess: () => {
          setSaved(`${names} recorded for ${formatSeason(count.season)}.`);
          onAwardChanged();
        },
        onError: fail,
      },
    );
  };

  const drop = async (count: VoteCount) => {
    const ok = await confirm({
      title: `Delete the ${count.grade} count?`,
      description: "Slides already added to an awards night keep their copy.",
      confirmText: "Delete",
      destructive: true,
    });
    if (!ok) return;
    remove.mutate({ countId: count.id }, { onSuccess: () => void refresh(), onError: fail });
  };

  return (
    <div className="space-y-4 rounded-md border border-primary/30 bg-primary/5 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary-text">
          Vote count
        </h4>
        <div className="space-y-1">
          <Label htmlFor="count-season" className="text-xs">
            Season (start year)
          </Label>
          <Input
            id="count-season"
            type="number"
            className="w-32"
            value={season}
            onChange={(e) => {
              setSaved(null);
              setDrafts(null);
              setSeason(parseInt(e.target.value, 10) || 0);
            }}
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="count-file">Upload the count spreadsheet (.xlsx or .csv)</Label>
        <Input
          id="count-file"
          type="file"
          accept=".xlsx,.csv"
          disabled={parse.isPending || !seasonOk}
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <p className="text-xs text-muted-foreground">
          A PlayHQ award export or your own workbook: a PLAYERS column and one column per round.
          Each sheet becomes one count. Nothing is saved until you check it below.
        </p>
      </div>

      {parse.isPending && <LoadingState label="Reading the spreadsheet…" className="py-2" />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {saved && (
        <p className="text-sm text-emerald-600" role="status">
          {saved}
        </p>
      )}

      {drafts && (
        <div className="space-y-3 rounded-md border border-border bg-background p-3">
          <p className="text-sm font-medium">Check what was read</p>
          {drafts.map((d, i) => {
            const set = (patch: Partial<Draft>) =>
              setDrafts(drafts.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <div
                key={d.name}
                className="space-y-1 border-t border-border pt-3 first:border-0 first:pt-0"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="checkbox"
                    checked={d.include}
                    aria-label={`Include ${d.name}`}
                    onChange={(e) => set({ include: e.target.checked })}
                  />
                  <Input
                    aria-label={`Grade name for ${d.name}`}
                    className="w-56"
                    value={d.grade}
                    maxLength={80}
                    onChange={(e) => set({ grade: e.target.value })}
                  />
                  <span className="text-sm text-muted-foreground">
                    {d.rounds.length} rounds · {d.rows.length} players polled
                  </span>
                </div>
                <p className="text-sm">Leaders: {leadersText(d.rows)}</p>
                {d.warnings.length > 0 && (
                  <ul className="list-disc pl-5 text-xs text-amber-600">
                    {d.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          {skipped.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Left out (no PLAYERS column): {skipped.join(", ")}.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Totals are added up from the rounds, not taken from the sheet. Name the grade exactly as
            your club's grade (for example "A Grade") so the winner's photo and season figures are
            found.
          </p>
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={!!problem || save.isPending} onClick={saveAll}>
              {save.isPending
                ? "Saving…"
                : `Save ${chosen.length} count${chosen.length === 1 ? "" : "s"}`}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrafts(null)}>
              Cancel
            </Button>
            {problem && <span className="text-xs text-destructive">{problem}</span>}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium">Saved counts, {seasonOk ? formatSeason(season) : ""}</p>
        {counts.isLoading ? (
          <LoadingState label="Loading counts…" className="py-2" />
        ) : (counts.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No count saved for this season yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border bg-background">
            {(counts.data ?? []).map((c) => (
              <li key={c.id} className="space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">{c.grade}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {c.rounds.length} rounds · {leadersText(c.rows)}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={finalise.isPending}
                      aria-label={`Record the ${c.grade} winner`}
                      onClick={() => record(c)}
                    >
                      Record winner
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete the ${c.grade} count`}
                      onClick={() => drop(c)}
                    >
                      Delete
                    </Button>
                  </span>
                </div>
                <VoteCountRounds count={c} onChanged={refresh} />
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          To announce a count round by round, open Awards night, pick your deck and choose "Add vote
          count".
        </p>
      </div>
    </div>
  );
}
