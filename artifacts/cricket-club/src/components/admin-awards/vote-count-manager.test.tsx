import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type * as ApiClient from "@workspace/api-client-react";
import type { Award } from "@workspace/api-client-react";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { VoteCountManager } from "./vote-count-manager";

const state = vi.hoisted(() => ({
  counts: [] as unknown[],
  parse: (() => {}) as unknown as Mock,
  save: (() => {}) as unknown as Mock,
  finalise: (() => {}) as unknown as Mock,
}));

vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof ApiClient>()),
  getListVoteCountsQueryKey: () => ["counts"],
  useListVoteCounts: () => ({ isLoading: false, data: state.counts }),
  useParseVoteCountFile: () => ({ isPending: false, mutate: state.parse }),
  useSaveVoteCount: () => ({ isPending: false, mutateAsync: state.save }),
  useDeleteVoteCount: () => ({ isPending: false, mutate: vi.fn() }),
  useFinaliseVoteCount: () => ({ isPending: false, mutate: state.finalise }),
}));

const award = { id: 5, title: "Club Medal", mechanism: "count", winners: [] } as unknown as Award;
const sheet = (name: string) => ({
  name,
  rounds: ["R1", "R2"],
  rows: [
    { name: "A One", votes: [3, 2] },
    { name: "B Two", votes: [2, 0] },
  ],
  warnings: name === "A Grade" ? ["B Two: the sheet says 5 votes, the rounds add up to 2."] : [],
});

function show() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmProvider>
        <VoteCountManager award={award} onAwardChanged={() => {}} />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("VoteCountManager", () => {
  beforeEach(() => {
    state.counts = [];
    state.save = vi.fn().mockResolvedValue({});
    state.finalise = vi.fn();
    state.parse = vi.fn((_vars, opts) =>
      opts.onSuccess({ sheets: [sheet("A Grade"), sheet("B Grade")], skipped: ["Tally"] }),
    );
  });

  it("shows what was read before anything is saved, then saves the ticked sheets", async () => {
    show();
    const file = new File(["x"], "medal.xlsx");
    fireEvent.change(screen.getByLabelText(/Upload the count spreadsheet/), {
      target: { files: [file] },
    });
    expect(state.parse.mock.calls[0][0]).toMatchObject({ id: 5, data: { file } });
    expect(screen.getAllByText("Leaders: A One 5, B Two 2")).toHaveLength(2);
    expect(screen.getByText(/the sheet says 5 votes/)).toBeInTheDocument();
    expect(screen.getByText(/Left out \(no PLAYERS column\): Tally/)).toBeInTheDocument();
    expect(state.save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("Include B Grade"));
    fireEvent.change(screen.getByLabelText("Grade name for A Grade"), {
      target: { value: "First Grade" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 count" }));
    await vi.waitFor(() => expect(state.save).toHaveBeenCalledTimes(1));
    expect(state.save.mock.calls[0][0]).toMatchObject({
      id: 5,
      data: { grade: "First Grade", rounds: ["R1", "R2"] },
    });
  });

  it("will not save two sheets under one grade name", () => {
    show();
    fireEvent.change(screen.getByLabelText(/Upload the count spreadsheet/), {
      target: { files: [new File(["x"], "medal.xlsx")] },
    });
    fireEvent.change(screen.getByLabelText("Grade name for B Grade"), {
      target: { value: "a grade" },
    });
    expect(screen.getByText("Two sheets have the same grade name.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save 2 counts" })).toBeDisabled();
  });

  it("records a saved count's leader after a confirm", async () => {
    state.counts = [
      {
        id: 9,
        awardId: 5,
        awardTitle: "Club Medal",
        season: 2025,
        grade: "A Grade",
        ...sheet("x"),
      },
    ];
    show();
    expect(screen.getByText(/2 rounds · A One 5, B Two 2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Record the A Grade winner" }));
    expect(await screen.findByText(/A One led the A Grade count with 5 votes/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Record winner" }));
    await vi.waitFor(() => expect(state.finalise).toHaveBeenCalled());
    expect(state.finalise.mock.calls[0][0]).toEqual({ countId: 9, data: { names: ["A One"] } });
  });
});
