import { describe, expect, it } from "vitest";
import {
  cleanVoteName,
  parseVoteSheet,
  voteCountLeaders,
  voteCountRounds,
  voteRoundLabel,
  linkVoteRounds,
  parseVoteRoundRef,
  type VoteRoundMatch,
} from "./vote-count";

describe("parseVoteSheet", () => {
  it("reads a PlayHQ export: title row, VOTES first, a Total row", () => {
    const sheet = parseVoteSheet([
      ["Wyllie Medal"],
      ["PLAYERS", "VOTES", "R1", "R2", "R3", "GF"],
      ["Sam Example", "8", "3", "0", "2", "3"],
      ["Alex Sample *", "5", "2", "0", "3", "0"],
      ["Total", "13", "5", "0", "5", "3"],
    ])!;
    // R2: nobody polled. The round is kept, so it can say why (a bye, a washout).
    expect(sheet.rounds).toEqual(["R1", "R2", "R3", "GF"]);
    expect(sheet.rows).toEqual([
      { name: "Sam Example", votes: [3, 0, 2, 3] },
      { name: "Alex Sample", votes: [2, 0, 3, 0] },
    ]);
    expect(sheet.warnings).toEqual([
      "1 round has no votes (a bye, a washout or a forfeit). It is kept, with no slide on the night.",
    ]);
  });

  it("ignores unnamed subtotal columns, mid-sheet Total rows and blank rows", () => {
    const sheet = parseVoteSheet([
      ["PLAYERS", "R1", "R2", "", "R3", "", ""],
      ["Total", "6", "6", "12", "6", "", "18"],
      ["A One", "3", "3", "6", "", "", "6"],
      [],
      ["B Two", "3", "0", "3", "3", "", "5"],
      ["C None", "0", "0", "0", "0", "", "0"],
    ])!;
    expect(sheet.rounds).toEqual(["R1", "R2", "R3"]);
    expect(sheet.rows.map((r) => r.name)).toEqual(["A One", "B Two"]);
    // The trailing unnamed column is the sheet's total: B Two's is wrong. The
    // subtotal column in the middle is not counted, and the admin is told.
    expect(sheet.warnings).toEqual([
      "1 column with no heading holds numbers and was not counted (usually a subtotal). Give a column a heading if it is a round.",
      "B Two: the sheet says 5 votes, the rounds add up to 6.",
    ]);
  });

  it("reads a dash as no match and keeps a club's own round labels", () => {
    const sheet = parseVoteSheet([
      ["PLAYERS", "Match Day 1", "Match Day 2 (T20 Rd 1)", "Final Tally"],
      ["A One", "-", "3", "3"],
      ["B Two", "-", "2", "2"],
    ])!;
    expect(sheet.rounds).toEqual(["Match Day 1", "Match Day 2 (T20 Rd 1)"]);
    expect(sheet.rows[0]).toEqual({ name: "A One", votes: [null, 3] });
  });

  it("adds a repeated player together and says so", () => {
    const sheet = parseVoteSheet([
      ["PLAYERS", "R1", "R2"],
      ["A One", "3", "0"],
      ["a one", "0", "2"],
    ])!;
    expect(sheet.rows).toEqual([{ name: "A One", votes: [3, 2] }]);
    expect(sheet.warnings[0]).toMatch(/twice/);
  });

  it("leaves a rank or games column out of the votes, and says when part votes are rounded", () => {
    const sheet = parseVoteSheet([
      ["Rank", "PLAYERS", "Games", "R1", "R2"],
      ["1", "A One", "12", "3", "1.5"],
      ["2", "B Two", "10", "2", "1.5"],
    ])!;
    expect(sheet.rounds).toEqual(["R1", "R2"]);
    expect(sheet.rows[0]).toEqual({ name: "A One", votes: [3, 2] });
    expect(sheet.warnings).toContain("A One: part votes were rounded to whole votes.");
  });

  it("returns null for a sheet with no PLAYERS header", () => {
    expect(
      parseVoteSheet([
        ["A One", "7"],
        ["B Two", "6"],
      ]),
    ).toBeNull();
  });
});

describe("labels and names", () => {
  it("spells out round codes", () => {
    expect(voteRoundLabel("R12")).toBe("Round 12");
    expect(voteRoundLabel("FR1")).toBe("Finals Round 1");
    expect(voteRoundLabel("PF")).toBe("Preliminary Final");
    expect(voteRoundLabel("GF")).toBe("Grand Final");
    expect(voteRoundLabel("Match Day 3")).toBe("Match Day 3");
    expect(voteRoundLabel("T20 R1")).toBe("T20 Round 1");
    expect(voteRoundLabel("T20 SF")).toBe("T20 Semi Final");
  });
  it("drops a scorer's star", () => {
    expect(cleanVoteName("  Jo   Phelps * ")).toBe("Jo Phelps");
  });
});

