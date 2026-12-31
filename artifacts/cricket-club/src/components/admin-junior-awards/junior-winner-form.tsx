import { useEffect, useId, useState } from "react";
import {
  useListClubPhotos,
  useListJuniorPhotos,
  getListClubPhotosQueryKey,
  getListJuniorPhotosQueryKey,
  type JuniorAdminAwardWinner,
  type JuniorAwardWinnerInput,
} from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  JuniorPlayerTypeahead,
  type SelectedJuniorPlayer,
} from "@/components/junior-player-typeahead";
import { currentSeasonStart } from "@/components/admin-awards/helpers";

const CITATION_MAX = 600;
const CITATION_ADVISED = 250;
const MAX_PEOPLE = 6;

type Person = SelectedJuniorPlayer & { isPrivate?: boolean };

/**
 * Add or edit a junior award winner. A winner is a linked junior player (their
 * name is then always taken from the player record: full on the night, the
 * club's name style in public, "Private Player" for a private child) or a typed
 * name. Photos are limited to the winner's own junior photos and the club's
 * approved junior stock; the server re-checks consent every time.
 */
export function JuniorWinnerForm({
  winner,
  pending,
  submitLabel,
  onSubmit,
  onCancel,
  onDirtyChange,
}: {
  winner?: JuniorAdminAwardWinner;
  pending: boolean;
  submitLabel: string;
  onSubmit: (values: Omit<JuniorAwardWinnerInput, "displayOrder">) => void;
  onCancel: () => void;
  /** Told whenever the form gains or loses unsaved changes (unsaved-changes guard). */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const [season, setSeason] = useState(winner?.season ?? currentSeasonStart());
  const [people, setPeople] = useState<Person[]>(
    (winner?.people ?? []).map((p) => ({
      participantId: p.participantId,
      displayName: p.name || "Unknown player",
      isPrivate: p.isPrivate,
    })),
  );
  const [name, setName] = useState(winner?.name ?? "");
  const [citation, setCitation] = useState(winner?.citation ?? "");
  const [statLine, setStatLine] = useState(winner?.statLineOverride ?? "");
  const [photoId, setPhotoId] = useState<number | null>(winner?.photoId ?? null);
  const [stockPhotoId, setStockPhotoId] = useState<number | null>(winner?.stockPhotoId ?? null);
  const [published, setPublished] = useState(winner?.published ?? false);

  const first = people[0]?.participantId ?? "";
  const ownPhotos = useListJuniorPhotos(first, {
    query: { enabled: !!first, queryKey: getListJuniorPhotosQueryKey(first) },
  });
  const stockParams = { ungraded: true } as const;
  const clubPhotos = useListClubPhotos(stockParams, {
    query: { queryKey: getListClubPhotosQueryKey(stockParams) },
  });
  const stock = (clubPhotos.data ?? []).filter((p) => p.juniorStock && p.playerIds.length === 0);

  const anyPrivate = people.some((p) => p.isPrivate);
  // A private child never has a photo shown, so their own photos aren't offered.
  const ownPhotoChoices = anyPrivate
    ? []
    : (ownPhotos.data ?? []).map((p) => ({
        id: p.id,
        url: p.thumbUrl ?? p.url,
        disabled: p.canShow === false,
      }));
  const canSave = people.length > 0 || name.trim().length > 0;

  // Unsaved changes: compared with what the form opened with.
  const snapshot = JSON.stringify([
    season,
    people.map((p) => p.participantId),
    name,
    citation,
    statLine,
    photoId,
    stockPhotoId,
    published,
  ]);
  const [initial] = useState(snapshot);
  const dirty = snapshot !== initial;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  return (
    <form
      className="space-y-4 rounded-md border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSave) return;
        const ids = people.map((p) => p.participantId);
        const before = winner?.participantIds ?? null;
        // On an edit, send the players only when they changed: an unchanged link to
        // a player who has since left the club must not block editing the rest.
        const unchanged =
          before != null &&
          before.length === ids.length &&
          ids.every((x) => before.some((b) => b.toLowerCase() === x.toLowerCase()));
        onSubmit({
          season,
          ...(unchanged ? {} : { participantIds: ids }),
          // A typed name only counts for a winner with no linked player.
          name: people.length ? "" : name.trim(),
          citation,
          // A private player never has a photo shown: don't keep an earlier choice.
          photoId: people.length && !anyPrivate ? photoId : null,
          stockPhotoId,
          statLineOverride: statLine.trim() || null,
          published,
        });
      }}
    >
      <div className="grid gap-3 md:grid-cols-[140px_1fr]">
        <div className="space-y-1">
          <Label htmlFor={id("season")}>Season (start year)</Label>
          <Input
            id={id("season")}
            type="number"
            value={season}
            onChange={(e) => setSeason(parseInt(e.target.value, 10) || 0)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("player")}>Junior player</Label>
          {people.length > 0 && (
            <ul className="mb-2 flex flex-wrap gap-2">
              {people.map((p) => (
                <li
                  key={p.participantId}
                  className="flex items-center gap-2 rounded-md border bg-muted px-2 py-1 text-sm"
                >
                  <span className="font-semibold">{p.displayName}</span>
                  {p.isPrivate && <span className="text-xs text-muted-foreground">private</span>}
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline"
                    aria-label={`Remove ${p.displayName}`}
                    onClick={() => {
                      setPeople((list) => list.filter((x) => x.participantId !== p.participantId));
                      setPhotoId(null);
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          {people.length < MAX_PEOPLE && (
            <JuniorPlayerTypeahead
              includePrivate
              inputId={id("player")}
              value={null}
              placeholder={people.length ? "Add a joint winner…" : "Search junior players…"}
              onChange={(p) => {
                if (!p || people.some((x) => x.participantId === p.participantId)) return;
                setPeople((list) => [...list, p]);
              }}
            />
          )}
          {anyPrivate && (
            <p className="text-xs text-muted-foreground">
              A private player shows as “Private Player” on the slides and every public page.
            </p>
          )}
        </div>
      </div>

      {people.length === 0 && (
        <div className="space-y-1">
          <Label htmlFor={id("name")}>Winner’s name</Label>
          <Input
            id={id("name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Only when the winner isn't in the junior player list"
            maxLength={120}
          />
          <p className="text-xs text-muted-foreground">
            A typed name shows on the night only. Public pages show “Private Player”; link the
            player instead so their name can appear.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor={id("citation")}>Citation (read out on the night)</Label>
        <Textarea
          id={id("citation")}
          value={citation}
          onChange={(e) => setCitation(e.target.value.slice(0, CITATION_MAX))}
          rows={3}
        />
        <p
          className={`text-xs ${
            citation.length > CITATION_ADVISED ? "text-amber-700" : "text-muted-foreground"
          }`}
        >
          {citation.length}/{CITATION_MAX}
          {citation.length > CITATION_ADVISED && " (long for one slide; under 250 reads best)"}
        </p>
        {anyPrivate && (
          <p className="text-xs text-amber-700" role="note">
            This player is private: don’t use their name (even just a first name) in the citation or
            the line under the name. Full names are caught on the screen, but a first name on its
            own can’t be.
          </p>
        )}
      </div>

      <div className="space-y-1">
        <Label htmlFor={id("stat")}>Line under the name (optional)</Label>
        <Input
          id={id("stat")}
          value={statLine}
          onChange={(e) => setStatLine(e.target.value)}
          placeholder="e.g. 212 runs this season"
          maxLength={120}
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Slide photo</legend>
        <p className="text-xs text-muted-foreground">
          Only this player’s own photos or the club’s approved junior stock. A photo never shows for
          a private player or one whose photo is withheld.
        </p>
        {people.length > 0 && (
          <PhotoChoices
            label={
              people.length > 1
                ? `${people[0].displayName}'s photos (photos tagged with the first winner)`
                : "Player's photos"
            }
            name={id("photo")}
            value={photoId}
            onChange={setPhotoId}
            photos={ownPhotoChoices}
            emptyText={
              anyPrivate
                ? "A private player never has a photo on the slides."
                : "No photos of this player yet (add them in Junior photos)."
            }
          />
        )}
        <PhotoChoices
          label="Junior stock (used when the player's photo can't be shown)"
          name={id("stock")}
          value={stockPhotoId}
          onChange={setStockPhotoId}
          photos={stock.map((p) => ({ id: p.id, url: p.thumbUrl }))}
          emptyText="No approved junior stock photos."
        />
      </fieldset>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={published}
          onChange={(e) => setPublished(e.target.checked)}
        />
        Published (shows on the public honour board; leave off until after the night)
      </label>

      <div className="flex gap-3">
        <Button type="submit" size="sm" disabled={pending || !canSave}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function PhotoChoices({
  label,
  name,
  value,
  onChange,
  photos,
  emptyText,
}: {
  label: string;
  name: string;
  value: number | null;
  onChange: (id: number | null) => void;
  photos: { id: number; url: string; disabled?: boolean }[];
  emptyText: string;
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">{label}</p>
      {photos.length === 0 ? (
        <p className="text-xs italic text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
          <label className="flex h-16 w-16 cursor-pointer items-center justify-center rounded border text-xs focus-within:ring-2 focus-within:ring-ring">
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value == null}
              onChange={() => onChange(null)}
            />
            <span className={value == null ? "font-semibold" : "text-muted-foreground"}>None</span>
          </label>
          {photos.map((p) => (
            <label
              key={p.id}
              title={
                p.disabled ? "Can't be shown: a child on it is private or withheld" : undefined
              }
              className={`h-16 w-16 overflow-hidden rounded border-2 focus-within:ring-2 focus-within:ring-ring ${
                value === p.id ? "border-primary" : "border-transparent"
              } ${p.disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                aria-label={p.disabled ? `Photo ${p.id} (can't be shown)` : `Photo ${p.id}`}
                disabled={p.disabled}
                checked={value === p.id}
                onChange={() => onChange(p.id)}
              />
              <img src={p.url} alt="" className="h-full w-full object-cover" />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
