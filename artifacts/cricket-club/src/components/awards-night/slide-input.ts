import type { Award, AwardNominee, AwardsNightSlide } from "@workspace/api-client-react";
import type { ShareCardInput } from "@/lib/share-card";
import { formatSeason } from "@/components/admin-awards/helpers";

type AwardSlideInput = Extract<ShareCardInput, { kind: "awardSlide" }>;

/** What a slide needs to be drawn, besides the slide itself. */
export interface SlideContext {
  awards: readonly Award[];
  /** Season start year of the night. */
  season: number;
  /** Runners-up of the season, by award id (nominees slides). */
  nomineesByAward?: ReadonlyMap<number, readonly AwardNominee[]>;
  /** "Clubrooms · 20 March 2027", shown under the title. */
  titleSubline?: string;
}

/**
 * One awards night slide as the card the Club Kit awards layouts draw
 * (plan 2026-12-23-001, Phase 3). Pure: the builder preview and the presenter
 * use it alike. A reveal slide has two steps: `revealed: false` is the
 * "And the winner is…" build-up.
 */
export function slideToCardInput(
  slide: AwardsNightSlide,
  ctx: SlideContext,
  revealed = true,
): AwardSlideInput {
  const seasonLabel = formatSeason(ctx.season);
  const text = (design: AwardSlideInput["design"], extra: Partial<AwardSlideInput> = {}) => ({
    kind: "awardSlide" as const,
    design,
    headline: slide.heading ?? "",
    body: slide.body ?? "",
    ...extra,
  });

  switch (slide.type) {
    case "title":
      return text("award-title", { eyebrow: seasonLabel, subline: ctx.titleSubline ?? "" });
    case "section":
      return text("award-section", { eyebrow: seasonLabel });
    case "nominees":
    case "reveal": {
      const award = ctx.awards.find((a) => a.id === slide.awardId);
      if (!award) return text("award-section", { headline: "Pick an award for this slide" });
      const eyebrow = [award.category?.toUpperCase(), seasonLabel].filter(Boolean).join(" · ");
      if (slide.type === "nominees") {
        const names = (ctx.nomineesByAward?.get(award.id) ?? [])
          .filter((n) => n.season === ctx.season)
          .sort((a, b) => a.placing - b.placing)
          .map((n) => n.name);
        return {
          kind: "awardSlide",
          design: "award-nominees",
          eyebrow,
          headline: award.title,
          names,
        };
      }
      const winners = award.winners.filter((w) => w.season === ctx.season);
      if (!revealed || winners.length === 0) {
        return {
          kind: "awardSlide",
          design: "award-section",
          eyebrow,
          headline: award.title,
          subline: winners.length === 0 ? "No winner recorded yet" : "And the winner is…",
        };
      }
      const first = winners[0];
      return {
        kind: "awardSlide",
        design: "award-reveal",
        eyebrow,
        subline: award.title,
        headline: winners.map((w) => w.name).join(" & "),
        body: [first.statLineOverride, first.citation].filter(Boolean).join(" · "),
        photoUrl: first.photoUrl ?? null,
      };
    }
    default:
      // welcome, seasonInNumbers, sponsors, thanks, text: a heading and a paragraph.
      return text("award-text", { eyebrow: seasonLabel });
  }
}
