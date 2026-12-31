import { describe, expect, it } from "vitest";
import { rankStatAward, DEFAULT_STAT_AWARD_RULE } from "@workspace/scorecard/stat-awards";
import { foldCentralSeason, keyCandidates } from "./stat-awards";
import type { PointsCentralLine } from "./points";

const line = (
  participantId: string,
  matchId: number,
  over: Partial<PointsCentralLine> = {},
): PointsCentralLine => ({
  participantId,
  matchId,
  batting: [],
  bowling: [],
  catches: 0,
  stumpings: 0,
  runOuts: 0,
  ...over,
});

describe("foldCentralSeason", () => {
  const fold = (includeFinals: boolean) =>
    foldCentralSeason({
      lines: [
        line("a", 1, { batting: [{ runs: 50, kind: "out" }] }),
        line("a", 2, { batting: [{ runs: 50, kind: "notout" }] }),
        // A merged-away GUID folds into its keeper.
        line("a-old", 3, { batting: [{ runs: 20, kind: "out" }] }),
        // Did not bat: a game, not an innings.
        line("a", 4, { batting: [{ runs: 0, kind: "dnb" }] }),
        // The final.
        line("a", 9, { batting: [{ runs: 100, kind: "notout" }] }),
        line("b", 1, { bowling: [{ wickets: 3, runs: 20, balls: 60 }] }),
        line("b", 2, { bowling: [{ wickets: 2, runs: 30, balls: null }] }),
      ],
      // On the team sheet only: still a game.
      appearances: [{ participantId: "b", matchId: 3 }],
      finalsMatchIds: new Set([9]),
      includeFinals,
      canonicalOf: (g) => (g === "a-old" ? "a" : g),
    });

  it("counts games, innings, not outs and the high score per keeper", () => {
    const a = fold(false).get("a")!;
    expect(a).toMatchObject({
      games: 4,
      innings: 3,
      notOuts: 1,
      runs: 120,
      highScore: 50,
      highScoreNotOut: true,
    });
  });

  it("leaves finals out unless the rule counts them", () => {
    expect(fold(true).get("a")).toMatchObject({ games: 5, innings: 4, runs: 220, highScore: 100 });
  });

  it("totals bowling, and an unknown spell makes the overs unknown", () => {
    expect(fold(false).get("b")).toMatchObject({
      games: 3,
      wickets: 5,
      runsConceded: 50,
      ballsBowled: null,
    });
  });
});

describe("keyCandidates", () => {
  it("keys linked players by id and unlinked ones by name, apart when they share one", () => {
    const base = {
      games: 5,
      innings: 5,
      notOuts: 0,
      highScore: null,
      highScoreNotOut: false,
      wickets: 0,
      runsConceded: 0,
      ballsBowled: 0,
    };
    const result = rankStatAward(
      { ...DEFAULT_STAT_AWARD_RULE },
      [
        { ...base, playerId: 7, name: "Linked", runs: 300 },
        { ...base, playerId: null, name: "J Smith", runs: 200 },
        { ...base, playerId: null, name: "J Smith", runs: 100 },
      ],
      10,
    );
    const keyed = keyCandidates(result);
    expect(keyed.map((c) => c.key)).toEqual(["p:7", "n:J Smith", "n:J Smith#2"]);
    expect(keyed.map((c) => c.suggested)).toEqual([true, false, false]);
  });
});
