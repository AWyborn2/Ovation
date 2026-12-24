import { describe, expect, it } from "vitest";
import { latestCompletedRound } from "./ladder-round";

const m = (round: number | null, result: string | null, abandoned = false) => ({
  round,
  result,
  abandoned,
});

describe("latestCompletedRound (the Ladder card's AFTER ROUND n)", () => {
  it("is the highest round with a finished match", () => {
    expect(
      latestCompletedRound([m(7, "Won by 4 wickets"), m(9, "Lost by 12 runs"), m(8, "Won")]),
    ).toBe(9);
  });

  it("counts an abandoned round, not one still in progress", () => {
    expect(latestCompletedRound([m(9, "Won"), m(10, null, true)])).toBe(10);
    expect(latestCompletedRound([m(9, "Won"), m(10, null)])).toBe(9);
  });

  it("skips finals and unnumbered rounds", () => {
    expect(latestCompletedRound([m(14, "Won"), m(null, "Won the semi final")])).toBe(14);
  });

  it("is null when no round is known", () => {
    expect(latestCompletedRound([])).toBeNull();
    expect(latestCompletedRound([m(3, null), m(null, "Won")])).toBeNull();
  });
});
