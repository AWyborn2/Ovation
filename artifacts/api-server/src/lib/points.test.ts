import { describe, expect, it } from "vitest";
import { rankAggregates, tallyCentralLines, type PointsCentralLine } from "./points";
import type { PointsCategories } from "./points";

// Pure counting rules of the central points tally (awards-night plan U0a).
// The database reads around them are exercised by the route tests; these pin
// what counts as a game, a fifty, a five-for and a finals match.

const line = (p: Partial<PointsCentralLine> & { participantId: string; matchId: number }) =>
  ({
    batting: [],
    bowling: [],
    catches: 0,
    stumpings: 0,
    runOuts: 0,
    ...p,
  }) satisfies PointsCentralLine;

const identityOf = (g: string) => g;

describe("tallyCentralLines", () => {
  it("counts fifties and hundreds per innings, ignoring did-not-bat", () => {
    const out = tallyCentralLines({
      lines: [
        line({
          participantId: "a",
          matchId: 1,
          batting: [
            { runs: 60, kind: "out" },
            { runs: 104, kind: "notout" },
          ],
        }),
        line({ participantId: "a", matchId: 2, batting: [{ runs: 0, kind: "dnb" }] }),
      ],
      appearances: [],
      finalsMatchIds: new Set(),
      includeFinals: false,
      canonicalOf: identityOf,
    });
    const a = out.get("a")!;
    expect(a.runs).toBe(164);
    expect(a.fifties).toBe(1);
    expect(a.hundreds).toBe(1);
    expect(a.games).toBe(2);
  });

  it("counts five-fors per spell and sums fielding", () => {
    const out = tallyCentralLines({
      lines: [
        line({
          participantId: "b",
          matchId: 1,
          bowling: [{ wickets: 3 }, { wickets: 5 }],
          catches: 2,
          stumpings: 1,
          runOuts: 1,
        }),
      ],
      appearances: [],
      finalsMatchIds: new Set(),
      includeFinals: false,
      canonicalOf: identityOf,
    });
    const b = out.get("b")!;
    expect(b.wickets).toBe(8);
    expect(b.fiveWickets).toBe(1);
    expect([b.catches, b.stumpings, b.runOuts]).toEqual([2, 1, 1]);
  });

  it("counts a team-sheet appearance with no line as a game", () => {
    const out = tallyCentralLines({
      lines: [line({ participantId: "c", matchId: 1, batting: [{ runs: 10, kind: "out" }] })],
      appearances: [
        { participantId: "c", matchId: 1 },
        { participantId: "c", matchId: 2 },
      ],
      finalsMatchIds: new Set(),
      includeFinals: false,
      canonicalOf: identityOf,
    });
    expect(out.get("c")!.games).toBe(2);
  });

  it("drops finals unless includeFinals", () => {
    const input = {
      lines: [
        line({ participantId: "d", matchId: 1, batting: [{ runs: 20, kind: "out" as const }] }),
        line({ participantId: "d", matchId: 9, batting: [{ runs: 80, kind: "out" as const }] }),
      ],
      appearances: [],
      finalsMatchIds: new Set([9]),
      canonicalOf: identityOf,
    };
    const without = tallyCentralLines({ ...input, includeFinals: false }).get("d")!;
    expect([without.runs, without.games, without.fifties]).toEqual([20, 1, 0]);
    const withFinals = tallyCentralLines({ ...input, includeFinals: true }).get("d")!;
    expect([withFinals.runs, withFinals.games, withFinals.fifties]).toEqual([100, 2, 1]);
  });

  it("folds a merged-away GUID into its keeper", () => {
    const out = tallyCentralLines({
      lines: [
        line({ participantId: "keep", matchId: 1, batting: [{ runs: 30, kind: "out" }] }),
        line({ participantId: "old", matchId: 2, batting: [{ runs: 40, kind: "out" }] }),
      ],
      appearances: [],
      finalsMatchIds: new Set(),
      includeFinals: false,
      canonicalOf: (g) => (g === "old" ? "keep" : g),
    });
    expect([...out.keys()]).toEqual(["keep"]);
    expect(out.get("keep")!.runs).toBe(70);
    expect(out.get("keep")!.games).toBe(2);
  });
});

const cats = (over: Partial<PointsCategories> = {}): PointsCategories => ({
  runs: { enabled: true, value: 1 },
  wickets: { enabled: true, value: 20 },
  catches: { enabled: false, value: 0 },
  stumpings: { enabled: false, value: 0 },
  runOuts: { enabled: false, value: 0 },
  games: { enabled: false, value: 0 },
  fifties: { enabled: false, value: 0 },
  hundreds: { enabled: false, value: 0 },
  fiveWickets: { enabled: false, value: 0 },
  ...over,
});

const agg = (runs: number, wickets: number) => ({
  playerId: 0,
  runs,
  wickets,
  catches: 0,
  stumpings: 0,
  runOuts: 0,
  games: 1,
  fifties: 0,
  hundreds: 0,
  fiveWickets: 0,
});

describe("rankAggregates", () => {
  it("ranks by points and returns every tied leader, linked or not", () => {
    const out = rankAggregates(
      [
        { agg: agg(100, 0), name: "Linked Leader", playerId: 7 },
        { agg: agg(80, 1), name: "Unlinked Leader", playerId: null },
        { agg: agg(10, 0), name: "Third", playerId: 9 },
      ],
      cats(),
    );
    expect(out.entries.map((e) => e.points)).toEqual([100, 100, 10]);
    expect(out.winners).toEqual([
      { playerId: 7, name: "Linked Leader" },
      { playerId: null, name: "Unlinked Leader" },
    ]);
    // Only linked leaders go through the tenant id-space check.
    expect(out.winnerPlayerIds).toEqual([7]);
    // The contract's integer id: 0 marks "no club link yet".
    expect(out.entries[1].playerId).toBe(0);
  });

  it("has no winner when nobody scored", () => {
    const out = rankAggregates([{ agg: agg(0, 0), name: "Nil", playerId: 1 }], cats());
    expect(out.winners).toEqual([]);
    expect(out.winnerPlayerIds).toEqual([]);
  });
});
