import { describe, expect, it } from "vitest";
import { foldCareerThrough, type CareerMatchOrder } from "./career-through";
import type { CentralParticipantMatchLine } from "./partials";

const order = new Map<number, CareerMatchOrder>([
  [1, { grade: "A Grade", season: 2023, matchDate: "2023-11-04" }],
  [2, { grade: "B Grade", season: 2023, matchDate: "2023-11-11" }],
  // A higher id played earlier in the season: the date orders it.
  [9, { grade: "A Grade", season: 2023, matchDate: "2023-10-28" }],
  [3, { grade: "A Grade", season: 2024, matchDate: "2024-11-02" }],
  [4, { grade: "A Grade", season: 2025, matchDate: "2025-11-01" }],
  // A junior game: no app grade.
  [5, { grade: null, season: 2023, matchDate: "2023-11-05" }],
]);

const line = (
  matchId: number,
  over: Partial<CentralParticipantMatchLine> = {},
): CentralParticipantMatchLine => ({
  participantId: "g-1",
  matchId,
  playhqMatchId: `p-${matchId}`,
  grade: order.get(matchId)?.grade ?? "Under 16",
  season: order.get(matchId)?.season ?? null,
  matchDate: order.get(matchId)?.matchDate ?? null,
  batting: [],
  bowling: [],
  catches: 0,
  stumpings: 0,
  runOuts: 0,
  ...over,
});
const inn = (runs: number, kind: "out" | "notout" | "dnb" = "out") => ({
  runs,
  balls: null,
  fours: 0,
  sixes: 0,
  kind,
});
const spell = (wickets: number, runs: number) => ({
  balls: 48,
  maidens: 0,
  runs,
  wickets,
  wides: 0,
  noBalls: 0,
});

const LINES = [
  line(9, { batting: [inn(30)], catches: 1 }),
  line(1, { batting: [inn(75, "notout")], bowling: [spell(4, 20)] }),
  line(2, { batting: [inn(75), inn(0, "dnb")], bowling: [spell(4, 18)], stumpings: 1, runOuts: 2 }),
  line(3, { batting: [inn(12)], catches: 2 }),
  line(4, { batting: [inn(150, "notout")], bowling: [spell(6, 10)], catches: 3 }),
  line(5, { batting: [inn(99)], bowling: [spell(7, 7)], catches: 4 }),
];

describe("foldCareerThrough", () => {
  it("counts up to and including the milestone match, never after it", () => {
    expect(foldCareerThrough({ lines: LINES, order, throughMatchId: 3 })).toEqual({
      runs: 192,
      wickets: 8,
      catches: 3,
      stumpings: 1,
      highScore: "75*",
      bestBowling: "4/18",
    });
    expect(foldCareerThrough({ lines: LINES, order, throughMatchId: 4 })).toMatchObject({
      runs: 342,
      wickets: 14,
      highScore: "150*",
      bestBowling: "6/10",
    });
  });

  it("orders a season's matches by date, not id", () => {
    // Match 9 (28 Oct) comes before match 1 (4 Nov): through 9 is that game alone.
    expect(foldCareerThrough({ lines: LINES, order, throughMatchId: 9 })).toEqual({
      runs: 30,
      wickets: 0,
      catches: 1,
      stumpings: 0,
      highScore: "30",
      bestBowling: null,
    });
  });

  it("bounds a match the player has no line in (a roster-only appearance)", () => {
    const lines = LINES.filter((l) => l.matchId !== 3);
    expect(foldCareerThrough({ lines, order, throughMatchId: 3 })).toMatchObject({
      runs: 180,
      catches: 1,
    });
  });

  it("never counts a junior game, and a junior game bounds nothing", () => {
    const through = foldCareerThrough({ lines: LINES, order, throughMatchId: 3 })!;
    expect(through.runs).not.toBe(192 + 99);
    expect(foldCareerThrough({ lines: LINES, order, throughMatchId: 5 })).toBeNull();
    expect(foldCareerThrough({ lines: LINES, order, throughMatchId: 404 })).toBeNull();
  });

  it("prefers the not-out high score on a tie", () => {
    expect(foldCareerThrough({ lines: LINES, order, throughMatchId: 2 })!.highScore).toBe("75*");
  });

  it("drops a club's pre-boundary buckets and carries its history in", () => {
    const totals = foldCareerThrough({
      lines: LINES,
      order,
      throughMatchId: 3,
      dropBucket: (_grade, season) => season !== null && season < 2024,
      base: {
        runs: 1000,
        wickets: 50,
        catches: 20,
        stumpings: 0,
        highScore: { runs: 112, notOut: false },
        bestBowling: { wickets: 5, runs: 30 },
      },
    });
    expect(totals).toEqual({
      runs: 1012,
      wickets: 50,
      catches: 22,
      stumpings: 0,
      highScore: "112",
      bestBowling: "5/30",
    });
  });

  it("with no runs or wickets, has no high score or best bowling", () => {
    const lines = [line(1, { batting: [inn(0)], catches: 1 })];
    expect(foldCareerThrough({ lines, order, throughMatchId: 1 })).toEqual({
      runs: 0,
      wickets: 0,
      catches: 1,
      stumpings: 0,
      highScore: null,
      bestBowling: null,
    });
  });
});
