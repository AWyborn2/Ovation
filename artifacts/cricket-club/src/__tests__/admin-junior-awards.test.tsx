/**
 * Junior awards admin (awards night plan, Phase 7b): the page calls only the
 * junior awards endpoints, shows each winner's name on the night and in public
 * as the server worked them out, warns when a chosen photo can't be shown, and
 * saves a new winner unpublished with the linked junior player.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, within, waitFor } from "@testing-library/react";
import AdminJuniorAwards from "@/pages/admin-junior-awards";
import { renderAt } from "@/test/render";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Req = { method: string; url: string; body: unknown };

function stubApi(routes: { method?: string; match: RegExp; reply: () => unknown }[]): Req[] {
  const requests: Req[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ method, url, body });
      const route = routes.find((r) => (r.method ?? "GET") === method && r.match.test(url));
      return new Response(JSON.stringify(route ? route.reply() : []), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return requests;
}

const award = {
  id: 7,
  key: "most-improved",
  title: "Most Improved",
  description: "",
  ageGroup: "Year 6",
  category: null,
  sponsorId: null,
  presenterName: null,
  displayOrder: 0,
  published: true,
  winners: [
    {
      id: 70,
      awardId: 7,
      season: 2025,
      participantIds: ["p-1"],
      people: [
        {
          participantId: "p-1",
          name: "Hidden Child",
          known: true,
          isPrivate: true,
          photoWithheld: false,
        },
      ],
      name: "",
      roomName: "Private Player",
      publicName: "Private Player",
      citation: "",
      photoId: 5,
      stockPhotoId: null,
      photoUrl: null,
      photoAllowed: false,
      statLineOverride: null,
      displayOrder: 0,
      published: false,
    },
  ],
  nominees: [],
};

describe("Admin junior awards", () => {
  it("lists junior awards and shows each winner's night and public names", async () => {
    const requests = stubApi([{ match: /\/api\/juniors\/awards\/all$/, reply: () => [award] }]);
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    const t = await screen.findByRole("table", { name: "Junior awards" });
    expect(within(t).getByText("Most Improved")).toBeTruthy();
    fireEvent.click(within(t).getByText("Most Improved"));
    const d = screen.getByRole("dialog");
    expect(within(d).getByText("Hidden Child")).toBeTruthy();
    expect(
      within(d).getByText("On the night: Private Player · In public: Private Player"),
    ).toBeTruthy();
    expect(within(d).getByText(/chosen photo can’t be shown/)).toBeTruthy();
    expect(within(d).getByText("Hidden")).toBeTruthy();
    // Only junior endpoints are called; never the senior awards.
    expect(requests.some((r) => /\/api\/(awards|admin\/awards)/.test(r.url))).toBe(false);
  });

  it("saves a typed-name winner unpublished", async () => {
    const requests = stubApi([
      { match: /\/api\/juniors\/awards\/all$/, reply: () => [{ ...award, winners: [] }] },
      { method: "POST", match: /\/api\/juniors\/awards\/7\/winners$/, reply: () => ({}) },
    ]);
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    const t = await screen.findByRole("table", { name: "Junior awards" });
    fireEvent.click(within(t).getByText("Most Improved"));
    const d = screen.getByRole("dialog");
    fireEvent.click(within(d).getByRole("button", { name: "Add winner" }));
    fireEvent.change(within(d).getByLabelText("Winner’s name"), {
      target: { value: "Jordan Lee" },
    });
    expect(within(d).getByText(/A typed name shows on the night only/)).toBeTruthy();
    fireEvent.click(within(d).getByRole("button", { name: "Save winner" }));
    await waitFor(() => {
      const post = requests.find((r) => r.method === "POST");
      expect(post?.body).toMatchObject({
        name: "Jordan Lee",
        participantIds: [],
        photoId: null,
        published: false,
      });
    });
  });

  it("shows a save error inside the open drawer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if ((init?.method ?? "GET") === "POST") {
          return new Response(JSON.stringify({ error: "That photo can't be shown." }), {
            status: 422,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify(/awards\/all$/.test(url) ? [{ ...award, winners: [] }] : []),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    const t = await screen.findByRole("table", { name: "Junior awards" });
    fireEvent.click(within(t).getByText("Most Improved"));
    const d = screen.getByRole("dialog");
    fireEvent.click(within(d).getByRole("button", { name: "Add winner" }));
    fireEvent.change(within(d).getByLabelText("Winner’s name"), { target: { value: "Jordan" } });
    fireEvent.click(within(d).getByRole("button", { name: "Save winner" }));
    // The server's own words, without the "HTTP 422" prefix.
    expect((await within(d).findByRole("alert")).textContent).toBe("That photo can't be shown.");
  });

  it("reorders by renumbering the whole list, saving only rows that change", async () => {
    const a = (id: number, title: string, displayOrder: number) => ({
      ...award,
      id,
      key: title,
      title,
      displayOrder,
      winners: [],
    });
    const requests = stubApi([
      {
        match: /\/api\/juniors\/awards\/all$/,
        reply: () => [a(1, "First", 2), a(2, "Second", 3), a(3, "Third", 3)],
      },
      { method: "PATCH", match: /\/api\/juniors\/awards\/\d+$/, reply: () => ({}) },
    ]);
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    await screen.findByRole("table", { name: "Junior awards" });
    fireEvent.click(screen.getByRole("button", { name: "Move Third up" }));
    await waitFor(() => {
      const patches = requests
        .filter((r) => r.method === "PATCH")
        .map((r) => [r.url.split("/").pop(), (r.body as { displayOrder: number }).displayOrder]);
      expect(patches).toEqual([
        ["1", 0],
        ["3", 1],
        ["2", 2],
      ]);
    });
  });

  it("offers only photos that can be shown, and none for a private player", async () => {
    const publicWinner = {
      ...award.winners[0],
      people: [
        {
          participantId: "p-1",
          name: "Sam Wilson",
          known: true,
          isPrivate: false,
          photoWithheld: false,
        },
      ],
      roomName: "Sam Wilson",
      publicName: "Sam W",
      photoId: null,
      photoAllowed: true,
    };
    stubApi([
      {
        match: /\/api\/juniors\/awards\/all$/,
        reply: () => [{ ...award, winners: [publicWinner] }],
      },
      {
        match: /\/api\/juniors\/participants\/p-1\/photos$/,
        reply: () => [
          {
            id: 5,
            participantId: "p-1",
            url: "/a.jpg",
            thumbUrl: "/a-t.jpg",
            isDefault: true,
            createdAt: "2026-01-01T00:00:00Z",
            canShow: true,
          },
          {
            id: 6,
            participantId: "p-1",
            url: "/b.jpg",
            thumbUrl: "/b-t.jpg",
            isDefault: false,
            createdAt: "2026-01-01T00:00:00Z",
            canShow: false,
          },
        ],
      },
    ]);
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    const t = await screen.findByRole("table", { name: "Junior awards" });
    fireEvent.click(within(t).getByText("Most Improved"));
    const d = screen.getByRole("dialog");
    fireEvent.click(within(d).getByRole("button", { name: "Edit" }));
    expect(await within(d).findByLabelText("Photo 5")).not.toBeDisabled();
    expect(within(d).getByLabelText("Photo 6 (can't be shown)")).toBeDisabled();
  });

  it("drops an earlier photo and typed name for a private winner, and warns about the citation", async () => {
    const requests = stubApi([
      {
        match: /\/api\/juniors\/awards\/all$/,
        reply: () => [{ ...award, winners: [{ ...award.winners[0], name: "Old typed" }] }],
      },
      { method: "PATCH", match: /\/api\/juniors\/award-winners\/70$/, reply: () => ({}) },
    ]);
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    const t = await screen.findByRole("table", { name: "Junior awards" });
    fireEvent.click(within(t).getByText("Most Improved"));
    const d = screen.getByRole("dialog");
    fireEvent.click(within(d).getByRole("button", { name: "Edit" }));
    expect(await within(d).findByText(/don’t use their name/)).toBeTruthy();
    expect(within(d).queryByLabelText(/^Photo 5/)).toBeNull();
    const saves = within(d).getAllByRole("button", { name: "Save changes" });
    fireEvent.click(saves[saves.length - 1]); // the winner form's
    await waitFor(() => {
      const patch = requests.find((r) => r.method === "PATCH");
      expect(patch?.body).toMatchObject({ photoId: null, name: "" });
    });
  });

  it("asks before throwing away an unsaved winner", async () => {
    stubApi([{ match: /\/api\/juniors\/awards\/all$/, reply: () => [{ ...award, winners: [] }] }]);
    renderAt(<AdminJuniorAwards />, "/admin/honours/junior-awards");
    const t = await screen.findByRole("table", { name: "Junior awards" });
    fireEvent.click(within(t).getByText("Most Improved"));
    const d = screen.getByRole("dialog");
    fireEvent.click(within(d).getByRole("button", { name: "Add winner" }));
    fireEvent.change(within(d).getByLabelText("Winner’s name"), { target: { value: "Jordan" } });
    const cancels = within(d).getAllByRole("button", { name: "Cancel" });
    fireEvent.click(cancels[cancels.length - 1]); // the winner form's own Cancel
    expect(await screen.findByText("Discard changes?")).toBeTruthy();
  });
});
