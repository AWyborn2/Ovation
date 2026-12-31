import { describe, expect, it } from "vitest";
import { batterOvers, bowlerOvers, type BallRow } from "./season-feats";

const ball = (seq: number, over: number, extra: Partial<BallRow> = {}): BallRow => ({
  matchId: "m",
  innings: 1,
  seq,
  over,
  strikerId: "bat",
  bowlerId: "bowl",
  dismissedId: null,
  runsBat: 0,
  wides: 0,
  noBalls: 0,
  isWicket: false,
  dismissalType: null,
  ...extra,
});

describe("ball by ball marks", () => {
  const balls = [
    ball(1, 0, { runsBat: 2 }),
    ball(2, 0),
    ball(3, 0),
    ball(4, 0, { runsBat: 4 }),
    ball(5, 0, { wides: 1 }),
    ball(6, 0),
    ball(7, 0, { runsBat: 1 }),
    // Next over: the partner faces one, then a no-ball hit for six, then out.
    ball(8, 1, { strikerId: "other", runsBat: 1 }),
    ball(9, 1, { noBalls: 1, runsBat: 6 }),
    ball(10, 1, { isWicket: true, dismissedId: "bat", dismissalType: "Bowled" }),
  ];

  it("shows a batter's innings over by over, without wides", () => {
    expect(batterOvers(balls, "bat")).toEqual(["2..4.1", "6W"]);
  });

  it("shows a bowler's spell, with wides, no-balls and wickets", () => {
    expect(bowlerOvers(balls, "bowl")).toEqual(["2..4w.1", "1nW"]);
  });

  it("does not give the bowler a run out, or the batter their partner's wicket", () => {
    const runOut = [
      ball(1, 0, { isWicket: true, dismissedId: "other", dismissalType: "Run Out", runsBat: 1 }),
    ];
    expect(bowlerOvers(runOut, "bowl")).toEqual(["1"]);
    expect(batterOvers(runOut, "bat")).toEqual(["1"]);
  });

  it("keeps a two innings match in order", () => {
    const two = [ball(1, 0, { innings: 2, runsBat: 4 }), ball(9, 0, { innings: 1, runsBat: 1 })];
    expect(batterOvers(two, "bat")).toEqual(["1", "4"]);
  });
});
