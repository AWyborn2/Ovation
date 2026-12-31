import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type AwardsNight,
  type AwardsNightSlide,
  type AwardsNightSlideType,
  type AwardsNightTransition,
} from "@workspace/api-client-react";
import { duplicateSlide, newSlideId } from "@workspace/scorecard/awards-night";
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState, ListSkeleton, QueryError } from "@/components/data-states";
import { StatusPill } from "@/components/admin-ui";
import { useConfirm } from "@/components/confirm-dialog";
import { handleAdminMutationError } from "@/lib/admin-auth";
import { currentSeasonStart, formatSeason } from "@/components/admin-awards/helpers";
import { SeasonExtras } from "@/components/awards-night/season-extras";
import { AwardSlideCard } from "@/components/awards-night/award-slide-card";
import { TRANSITIONS, transitionOf } from "@/components/awards-night/slide-transitions";
import { PresentPanel } from "@/components/awards-night/present-panel";
import {
  useDeckAwards,
  useDeckKind,
  useDeckMutations,
  useDeckQueries,
} from "@/components/awards-night/deck-source";
import type { SlideAward } from "@/components/awards-night/slide-input";
import {
  ADDABLE_SLIDE_TYPES,
  AWARD_SLIDE_TYPES,
  SLIDE_TYPE_LABEL,
  TEXT_SLIDE_TYPES,
  titleSublineFor,
} from "@/components/awards-night/labels";

/** The server's own words for a failed request, without the "HTTP 422 …" prefix. */
function errorText(e: unknown, fallback: string): string {
  const serverMessage = (e as { data?: { error?: unknown } } | null)?.data?.error;
  if (typeof serverMessage === "string" && serverMessage) return serverMessage;
  return handleAdminMutationError(e) ?? fallback;
}

/** Status labels for the deck list. */
const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  ready: "Ready",
  presented: "Presented",
  published: "Published",
};

/**
 * Awards night builder (plan 2026-12-23-001, Phase 2): start a slide show for
 * a season (built from the club's awards), then reorder, skip, duplicate, add
 * and annotate slides. Presenting and the finished designs come in later
 * phases.
 */
export default function AdminAwardsNight() {
  const [openId, setOpenId] = useState<number | null>(null);
  return openId == null ? (
    <DeckList onOpen={setOpenId} />
  ) : (
    <DeckEditor id={openId} onClose={() => setOpenId(null)} />
  );
}

