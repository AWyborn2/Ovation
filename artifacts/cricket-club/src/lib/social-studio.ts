import { CARD_KIND_OPTIONS } from "@/components/card-kind-picker";
import { listAllPackManifests, DEFAULT_PACK_ID } from "@/lib/pack-templates/registry";
import type { CardSize, ShareCardInput } from "@/lib/share-card";

/**
 * Small shared vocabulary for the Social Studio surfaces.
 *
 * These were duplicated at the top of the studio page and would have been
 * duplicated again by every component split out of it; they live here so the
 * page, the design-packs section and the pack-selection hook all agree on what
 * "every card kind" and "a pack's name" mean.
 */

export type CardKind = ShareCardInput["kind"];

/** Gallery thumbnails render square — the cheapest format to rasterise. */
export const THUMB_SIZE: CardSize = "square";

/**
 * Kinds retired from the catalogue (plan 2026-10-15-001 R5): no new cards, but
 * posted cards and saved designs of them still show, so they keep a name.
 */
const RETIRED_KIND_LABELS: Record<string, string> = {
  gradeLeader: "Grade Leader",
  countdown: "Countdown",
  tradingCard: "Trading Card",
};

/** A card kind's readable name; the raw kind only for one nothing names. */
export const kindLabel = (k: string): string =>
  CARD_KIND_OPTIONS.find((o) => o.value === k)?.label ?? RETIRED_KIND_LABELS[k] ?? k;

/**
 * Every card kind, in gallery order.
 *
 * Derived from `CARD_KIND_OPTIONS` rather than `share-card`'s `CARD_KINDS` on
 * purpose: the counts and bulk-apply coverage below must agree with the gallery
 * the admin is looking at, and that gallery iterates the picker's options.
 */
export const ALL_CARD_KINDS: CardKind[] = CARD_KIND_OPTIONS.map((o) => o.value);

/** A pack's catalogue name, falling back to its id for a withdrawn pack. */
export const packName = (packId: string): string =>
  listAllPackManifests().find((m) => m.packId === packId)?.name ?? packId;

export const DEFAULT_PACK_NAME = packName(DEFAULT_PACK_ID);

/** What each card type is for, shown beside its pack choice (U14). */
export const KIND_BLURB: Record<CardKind, string> = {
  matchSummary: "Auto-drafted after every results import",
  milestone: "Career milestones: games, runs, wickets",
  player: "Player spotlight, made by hand",
  record: "Club records, made by hand",
  gradeLeader: "Retired: posted cards still show",
  premiership: "Premiership winners",
  debut: "Debuts and caps from each import",
  century: "Big Moment: every hundred",
  fiveFor: "Big Moment: every five-wicket haul",
  matchDay: "Two days before each fixture",
  teamList: "When the XI is published",
  weekendWrap: "The weekend's results in one card",
  ladder: "Ladder positions",
  bigMoment: "Big Moment: hat-tricks and five catches, or made by hand",
  newSigning: "New signings, made by hand",
  countdown: "Retired: posted cards still show",
  clubLeaderboard: "Club-wide leaders by grade",
  roundFixtures: "Every grade playing this round (Club Kit)",
  tradingCard: "Retired: posted cards still show",
  juniorHighlights: "Junior stars of the round (Club Kit)",
  teamListRound: "Every team named this round, as one post",
  awardSlide: "An awards night slide (built in Awards night)",
  awardWinner: "An award winner with their photo",
  announcement: "Club news and notices, made by hand",
  sponsor: "Thank a sponsor with its artwork",
  resultsSummary: "Every grade's result with the best players",
  teamOfWeek: "The round's best performers, with photos",
};

/**
 * A small colour swatch per pack for the per-type picker. These are the
 * packs' own identity colours (not tenant colours) so each swatch reads as
 * its pack at a glance.
 */
