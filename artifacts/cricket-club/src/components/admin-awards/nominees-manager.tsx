import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListAwardNomineesQueryKey,
  useCreateAwardNominee,
  useDeleteAwardNominee,
  useListAwardNominees,
  type Award,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlayerTypeahead, type SelectedPlayer } from "@/components/player-typeahead";
import { currentSeasonStart, formatSeason } from "./helpers";

const ORDINAL: Record<number, string> = { 2: "2nd", 3: "3rd" };
const ordinal = (n: number) => ORDINAL[n] ?? `${n}th`;

/**
 * Runners-up and nominees (awards night, plan 2026-12-23-001 U1b). Kept apart
 * from winners: they never appear on the public honour roll. Voted and points
 * awards fill these in automatically when finalised; anyone can be added by
 * hand.
 */
export function NomineesManager({
  award,
  onError,
}: {
  award: Award;
  onError: (e: unknown) => void;
}) {
  const qc = useQueryClient();
  const queryKey = getListAwardNomineesQueryKey(award.id);
  const { data: nominees = [] } = useListAwardNominees(award.id, { query: { queryKey } });
  const create = useCreateAwardNominee();
  const remove = useDeleteAwardNominee();
  const refresh = () => qc.invalidateQueries({ queryKey });

  const [adding, setAdding] = useState(false);
  const [season, setSeason] = useState(award.winners[0]?.season ?? currentSeasonStart());
  const [placing, setPlacing] = useState(2);
  const [player, setPlayer] = useState<SelectedPlayer | null>(null);
  const [name, setName] = useState("");

  const bySeason = new Map<number, typeof nominees>();
  for (const n of nominees) {
    if (!bySeason.has(n.season)) bySeason.set(n.season, []);
    bySeason.get(n.season)!.push(n);
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim() || (player ? `${player.givenName} ${player.surname}`.trim() : "");
    if (!label) return;
    create.mutate(
      {
        id: award.id,
        data: { season, placing, playerId: player?.id ?? null, name: label },
      },
      {
        onSuccess: () => {
          setAdding(false);
          setPlayer(null);
          setName("");
          void refresh();
        },
        onError,
      },
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
          Runners-up
        </h4>
        <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>
          {adding ? "Cancel" : "Add runner-up"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Shown on the awards night nominees slide. Never shown on the public honour roll.
      </p>

      {adding && (
        <form onSubmit={submit} className="space-y-3 rounded-md border border-border p-3">
          <div className="grid gap-3 md:grid-cols-[140px_120px_1fr]">
            <div className="space-y-1">
              <Label htmlFor="nominee-season">Season</Label>
              <Input
                id="nominee-season"
                type="number"
                value={season}
                onChange={(e) => setSeason(parseInt(e.target.value, 10) || 0)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="nominee-placing">Place</Label>
              <select
                id="nominee-placing"
                value={placing}
                onChange={(e) => setPlacing(Number(e.target.value))}
                className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {[2, 3, 4, 5].map((p) => (
                  <option key={p} value={p}>
                    {ordinal(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label>Player (optional)</Label>
              <PlayerTypeahead value={player} onChange={setPlayer} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="nominee-name">Name</Label>
            <Input
              id="nominee-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Auto-filled from the player"
              maxLength={120}
            />
          </div>
          <Button type="submit" size="sm" disabled={create.isPending || (!name.trim() && !player)}>
            {create.isPending ? "Saving…" : "Save runner-up"}
          </Button>
        </form>
      )}

      {nominees.length === 0 ? (
        <p className="text-sm text-muted-foreground italic">No runners-up recorded yet.</p>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {[...bySeason.entries()].map(([s, rows]) => (
            <div key={s} className="p-3 text-sm">
              <span className="tabular-nums font-bold text-primary-text">{formatSeason(s)}</span>
              <ul className="mt-1 space-y-1">
                {rows.map((n) => (
                  <li key={n.id} className="flex items-center justify-between gap-2">
                    <span>
                      <span className="text-muted-foreground">{ordinal(n.placing)}</span> {n.name}
                      {n.scoreLabel && (
                        <span className="ml-2 text-xs text-muted-foreground">{n.scoreLabel}</span>
                      )}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${n.name}`}
                      disabled={remove.isPending}
                      onClick={() =>
                        remove.mutate({ id: n.id }, { onSuccess: () => void refresh(), onError })
                      }
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
