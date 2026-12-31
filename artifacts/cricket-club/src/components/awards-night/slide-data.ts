import type { AwardsNightSlide, VoteCount } from "@workspace/api-client-react";
import {
  voteCountRounds,
  type VoteLadderEntry,
  type VoteRoundSummary,
} from "@workspace/scorecard/vote-count";
import { newSlideId } from "@workspace/scorecard/awards-night";

/**
 * The content of the two snapshot slide types (awards night part 2). A vote
 * round and an achievement carry everything they show in `slide.data`, taken
 * when the slide was added, so the show needs nothing but the deck. Stored
 * data is read defensively: a slide whose data does not fit draws as text.
 */
export interface VoteRoundData {
  kind: "voteRound";
  /** The award's name. */
  title: string;
  grade: string;
  /** "Round 5". */
  label: string;
  /** The match the round was: "v Mandurah · 13/12/2025". */
  match?: string | null;
  votes: { name: string; votes: number }[];
  ladder: VoteLadderEntry[];
  dropped: { name: string; total: number; previousIndex: number }[];
  final: boolean;
}

export type AchievementKind = "century" | "fiveFor" | "hatTrick";

export interface AchievementData {
  kind: AchievementKind;
  playerName: string;
  photoUrl: string | null;
  grade: string;
  matchLabel: string;
  headline: string;
  detail: string | null;
  /** One string per over, one mark per ball. Null: not scored ball by ball. */
  overs: string[] | null;
}

export const ACHIEVEMENT_TITLE: Record<AchievementKind, string> = {
  century: "Century",
  fiveFor: "Five wicket haul",
  hatTrick: "Hat-trick",
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";

export function voteRoundData(
  slide: Pick<AwardsNightSlide, "type" | "data">,
): VoteRoundData | null {
  const d = slide.data;
  if (slide.type !== "voteRound" || !isObject(d) || d.kind !== "voteRound") return null;
  if (!str(d.title) || !str(d.grade) || !str(d.label)) return null;
  if (!Array.isArray(d.votes) || !Array.isArray(d.ladder)) return null;
  const rows = [...d.votes, ...d.ladder, ...(Array.isArray(d.dropped) ? d.dropped : [])];
  if (!rows.every((r) => isObject(r) && str(r.name))) return null;
  return {
    ...(d as unknown as VoteRoundData),
    match: str(d.match) ? d.match : null,
    dropped: Array.isArray(d.dropped) ? (d.dropped as VoteRoundData["dropped"]) : [],
  };
}

export function achievementData(
  slide: Pick<AwardsNightSlide, "type" | "data">,
): AchievementData | null {
  const d = slide.data;
  if (slide.type !== "achievement" || !isObject(d)) return null;
  if (d.kind !== "century" && d.kind !== "fiveFor" && d.kind !== "hatTrick") return null;
  if (!str(d.playerName) || !str(d.headline)) return null;
  return {
    kind: d.kind,
    playerName: d.playerName,
    photoUrl: str(d.photoUrl) ? d.photoUrl : null,
    grade: str(d.grade) ? d.grade : "",
    matchLabel: str(d.matchLabel) ? d.matchLabel : "",
    headline: d.headline,
    detail: str(d.detail) ? d.detail : null,
    overs: Array.isArray(d.overs) && d.overs.every(str) ? d.overs : null,
  };
}

type NewSlide = AwardsNightSlide;

const votesText = (n: number) => `${n} vote${n === 1 ? "" : "s"}`;

/** What a vote round says as plain text: the download's version of the slide. */
function roundBody(r: VoteRoundSummary): string {
  const polled = r.votes.map((v) => `${votesText(v.votes)}: ${v.name}`).join("\n");
  const leaders = r.ladder
    .slice(0, 5)
    .map((l) => `${l.rank}. ${l.name} ${l.total}`)
    .join("\n");
  return `${polled}\n\nLeaders\n${leaders}`.slice(0, 1000);
}

/**
 * A saved vote count as slides: a section heading, then one slide per round
 * (who polled, then the ladder after it). Ids avoid those already in the deck.
 */
export function voteCountSlides(count: VoteCount, takenIds: ReadonlySet<string>): NewSlide[] {
  const taken = new Set(takenIds);
  const id = () => {
    const next = newSlideId(taken);
    taken.add(next);
    return next;
  };
  const base = { awardId: null, notes: "", skip: false, transition: null };
  const links = count.roundLinks ?? [];
  const rounds = voteCountRounds(count.rounds, count.rows)
    .map((r, i) => ({
      ...r,
      link: links[i] ?? null,
    }))
    // A round with votes never reads as a bye on the screen.
    .map((r) => ({ ...r, played: r.link?.matchId != null ? (r.link.note ?? null) : null }));
  // A round nobody polled in has no slide; the presenter's notes say why.
  const quiet = rounds
    .filter((r) => r.empty)
    .map((r) => `${r.label}: no votes${r.link?.note ? ` (${r.link.note})` : ""}`);
  return [
    {
      ...base,
      id: id(),
      type: "section",
      heading: `${count.awardTitle} · ${count.grade}`.slice(0, 120),
      body: null,
      notes: quiet.join("\n").slice(0, 2000),
      data: null,
    },
    ...rounds
      .filter((r) => !r.empty)
      .map((r): NewSlide => {
        const data: VoteRoundData = {
          kind: "voteRound",
          title: count.awardTitle,
          grade: count.grade,
          label: r.label,
          match: r.played,
          votes: r.votes,
          ladder: r.ladder,
          dropped: r.dropped,
          final: r.final,
        };
        return {
          ...base,
          id: id(),
          type: "voteRound",
          heading: `${count.grade} · ${r.label}`.slice(0, 120),
          body: roundBody(r),
          notes: [r.played, ...r.votes.map((v) => `${votesText(v.votes)}: ${v.name}`)]
            .filter(Boolean)
            .join("\n"),
          data: data as unknown as Record<string, unknown>,
        };
      }),
  ];
}

/** An achievement as a slide. */
export function achievementSlide(a: AchievementData, takenIds: ReadonlySet<string>): NewSlide {
  return {
    id: newSlideId(takenIds),
    type: "achievement",
    awardId: null,
    heading: `${ACHIEVEMENT_TITLE[a.kind]}: ${a.playerName}`.slice(0, 120),
    body: [a.headline, a.matchLabel, a.grade, a.detail].filter(Boolean).join("\n").slice(0, 1000),
    notes: "",
    skip: false,
    transition: null,
    data: a as unknown as Record<string, unknown>,
  };
}
