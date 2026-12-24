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

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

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

  it("never shows the notes or the coming winner on the audience screen", async () => {
    const calls = installShowApi();
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}`);
    const screenEl = await screen.findByTestId("audience-screen");
    // With no presenter view open, the screen waits a moment, blank, then starts.
    await waitFor(() => expect(screenEl.textContent).toContain("Seaview CC"), { timeout: 3000 });
    fireEvent.keyDown(window, { key: "PageDown" });
    await waitFor(() => expect(screenEl.textContent).toContain("Club Champion"));
    // The build-up: the coming winner's name is nowhere in the page, not even preloaded.
    expect(document.body.textContent).not.toContain("Sam Star");
    expect(document.body.textContent).not.toContain("Read the citation slowly.");
    // A held key doesn't race on to the winner.
    fireEvent.keyDown(window, { key: "PageDown", repeat: true });
    expect(document.body.textContent).not.toContain("Sam Star");
    // Clicking the TV window (to bring it forward) never moves the show.
    fireEvent.click(screenEl);
    expect(document.body.textContent).not.toContain("Sam Star");
    fireEvent.keyDown(window, { key: "PageDown" });
    await waitFor(() => expect(document.body.textContent).toContain("Sam Star"));
    // The public page never asks for the admin-only nominee list.
    expect(calls.some((u) => /\/awards\/\d+\/nominees/.test(u))).toBe(false);
  });

  it("presses a focused button with Enter instead of moving on", async () => {
    installShowApi();
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}?view=presenter`);
    const blank = await screen.findByRole("button", { name: "Blank screen" });
    blank.focus();
    fireEvent.keyDown(blank, { key: "Enter" });
    expect(screen.getByText(/slide 1 of 3/)).toBeInTheDocument();
  });

  it("explains a link that doesn't work", async () => {
    installShowApi(404);
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}`);
    expect(await screen.findByText(/This presenter link isn't working/)).toBeInTheDocument();
  });

  it("offers to try again after a network fault, not the 'not Ready' message", async () => {
    installShowApi(500);
    renderAt(<AwardsNightShowPage />, `/present/${TOKEN}`);
    expect(
      await screen.findByRole("button", { name: "Try again" }, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/marked Ready/)).not.toBeInTheDocument();
  }, 12000);

  it("rehearses from the admin route, marked as a rehearsal", async () => {
    const calls = installShowApi();
    renderAt(<AwardsNightShowPage />, "/admin/awards-night/7/rehearse?view=presenter");
    expect(await screen.findByText("Rehearsal")).toBeInTheDocument();
    expect(calls.some((u) => u.includes("/api/awards-nights/7/show"))).toBe(true);
  });

  it("a junior link reads only the junior show, never the senior one", async () => {
    const calls = installShowApi();
    renderAt(<AwardsNightShowPage />, `/juniors/present/${TOKEN}?view=presenter`);
    await waitFor(() =>
      expect(calls.some((u) => u.includes(`/api/juniors/awards-night-show/${TOKEN}`))).toBe(true),
    );
    expect(await screen.findByText("Welcome everyone.")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "PageDown" });
    expect(await screen.findByText("Next click reveals: Sam Star")).toBeInTheDocument();
    expect(calls.some((u) => /\/api\/awards-night-show\//.test(u))).toBe(false);
  });

  it("a junior rehearsal reads the junior rehearsal show", async () => {
    const calls = installShowApi();
    renderAt(<AwardsNightShowPage />, "/admin/junior-awards-night/7/rehearse?view=presenter");
    expect(await screen.findByText("Rehearsal")).toBeInTheDocument();
    expect(calls.some((u) => u.includes("/api/juniors/awards-nights/7/show"))).toBe(true);
    expect(calls.some((u) => u.includes("/api/awards-nights/7/show"))).toBe(false);
  });
});

describe("show sync between windows", () => {
  const at = (slideId: string, revealed = true, blank = false) => ({ slideId, revealed, blank });
  const opts = (role: "presenter" | "audience", fingerprint = "v1") => ({
    channelName: `ovation-awards-night:test-${Math.random()}`,
    role,
    fingerprint,
    initial: at("s1"),
  });

  it("a new audience screen waits blank, then follows the presenter view", async () => {
    const o = opts("presenter");
    const p = renderHook(() => useShowSync(o));
    act(() => p.result.current.move(at("s3")));
    const tv = renderHook(() => useShowSync({ ...o, role: "audience" }));
    expect(tv.result.current.position.blank).toBe(true);
    await waitFor(() => expect(tv.result.current.position).toEqual(at("s3")));
    act(() => p.result.current.move(at("s2", false)));
    await waitFor(() => expect(tv.result.current.position).toEqual(at("s2", false)));
    p.unmount();
    tv.unmount();
  });

  it("follows the newest presenter view, never a tab left open earlier", async () => {
    const o = opts("presenter");
    const stale = renderHook(() => useShowSync(o));
    act(() => stale.result.current.move(at("s9", true)));
    await new Promise((r) => setTimeout(r, 5));
    // Tonight's presenter view opens in a new tab, with its own session memory.
    sessionStorage.clear();
    const fresh = renderHook(() => useShowSync({ ...o, initial: at("s1") }));
    // The fresh presenter view keeps its own place, and the old tab falls in behind it.
    await waitFor(() => expect(stale.result.current.position.slideId).toBe("s1"));
    expect(fresh.result.current.position.slideId).toBe("s1");
    const tv = renderHook(() => useShowSync({ ...o, role: "audience" }));
    await waitFor(() => expect(tv.result.current.position).toEqual(at("s1")));
    stale.unmount();
    fresh.unmount();
    tv.unmount();
  });

  it("windows with different slides never follow each other; the screen goes blank", async () => {
    const o = opts("presenter", "v1");
    const p = renderHook(() => useShowSync(o));
    const tv = renderHook(() => useShowSync({ ...o, role: "audience", fingerprint: "v2" }));
    act(() => p.result.current.move(at("s5", true)));
    await waitFor(() => expect(tv.result.current.mismatch).toBe(true));
    expect(tv.result.current.position.blank).toBe(true);
    expect(tv.result.current.position.slideId).not.toBe("s5");
    p.unmount();
    tv.unmount();
  });

  it("remembers its place across a reload", async () => {
    const o = opts("presenter");
    const first = renderHook(() => useShowSync(o));
    act(() => first.result.current.move(at("s4", false)));
    first.unmount();
    const again = renderHook(() => useShowSync(o));
    expect(again.result.current.position).toEqual(at("s4", false));
    again.unmount();
  });
});
