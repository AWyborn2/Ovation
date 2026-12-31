import { useState } from "react";
import {
  getListAwardsNightAchievementsQueryKey,
  getListVoteCountsQueryKey,
  useListAwardsNightAchievements,
  useListVoteCounts,
} from "@workspace/api-client-react";
import type { AwardsNightSlide } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  ACHIEVEMENT_TITLE,
  achievementSlide,
  voteCountSlides,
  type AchievementData,
} from "./slide-data";

/**
 * Season content an admin can drop into a deck (awards night part 2): a saved
 * vote count as round by round slides, and the season's centuries, five wicket
 * hauls and hat-tricks as achievement slides. Each slide takes a copy of what
 * it shows, so the deck plays the same on the night whatever changes later.
 */
export function SeasonExtras({
  deckId,
  season,
  slides,
  onInsert,
}: {
  deckId: number;
  season: number;
  slides: readonly AwardsNightSlide[];
  onInsert: (slides: AwardsNightSlide[]) => void;
}) {
  const [open, setOpen] = useState<"counts" | "achievements" | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const params = { season };
  const counts = useListVoteCounts(params, {
    query: { queryKey: getListVoteCountsQueryKey(params), enabled: open === "counts" },
  });
  const achievements = useListAwardsNightAchievements(deckId, {
    query: {
      queryKey: getListAwardsNightAchievementsQueryKey(deckId),
      enabled: open === "achievements",
    },
  });
  const taken = () => new Set(slides.map((s) => s.id));
  const room = 150 - slides.length;

  const addAchievements = () => {
    const ids = taken();
    const out: AwardsNightSlide[] = [];
    for (const a of achievements.data ?? []) {
      if (!picked.has(a.key)) continue;
      const { key: _key, ...data } = a;
      const slide = achievementSlide(data as AchievementData, ids);
      ids.add(slide.id);
      out.push(slide);
    }
    onInsert(out);
    setPicked(new Set());
    setOpen(null);
  };

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={open === "counts" ? "secondary" : "outline"}
          onClick={() => setOpen(open === "counts" ? null : "counts")}
        >
          Add vote count
        </Button>
        <Button
          size="sm"
          variant={open === "achievements" ? "secondary" : "outline"}
          onClick={() => setOpen(open === "achievements" ? null : "achievements")}
        >
          Add achievements
        </Button>
      </div>

      {open === "counts" && (
        <div className="space-y-2 text-sm">
          {counts.isLoading ? (
            <p className="text-muted-foreground">Loading counts…</p>
          ) : (counts.data ?? []).length === 0 ? (
            <p className="text-muted-foreground">
              No vote count is saved for this season. Upload one on the award (Awards, then an award
              decided by a vote count).
            </p>
          ) : (
            <ul className="space-y-1">
              {(counts.data ?? []).map((c) => {
                // A round nobody polled in has no slide.
                const slides = voteCountSlides(c, taken()).length;
                return (
                  <li key={c.id} className="flex items-center justify-between gap-2">
                    <span>
                      {c.awardTitle} · {c.grade}{" "}
                      <span className="text-muted-foreground">({c.rounds.length} rounds)</span>
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={slides > room}
                      aria-label={`Add ${c.awardTitle} ${c.grade} round by round`}
                      onClick={() => {
                        onInsert(voteCountSlides(c, taken()));
                        setOpen(null);
                      }}
                    >
                      Add {slides} slides
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            One slide per round: the votes are read out, then a click moves the top 10 ladder. Add a
            "Winner reveal" slide after the last round for the medal itself.
          </p>
        </div>
      )}

      {open === "achievements" && (
        <div className="space-y-2 text-sm">
          {achievements.isLoading ? (
            <p className="text-muted-foreground">Looking through the season's scorecards…</p>
          ) : achievements.isError ? (
            <p className="text-destructive">We couldn't read the season's scorecards. Try again.</p>
          ) : (achievements.data ?? []).length === 0 ? (
            <p className="text-muted-foreground">
              No centuries, five wicket hauls or hat-tricks were found for this season.
            </p>
          ) : (
            <>
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {(achievements.data ?? []).map((a) => (
                  <li key={a.key}>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={picked.has(a.key)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(a.key);
                          else next.delete(a.key);
                          setPicked(next);
                        }}
                      />
                      <span>
                        <span className="font-medium">
                          {ACHIEVEMENT_TITLE[a.kind]}: {a.playerName}
                        </span>{" "}
                        {a.headline}
                        <span className="text-muted-foreground">
                          {" "}
                          · {a.grade} · {a.matchLabel}
                          {a.overs ? " · ball by ball" : " · figures only"}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPicked(new Set((achievements.data ?? []).map((a) => a.key)))}
                >
                  Tick all
                </Button>
                <Button
                  size="sm"
                  disabled={picked.size === 0 || picked.size > room}
                  onClick={addAchievements}
                >
                  Add {picked.size} slide{picked.size === 1 ? "" : "s"}
                </Button>
              </div>
            </>
          )}
          <p className="text-xs text-muted-foreground">
            Matches scored ball by ball play the innings or spell ball by ball. Others show the
            figures.
          </p>
        </div>
      )}
    </div>
  );
}
