import { describe, expect, it } from "vitest";
import {
  DEFAULT_STAT_AWARD_RULE,
  gamesNeeded,
  isGeneratedStatLine,
  oversText,
  rankStatAward,
  statAwardRuleProblem,
  type StatAwardLine,
  type StatAwardRule,
} from "./stat-awards";

const line = (name: string, over: Partial<StatAwardLine> = {}): StatAwardLine => ({
  playerId: name.length,
  name,
  games: 10,
  innings: 10,
  notOuts: 0,
  runs: 0,
  highScore: null,
  highScoreNotOut: false,
  wickets: 0,
  runsConceded: 0,
  ballsBowled: 0,
  ...over,
});
const rule = (over: Partial<StatAwardRule>): StatAwardRule => ({
  ...DEFAULT_STAT_AWARD_RULE,
  ...over,
});
const names = (cs: { name: string }[]) => cs.map((c) => c.name);

describe("gamesNeeded", () => {
  it("rounds a third of the games up", () => {
    expect(gamesNeeded(rule({ minGamesPercent: 33.34 }), 14)).toBe(5);
    expect(gamesNeeded(rule({ minGamesPercent: 33.34 }), 12)).toBe(4);
    expect(gamesNeeded(rule({ minGamesPercent: 33.34 }), 18)).toBe(6);
    expect(gamesNeeded(rule({ minGamesPercent: 50 }), 13)).toBe(7);
  });
  it("takes the larger of the share and the fixed minimum", () => {
    expect(gamesNeeded(rule({ minGamesPercent: 33.34, minGames: 8 }), 14)).toBe(8);
    expect(gamesNeeded(rule({}), 14)).toBe(0);
  });
});

describe("rankStatAward", () => {
  const season = [
    line("Opener", { runs: 420, innings: 12, notOuts: 2, games: 12, highScore: 88 }),
    line("Fill In", {
      runs: 150,
      innings: 2,
      notOuts: 1,
      games: 2,
      highScore: 101,
      highScoreNotOut: true,
    }),
    line("Steady", { runs: 300, innings: 10, notOuts: 4, games: 11, highScore: 60 }),
    line("Tail", { runs: 20, innings: 6, notOuts: 6, games: 12 }),
    line("Bowler Only", {
      innings: 0,
      games: 12,
      wickets: 20,
      runsConceded: 200,
      ballsBowled: 300,
    }),
  ];

  it("ranks most runs with no minimums", () => {
    const r = rankStatAward(rule({ metric: "runs" }), season, 14);
    expect(r.tier).toBe("qualified");
    expect(names(r.winners)).toEqual(["Opener"]);
    expect(names(r.candidates)).toEqual(["Opener", "Steady", "Fill In", "Tail"]);
    expect(r.winners[0].statLine).toBe("420 runs @ 42.00 · HS 88 · 12 innings · 12 games");
  });

  it("keeps a two-game average out with a third-of-games rule", () => {
    // Fill In averages 150; Steady 50; Opener 42.
    const open = rankStatAward(rule({ metric: "battingAverage" }), season, 14);
    expect(names(open.winners)).toEqual(["Fill In"]);
    const ruled = rankStatAward(
      rule({ metric: "battingAverage", minGamesPercent: 33.34, minRuns: 200 }),
      season,
      14,
    );
    expect(ruled.gamesNeeded).toBe(5);
    expect(names(ruled.winners)).toEqual(["Steady"]);
    const fillIn = ruled.candidates.find((c) => c.name === "Fill In")!;
    expect(fillIn.qualified).toBe(false);
    expect(fillIn.reasons).toEqual(["Played 2 games, needs 5", "150 runs, needs 200"]);
    // The unqualified stay on the list, after the qualified.
    expect(names(ruled.candidates)).toEqual(["Steady", "Opener", "Fill In", "Tail"]);
  });

  it("falls back to most runs among those with enough games when nobody qualifies", () => {
    const r = rankStatAward(
      rule({
        metric: "battingAverage",
        minGamesPercent: 33.34,
        minRuns: 500,
        fallback: "aggregate",
      }),
      season,
      14,
    );
    expect(r.tier).toBe("gamesOnly");
    expect(names(r.winners)).toEqual(["Opener"]);
    expect(r.explanation).toContain("Nobody met every rule");
  });

  it("falls back to the next best average when the rule says so", () => {
    const r = rankStatAward(
      rule({
        metric: "battingAverage",
        minGamesPercent: 33.34,
        minRuns: 500,
        fallback: "nextBest",
      }),
      season,
      14,
    );
    expect(r.tier).toBe("gamesOnly");
    expect(names(r.winners)).toEqual(["Steady"]);
  });

  it("falls back to everyone when nobody played enough games", () => {
    const r = rankStatAward(rule({ metric: "runs", minGames: 20 }), season, 14);
    expect(r.tier).toBe("anyone");
    expect(names(r.winners)).toEqual(["Opener"]);
  });

  it("suggests nobody when the rule has no fallback", () => {
    const r = rankStatAward(rule({ metric: "runs", minRuns: 1000, fallback: "none" }), season, 14);
    expect(r.tier).toBe("none");
    expect(r.winners).toEqual([]);
    expect(r.candidates).toHaveLength(4);
  });

  it("ranks a bowling average lowest first and needs a wicket", () => {
    const bowlers = [
      line("Strike", { wickets: 25, runsConceded: 300, ballsBowled: 500 }),
      line("Miser", { wickets: 12, runsConceded: 120, ballsBowled: 400 }),
      line("One Over", { wickets: 1, runsConceded: 2, ballsBowled: 6, games: 1 }),
      line("Wicketless", { wickets: 0, runsConceded: 80, ballsBowled: 120 }),
      line("Batter", { innings: 8, runs: 200 }),
    ];
    const r = rankStatAward(
      rule({ metric: "bowlingAverage", minGamesPercent: 33.34, minWickets: 10 }),
      bowlers,
      14,
    );
    expect(names(r.winners)).toEqual(["Miser"]);
    expect(names(r.candidates)).toEqual(["Miser", "Strike", "One Over", "Wicketless"]);
    expect(r.winners[0].statLine).toBe("12 wickets @ 10.00 · 66.4 overs · 10 games");
    const wicketless = r.candidates.at(-1)!;
    expect(wicketless.reasons).toContain("No wickets, so no average");
  });

  it("shares the award between players level on the measure", () => {
    const r = rankStatAward(
      rule({ metric: "wickets" }),
      [
        line("A", { wickets: 20, runsConceded: 200, ballsBowled: 300 }),
        line("B", { wickets: 20, runsConceded: 250, ballsBowled: 300 }),
        line("C", { wickets: 15, runsConceded: 100, ballsBowled: 300 }),
      ],
      10,
    );
    expect(names(r.winners)).toEqual(["A", "B"]);
    expect(r.candidates.map((c) => c.place)).toEqual([1, 1, 3]);
  });

  it("gives nothing for a grade with no figures", () => {
    const r = rankStatAward(rule({ metric: "runs" }), [], 0);
    expect(r.tier).toBe("none");
    expect(r.explanation).toBe("No figures for this grade and season yet.");
  });
});

