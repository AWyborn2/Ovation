import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderAt } from "../test/render";
import AdminAwardsNight from "./admin-awards-night";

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

const deck = {
  id: 7,
  season: 2026,
  title: "Seaview CC 2026/27 Awards Night",
  eventDate: null,
  venue: null,
  status: "draft",
  packId: null,
  slides: [
    slide("s1", "title", { heading: "Seaview CC 2026/27 Awards Night" }),
    slide("s2", "section", { heading: "Club awards" }),
    slide("s3", "reveal", { awardId: 11 }),
    slide("s4", "thanks", { heading: "Thank you" }),
  ],
  warnings: [{ kind: "noPhoto", awardId: 11, message: "Club Champion: Sam Star has no photo." }],
  createdAt: "2026-12-23T00:00:00.000Z",
  updatedAt: "2026-12-23T00:00:00.000Z",
};

const awards = [
  {
    id: 11,
    key: "club-champion",
    title: "Club Champion",
    description: "",
    displayOrder: 1,
    votingEnabled: false,
    mechanism: "manual",
    published: true,
    pointsGrade: null,
    category: "Club awards",
    winners: [
      {
        id: 90,
        awardId: 11,
        season: 2026,
        playerId: null,
        name: "Sam Star",
        displayOrder: 0,
        published: false,
        citation: "Best all-rounder of the season.",
        photoUrl: null,
        statLineOverride: null,
      },
    ],
  },
];

/** A fetch stub that answers the builder's calls and records what it sends. */
function installBuilderApi(opts: { failSlidesWith?: { status: number; error: string } } = {}) {
  const sent: Array<{ method: string; url: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, url, body });
      let res: unknown = [];
      if (method === "PATCH" && opts.failSlidesWith && body?.slides) {
        return new Response(JSON.stringify({ error: opts.failSlidesWith.error }), {
          status: opts.failSlidesWith.status,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/tenant-brand")) res = { name: "Seaview CC", logoUrl: null };
      else if (url.includes("/admin/awards")) res = awards;
      else if (url.includes("/awards-nights/7") && method === "PATCH") res = { ...deck, ...body };
      else if (url.includes("/awards-nights/7")) res = deck;
      else if (url.includes("/awards-nights"))
        res = [
          {
            id: 7,
            season: 2026,
            title: deck.title,
            status: "draft",
            eventDate: null,
            slideCount: 4,
            updatedAt: deck.updatedAt,
          },
        ];
      return new Response(JSON.stringify(res), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

async function openDeck(opts: Parameters<typeof installBuilderApi>[0] = {}) {
  const sent = installBuilderApi(opts);
  renderAt(<AdminAwardsNight />, "/admin/honours/awards-night");
  fireEvent.click(await screen.findByText(deck.title));
  await screen.findByText("Before the night");
  return sent;
}

describe("Awards night builder", () => {
  it("opens a deck and shows its warnings", async () => {
    await openDeck();
    expect(screen.getByText("Club Champion: Sam Star has no photo.")).toBeInTheDocument();
    expect(screen.getAllByText("Winner reveal").length).toBeGreaterThan(0);
  });

  it("reorders slides locally and saves the new order", async () => {
    const sent = await openDeck();
    const save = screen.getByRole("button", { name: "Save slides" });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move slide 3 down" }));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(sent.some((c) => c.method === "PATCH")).toBe(true));
    const patch = sent.find((c) => c.method === "PATCH")!;
    expect((patch.body as { slides: Array<{ id: string }> }).slides.map((s) => s.id)).toEqual([
      "s1",
      "s2",
      "s4",
      "s3",
    ]);
  });

  it("previews the reveal both before and after the winner is shown", async () => {
    await openDeck();
    fireEvent.click(screen.getByText("3."));
    const preview = screen.getByLabelText("Slide preview");
    expect(within(preview).getByText("Sam Star")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show before reveal" }));
    expect(within(preview).getByText("And the winner is…")).toBeInTheDocument();
    expect(within(preview).queryByText("Sam Star")).not.toBeInTheDocument();
  });

  it("adds a slide after the selected one, with notes and skip", async () => {
    const sent = await openDeck();
    fireEvent.click(screen.getByText("2."));
    fireEvent.click(screen.getByRole("button", { name: /Add slide/ }));
    fireEvent.change(screen.getByLabelText("Heading"), { target: { value: "In memoriam" } });
    fireEvent.change(screen.getByLabelText("Presenter notes"), {
      target: { value: "A minute's silence." },
    });
    fireEvent.click(screen.getByLabelText("Skip this slide on the night"));
    fireEvent.click(screen.getByRole("button", { name: "Save slides" }));
    await waitFor(() => expect(sent.some((c) => c.method === "PATCH")).toBe(true));
    const slides = (
      sent.find((c) => c.method === "PATCH")!.body as {
        slides: Array<{ id: string; type: string; heading: string; notes: string; skip: boolean }>;
      }
    ).slides;
    expect(slides).toHaveLength(5);
    expect(slides[2]).toMatchObject({
      type: "text",
      heading: "In memoriam",
      notes: "A minute's silence.",
      skip: true,
    });
  });

  it("keeps unsaved slide edits when the details or status are saved", async () => {
    const sent = await openDeck();
    fireEvent.click(screen.getByRole("button", { name: "Move slide 3 down" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark ready" }));
    await waitFor(() => expect(sent.some((c) => c.method === "PATCH")).toBe(true));
    const patch = sent.find((c) => c.method === "PATCH")!;
    expect(patch.body).toEqual({ status: "ready" });
    // The reorder is still there, still unsaved.
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save slides" })).toBeEnabled();
  });

  it("shows the server's message when a save is refused", async () => {
    await openDeck({
      failSlidesWith: {
        status: 422,
        error: "A slide points at an award that isn't one of this club's awards.",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Move slide 3 down" }));
    fireEvent.click(screen.getByRole("button", { name: "Save slides" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "A slide points at an award that isn't one of this club's awards.",
    );
    expect(alert).not.toHaveTextContent("HTTP");
    // A failed save keeps the edits.
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("stays in place after removing a slide", async () => {
    await openDeck();
    fireEvent.click(screen.getByText("3."));
    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));
    // Slide 4 (Thank you) moved up into place 3 and is now selected.
    expect(screen.getByText(/Slide 3: Thank you/)).toBeInTheDocument();
  });
});
