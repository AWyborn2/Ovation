import { describe, expect, it } from "vitest";
import type { CentralSeasonFeat } from "@workspace/db/central-queries";
import { achievementWords } from "./award-achievements";

const base: CentralSeasonFeat = {
  kind: "century",
  participantId: "g",
  matchId: 1,
  grade: "A Grade",
  round: 5,
  stage: null,
  roundName: "Round 5",
  opponent: "Mandurah",
  overs: null,
};

describe("achievementWords", () => {
  it("words a century", () => {
    expect(
      achievementWords({ ...base, runs: 104, notOut: true, ballsFaced: 87, fours: 12, sixes: 1 }),
    ).toEqual({
      matchLabel: "Round 5 v Mandurah",
      headline: "104* off 87 balls",
      detail: "12 fours, 1 six",
    });
    expect(achievementWords({ ...base, runs: 100, notOut: false })).toMatchObject({
      headline: "100",
      detail: null,
    });
  });

  it("words a five wicket haul and a hat-trick, and a final", () => {
    expect(
      achievementWords({
        ...base,
        kind: "fiveFor",
        wickets: 5,
        runsConceded: 23,
        oversBowled: 8.2,
      }),
    ).toMatchObject({ headline: "5/23 off 8.2 overs", detail: null });
    expect(
      achievementWords({
        ...base,
        kind: "hatTrick",
        stage: "Grand Final",
        opponent: null,
        wickets: 4,
        runsConceded: null,
      }),
    ).toEqual({
      matchLabel: "Grand Final",
      headline: "4 wickets",
      detail: "Three wickets in three balls",
    });
  });
});
