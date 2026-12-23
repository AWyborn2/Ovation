import { describe, expect, it } from "vitest";
import { isGamesMilestone, milestoneCareerLines, thousands } from "./milestone-career";

const games = (over: Record<string, unknown> = {}) =>
  milestoneCareerLines({
    milestoneLabel: "Career Games",
    careerRuns: 4812,
    careerWickets: 187,
    careerCatches: 96,
    careerHighScore: "142*",
    careerBestBowling: "6/23",
    ...over,
  });

describe("which milestones are games milestones", () => {
  it("names games, whatever the card calls it", () => {
    for (const label of ["Games", "Career Games", "Club Games", "A Grade Games", "games played"])
      expect(isGamesMilestone(label), label).toBe(true);
  });
  it("not runs, wickets, dismissals or nothing", () => {
    for (const label of ["Runs", "Career Runs", "Wickets", "Career Dismissals", "", null])
      expect(isGamesMilestone(label), String(label)).toBe(false);
  });
});

describe("the career stats line", () => {
  it("reads runs, wickets and catches with thousands separators, and the bests", () => {
    expect(games()).toEqual({
      statsLine: "4,812 runs · 187 wickets · 96 catches",
      bestLine: "HS 142* · BB 6/23",
    });
  });

  it("a runs or wickets milestone shows nothing: it already leads with its stat", () => {
    const none = { statsLine: "", bestLine: "" };
    expect(games({ milestoneLabel: "Career Runs" })).toEqual(none);
    expect(games({ milestoneLabel: "Wickets" })).toEqual(none);
    expect(games({ milestoneLabel: "Career Dismissals" })).toEqual(none);
  });

  it("a junior card shows nothing (senior club totals never reach one)", () => {
    expect(games({ junior: true })).toEqual({ statsLine: "", bestLine: "" });
  });

  describe("drop rules", () => {
    it("drops a zero or empty part: a bowler with no runs shows wickets only", () => {
      expect(games({ careerRuns: 0, careerCatches: null, careerHighScore: null }).statsLine).toBe(
        "187 wickets",
      );
      expect(games({ careerWickets: "" }).statsLine).toBe("4,812 runs · 96 catches");
    });

    it("drops the whole line when every part is empty or zero", () => {
      expect(
        games({
          careerRuns: 0,
          careerWickets: null,
          careerCatches: 0,
          careerHighScore: "",
          careerBestBowling: null,
        }),
      ).toEqual({ statsLine: "", bestLine: "" });
      expect(milestoneCareerLines({ milestoneLabel: "Games" })).toEqual({
        statsLine: "",
        bestLine: "",
      });
    });

    it("drops a high score of 0 and a best bowling with no wicket", () => {
      expect(games({ careerHighScore: "0*", careerBestBowling: "0/12" }).bestLine).toBe("");
      expect(games({ careerBestBowling: null }).bestLine).toBe("HS 142*");
      expect(games({ careerHighScore: null }).bestLine).toBe("BB 6/23");
    });

    it("ignores a value that isn't a figure", () => {
      expect(games({ careerRuns: "lots", careerBestBowling: "six for" })).toEqual({
        statsLine: "187 wickets · 96 catches",
        bestLine: "HS 142*",
      });
    });
  });

  it("says one run, one wicket, one catch", () => {
    expect(games({ careerRuns: 1, careerWickets: 1, careerCatches: 1 }).statsLine).toBe(
      "1 run · 1 wicket · 1 catch",
    );
  });

  it("accepts typed figures with separators", () => {
    expect(games({ careerRuns: "12,345" }).statsLine).toBe(
      "12,345 runs · 187 wickets · 96 catches",
    );
  });

  describe("keeper rule", () => {
    it("with any stumpings, counts dismissals (catches + stumpings)", () => {
      expect(games({ careerCatches: 96, careerStumpings: 21 }).statsLine).toBe(
        "4,812 runs · 187 wickets · 117 dismissals",
      );
      expect(games({ careerCatches: 0, careerStumpings: 1 }).statsLine).toBe(
        "4,812 runs · 187 wickets · 1 dismissal",
      );
    });
    it("with none, counts catches", () => {
      expect(games({ careerStumpings: 0 }).statsLine).toBe("4,812 runs · 187 wickets · 96 catches");
    });
  });

  it("uses no em dashes", () => {
    const { statsLine, bestLine } = games({ careerStumpings: 3 });
    expect(`${statsLine}${bestLine}`).not.toMatch(/\u2014/);
  });
});

describe("thousands", () => {
  it("groups by threes", () => {
    expect(thousands(0)).toBe("0");
    expect(thousands(999)).toBe("999");
    expect(thousands(1000)).toBe("1,000");
    expect(thousands(1234567)).toBe("1,234,567");
  });
});