function DeckList({ onOpen }: { onOpen: (id: number) => void }) {
  const qc = useQueryClient();
  const kind = useDeckKind();
  const queries = useDeckQueries(kind, null);
  const { data: decks, isLoading, isError, refetch } = queries.list;
  const { create } = useDeckMutations(kind);
  const [season, setSeason] = useState(currentSeasonStart());
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setError(null);
    create.mutate(
      { data: { season } },
      {
        onSuccess: (deck) => {
          void qc.invalidateQueries({ queryKey: queries.listKey });
          onOpen(deck.id);
        },
        onError: (e) => setError(errorText(e, "Couldn't start the slide show.")),
      },
    );
  };

  return (
    <div className="space-y-5">
      <p className="max-w-[75ch] text-[15px] text-muted-foreground">
        {kind === "junior" ? (
          <>
            Build the slide show for your junior presentation night. It starts from your junior
            awards, runners-up and winners for the season, in your club colours. Junior winners show
            with their full name on the night and a private player as “Private Player”; only photos
            a child’s family has allowed are used. Junior and senior slide shows are kept apart.
          </>
        ) : (
          <>
            Build the slide show for your end-of-season awards night. It starts from your awards,
            runners-up and winners for the season, in your club colours. Winners you add later
            appear on their slides automatically.
          </>
        )}
      </p>
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-border p-4">
        <div className="space-y-1">
          <Label htmlFor="night-season">Season</Label>
          <Input
            id="night-season"
            type="number"
            className="w-32"
            value={season}
            onChange={(e) => setSeason(parseInt(e.target.value, 10) || 0)}
          />
          <p className="text-xs text-muted-foreground">{formatSeason(season || 0)}</p>
        </div>
        <Button onClick={start} disabled={create.isPending || !season}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {create.isPending ? "Building…" : "New awards night"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : isError ? (
        <QueryError message="We couldn't load your awards nights." onRetry={() => refetch()} />
      ) : !decks || decks.length === 0 ? (
        <EmptyState title="No awards nights yet" message="Pick a season and start one above." />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {decks.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => onOpen(d.id)}
                className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-muted/40"
              >
                <span>
                  <span className="font-semibold">{d.title}</span>
                  <span className="ml-2 text-sm text-muted-foreground">
                    {d.slideCount} slides{d.eventDate ? ` · ${d.eventDate}` : ""}
                  </span>
                </span>
                <StatusPill tone={d.status === "draft" ? undefined : "success"}>
                  {STATUS_LABEL[d.status] ?? d.status}
                </StatusPill>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DeckEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const kind = useDeckKind();
  const queries = useDeckQueries(kind, id);
  const { data: deck, isLoading, isError, refetch } = queries.deck;
  const { awards, ordered: sortedAwards } = useDeckAwards(kind);
  const { update, rebuild, remove } = useDeckMutations(kind);

  // Slides are edited locally and saved together, so reordering is instant.
  const [slides, setSlides] = useState<AwardsNightSlide[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addType, setAddType] = useState<AwardsNightSlideType>("text");
  useEffect(() => {
    if (deck && slides == null) setSlides(deck.slides);
  }, [deck, slides]);

  const current = slides ?? deck?.slides ?? [];
  const dirty =
    deck != null && slides != null && JSON.stringify(slides) !== JSON.stringify(deck.slides);
  const selected = current.find((s) => s.id === selectedId) ?? current[0];

  /**
   * After a save or rebuild. The local slides are replaced only when the
   * request carried slides (or rebuilt them): saving the details or the status
   * must never throw away slide edits that haven't been saved yet.
   */
  const onSaved = (next: AwardsNight, replaceSlides: boolean) => {
    qc.setQueryData(queries.deckKey(id), next);
    void qc.invalidateQueries({ queryKey: queries.listKey });
    if (replaceSlides) setSlides(next.slides);
    setError(null);
  };
  const onFail = (e: unknown) => setError(errorText(e, "Couldn't save."));
  const save = (data: Parameters<typeof update.mutate>[0]["data"]) =>
    update.mutate(
      { id, data },
      { onSuccess: (next) => onSaved(next, data.slides !== undefined), onError: onFail },
    );

  const change = (slideId: string, patch: Partial<AwardsNightSlide>) =>
    setSlides(current.map((s) => (s.id === slideId ? { ...s, ...patch } : s)));
  const move = (index: number, dir: -1 | 1) => {
    const next = [...current];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    setSlides(next);
  };
  const add = () => {
    const at = selected ? current.findIndex((s) => s.id === selected.id) + 1 : current.length;
    const slide: AwardsNightSlide = {
      id: newSlideId(new Set(current.map((s) => s.id))),
      type: addType,
      awardId: AWARD_SLIDE_TYPES.has(addType) ? (sortedAwards[0]?.id ?? null) : null,
      heading: TEXT_SLIDE_TYPES.has(addType) ? SLIDE_TYPE_LABEL[addType] : null,
      body: null,
      notes: "",
      skip: false,
    };
    setSlides([...current.slice(0, at), slide, ...current.slice(at)]);
    setSelectedId(slide.id);
  };
  /** Season content (a vote count, achievements) goes in after the selected slide. */
  const insert = (added: AwardsNightSlide[]) => {
    if (added.length === 0) return;
    const at = selected ? current.findIndex((s) => s.id === selected.id) + 1 : current.length;
    setSlides([...current.slice(0, at), ...added, ...current.slice(at)].slice(0, 150));
    setSelectedId(added[0].id);
  };

  // Unsaved slide edits live only in this page: warn before a reload or
  // closing the tab loses them.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const leave = async () => {
    if (dirty) {
      const ok = await confirm({
        title: "Leave without saving?",
        description: "Your slide changes haven't been saved.",
        confirmText: "Leave",
        destructive: true,
      });
      if (!ok) return;
    }
    onClose();
  };

  if (isLoading) return <ListSkeleton rows={6} />;
  if (isError || !deck) {
    return <QueryError message="We couldn't load this awards night." onRetry={() => refetch()} />;
  }

  const awardTitle = (awardId: number | null | undefined) =>
    awards.find((a) => a.id === awardId)?.title ?? "Pick an award";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={() => void leave()}>
          ← All awards nights
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={rebuild.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: "Rebuild from awards?",
                description:
                  "This replaces every slide with a fresh running order from your awards. Notes, skips and added slides are lost.",
                confirmText: "Rebuild",
              });
              if (ok)
                rebuild.mutate(
                  { id },
                  { onSuccess: (next) => onSaved(next, true), onError: onFail },
                );
            }}
          >
            Rebuild from awards
          </Button>
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={remove.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: "Delete this awards night?",
                description: "The slide show is deleted. Your awards and winners are not changed.",
                confirmText: "Delete",
                destructive: true,
              });
              if (!ok) return;
              remove.mutate(
                { id },
                {
                  onSuccess: () => {
                    void qc.invalidateQueries({ queryKey: queries.listKey });
                    onClose();
                  },
                  onError: onFail,
                },
              );
            }}
          >
            Delete
          </Button>
        </div>
      </div>

      <DeckDetails deck={deck} pending={update.isPending} onSave={save} />

      <PresentPanel
        deck={deck}
        awards={awards}
        dirty={dirty}
        onChanged={(next) => onSaved(next, false)}
      />

      {deck.warnings.length > 0 && (
        <div
          className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
          role="status"
        >
          <p className="mb-1 font-semibold">Before the night</p>
          <p className="mb-1 text-xs text-muted-foreground">As last saved.</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {deck.warnings.map((w, i) => (
              <li key={`${w.kind}-${w.awardId}-${i}`}>{w.message}</li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,360px)_1fr]">
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <select
              aria-label="Slide type to add"
              value={addType}
              onChange={(e) => setAddType(e.target.value as AwardsNightSlideType)}
              className="rounded-md border border-input bg-background px-2 py-1.5 text-sm"
            >
              {ADDABLE_SLIDE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {SLIDE_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
            <Button size="sm" variant="secondary" onClick={add} disabled={current.length >= 150}>
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              Add slide
            </Button>
          </div>
          {kind === "senior" && deck && (
            <SeasonExtras deckId={id} season={deck.season} slides={current} onInsert={insert} />
          )}
          <ol className="max-h-[60vh] divide-y divide-border overflow-y-auto rounded-md border border-border">
            {current.map((s, i) => (
              <li
                key={s.id}
                className={`flex items-center gap-2 p-2 text-sm ${selected?.id === s.id ? "bg-primary/10" : ""} ${s.skip ? "opacity-50" : ""}`}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => setSelectedId(s.id)}
                  aria-current={selected?.id === s.id}
                >
                  <span className="tabular-nums text-muted-foreground">{i + 1}.</span>{" "}
                  <span className="font-medium">{SLIDE_TYPE_LABEL[s.type]}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {AWARD_SLIDE_TYPES.has(s.type) ? awardTitle(s.awardId) : (s.heading ?? "")}
                    {s.skip ? " · skipped" : ""}
                  </span>
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Move slide ${i + 1} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Move slide ${i + 1} down`}
                  disabled={i === current.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ol>
          <div className="flex items-center gap-3">
            <Button disabled={!dirty || update.isPending} onClick={() => save({ slides: current })}>
              {update.isPending ? "Saving…" : "Save slides"}
            </Button>
            {dirty && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
          </div>
        </div>

        {selected && (
          <SlideEditor
            key={selected.id}
            slide={selected}
            index={current.findIndex((s) => s.id === selected.id)}
            awards={sortedAwards}
            season={deck.season}
            titleSubline={titleSublineFor(deck.venue, deck.eventDate)}
            onChange={(patch) => change(selected.id, patch)}
            onTransitionForAll={(transition) =>
              setSlides(current.map((s) => ({ ...s, transition })))
            }
            onDuplicate={() => {
              const copy = duplicateSlide(selected, current);
              const at = current.findIndex((s) => s.id === selected.id) + 1;
              setSlides([...current.slice(0, at), copy, ...current.slice(at)]);
              setSelectedId(copy.id);
            }}
            onRemove={() => {
              const at = current.findIndex((s) => s.id === selected.id);
              const rest = current.filter((s) => s.id !== selected.id);
              setSlides(rest);
              // Stay in place: the slide that moved up, or the new last one.
              setSelectedId(rest[Math.min(at, rest.length - 1)]?.id ?? null);
            }}
          />
        )}
      </div>
    </div>
  );
}

function DeckDetails({
  deck,
  pending,
  onSave,
}: {
  deck: AwardsNight;
  pending: boolean;
  onSave: (data: {
    title?: string;
    eventDate?: string | null;
    venue?: string | null;
    status?: "draft" | "ready";
  }) => void;
}) {
  const [title, setTitle] = useState(deck.title);
  const [eventDate, setEventDate] = useState(deck.eventDate ?? "");
  const [venue, setVenue] = useState(deck.venue ?? "");
  const changed =
    title.trim() !== deck.title ||
    (eventDate || null) !== deck.eventDate ||
    (venue.trim() || null) !== deck.venue;
  return (
    <div className="grid gap-3 rounded-md border border-border p-4 md:grid-cols-[1fr_180px_1fr_auto] md:items-end">
      <div className="space-y-1">
        <Label htmlFor="night-title">Title</Label>
        <Input
          id="night-title"
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="night-date">Date</Label>
        <Input
          id="night-date"
          type="date"
          value={eventDate}
          onChange={(e) => setEventDate(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="night-venue">Venue</Label>
        <Input
          id="night-venue"
          value={venue}
          maxLength={120}
          onChange={(e) => setVenue(e.target.value)}
        />
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={!changed || !title.trim() || pending}
          onClick={() =>
            onSave({
              title: title.trim(),
              eventDate: eventDate || null,
              venue: venue.trim() || null,
            })
          }
        >
          Save details
        </Button>
        {(deck.status === "draft" || deck.status === "ready") && (
          <Button
            variant={deck.status === "ready" ? "outline" : "default"}
            disabled={pending}
            onClick={() => onSave({ status: deck.status === "ready" ? "draft" : "ready" })}
          >
            {deck.status === "ready" ? "Back to draft" : "Mark ready"}
          </Button>
        )}
      </div>
    </div>
  );
}

function SlideEditor({
  slide,
  index,
  awards,
  season,
  titleSubline,
  onChange,
  onTransitionForAll,
  onDuplicate,
  onRemove,
}: {
  slide: AwardsNightSlide;
  index: number;
  awards: readonly SlideAward[];
  season: number;
  titleSubline: string;
  onChange: (patch: Partial<AwardsNightSlide>) => void;
  onTransitionForAll: (transition: AwardsNightTransition) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const [revealed, setRevealed] = useState(true);
  return (
    <div className="space-y-4">
      <figure className="relative" aria-label="Slide preview">
        <AwardSlideCard
          slide={slide}
          awards={awards}
          season={season}
          revealed={revealed}
          titleSubline={titleSubline}
          className="overflow-hidden rounded-lg shadow"
        />
        {slide.skip && (
          <div className="absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 text-xs text-white">
            Skipped
          </div>
        )}
        <figcaption className="mt-2 text-xs text-muted-foreground">
          How this slide looks on the night, in your club's colours (16:9).
        </figcaption>
      </figure>
      <div className="space-y-3 rounded-md border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold">
            Slide {index + 1}: {SLIDE_TYPE_LABEL[slide.type]}
          </h4>
          <div className="flex gap-2">
            {slide.type === "reveal" && (
              <Button size="sm" variant="outline" onClick={() => setRevealed((r) => !r)}>
                {revealed ? "Show before reveal" : "Show winner"}
              </Button>
            )}
            {slide.type === "voteRound" && (
              <Button size="sm" variant="outline" onClick={() => setRevealed((r) => !r)}>
                {revealed ? "Show before the ladder moves" : "Move the ladder"}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onDuplicate}>
              <Copy className="mr-1 h-4 w-4" aria-hidden />
              Duplicate
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive" onClick={onRemove}>
              <Trash2 className="mr-1 h-4 w-4" aria-hidden />
              Remove
            </Button>
          </div>
        </div>

        {AWARD_SLIDE_TYPES.has(slide.type) && (
          <div className="space-y-1">
            <Label htmlFor="slide-award">Award</Label>
            <select
              id="slide-award"
              value={slide.awardId ?? ""}
              onChange={(e) =>
                onChange({ awardId: e.target.value ? Number(e.target.value) : null })
              }
              className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">Pick an award</option>
              {awards.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {TEXT_SLIDE_TYPES.has(slide.type) && (
          <>
            <div className="space-y-1">
              <Label htmlFor="slide-heading">Heading</Label>
              <Input
                id="slide-heading"
                value={slide.heading ?? ""}
                maxLength={120}
                onChange={(e) => onChange({ heading: e.target.value || null })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="slide-body">Text (optional)</Label>
              <textarea
                id="slide-body"
                value={slide.body ?? ""}
                maxLength={1000}
                rows={3}
                onChange={(e) => onChange({ body: e.target.value || null })}
                className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-sans"
              />
            </div>
          </>
        )}

        <div className="space-y-1">
          <Label htmlFor="slide-notes">Presenter notes</Label>
          <textarea
            id="slide-notes"
            value={slide.notes}
            maxLength={2000}
            rows={3}
            placeholder="What to say. Only the presenter sees this."
            onChange={(e) => onChange({ notes: e.target.value })}
            className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-sans"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="slide-transition" className="text-sm font-medium">
            Animation
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              id="slide-transition"
              value={transitionOf(slide)}
              onChange={(e) => onChange({ transition: e.target.value as AwardsNightTransition })}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {TRANSITIONS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onTransitionForAll(transitionOf(slide))}
              className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Use for every slide
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            How this slide arrives on the big screen. A winner's name always gets its own reveal,
            unless the slide is set to None.
          </p>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={slide.skip}
            onChange={(e) => onChange({ skip: e.target.checked })}
          />
          Skip this slide on the night
        </label>
      </div>
    </div>
  );
}
