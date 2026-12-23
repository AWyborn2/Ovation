import { useState } from "react";
import { getListPlayerImagesQueryKey, useListPlayerImages } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PlayerTypeahead, type SelectedPlayer } from "@/components/player-typeahead";
import { formatSeason } from "./helpers";

const CITATION_MAX = 600;
import type { WinnerFormValues } from "./types";

export function WinnerForm({
  initial,
  pending,
  onSubmit,
  onCancel,
  submitLabel,
  knownName,
}: {
  initial: WinnerFormValues;
  pending: boolean;
  onSubmit: (v: WinnerFormValues) => void;
  onCancel: () => void;
  submitLabel: string;
  knownName?: string;
}) {
  const [season, setSeason] = useState(initial.season);
  const [name, setName] = useState(initial.name);
  const [published, setPublished] = useState(initial.published);
  const [nameEdited, setNameEdited] = useState(initial.name.length > 0);
  const [selectionError, setSelectionError] = useState("");
  const [citation, setCitation] = useState(initial.citation ?? "");
  const [photoUrl, setPhotoUrl] = useState<string | null>(initial.photoUrl ?? null);
  const [statLine, setStatLine] = useState(initial.statLineOverride ?? "");
  const [players, setPlayers] = useState<SelectedPlayer[]>(
    (initial.playerIds ?? (initial.playerId == null ? [] : [initial.playerId])).map((id) => ({
      id,
      givenName: "",
      surname:
        initial.recipients?.find((p) => p.playerId === id)?.name ??
        ((initial.playerIds?.length ?? 1) === 1 ? knownName : undefined) ??
        `Player #${id}`,
    })),
  );

  const changePlayers = (next: SelectedPlayer[]) => {
    // The slide photo belongs to the first linked player: a different first
    // player means a different person's photos, so go back to the default.
    if (next[0]?.id !== players[0]?.id) setPhotoUrl(null);
    setPlayers(next);
    if (!nameEdited) setName(next.map((p) => `${p.givenName} ${p.surname}`.trim()).join(" / "));
    setSelectionError("");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSubmit({
      season,
      playerIds: players.map((p) => p.id),
      playerId: players[0]?.id ?? null,
      name: name.trim(),
      displayOrder: initial.displayOrder,
      published,
      citation: citation.trim(),
      photoUrl,
      statLineOverride: statLine.trim() || null,
    });
  };

  // The slide photo comes from the first linked player's own photos.
  const photoPlayerId = players[0]?.id ?? 0;
  const { data: images } = useListPlayerImages(photoPlayerId, {
    query: { enabled: photoPlayerId > 0, queryKey: getListPlayerImagesQueryKey(photoPlayerId) },
  });

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-[160px_1fr]">
        <div className="space-y-2">
          <Label>Season (start year)</Label>
          <Input
            type="number"
            value={season}
            onChange={(e) => setSeason(parseInt(e.target.value, 10) || 0)}
            min={1900}
            max={2100}
            required
          />
          <p className="text-xs text-muted-foreground">Shown as {formatSeason(season || 0)}</p>
        </div>
        <div className="space-y-2">
          <Label>Linked players (optional)</Label>
          <p className="text-xs text-muted-foreground">
            Add each co-winner separately. The winner name can include people without a profile.
          </p>
          <ol className="space-y-2">
            {players.map((p, index) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-2 rounded border p-2 text-sm"
              >
                <span className="flex-1">{`${p.givenName} ${p.surname}`.trim()}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending || index === 0}
                  aria-label={`Move ${p.surname} earlier`}
                  onClick={() => {
                    const next = [...players];
                    [next[index - 1], next[index]] = [next[index], next[index - 1]];
                    changePlayers(next);
                  }}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  aria-label={`Remove link to ${p.surname}`}
                  onClick={() => changePlayers(players.filter((other) => other.id !== p.id))}
                >
                  Unlink
                </Button>
              </li>
            ))}
          </ol>
          <PlayerTypeahead
            value={null}
            onChange={(p) => {
              if (!p || pending) return;
              if (players.some((other) => other.id === p.id)) {
                setSelectionError("That player is already linked.");
                return;
              }
              changePlayers([...players, p]);
            }}
          />
          {selectionError && (
            <p role="alert" className="text-sm text-destructive">
              {selectionError}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>Winner name</Label>
        <Input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(true);
          }}
          placeholder="Type a name (auto-filled when a player is linked)"
          required
        />
      </div>

      <fieldset className="space-y-3 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Awards night</legend>
        <div className="space-y-2">
          <Label htmlFor="winner-citation">Citation (read out on the night)</Label>
          <textarea
            id="winner-citation"
            value={citation}
            onChange={(e) => setCitation(e.target.value.slice(0, CITATION_MAX))}
            rows={3}
            placeholder="A sentence or two about why they won."
            className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-sans"
          />
          <p className="text-xs text-muted-foreground">
            {citation.length}/{CITATION_MAX}. Aim for under 250 so it fits on one slide.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="winner-statline">Stat line (optional)</Label>
          <Input
            id="winner-statline"
            value={statLine}
            onChange={(e) => setStatLine(e.target.value)}
            placeholder="Leave blank to use their season stats"
            maxLength={120}
          />
        </div>
        <div className="space-y-2">
          <Label>Slide photo</Label>
          {photoPlayerId === 0 ? (
            <p className="text-xs text-muted-foreground">
              Link a player to choose one of their photos.
            </p>
          ) : (images ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">
              This player has no photos yet. Add some on their profile.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Slide photo">
              <button
                type="button"
                role="radio"
                aria-checked={photoUrl == null}
                onClick={() => setPhotoUrl(null)}
                className={`h-16 w-16 rounded border text-xs ${photoUrl == null ? "ring-2 ring-primary" : ""}`}
              >
                Default
              </button>
              {(images ?? []).map((img) => (
                <button
                  key={img.id}
                  type="button"
                  role="radio"
                  aria-checked={photoUrl === img.imageUrl}
                  aria-label={`Photo ${img.id}`}
                  onClick={() => setPhotoUrl(img.imageUrl)}
                  className={`h-16 w-16 overflow-hidden rounded border ${
                    photoUrl === img.imageUrl ? "ring-2 ring-primary" : ""
                  }`}
                >
                  <img src={img.imageUrl} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={published}
          onChange={(e) => setPublished(e.target.checked)}
        />
        Published (visible publicly)
      </label>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending || !name.trim()}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