export const PACK_SWATCH: Record<string, string> = {
  "broadcast-dark-v1": "linear-gradient(135deg, #0B1014 55%, #1B242B)",
  "gold-foil-v1": "linear-gradient(135deg, #9C6A12, #F4D27A 45%, #FFF3B8 55%, #C9932B)",
  "bold-type-v1": "linear-gradient(135deg, #FBAC27 60%, #10151B 60%)",
  "neon-night-v1": "linear-gradient(135deg, #05070D 40%, #22D3EE 80%, #EC4899)",
  "sunset-v1": "linear-gradient(180deg, #FF7A45, #C2185B 55%, #2A1036)",
  // Club Kit wears the club's colours; its swatch is the jumper trim.
  "club-kit-v1":
    "linear-gradient(120deg, #10151B 50%, #333F48 50% 58%, #F2F5F8 58% 62%, #FBAC27 62%)",
  // Duotone: a photo's tones mapped ink → secondary → primary, under a white sheet.
  "duotone-v1": "linear-gradient(160deg, #10151B 25%, #333F48 55%, #FBAC27 85%, #FFFFFF 85%)",
};

/**
 * Everyday words an admin might type for each card type ("What are we posting
 * today?" on Create a card). Matched alongside the type's label and blurb.
 */
const KIND_KEYWORDS: Record<CardKind, string[]> = {
  matchSummary: ["result", "score", "scorecard", "win", "won", "loss", "match"],
  milestone: ["milestone", "games", "career", "250", "100 games"],
  player: ["player", "spotlight", "profile", "feature"],
  record: ["record", "best", "highest"],
  gradeLeader: ["leader", "leaderboard", "top", "most runs", "most wickets"],
  premiership: ["premiership", "premiers", "flag", "grand final", "champions"],
  debut: ["debut", "cap", "first game"],
  century: ["century", "hundred", "ton", "100"],
  fiveFor: ["five-for", "five for", "5 for", "5fer", "five wickets", "michelle"],
  matchDay: ["match day", "game day", "fixture", "preview", "this weekend"],
  teamList: ["team list", "team", "xi", "selection", "squad", "line-up", "lineup"],
  weekendWrap: ["wrap", "weekend", "round-up", "roundup", "results"],
  ladder: ["ladder", "table", "standings", "positions"],
  bigMoment: ["moment", "live", "highlight", "catch", "hat-trick", "hat trick"],
  newSigning: ["signing", "new player", "recruit", "welcome"],
  countdown: ["countdown", "days to go", "season launch", "event"],
  clubLeaderboard: ["club leaderboard", "club leaders", "across the club"],
  roundFixtures: ["game day", "all grades", "fixtures", "this round", "round preview"],
  tradingCard: ["trading card", "collectable", "player card", "footy card"],
  juniorHighlights: ["juniors", "junior highlights", "kids", "juniors shine"],
  teamListRound: ["team lists", "all teams", "selections", "round teams", "sides named"],
  awardSlide: [],
  awardWinner: ["award", "winner", "awards night", "medal", "trophy", "champion"],
  announcement: ["announcement", "news", "update", "notice", "registration", "merch"],
  sponsor: ["sponsor", "partner", "supporter", "thank you"],
  resultsSummary: ["results", "results summary", "scores", "best batters", "best bowlers"],
  teamOfWeek: ["team of the week", "totw", "best performers", "honour roll"],
};

/**
 * Card types matching a free-text query, best first: an exact or prefix label
 * match, then a keyword, then the blurb. Empty query → no matches.
 */
export function matchCardKinds(query: string): CardKind[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored = CARD_KIND_OPTIONS.map(({ value, label }) => {
    const l = label.toLowerCase();
    let score = 0;
    if (l === q) score = 5;
    else if (l.startsWith(q)) score = 4;
    else if (KIND_KEYWORDS[value].some((k) => k === q)) score = 3;
    else if (l.includes(q) || KIND_KEYWORDS[value].some((k) => k.startsWith(q) || q.includes(k)))
      score = 2;
    else if (KIND_BLURB[value].toLowerCase().includes(q)) score = 1;
    return { value, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.value);
}
