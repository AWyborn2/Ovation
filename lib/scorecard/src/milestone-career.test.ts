import { describe, expect, it } from "vitest";
import {
  STATS_ROW_TIGHT_CHARS,
  isGamesMilestone,
  milestoneCareerLines,
  milestonePremierships,
  milestoneStatsLine,
  milestoneStatsRow,
  milestoneTierRepeats,
  thousands,
} from "./milestone-career";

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

describe("the stats row (Dec 2026)", () => {
  const ash = {
    milestoneLabel: "Career Games",
    careerRuns: 2454,
    careerWickets: 4,
    careerCatches: 140,
    careerStumpings: 14,
    careerHighScore: "107*",
    careerBestBowling: "3/49",
  };
  const row = (over: Record<string, unknown> = {}) =>
    milestoneStatsRow({ ...ash, ...over }).map((c) => `${c.label} ${c.value}`);

  it("Ash's row: every column, in order, catches and stumpings apart", () => {
    expect(row()).toEqual(["RUNS 2,454", "WKTS 4", "CTS 140", "ST 14", "HS 107*", "BB 3/49"]);
    expect(milestoneStatsLine(milestoneStatsRow(ash))).toBe(
      "RUNS 2,454 · WKTS 4 · CTS 140 · ST 14 · HS 107* · BB 3/49",
    );
  });

  it("drops a column with no value (blank, 0, 0*, no wicket)", () => {
    expect(
      row({
        careerWickets: 0,
        careerCatches: null,
        careerHighScore: "0*",
        careerBestBowling: "0/12",
      }),
    ).toEqual(["RUNS 2,454", "ST 14"]);
    expect(row({ careerRuns: "", careerWickets: "" })).toEqual([
      "CTS 140",
      "ST 14",
      "HS 107*",
      "BB 3/49",
    ]);
  });

  it("ST only when the player has a stumping", () => {
    expect(row({ careerStumpings: 0 })).not.toContainEqual(expect.stringMatching(/^ST /));
    expect(row({ careerStumpings: null })).not.toContainEqual(expect.stringMatching(/^ST /));
    expect(row({ careerStumpings: 1 })).toContain("ST 1");
  });

  it("HS and BB drop first when the row is crowded: BB, then HS", () => {
    const keeper = {
      careerRuns: 12345,
      careerWickets: 1234,
      careerCatches: 456,
      careerStumpings: 78,
      careerHighScore: "287*",
      careerBestBowling: "10/100",
    };
    // 26 characters: BB goes, and the 20 left fit.
    expect(row(keeper)).toEqual(["RUNS 12,345", "WKTS 1,234", "CTS 456", "ST 78", "HS 287*"]);
    // Still crowded without BB: HS goes too; the totals always stay.
    expect(row({ ...keeper, careerCatches: 4567, careerStumpings: 789 })).toEqual([
      "RUNS 12,345",
      "WKTS 1,234",
      "CTS 4,567",
      "ST 789",
    ]);
    // Ash's row is 19 characters: nothing drops.
    expect(milestoneStatsRow(ash).reduce((n, c) => n + c.value.length, 0)).toBeLessThanOrEqual(
      STATS_ROW_TIGHT_CHARS,
    );
  });

  it("no row on a runs or wickets milestone, or on a junior card", () => {
    expect(row({ milestoneLabel: "Career Runs" })).toEqual([]);
    expect(row({ milestoneLabel: "Wickets" })).toEqual([]);
    expect(row({ junior: true })).toEqual([]);
  });
});

describe("the tier label that only repeats the milestone", () => {
  it("every senior games milestone", () => {
    expect(milestoneTierRepeats({ milestoneLabel: "Career Games", tierLabel: "200 Games" })).toBe(
      true,
    );
    expect(milestoneTierRepeats({ milestoneLabel: "Games", tierLabel: "Club Milestone" })).toBe(
      true,
    );
  });
  it("a runs or wickets tier naming the milestone's own number", () => {
    const runs = { milestoneLabel: "Career Runs", threshold: 5000, currentValue: 5012 };
    expect(milestoneTierRepeats({ ...runs, tierLabel: "5000 Runs" })).toBe(true);
    expect(milestoneTierRepeats({ ...runs, tierLabel: "5,000 Runs" })).toBe(true);
    expect(
      milestoneTierRepeats({ milestoneLabel: "Runs", tierLabel: "10K Runs", threshold: 10000 }),
    ).toBe(true);
    expect(milestoneTierRepeats({ ...runs, tierLabel: "Ten Thousand Club" })).toBe(false);
    expect(milestoneTierRepeats({ ...runs, tierLabel: "2500 Runs" })).toBe(false);
  });
  it("never on a junior card", () => {
    expect(
      milestoneTierRepeats({ junior: true, milestoneLabel: "Games", tierLabel: "50 Games" }),
    ).toBe(false);
  });
});

describe("the premierships line", () => {
  const prems = (over: Record<string, unknown>) =>
    milestonePremierships({ milestoneLabel: "Career Games", ...over });
  it("shows a count above 0, with its list", () => {
    expect(prems({ careerPremierships: 3, careerPremiershipList: " A Grade 2019/20 " })).toEqual({
      count: "3",
      list: "A Grade 2019/20",
    });
  });
  it("hides at 0, with none, off a games milestone and on a junior card", () => {
    const none = { count: "", list: "" };
    expect(prems({ careerPremierships: 0 })).toEqual(none);
    expect(prems({ careerPremierships: null })).toEqual(none);
    expect(prems({ careerPremierships: 2, milestoneLabel: "Career Runs" })).toEqual(none);
    expect(prems({ careerPremierships: 2, junior: true })).toEqual(none);
  });
});
