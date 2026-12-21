import { describe, expect, it } from "vitest";
import { planRestage, type RestageRow } from "./central-project";

const row = (over: Partial<RestageRow>): RestageRow => ({
  match_id: 1,
  round: "Finals Week 1",
  is_finals_round: true,
  stage: "Grand Final",
  flag: true,
  last: true,
  ...over,
});

describe("planRestage", () => {
  it("changes nothing while the stored flag and stage still hold", () => {
    expect(planRestage([row({})])).toEqual([]);
  });

  it("drops the Grand Final from a round that is no longer the last finals round", () => {
    expect(planRestage([row({ last: false })])).toEqual([
      { matchId: 1, isFinalsRound: true, stage: null },
    ]);
  });

  it("fills a match projected before the round list was known", () => {
    expect(
      planRestage([row({ round: "Round 16", is_finals_round: null, stage: null, last: true })]),
    ).toEqual([{ matchId: 1, isFinalsRound: true, stage: "Grand Final" }]);
  });

  it("leaves a match alone when its round isn't in the list", () => {
    expect(planRestage([row({ flag: null, last: null, stage: null })])).toEqual([]);
  });
});