describe("helpers", () => {
  it("writes balls as overs", () => {
    expect(oversText(62)).toBe("10.2");
    expect(oversText(60)).toBe("10.0");
  });
  it("checks a rule", () => {
    expect(statAwardRuleProblem(DEFAULT_STAT_AWARD_RULE)).toBeNull();
    expect(statAwardRuleProblem(rule({ minGamesPercent: 140 }))).toContain("share of games");
    expect(statAwardRuleProblem(rule({ minRuns: -1 }))).toContain("Minimum runs");
    expect(statAwardRuleProblem(rule({ metric: "catches" as never }))).toContain("decided on");
  });
});

describe("exact figures", () => {
  it("does not share an award between averages that only print the same", () => {
    // 247 / 21 = 11.7619 and 200 / 17 = 11.7647: both print 11.76.
    const result = rankStatAward(
      rule({ metric: "bowlingAverage" }),
      [
        line("Second", { wickets: 17, runsConceded: 200, ballsBowled: 300 }),
        line("First", { wickets: 21, runsConceded: 247, ballsBowled: 360 }),
      ],
      10,
    );
    expect(names(result.winners)).toEqual(["First"]);
    expect(result.candidates.map((c) => c.place)).toEqual([1, 2]);
  });

  it("still shares an award between truly level averages", () => {
    const result = rankStatAward(
      rule({ metric: "battingAverage" }),
      [
        line("A", { runs: 300, innings: 10, notOuts: 0 }),
        line("B", { runs: 150, innings: 6, notOuts: 1 }),
      ],
      10,
    );
    expect(names(result.winners).sort()).toEqual(["A", "B"]);
  });

  it("marks who is in the group the winner came from", () => {
    const result = rankStatAward(
      rule({ metric: "battingAverage", minGames: 5 }),
      [
        line("Regular", { runs: 250, innings: 10, games: 10 }),
        line("Cameo", { runs: 90, innings: 1, games: 1 }),
      ],
      10,
    );
    expect(result.candidates.map((c) => [c.name, c.inPool])).toEqual([
      ["Regular", true],
      ["Cameo", false],
    ]);
  });
});

describe("isGeneratedStatLine", () => {
  it("knows its own lines from an admin's words", () => {
    expect(isGeneratedStatLine("420 runs @ 42.00 · HS 88 · 12 innings · 12 games")).toBe(true);
    expect(isGeneratedStatLine("12 wickets @ 10.00 · 66.4 overs · 10 games")).toBe(true);
    expect(isGeneratedStatLine("1 run · 1 innings · 1 game")).toBe(true);
    expect(isGeneratedStatLine("14 votes")).toBe(true);
    expect(isGeneratedStatLine("14 votes · 320 runs @ 32.00 · HS 77 · 12 games")).toBe(true);
    expect(isGeneratedStatLine("14 votes and a great season")).toBe(false);
    expect(isGeneratedStatLine("My own line")).toBe(false);
    expect(isGeneratedStatLine("612 runs and a hundred in the final")).toBe(false);
  });
});