describe("voteCountRounds", () => {
  const rows = [
    { name: "A One", votes: [3, 0, 3] },
    { name: "B Two", votes: [2, 3, 0] },
    { name: "C Three", votes: [1, 3, null] },
  ];
  const rounds = voteCountRounds(["R1", "R2", "GF"], rows, 2);

  it("lists who polled each round, most votes first", () => {
    expect(rounds[1].votes).toEqual([
      { name: "B Two", votes: 3 },
      { name: "C Three", votes: 3 },
    ]);
    expect(rounds[2].final).toBe(true);
  });

  it("builds the ladder after each round with where each player came from", () => {
    expect(rounds[0].ladder).toEqual([
      { name: "A One", total: 3, rank: 1, previousIndex: null, gained: 3 },
      { name: "B Two", total: 2, rank: 2, previousIndex: null, gained: 2 },
    ]);
    // After round 2: B Two 5, C Three 4, A One 3. Top 2 only.
    expect(rounds[1].ladder).toEqual([
      { name: "B Two", total: 5, rank: 1, previousIndex: 1, gained: 3 },
      { name: "C Three", total: 4, rank: 2, previousIndex: null, gained: 3 },
    ]);
    expect(rounds[1].dropped).toEqual([{ name: "A One", total: 3, previousIndex: 0 }]);
    expect(rounds[2].ladder[0]).toMatchObject({ name: "A One", total: 6, rank: 1 });
  });

  it("shares a rank and the medal between level players", () => {
    const level = [
      { name: "A", votes: [3] },
      { name: "B", votes: [3] },
      { name: "C", votes: [1] },
    ];
    expect(voteCountRounds(["R1"], level)[0].ladder.map((e) => e.rank)).toEqual([1, 1, 3]);
    expect(voteCountLeaders(level).map((l) => l.name)).toEqual(["A", "B"]);
  });
});

describe("linking rounds to matches", () => {
  const match = (over: Partial<VoteRoundMatch> & { id: number }): VoteRoundMatch => ({
    round: null,
    stage: null,
    competition: "B Grade",
    opponent: "Mandurah",
    matchDate: "2025-12-13",
    abandoned: false,
    result: "Won",
    ...over,
  });
  const matches = [
    match({ id: 1, round: 1 }),
    match({ id: 2, round: 2, abandoned: true, result: null, opponent: "Pinjarra" }),
    match({ id: 4, round: 4, result: "Won on forfeit" }),
    match({ id: 11, round: 1, competition: "T20: B Grade", opponent: "Waroona" }),
    match({ id: 12, stage: "Semi Final", competition: "T20: B Grade" }),
    match({ id: 13, stage: "Grand Final", competition: "T20: B Grade" }),
  ];

  it("reads what a heading says about its match", () => {
    expect(parseVoteRoundRef("R7")).toEqual({ t20: false, round: 7, stage: null });
    expect(parseVoteRoundRef("T20 SF")).toEqual({ t20: true, round: null, stage: "Semi Final" });
    expect(parseVoteRoundRef("Match Day 8 (T20 Rd 1)")).toEqual({
      t20: true,
      round: 1,
      stage: null,
    });
    expect(parseVoteRoundRef("Match Day 12 (B-E Round 8)")).toEqual({
      t20: false,
      round: 8,
      stage: null,
    });
    expect(parseVoteRoundRef("Match Day 2")).toBeNull();
  });

  it("finds each round's match in its own competition, and says why a round had no votes", () => {
    const links = linkVoteRounds(
      ["R1", "R2", "R3", "R4", "T20 R1", "T20 SF", "T20 F", "Gala"],
      matches,
    );
    expect(links.map((l) => [l.matchId, l.status, l.note])).toEqual([
      [1, "played", "v Mandurah · 13/12/2025"],
      [2, "abandoned", "v Pinjarra · 13/12/2025 · abandoned"],
      [null, "bye", "Bye, no match"],
      [4, "forfeit", "v Mandurah · 13/12/2025 · forfeit"],
      [11, "played", "v Waroona · 13/12/2025"],
      [12, "played", "v Mandurah · 13/12/2025"],
      [13, "played", "v Mandurah · 13/12/2025"],
      [null, "unlinked", null],
    ]);
    expect(links.every((l) => !l.chosen)).toBe(true);
  });

  it("takes an admin's own pick over the heading, and guesses nothing without matches", () => {
    const links = linkVoteRounds(["R1", "R2", "R3"], matches, [4, 0, null]);
    expect(links.map((l) => [l.matchId, l.status, l.chosen])).toEqual([
      [4, "forfeit", true],
      [null, "bye", true],
      [null, "bye", false],
    ]);
    // A pick that is no longer one of the club's matches falls back to the heading.
    expect(linkVoteRounds(["R1"], matches, [999])[0]).toMatchObject({ matchId: 1, chosen: false });
    expect(linkVoteRounds(["R3"], [])[0]).toMatchObject({ status: "unlinked" });
  });

  it("calls a round a bye only when it had no votes and the season went on past it", () => {
    // R3 has votes: the match is missing from the records, not a bye.
    expect(linkVoteRounds(["R3"], matches, null, [true])[0]).toMatchObject({ status: "unlinked" });
    // R15 is past the last match played: an unused column, not a bye.
    expect(linkVoteRounds(["R15"], matches, null, [false])[0]).toMatchObject({
      status: "unlinked",
    });
  });

  it("reads a forfeit or a cancellation from the match's status, and plain rounds in a T20 grade", () => {
    const t20Only = [
      match({ id: 21, round: 1, competition: "Ladies T20", status: "FORFEIT", result: "Won" }),
      match({ id: 22, round: 2, competition: "Ladies T20", status: "CANCELLED", result: null }),
    ];
    expect(linkVoteRounds(["R1", "R2"], t20Only).map((l) => [l.matchId, l.status, l.note])).toEqual(
      [
        [21, "forfeit", "v Mandurah · 13/12/2025 · forfeit"],
        [22, "abandoned", "v Mandurah · 13/12/2025 · cancelled"],
      ],
    );
  });
});
