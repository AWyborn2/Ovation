import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type * as ApiClient from "@workspace/api-client-react";
import type { VoteCount } from "@workspace/api-client-react";
import { VoteCountRounds } from "./vote-count-rounds";

const state = vi.hoisted(() => ({ set: (() => {}) as unknown as Mock }));

vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof ApiClient>()),
  getListVoteCountMatchesQueryKey: () => ["matches"],
  useListVoteCountMatches: () => ({
    data: [
      { id: 11, label: "Round 1 · v Mandurah · 13/12/2025" },
      { id: 12, label: "Round 2 · v Pinjarra · 20/12/2025 · abandoned" },
    ],
  }),
  useSetVoteCountRoundMatches: () => ({ isPending: false, mutate: state.set }),
}));

const link = (
  label: string,
  status: string,
  matchId: number | null,
  note: string | null,
  chosen = false,
) => ({ round: label, label, matchId, status, note, chosen });

const count = {
  id: 9,
  awardId: 5,
  awardTitle: "Club Medal",
  season: 2025,
  grade: "B Grade",
  rounds: ["R1", "R2", "R3", "R4"],
  rows: [{ name: "A One", votes: [3, 0, null, 2] }],
  roundLinks: [
    link("Round 1", "played", 11, "v Mandurah · 13/12/2025"),
    link("Round 2", "abandoned", 12, "v Pinjarra · 20/12/2025 · abandoned"),
    link("Round 3", "bye", null, "Bye, no match", true),
    link("Round 4", "unlinked", null, null),
  ],
  updatedAt: "2026-01-01T00:00:00Z",
} as unknown as VoteCount;

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VoteCountRounds count={count} onChanged={() => {}} />
    </QueryClientProvider>,
  );

describe("VoteCountRounds", () => {
  beforeEach(() => {
    state.set = vi.fn();
  });

  it("says why each round without votes has none, before anything is opened", () => {
    show();
    expect(
      screen.getByText("No votes: Round 2 (Abandoned (washout)), Round 3 (Bye, no match)"),
    ).toBeInTheDocument();
  });

  it("lists every round with its match, and keeps earlier picks when one is changed", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Rounds and matches" }));
    expect(screen.getByText("v Mandurah · 13/12/2025")).toBeInTheDocument();
    expect(screen.getByLabelText("Match for Round 3")).toHaveValue("0");
    expect(screen.getByLabelText("Match for Round 1")).toHaveValue("auto");

    fireEvent.change(screen.getByLabelText("Match for Round 4"), { target: { value: "12" } });
    expect(state.set.mock.calls[0][0]).toEqual({
      countId: 9,
      data: { matchIds: [null, null, 0, 12] },
    });
  });
});
