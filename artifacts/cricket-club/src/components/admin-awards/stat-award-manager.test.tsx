import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type * as ApiClient from "@workspace/api-client-react";
import type { Award, StatAwardCandidate, StatAwardRule } from "@workspace/api-client-react";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { StatAwardManager } from "./stat-award-manager";
import { StatRuleFields } from "./stat-rule-fields";

const state = vi.hoisted(() => ({
  candidates: [] as unknown[],
  mutate: (() => {}) as unknown as Mock,
}));

vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof ApiClient>()),
  getGetStatAwardLeaderboardQueryKey: () => ["stat"],
  useGetStatAwardLeaderboard: () => ({
    isLoading: false,
    isError: false,
    refetch: () => {},
    data: {
      awardId: 1,
      season: 2025,
      grade: "B Grade",
      teamGames: 14,
      gamesNeeded: 5,
      tier: "qualified",
      explanation: "Ranked by batting average among players who meet the rule.",
      candidates: state.candidates,
    },
  }),
  useFinaliseStatAward: () => ({ isPending: false, mutate: state.mutate }),
}));

const rule: StatAwardRule = {
  metric: "battingAverage",
  includeFinals: false,
  minGamesPercent: 33.34,
  minGames: null,
  minRuns: 150,
  minWickets: null,
  fallback: "aggregate",
};
const candidate = (over: Partial<StatAwardCandidate>): StatAwardCandidate => ({
  key: "p:1",
  place: 1,
  playerId: 1,
  name: "Sam Steady",
  games: 12,
  innings: 12,
  notOuts: 2,
  runs: 400,
  wickets: 0,
  runsConceded: 0,
  value: 40,
  valueLabel: "40.00",
  battingAverage: 40,
  bowlingAverage: null,
  qualified: true,
  reasons: [],
  statLine: "400 runs @ 40.00 · 12 innings · 12 games",
  suggested: true,
  ...over,
});
const award = (winners: Award["winners"] = []): Award =>
  ({
    id: 1,
    key: "b-bat-avg",
    title: "B Grade Batting Average",
    description: "",
    displayOrder: 0,
    votingEnabled: false,
    mechanism: "stat",
    published: false,
    pointsGrade: "B Grade",
    statRule: rule,
    winners,
  }) as Award;

function show(a: Award, changed = () => {}) {
  return render(
    <ConfirmProvider>
      <StatAwardManager award={a} onAwardChanged={changed} />
    </ConfirmProvider>,
  );
}

describe("StatAwardManager", () => {
  beforeEach(() => {
    state.mutate = vi.fn();
    state.candidates = [
      candidate({}),
      candidate({
        key: "p:2",
        place: 2,
        playerId: 2,
        name: "Cam Cameo",
        qualified: false,
        suggested: false,
        reasons: ["Played 2 games, needs 5"],
        statLine: "170 runs @ 170.00 · 2 innings · 2 games",
      }),
    ];
  });

  it("shows the ranking, who qualifies and why not", () => {
    show(award());
    expect(screen.getByText(/14 games played, so a player needs 5\./)).toBeInTheDocument();
    expect(screen.getByText("Suggested")).toBeInTheDocument();
    expect(screen.getByText("Played 2 games, needs 5")).toBeInTheDocument();
    expect(screen.getByText("400 runs @ 40.00 · 12 innings · 12 games")).toBeInTheDocument();
  });

  it("records the suggested winner in one click", () => {
    show(award());
    fireEvent.click(screen.getByRole("button", { name: "Record Sam Steady as the winner" }));
    expect(state.mutate.mock.calls[0][0]).toMatchObject({
      id: 1,
      data: { candidateKeys: ["p:1"] },
    });
  });

  it("records someone else from the list when the admin chooses", () => {
    show(award());
    fireEvent.click(screen.getByRole("button", { name: "Record Cam Cameo instead" }));
    expect(state.mutate.mock.calls[0][0].data.candidateKeys).toEqual(["p:2"]);
  });

  it("asks before replacing a winner already recorded for the season", async () => {
    const season =
      new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1;
    show(
      award([
        { id: 9, awardId: 1, season, name: "Old Winner", displayOrder: 0, published: false },
      ] as Award["winners"]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Record Sam Steady as the winner" }));
    expect(await screen.findByText(/Old Winner is recorded/)).toBeInTheDocument();
    expect(state.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await vi.waitFor(() => expect(state.mutate).toHaveBeenCalled());
  });

  it("says what to do when the award has no rule yet", () => {
    show({ ...award(), statRule: null });
    expect(screen.getByText(/Set this award's grade and rule above/)).toBeInTheDocument();
  });
});

describe("StatRuleFields", () => {
  it("switches the minimum between runs and wickets with the measure", () => {
    const onChange = vi.fn();
    const { rerender } = render(<StatRuleFields rule={rule} onChange={onChange} problem={null} />);
    expect(screen.getByLabelText("Minimum runs for the season")).toHaveValue(150);
    fireEvent.change(screen.getByLabelText("Decided on"), { target: { value: "wickets" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...rule, metric: "wickets" });
    rerender(
      <StatRuleFields rule={{ ...rule, metric: "wickets" }} onChange={onChange} problem={null} />,
    );
    fireEvent.change(screen.getByLabelText("Minimum wickets for the season"), {
      target: { value: "15" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ ...rule, metric: "wickets", minWickets: 15 });
  });

  it("offers a third of the games as a plain choice and shows a problem", () => {
    const onChange = vi.fn();
    render(<StatRuleFields rule={rule} onChange={onChange} problem="Something is wrong." />);
    expect(screen.getByLabelText("Games played (share of the season)")).toHaveValue("33.34");
    fireEvent.change(screen.getByLabelText("Games played (share of the season)"), {
      target: { value: "50" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ ...rule, minGamesPercent: 50 });
    expect(screen.getByText("Something is wrong.")).toBeInTheDocument();
  });
});
