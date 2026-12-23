import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { renderAt } from "../test/render";
import AwardsNightShowPage from "./awards-night-show";
import { useShowSync } from "@/components/awards-night/use-show-sync";

const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";

const slide = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  awardId: null,
  heading: null,
  body: null,
  notes: "",
  skip: false,
  ...extra,
});

const show = {
  title: "Seaview CC 2026/27 Awards Night",
  season: 2026,
  eventDate: "2027-03-20",
  venue: "Clubrooms",
  status: "ready",
  slides: [
    slide("s1", "title", {
      heading: "Seaview CC 2026/27 Awards Night",
      notes: "Welcome everyone.",
    }),
    slide("s2", "reveal", { awardId: 11, notes: "Read the citation slowly." }),
    slide("s3", "thanks", { heading: "Thank you" }),
  ],
  awards: [
    {
      id: 11,
      title: "Club Champion",
      category: "Club awards",
      sponsorId: null,
      presenterName: "The President",
      winners: [
        {
          id: 90,
          season: 2026,
          name: "Sam Star",
          displayOrder: 0,
          citation: "Best all-rounder.",
          photoUrl: null,
          statLineOverride: null,
        },
      ],
      nominees: [],
    },
  ],
};

function installShowApi(status = 200) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url.includes("/awards-night-show/") || url.includes("/show")) {
        return new Response(JSON.stringify(status === 200 ? show : { error: "Not found" }), {
          status,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("Awards night show", () => {
  it("runs the presenter view: notes, the winner before the reveal, keys move on", async () => {
    installShowApi();
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}?view=presenter`);
    expect(await screen.findByText("Welcome everyone.")).toBeInTheDocument();
    expect(screen.getByText(/slide 1 of 3/)).toBeInTheDocument();

    // A clicker's Page Down: the reveal's build-up, with the name for the MC only.
    fireEvent.keyDown(window, { key: "PageDown" });
    expect(await screen.findByText("Read the citation slowly.")).toBeInTheDocument();
    expect(screen.getByText("Next click reveals: Sam Star")).toBeInTheDocument();
    expect(screen.getByText(/presented by The President/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(screen.queryByText(/Next click reveals/)).not.toBeInTheDocument());

    // Blank, then back.
    fireEvent.keyDown(window, { key: "b" });
    expect(await screen.findByText(/screen blanked/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "PageDown" });
    await waitFor(() => expect(screen.queryByText(/screen blanked/)).not.toBeInTheDocument());

    fireEvent.keyDown(window, { key: "PageUp" });
    fireEvent.keyDown(window, { key: "PageUp" });
    expect(await screen.findByText("Welcome everyone.")).toBeInTheDocument();
  });

  it("never prints the notes or the coming winner on the audience screen", async () => {
    installShowApi();
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}`);
    expect(await screen.findByTestId("audience-screen")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "PageDown" });
    expect(screen.queryByText("Read the citation slowly.")).not.toBeInTheDocument();
    expect(screen.queryByText(/Next click reveals/)).not.toBeInTheDocument();
  });

  it("explains a link that doesn't work", async () => {
    installShowApi(404);
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}`);
    expect(await screen.findByText(/This presenter link isn't working/)).toBeInTheDocument();
  });

  it("rehearses from the admin route, marked as a rehearsal", async () => {
    const calls = installShowApi();
    renderAt(<AwardsNightShowPage />, "/admin/awards-night/7/rehearse?view=presenter");
    expect(await screen.findByText("Rehearsal")).toBeInTheDocument();
    expect(calls.some((u) => u.includes("/api/awards-nights/7/show"))).toBe(true);
  });

  it("keeps the presenter view and the screen on the same step", async () => {
    const a = renderHook(() => useShowSync("ovation-awards-night:test"));
    const b = renderHook(() => useShowSync("ovation-awards-night:test"));
    act(() => a.result.current[1]({ step: 3, blank: false }));
    await waitFor(() => expect(b.result.current[0]).toEqual({ step: 3, blank: false }));
    // A window that opens late asks where the show is.
    const c = renderHook(() => useShowSync("ovation-awards-night:test"));
    await waitFor(() => expect(c.result.current[0]).toEqual({ step: 3, blank: false }));
    a.unmount();
    b.unmount();
    c.unmount();
  });
});
