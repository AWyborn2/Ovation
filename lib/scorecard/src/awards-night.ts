import type {
  AwardsNightSlide,
  AwardsNightSlideType,
  AwardsNightWarning,
} from "@workspace/api-zod";

/**
 * Awards night slide shows (plan 2026-12-23-001, Phase 2). Pure: no React,
 * DOM or database, so the API (build, rebuild, warnings), the web builder and
 * later the presenter all share one set of rules.
 *
 * A slide holds data references (an award id), never baked text or pixels:
 * a winner recorded after the deck was built, or a change of look, shows on
 * every slide without rebuilding.
 */

export type { AwardsNightSlide, AwardsNightSlideType, AwardsNightWarning };

/** What the auto-build needs to know about each award, for one season. */
export interface AwardsNightAwardInput {
  id: number;
  title: string;
  category: string | null;
  displayOrder: number;
  /** Runners-up recorded for the season: a nominees slide comes first. */
  hasNominees: boolean;
}

/** Category for awards with none, so every award sits under a heading. */
export const UNCATEGORISED = "Awards";

/** A short random-enough id for a slide; unique within a deck. */
export function newSlideId(taken: ReadonlySet<string> = new Set()): string {
  for (;;) {
    const id = `s_${Math.random().toString(36).slice(2, 10)}`;
    if (!taken.has(id)) return id;
  }
}

function slide(
  type: AwardsNightSlideType,
  taken: Set<string>,
  extra: Partial<AwardsNightSlide> = {},
): AwardsNightSlide {
  const id = newSlideId(taken);
  taken.add(id);
  return { id, type, awardId: null, heading: null, body: null, notes: "", skip: false, ...extra };
}

/**
 * The default running order for a season (U2c):
 *
 *   title → welcome → for each category: section, then each award
 *   (nominees when it has runners-up, then the reveal) → season in numbers →
 *   sponsors → thanks.
 *
 * Awards keep the club's display order, so the club's big medal (usually last
 * in the list) is revealed last. Categories appear in the order of their first
 * award. Unpublished awards are included: the admin decides on the night.
 */
export function buildAwardsNightSlides(
  awards: readonly AwardsNightAwardInput[],
  opts: { clubName: string; seasonLabel: string; hasSponsors: boolean },
): AwardsNightSlide[] {
  const taken = new Set<string>();
  const ordered = [...awards].sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);
  const byCategory = new Map<string, AwardsNightAwardInput[]>();
  for (const a of ordered) {
    const c = a.category?.trim() || UNCATEGORISED;
    if (!byCategory.has(c)) byCategory.set(c, []);
    byCategory.get(c)!.push(a);
  }

  const slides: AwardsNightSlide[] = [
    slide("title", taken, { heading: `${opts.clubName} ${opts.seasonLabel} Awards Night` }),
    slide("welcome", taken, { heading: "Welcome" }),
  ];
  for (const [category, list] of byCategory) {
    slides.push(slide("section", taken, { heading: category }));
    for (const a of list) {
      if (a.hasNominees) slides.push(slide("nominees", taken, { awardId: a.id }));
      slides.push(slide("reveal", taken, { awardId: a.id }));
    }
  }
  slides.push(slide("seasonInNumbers", taken, { heading: `${opts.seasonLabel} in numbers` }));
  if (opts.hasSponsors)
    slides.push(slide("sponsors", taken, { heading: "Thank you to our sponsors" }));
  slides.push(slide("thanks", taken, { heading: "Thank you", body: "See you next season." }));
  return slides;
}

/** A copy of a slide with a fresh id, for "duplicate". */
export function duplicateSlide(
  s: AwardsNightSlide,
  deck: readonly AwardsNightSlide[],
): AwardsNightSlide {
  return { ...s, id: newSlideId(new Set(deck.map((d) => d.id))) };
}

/** Slide types that show one award and so need an `awardId`. */
export const AWARD_SLIDE_TYPES: ReadonlySet<AwardsNightSlideType> = new Set(["nominees", "reveal"]);

/** Citations longer than this rarely fit on one slide. */
export const CITATION_SLIDE_LIMIT = 250;

/** What the warnings need to know about each award, for the deck's season. */
export interface AwardsNightAwardState {
  id: number;
  title: string;
  winners: ReadonlyArray<{
    name: string;
    published: boolean;
    citation: string;
    photoUrl: string | null;
    /** A linked player who has at least one photo (the slide can fall back to it). */
    hasDefaultPhoto: boolean;
  }>;
  awardPublished: boolean;
}

/**
 * Things to fix before the night (U2d), for the slides that are shown
 * (skipped slides never warn). Computed on read, never stored, so a fix
 * clears its warning straight away.
 */
export function awardsNightWarnings(
  slides: readonly AwardsNightSlide[],
  awards: readonly AwardsNightAwardState[],
  status: string,
): AwardsNightWarning[] {
  const byId = new Map(awards.map((a) => [a.id, a]));
  const out: AwardsNightWarning[] = [];
  const revealed = new Set<number>();
  for (const s of slides) {
    if (s.skip || !AWARD_SLIDE_TYPES.has(s.type)) continue;
    const award = s.awardId == null ? undefined : byId.get(s.awardId);
    if (!award) {
      out.push({
        kind: "missingAward",
        awardId: s.awardId ?? null,
        message: "A slide points at an award that no longer exists. Remove it or pick an award.",
      });
      continue;
    }
    if (s.type !== "reveal" || revealed.has(award.id)) continue;
    revealed.add(award.id);
    if (award.winners.length === 0) {
      out.push({
        kind: "noWinner",
        awardId: award.id,
        message: `${award.title}: no winner recorded yet.`,
      });
      continue;
    }
    for (const w of award.winners) {
      if (!w.photoUrl && !w.hasDefaultPhoto) {
        out.push({
          kind: "noPhoto",
          awardId: award.id,
          message: `${award.title}: ${w.name} has no photo.`,
        });
      }
      if (w.citation.length > CITATION_SLIDE_LIMIT) {
        out.push({
          kind: "longCitation",
          awardId: award.id,
          message: `${award.title}: the citation for ${w.name} may not fit on one slide.`,
        });
      }
    }
    // Before the night, a winner already on the public website spoils the reveal.
    if (
      (status === "draft" || status === "ready") &&
      award.awardPublished &&
      award.winners.some((w) => w.published)
    ) {
      out.push({
        kind: "publicWinner",
        awardId: award.id,
        message: `${award.title}: the winner is already on the public website. Unpublish them until after the night.`,
      });
    }
  }
  return out;
}
