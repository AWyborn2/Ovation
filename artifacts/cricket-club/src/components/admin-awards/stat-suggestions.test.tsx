import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type * as ApiClient from "@workspace/api-client-react";
import { StatSuggestions } from "./stat-suggestions";

const leaders = vi.hoisted(() => ({
  runs: [] as Array<{ playerId: number; givenName: string; surname: string; value: number }>,
  wickets: [] as Array<{ playerId: number; givenName: string; surname: string; value: number }>,
}));

vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof ApiClient>()),
  getGetSeniorSeasonTopPerformersQueryKey: () => ["top"],
  useGetSeniorSeasonTopPerformers: () => ({
    isLoading: false,
    data: {
      season: 2026,
      seasonLabel: "2026/27",
      availableGrades: ["A Grade"],
      topRunScorers: leaders.runs,
      topWicketTakers: leaders.wickets,
    },
  }),
}));

describe("StatSuggestions", () => {
  it("offers the grade's top run scorer and wicket taker and passes the pick back", () => {
    leaders.runs = [{ playerId: 7, givenName: "Sam", surname: "Runs", value: 612 }];
    leaders.wickets = [{ playerId: 8, givenName: "Kit", surname: "Wickets", value: 31 }];
    const pick = vi.fn();
    render(<StatSuggestions grade="A Grade" season={2026} onPick={pick} />);
    expect(screen.getByText(/Suggested from A Grade stats, 2026\/27/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Use" })[1]);
    expect(pick).toHaveBeenCalledWith(leaders.wickets[0], "Kit Wickets");
  });

  it("never suggests a fill-in or an unlinked player", () => {
    leaders.runs = [{ playerId: 90_005, givenName: "Fill", surname: "In", value: 900 }];
    leaders.wickets = [{ playerId: 0, givenName: "No", surname: "Link", value: 40 }];
    const { container } = render(
      <StatSuggestions grade="A Grade" season={2026} onPick={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
