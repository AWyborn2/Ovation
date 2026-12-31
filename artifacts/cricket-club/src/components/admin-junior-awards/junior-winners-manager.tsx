import { useCallback, useId, useState } from "react";
import {
  useCreateJuniorAwardWinner,
  useUpdateJuniorAwardWinner,
  useDeleteJuniorAwardWinner,
  useCreateJuniorAwardNominee,
  useDeleteJuniorAwardNominee,
  type JuniorAdminAward,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusPill } from "@/components/admin-ui";
import { useConfirm } from "@/components/confirm-dialog";
import {
  JuniorPlayerTypeahead,
  type SelectedJuniorPlayer,
} from "@/components/junior-player-typeahead";
import { currentSeasonStart, formatSeason } from "@/components/admin-awards/helpers";
import { JuniorWinnerForm } from "./junior-winner-form";

const ORDINAL: Record<number, string> = { 2: "2nd", 3: "3rd" };
const ordinal = (n: number) => ORDINAL[n] ?? `${n}th`;

/** A junior award's winners, newest season first, with add / edit / remove. */
export function JuniorWinnersManager({
  award,
  onError,
  onChanged,
  onDirtyChange,
}: {
  award: JuniorAdminAward;
  onError: (e: unknown) => void;
  onChanged: () => void;
  /** Told whenever an open winner form gains or loses unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const confirm = useConfirm();
  const create = useCreateJuniorAwardWinner();
  const update = useUpdateJuniorAwardWinner();
  const remove = useDeleteJuniorAwardWinner();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const onFormDirty = useCallback(
    (d: boolean) => {
      setDirty(d);
      onDirtyChange?.(d);
    },
    [onDirtyChange],
  );
  /** Close an open form, asking first when it has unsaved changes. */
  const discard = async (close: () => void) => {
    if (
      dirty &&
      !(await confirm({
        title: "Discard changes?",
        description: "This winner's changes haven't been saved.",
        confirmText: "Discard",
        destructive: true,
      }))
    )
      return;
    close();
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Winners</h4>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => (adding ? void discard(() => setAdding(false)) : setAdding(true))}
        >
          {adding ? "Cancel" : "Add winner"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        New winners stay hidden until they are published, so nothing is spoiled before the night.
      </p>

      {adding && (
        <JuniorWinnerForm
          pending={create.isPending}
          submitLabel="Save winner"
          onDirtyChange={onFormDirty}
          onCancel={() => void discard(() => setAdding(false))}
          onSubmit={(data) =>
            create.mutate(
              { id: award.id, data },
              {
                onSuccess: () => {
                  setAdding(false);
                  onChanged();
                },
                onError,
              },
            )
          }
        />
      )}

      {award.winners.length === 0 ? (
        <p className="text-sm italic text-muted-foreground">No winners recorded yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {award.winners.map((w) =>
            editingId === w.id ? (
              <li key={w.id} className="p-3">
                <JuniorWinnerForm
                  winner={w}
                  pending={update.isPending}
                  submitLabel="Save changes"
                  onDirtyChange={onFormDirty}
                  onCancel={() => void discard(() => setEditingId(null))}
                  onSubmit={(data) =>
                    update.mutate(
                      { id: w.id, data },
                      {
                        onSuccess: () => {
                          setEditingId(null);
                          onChanged();
                        },
                        onError,
                      },
                    )
                  }
                />
              </li>
            ) : (
              <li key={w.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                <div className="min-w-0 space-y-0.5 text-sm">
                  <div>
                    <span className="font-bold tabular-nums text-primary-text">
                      {formatSeason(w.season)}
                    </span>{" "}
                    <span className="font-semibold">
                      {w.people.length ? w.people.map((p) => p.name).join(" & ") : w.name}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    On the night: {w.roomName} · In public: {w.publicName}
                  </div>
                  {!w.photoAllowed && (
                    <div className="text-xs text-amber-700">
                      The chosen photo can’t be shown (a child on it is private or has their photo
                      withheld). The slide will have no photo.
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {w.published ? (
                    <StatusPill tone="success">Published</StatusPill>
                  ) : (
                    <StatusPill>Hidden</StatusPill>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setEditingId(w.id)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${w.people.length ? w.people.map((p) => p.name).join(" & ") : w.name} (${formatSeason(w.season)})`}
                    disabled={remove.isPending}
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: "Remove winner?",
                          description: `Remove ${w.roomName} (${formatSeason(w.season)})?`,
                          confirmText: "Remove",
                          destructive: true,
                        }))
                      )
                        return;
                      remove.mutate({ id: w.id }, { onSuccess: onChanged, onError });
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}

/** A junior award's runners-up (shown on the nominees slide, never on the honour board). */
export function JuniorNomineesManager({
  award,
  onError,
  onChanged,
}: {
  award: JuniorAdminAward;
  onError: (e: unknown) => void;
  onChanged: () => void;
}) {
  const uid = useId();
  const create = useCreateJuniorAwardNominee();
  const remove = useDeleteJuniorAwardNominee();
  const [adding, setAdding] = useState(false);
  const [season, setSeason] = useState(award.winners[0]?.season ?? currentSeasonStart());
  const [placing, setPlacing] = useState(2);
  const [player, setPlayer] = useState<SelectedJuniorPlayer | null>(null);
  const [name, setName] = useState("");

  const bySeason = new Map<number, JuniorAdminAward["nominees"]>();
  for (const n of award.nominees) {
    if (!bySeason.has(n.season)) bySeason.set(n.season, []);
    bySeason.get(n.season)!.push(n);
  }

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
        Shown on the awards night nominees slide. Never shown on the public honour board.
      </p>

      {adding && (
        <form
          className="space-y-3 rounded-md border border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!player && !name.trim()) return;
            create.mutate(
              {
                id: award.id,
                data: {
                  season,
                  placing,
                  participantId: player?.participantId ?? null,
                  name: player ? "" : name.trim(),
                },
              },
              {
                onSuccess: () => {
                  setAdding(false);
                  setPlayer(null);
                  setName("");
                  onChanged();
                },
                onError,
              },
            );
          }}
        >
          <div className="grid gap-3 md:grid-cols-[140px_120px_1fr]">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-season`}>Season</Label>
              <Input
                id={`${uid}-season`}
                type="number"
                value={season}
                onChange={(e) => setSeason(parseInt(e.target.value, 10) || 0)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-placing`}>Place</Label>
              <select
                id={`${uid}-placing`}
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
              <Label htmlFor={`${uid}-player`}>Junior player</Label>
              <JuniorPlayerTypeahead
                includePrivate
                inputId={`${uid}-player`}
                value={player}
                onChange={setPlayer}
              />
            </div>
          </div>
          {!player && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-name`}>Name</Label>
              <Input
                id={`${uid}-name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Only when the player isn't in the junior player list"
                maxLength={120}
              />
            </div>
          )}
          <Button type="submit" size="sm" disabled={create.isPending || (!player && !name.trim())}>
            {create.isPending ? "Saving…" : "Save runner-up"}
          </Button>
        </form>
      )}

      {award.nominees.length === 0 ? (
        <p className="text-sm italic text-muted-foreground">No runners-up recorded yet.</p>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {[...bySeason.entries()].map(([s, rows]) => (
            <div key={s} className="p-3 text-sm">
              <span className="font-bold tabular-nums text-primary-text">{formatSeason(s)}</span>
              <ul className="mt-1 space-y-1">
                {rows.map((n) => (
                  <li key={n.id} className="flex items-center justify-between gap-2">
                    <span>
                      <span className="text-muted-foreground">{ordinal(n.placing)}</span>{" "}
                      {n.roomName}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${n.roomName} (${ordinal(n.placing)}, ${formatSeason(n.season)})`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate({ id: n.id }, { onSuccess: onChanged, onError })}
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
