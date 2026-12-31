import type { AwardsNightSlide, AwardsNightTransition } from "@workspace/api-client-react";
import type { ShowStep } from "./show-steps";

/**
 * How slides arrive on the big screen (awards night animations). A slide's own
 * choice wins; a slide with none fades. The winner reveal (the second click on
 * a reveal slide) has its own entrance so the name lands with some weight.
 */
export const TRANSITIONS: readonly { value: AwardsNightTransition; label: string }[] = [
  { value: "fade", label: "Fade" },
  { value: "slide", label: "Slide in" },
  { value: "zoom", label: "Zoom in" },
  { value: "rise", label: "Rise up" },
  { value: "none", label: "None (straight cut)" },
];

export const DEFAULT_TRANSITION: AwardsNightTransition = "fade";

export function transitionOf(slide: Pick<AwardsNightSlide, "transition">): AwardsNightTransition {
  return slide.transition ?? DEFAULT_TRANSITION;
}

/** What the stage plays: a slide transition, or the winner reveal. */
export type StageEntrance = AwardsNightTransition | "reveal";

/** How long each entrance runs, in milliseconds. */
export const ENTRANCE_MS: Record<StageEntrance, number> = {
  none: 0,
  fade: 500,
  slide: 600,
  zoom: 650,
  rise: 600,
  reveal: 900,
};

/**
 * The entrance for arriving at `to` from `from`. Going backwards is always a
 * quick fade (a slip of the clicker should not replay a big entrance), a blank
 * screen coming back fades, and a slide set to "none" always cuts.
 */
export function entranceFor(
  slides: readonly Pick<AwardsNightSlide, "transition">[],
  from: ShowStep | undefined,
  to: ShowStep,
  fromIndex: number,
  toIndex: number,
): StageEntrance {
  const slide = slides[to.slide];
  if (!slide) return "none";
  const chosen = transitionOf(slide);
  if (chosen === "none") return "none";
  if (!from) return "fade";
  if (toIndex < fromIndex) return "fade";
  if (from.slide === to.slide) return to.revealed && !from.revealed ? "reveal" : "fade";
  return chosen;
}
