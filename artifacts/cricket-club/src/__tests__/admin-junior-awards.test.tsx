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
});
