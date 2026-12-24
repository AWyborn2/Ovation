import { describe, expect, it } from "vitest";
import { runnersUp } from "./award-presentation";

const p = (name: string, points: number, playerId: number | null = 1) => ({
  name,
  points,
  playerId,
});

describe("runnersUp", () => {
  it("keeps places 2 and 3 below a single winner", () => {
    expect(
      runnersUp([p("Win", 30), p("Second", 20), p("Third", 10), p("Fourth", 5)]).map((r) => [
        r.name,
        r.placing,
      ]),
    ).toEqual([
      ["Second", 2],
      ["Third", 3],
    ]);
  });

  it("uses competition ranking: tied winners push the next player to 3rd", () => {
    expect(
      runnersUp([p("WinA", 30), p("WinB", 30), p("Next", 10), p("Last", 5)]).map((r) => [
        r.name,
        r.placing,
      ]),
    ).toEqual([["Next", 3]]);
  });

  it("shares a place between tied runners-up", () => {
    expect(
      runnersUp([p("Win", 30), p("TieA", 20), p("TieB", 20), p("Fourth", 10)]).map((r) => [
        r.name,
        r.placing,
      ]),
    ).toEqual([
      ["TieA", 2],
      ["TieB", 2],
    ]);
  });

  it("never places a player on zero, and keeps unlinked players by name", () => {
    expect(runnersUp([p("Win", 3), p("Nil", 0)])).toEqual([]);
    expect(runnersUp([p("Win", 3), p("Named", 2, null)])).toEqual([
      { name: "Named", points: 2, playerId: null, placing: 2 },
    ]);
  });
});
