import { useState } from "react";
import {
  getListVoteCountMatchesQueryKey,
  useListVoteCountMatches,
  useSetVoteCountRoundMatches,
} from "@workspace/api-client-react";
import type { VoteCount, VoteRoundLink } from "@workspace/api-client-react";
import { handleAdminMutationError } from "@/lib/admin-auth";

/**
 * A saved count's rounds, each beside the club's match for it. The match is
 * worked out from the round's heading where it can be; an admin can pick
 * another, or say there was no match. A round with no votes shows why: a bye,
 * an abandoned match, a forfeit.
 */
const STATUS: Record<VoteRoundLink["status"], string> = {
  played: "Played",
  abandoned: "Abandoned (washout)",
  forfeit: "Forfeit",
  bye: "Bye, no match",
  unlinked: "No match linked",
};

const polled = (count: VoteCount, i: number) => count.rows.some((r) => (r.votes[i] ?? 0) > 0);

/** Why a round has no votes, in a few words. */
export function quietRoundReason(link: VoteRoundLink): string {
  if (link.status === "played") return "No votes entered, though the match was played";
  if (link.status === "unlinked") return "No votes. Link a match to see why";
  return STATUS[link.status];
}

export function VoteCountRounds({ count, onChanged }: { count: VoteCount; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = useListVoteCountMatches(count.id, {
    query: { queryKey: getListVoteCountMatchesQueryKey(count.id), enabled: open },
  });
  const set = useSetVoteCountRoundMatches();
  const links = count.roundLinks ?? [];
  const quiet = links.filter((_, i) => !polled(count, i));

  const pick = (at: number, value: string) => {
    setError(null);
    // What the admin already chose stays; the rest keep following their heading.
    const matchIds = links.map((l, i) => {
      if (i === at) return value === "auto" ? null : Number(value);
      if (!l.chosen) return null;
      return l.status === "bye" ? 0 : l.matchId;
    });
    set.mutate(
      { countId: count.id, data: { matchIds } },
      {
        onSuccess: onChanged,
        onError: (e) => {
          const msg = handleAdminMutationError(e);
          if (msg) setError(msg);
        },
      },
    );
  };

  return (
    <div>
      {quiet.length > 0 && (
        <p className="text-xs text-muted-foreground">
          No votes: {quiet.map((l) => `${l.label} (${quietRoundReason(l)})`).join(", ")}
        </p>
      )}
      <button
        type="button"
        className="text-xs font-medium text-primary-text underline-offset-2 hover:underline"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "Hide rounds and matches" : "Rounds and matches"}
      </button>
      {open && (
        <div className="mt-2 space-y-1">
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <ul className="divide-y divide-border rounded-md border border-border">
            {links.map((l, i) => {
              const value = !l.chosen
                ? "auto"
                : l.status === "bye"
                  ? "0"
                  : String(l.matchId ?? "auto");
              return (
                <li key={i} className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-xs">
                  <span className="w-28 font-medium">{l.label}</span>
                  <span
                    className={
                      polled(count, i) ? "flex-1 text-muted-foreground" : "flex-1 text-amber-600"
                    }
                  >
                    {polled(count, i)
                      ? (l.note ?? STATUS[l.status])
                      : `${quietRoundReason(l)}${l.note && l.status !== "bye" ? ` · ${l.note}` : ""}`}
                  </span>
                  <select
                    aria-label={`Match for ${l.label}`}
                    className="h-8 max-w-[16rem] rounded-md border border-input bg-background px-2 text-xs"
                    value={value}
                    disabled={set.isPending}
                    onChange={(e) => pick(i, e.target.value)}
                  >
                    <option value="auto">Work it out from the heading</option>
                    <option value="0">No match (a bye)</option>
                    {(matches.data ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
          {matches.data && matches.data.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No matches found for {count.grade} this season. Check the grade name matches the
              club's grade (for example "B Grade").
            </p>
          )}
        </div>
      )}
    </div>
  );
}
