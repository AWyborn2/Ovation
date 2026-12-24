import type { AwardsNightSlide } from "@workspace/api-client-react";
import type { ShareCardInput } from "@/lib/share-card";
import { formatSeason } from "@/components/admin-awards/helpers";

type AwardSlideInput = Extract<ShareCardInput, { kind: "awardSlide" }>;

/** A winner as a slide prints it: the admin's Award and the show's award both fit. */
export interface SlideWinner {
  id: number;
  season: number;
  name: string;
  displayOrder: number;
  citation?: string;
  photoUrl?: string | null;
  statLineOverride?: string | null;
}

/** An award as a slide prints it. */
export interface SlideAward {
  id: number;
  title: string;
  category?: string | null;
  sponsorId?: number | null;
  winners: readonly SlideWinner[];
}

/** A runner-up as the nominees slide prints it. */
export interface SlideNominee {
  season: number;
  placing: number;
  name: string;
}

/** What a slide needs to be drawn, besides the slide itself. */
export interface SlideContext {
  awards: readonly SlideAward[];
  /** Season start year of the night. */
  season: number;
  /** Runners-up of the season, by award id (nominees slides). */
  nomineesByAward?: ReadonlyMap<number, readonly SlideNominee[]>;
  /** "Clubrooms · 20 March 2027", shown under the title. */
  titleSubline?: string;
  /** The club's sponsor logos for the sponsors slide, presenting sponsor first. */
  sponsorLogos?: readonly string[];
  /**
   * Drawn for the room (the live show): never print "No winner recorded yet"
   * on the screen. The build-up always reads "And the winner is…"; the
   * presenter view and the builder warn about a missing winner instead.
   */
  forAudience?: boolean;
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
      // Co-winners in the club's own order: the first one's photo and words lead.
      const winners = award.winners
        .filter((w) => w.season === ctx.season)
        .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);
      if (!revealed || winners.length === 0) {
        const subline =
          winners.length > 0 || (ctx.forAudience && !revealed)
            ? "And the winner is…"
            : ctx.forAudience
              ? ""
              : "No winner recorded yet";
        return {
          kind: "awardSlide",
          design: "award-section",
          eyebrow,
          headline: award.title,
          subline,
        };
      }
      const first = winners[0];
      return {
        kind: "awardSlide",
        // No photo: a full-width layout, not an empty photo frame.
        design: first.photoUrl ? "award-reveal" : "award-winner",
        eyebrow,
        subline: award.title,
        headline: winners.map((w) => w.name).join(" & "),
        body: [first.statLineOverride, first.citation].filter(Boolean).join(" · "),
        photoUrl: first.photoUrl ?? null,
      };
    }
    case "sponsors":
      return {
        kind: "awardSlide",
        design: "award-sponsors",
        eyebrow: seasonLabel,
        headline: slide.heading ?? "",
        logos: [...(ctx.sponsorLogos ?? [])].slice(0, 8),
      };
    default:
      // welcome, seasonInNumbers, thanks, text: a heading and a paragraph.
      return text("award-text", { eyebrow: seasonLabel });
  }
}
