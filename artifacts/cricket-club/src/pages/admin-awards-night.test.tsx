import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderAt } from "../test/render";
import AdminAwardsNight from "./admin-awards-night";
import AdminJuniorAwardsNight from "./admin-junior-awards-night";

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
  presenterToken: null as string | null,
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

const juniorAwards = [
  {
    id: 11,
    key: "best-junior",
    title: "Best Junior",
    description: "",
    ageGroup: "Year 6",
    category: null,
    sponsorId: null,
    presenterName: null,
    displayOrder: 1,
    published: true,
    winners: [
      {
        id: 91,
        awardId: 11,
        season: 2026,
        participantIds: ["p-1"],
        people: [],
        name: "",
        roomName: "Private Player",
        publicName: "Private Player",
        citation: "",
        photoId: null,
        stockPhotoId: null,
        photoUrl: null,
        photoAllowed: true,
        statLineOverride: null,
        displayOrder: 0,
        published: false,
      },
    ],
    nominees: [],
  },
];

/** A fetch stub that answers the builder's calls and records what it sends. */
function installBuilderApi(
  opts: { failSlidesWith?: { status: number; error: string }; status?: string } = {},
) {
  const current = { ...deck, status: opts.status ?? deck.status };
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
      else if (url.includes("/juniors/awards/all")) res = juniorAwards;
      else if (url.includes("/publish") && method === "POST")
        res = {
          night: { ...current, status: "published" },
          winnersPublished: 1,
          awardsPublished: 1,
          draftsCreated: 1,
        };
      else if (url.includes("/presenter-link") && method === "POST")
        res = { ...current, presenterToken: "secretcode0123456789abcdefghij" };
      else if (url.includes("/presenter-link") && method === "DELETE")
        res = { ...current, presenterToken: null };
      else if (url.includes("/awards-nights/7") && method === "PATCH")
        res = { ...current, ...body };
      else if (url.includes("/awards-nights/7")) res = current;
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

  it("previews a reveal slide and toggles the build-up step", async () => {
    await openDeck();
    fireEvent.click(screen.getByText("3."));
    expect(screen.getByLabelText("Slide preview")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show before reveal" }));
    expect(screen.getByRole("button", { name: "Show winner" })).toBeInTheDocument();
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

  it("makes a presenter link, says it needs Ready, and turns it off", async () => {
    const sent = await openDeck();
    fireEvent.click(screen.getByRole("button", { name: "Make presenter link" }));
    const link = (await screen.findByLabelText("Presenter link")) as HTMLInputElement;
    // Hidden until asked for, in case the builder is on a shared screen.
    expect(link.value).not.toContain("secretcode");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(link.value).toMatch(/\/present\/secretcode0123456789abcdefghij$/);
    expect(screen.getByText("Mark the night Ready for this link to work.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open presenter view" })).toBeDisabled();
    expect(sent.some((c) => c.method === "POST" && c.url.includes("/presenter-link"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Make presenter link" })).toBeInTheDocument(),
    );
    expect(sent.some((c) => c.method === "DELETE" && c.url.includes("/presenter-link"))).toBe(true);
  });

  it("won't publish while the night is still a draft", async () => {
    await openDeck();
    expect(screen.getByRole("button", { name: "Publish results" })).toBeDisabled();
    expect(
      screen.getByText("Mark the night Ready to publish the results after it."),
    ).toBeInTheDocument();
  });

  it("publishes after the night and points to the queue", async () => {
    const sent = await openDeck({ status: "presented" });
    fireEvent.click(screen.getByRole("button", { name: "Publish results" }));
    // The confirm dialog's own button.
    const confirmButtons = await screen.findAllByRole("button", { name: "Publish results" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    expect(await screen.findByText(/1 winner newly on the website/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Social Studio queue" })).toHaveAttribute(
      "href",
      "/admin/social/queue",
    );
    expect(
      sent.some((c) => c.method === "POST" && c.url.includes("/awards-nights/7/publish")),
    ).toBe(true);
    expect(await screen.findByRole("button", { name: "Publish again" })).toBeInTheDocument();
  });

  it("won't publish with unsaved slide changes", async () => {
    await openDeck({ status: "ready" });
    fireEvent.click(screen.getByRole("button", { name: "Move slide 3 down" }));
    expect(screen.getByRole("button", { name: "Publish results" })).toBeDisabled();
    expect(
      screen.getByText("Save your slide changes first: publishing uses the saved slides."),
    ).toBeInTheDocument();
  });
});

describe("Junior awards night builder", () => {
  it("reads only the junior endpoints and offers junior awards", async () => {
    const sent = installBuilderApi();
    renderAt(<AdminJuniorAwardsNight />, "/admin/honours/junior-awards-night");
    expect(await screen.findByText(/junior presentation night/)).toBeInTheDocument();
    fireEvent.click(await screen.findByText(deck.title));
    await screen.findByText("Before the night");
    await waitFor(() =>
      expect(sent.some((r) => r.url.includes("/api/juniors/awards/all"))).toBe(true),
    );
    expect(sent.some((r) => r.url.includes("/api/juniors/awards-nights/7"))).toBe(true);
    // Never the senior decks or awards.
    expect(sent.some((r) => /\/api\/awards-nights|\/api\/admin\/awards/.test(r.url))).toBe(false);
    expect(screen.getAllByText("Best Junior").length).toBeGreaterThan(0);
  });

  it("opens the junior presenter view on the junior link, never the senior one", async () => {
    installBuilderApi({ status: "ready" });
    const opened = vi.fn();
    vi.stubGlobal("open", opened);
    renderAt(<AdminJuniorAwardsNight />, "/admin/honours/junior-awards-night");
    fireEvent.click(await screen.findByText(deck.title));
    await screen.findByText("Before the night");
    fireEvent.click(screen.getByRole("button", { name: "Make presenter link" }));
    const link = (await screen.findByLabelText("Presenter link")) as HTMLInputElement;
    // Masked until asked for, on the junior path too.
    expect(link.value).toMatch(/\/juniors\/present\/•+$/);
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(link.value).toMatch(/\/juniors\/present\/secretcode0123456789abcdefghij$/);
    fireEvent.click(screen.getByRole("button", { name: "Open presenter view" }));
    expect(opened).toHaveBeenCalledTimes(1);
    const url = String(opened.mock.calls[0][0]);
    expect(url).toMatch(/\/juniors\/present\/secretcode0123456789abcdefghij\?view=presenter$/);
    expect(url).not.toMatch(/(^|[^s])\/present\//);
  });

  it("publishes a junior night to the junior honour board only, with no posts", async () => {
    const sent = installBuilderApi({ status: "presented" });
    renderAt(<AdminJuniorAwardsNight />, "/admin/honours/junior-awards-night");
    fireEvent.click(await screen.findByText(deck.title));
    await screen.findByText("Before the night");
    fireEvent.click(screen.getByRole("button", { name: "Publish results" }));
    expect(
      await screen.findByText(/A winner you hid after it was public stays hidden/),
    ).toBeTruthy();
    const confirmButtons = await screen.findAllByRole("button", { name: "Publish results" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    expect(await screen.findByText(/newly on the junior awards honour board/)).toBeTruthy();
    expect(screen.queryByText(/Social Studio queue/)).toBeNull();
    expect(
      sent.some(
        (r) => r.method === "POST" && r.url.includes("/api/juniors/awards-nights/7/publish"),
      ),
    ).toBe(true);
    expect(sent.some((r) => /\/api\/awards-nights\/7\/publish/.test(r.url))).toBe(false);
  });
});
