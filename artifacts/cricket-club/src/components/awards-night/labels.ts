import type { AwardsNightSlideType } from "@workspace/api-client-react";

/** Plain-English names for each slide type (awards night builder). */
export const SLIDE_TYPE_LABEL: Record<AwardsNightSlideType, string> = {
  title: "Title",
  welcome: "Welcome",
  section: "Section heading",
  nominees: "Nominees",
  reveal: "Winner reveal",
  seasonInNumbers: "Season in numbers",
  sponsors: "Sponsors",
  thanks: "Thank you",
  text: "Text slide",
};

/** Types the admin can add by hand, in menu order. */
export const ADDABLE_SLIDE_TYPES: AwardsNightSlideType[] = [
  "text",
  "section",
  "nominees",
  "reveal",
  "welcome",
  "seasonInNumbers",
  "sponsors",
  "thanks",
  "title",
];

/** Types whose heading and body the admin writes (the rest come from data). */
export const TEXT_SLIDE_TYPES: ReadonlySet<AwardsNightSlideType> = new Set([
  "title",
  "welcome",
  "section",
  "seasonInNumbers",
  "sponsors",
  "thanks",
  "text",
]);

/** Types that show one award. */
export const AWARD_SLIDE_TYPES: ReadonlySet<AwardsNightSlideType> = new Set(["nominees", "reveal"]);
