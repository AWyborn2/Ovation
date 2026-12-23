/**
 * New Studio → Create (S2): a senior Team List from one team's fixture, ending
 * in a draft opened straight in the editor.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithHistory } from "@/test/render";
import { teamListName } from "@/lib/pack-render/bind";
import type { TeamListPlayer } from "@/lib/share-card";
import type * as Previews from "@/components/template-library/previews";
import { CreateWizard } from "./create-wizard";

// The look previews paint a canvas jsdom can't draw: show the card each one draws as text.
vi.mock("@/components/template-library/previews", async (importOriginal) => {
  const actual = await importOriginal<typeof Previews>();
  return {
    ...actual,
    TemplateThumb: ({ input }: { input: Record<string, unknown> }) => (
      <figure aria-label="Look preview">
        {Object.values(input)
          .filter((v) => typeof v === "string" || typeof v === "number")
          .join(" · ")}
      </figure>
    ),
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FIXTURES = [
  {
    id: 11,
    grade: "A Grade",
    opponentName: "Mandurah",
    startAt: "2026-10-31T04:30:00Z",
    isHome: true,
    roundLabel: "Round 5",
  },
  {
    id: 12,
    grade: "B Grade",
    opponentName: "Rockingham",
    startAt: "2026-10-31T04:30:00Z",
    isHome: false,
    roundLabel: "Round 5",
  },
  // A junior grade never shows with Seniors.
  {
    id: 13,
    grade: "Under 13",
    opponentName: "Pinjarra",
    startAt: "2026-10-31T01:00:00Z",
    isHome: true,
    roundLabel: "Round 5",
  },
];
// A fixture weeks ahead (after the summer break) is badged from the same one read.
const LATER = {
  id: 14,
  grade: "A Grade",
  opponentName: "Pinjarra",
  startAt: "2027-01-09T02:00:00Z",
  isHome: true,
  roundLabel: "Round 9",
};
// A fixture with no saved list: "Fill in by hand".
const UNLISTED = {
  id: 15,
  grade: "C Grade",
  opponentName: "Baldivis",
  startAt: "2026-10-31T04:30:00Z",
  isHome: true,
  roundLabel: "Round 5",
};
const source = (fixtureId: number, src: string, isPublished: boolean, playerCount = 11) => ({
  fixtureId,
  source: src,
  isPublished,
  playerCount,
});

type Call = { url: string; method: string; body: unknown };

function stubApi(settings: Record<string, unknown> = {}, extra: Array<[string, unknown]> = []) {
  const calls: Call[] = [];
  const routes: Array<[string, unknown]> = [
    ...extra,
    [
      "/juniors/fixtures/team-list-sources",
      [source(31, "selection", true, 9), source(32, "playhq", true, 8)],
    ],
    [
      "/juniors/fixtures/31/social-prefill",
      {
        input: { kind: "teamList", junior: true, juniorFixtureId: 31, players: [] },
        warnings: [],
        source: "selection",
        isPublished: true,
      },
    ],
    [
      "/juniors/fixtures",
      [
        { id: 31, ageGroup: "Year 6", teamName: "Hawks", opponentName: "Eagles", startAt: null },
        // 12:30pm in Perth is 04:30 UTC.
        {
          id: 32,
          ageGroup: "Year 4",
          teamName: "Hawks",
          opponentName: "Falcons",
          startAt: "2026-12-05T04:30:00Z",
        },
        {
          id: 33,
          ageGroup: "Year 8",
          teamName: "Hawks",
          opponentName: "Kites",
          startAt: "2027-02-06T01:00:00Z",
        },
      ],
    ],
    [
      "/fixtures/team-list-sources",
      [source(11, "selection", true), source(12, "playhq", true), source(14, "admin", false, 4)],
    ],
    [
      "/social-prefill/team-list/15",
      {
        input: { kind: "teamList", grade: "C Grade", opponent: "Baldivis", players: [] },
        warnings: [],
      },
    ],
    [
      "/social-prefill/team-list/11",
      {
        input: {
          kind: "teamList",
          grade: "A Grade",
          opponent: "Mandurah",
          players: [{ order: 1, firstInitial: "J", surname: "YOUNG", role: "C" }],
        },
        warnings: [],
      },
    ],
    ["/fixtures", [...FIXTURES, LATER, UNLISTED]],
    ["/club-templates", { templates: [] }],
    ["/template-library/preview-input", { input: { kind: "teamList" } }],
    [
      "/template-library",
      {
        templates: [
          {
            id: 7,
            version: 3,
            name: "Club Kit Team List",
            kind: "teamList",
            document: { formatVersion: 2, pages: {} },
            look: { name: "Club Kit" },
          },
        ],
      },
    ],
    ["/weekend-carousel/rounds", { seasons: [], defaultSeason: null, defaultRounds: [] }],
    ["/social-drafts", { id: 501 }],
    ["/social-settings", { settings, brand: {} }],
    ["/club-photos", []],
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const hit = routes.find(([needle]) => url.includes(needle));
      return new Response(JSON.stringify(hit ? hit[1] : {}), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

describe("Create wizard", () => {
  it("makes one team's list from its fixture and opens it in the editor", async () => {
    const calls = stubApi();
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create");

    fireEvent.click(await screen.findByRole("button", { name: "Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=teamList&step=2"));
    fireEvent.click(screen.getByRole("button", { name: /One team/ }));
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=teamList&step=3"));

    // Each senior team, badged by where its names came from; the junior grade is left out.
    const a = await screen.findByRole("button", { name: /A Grade v Mandurah/ });
    await waitFor(() => expect(a).toHaveTextContent("Selection Hub"));
    expect(screen.getByRole("button", { name: /B Grade v Rockingham/ })).toHaveTextContent(
      "PlayHQ",
    );
    expect(screen.queryByRole("button", { name: /Under 13/ })).toBeNull();
    // Times are Perth time (04:30 UTC is 12:30pm), whatever the browser's zone.
    expect(a).toHaveTextContent("Sat, 31 Oct, 12:30pm · 11 players");
    // Weeks ahead still gets its badge, and a fixture with no saved list is "Fill in by hand".
    expect(screen.getByRole("button", { name: /A Grade v Pinjarra/ })).toHaveTextContent("Draft");
    // The badges come from one read, not a team list request per fixture.
    expect(calls.filter((c) => /\/fixtures\/\d+\/team-list/.test(c.url))).toHaveLength(0);

    fireEvent.click(a);
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=teamList&step=4"));
    // Portrait and Story only (Stage 3), Portrait picked first.
    const sizes = screen.getByRole("radiogroup", { name: "Size" });
    expect(
      within(sizes)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["Portrait", "Story"]);
    expect(within(sizes).getByRole("radio", { name: "Portrait" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use Club Kit Team List" }));

    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      cardInput: { kind: "teamList", grade: "A Grade", opponent: "Mandurah" },
      templateRef: { libraryTemplateId: 7, version: 3 },
    });
  });

  it("fills a team with no list by hand, initials and all, before the look (round 4 retest, B)", async () => {
    const calls = stubApi();
    const { url } = renderWithHistory(
      <CreateWizard />,
      "/admin/social/create?kind=teamList&step=3",
    );
    const c = await screen.findByRole("button", { name: /C Grade v Baldivis/ });
    await waitFor(() => expect(c).toHaveTextContent("Fill in by hand"));
    fireEvent.click(c);

    // The players form, every descriptor column shown, before the Look step.
    await screen.findByRole("heading", { name: "Fill in the team" });
    expect(url()).toBe("/admin/social/create?kind=teamList&step=3");
    expect(screen.getByRole("textbox", { name: "Initial, row 1" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Surname, row 1" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Role, row 1" })).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Next: pick a look" });
    expect(next).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: "Initial, row 1" }), {
      target: { value: "j" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Surname, row 1" }), {
      target: { value: "Young" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Role, row 1" }), {
      target: { value: "C" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Initial, row 2" }), {
      target: { value: "D" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Surname, row 2" }), {
      target: { value: "FOX" },
    });
    fireEvent.click(next);

    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=teamList&step=4"));
    fireEvent.click(await screen.findByRole("button", { name: "Use Club Kit Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    const input = (post.body as { cardInput: { players: TeamListPlayer[] } }).cardInput;
    // The empty rows are dropped; the names typed are the only ones.
    expect(input).toMatchObject({ kind: "teamList", grade: "C Grade", opponent: "Baldivis" });
    expect(input.players).toEqual([
      { order: 1, firstInitial: "J", surname: "YOUNG", role: "C" },
      { order: 2, firstInitial: "D", surname: "FOX" },
    ]);
    // The card prints the initial: "J. YOUNG", "D. FOX", never a bare "FOX".
    expect(input.players.map((p) => teamListName(p.firstInitial, p.surname, null))).toEqual([
      "J. YOUNG",
      "D. FOX",
    ]);
  });

  it("'Fill in by hand' opens the players form from empty rows, not the sample's bare surnames", async () => {
    stubApi();
    const { url } = renderWithHistory(
      <CreateWizard />,
      "/admin/social/create?kind=teamList&step=3",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Fill in by hand" }));
    await screen.findByRole("heading", { name: "Fill in the team" });
    expect(url()).toBe("/admin/social/create?kind=teamList&step=3");
    expect(screen.getByRole("textbox", { name: "Initial, row 1" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Surname, row 1" })).toHaveValue("");
    expect(screen.queryByDisplayValue("BURRAGE")).toBeNull();
    expect(screen.getByRole("button", { name: "Next: pick a look" })).toBeDisabled();
    // Back to the teams, and the Look step is never reached without the form.
    fireEvent.click(screen.getByRole("button", { name: "Pick another team" }));
    expect(await screen.findByRole("heading", { name: "Which team?" })).toBeInTheDocument();
  });

  it("'Fill in by hand' shows the rows form for the other kinds with rows too", async () => {
    stubApi();
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create?kind=ladder&step=3");
    fireEvent.click(await screen.findByRole("button", { name: "Fill in by hand" }));
    await screen.findByRole("heading", { name: "Fill in by hand" });
    expect(url()).toBe("/admin/social/create?kind=ladder&step=3");
    expect(screen.getByRole("button", { name: /Add/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next: pick a look" }));
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=ladder&step=4"));
  });

  it("makes a blank design from just a size", async () => {
    const calls = stubApi();
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create");
    fireEvent.click(await screen.findByRole("button", { name: "Blank design" }));
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=blank&step=4"));
    fireEvent.click(screen.getByRole("radio", { name: "Story" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=story"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      packId: expect.any(String),
      adjustments: expect.any(Object),
    });
  });

  it("round 9 D17: offers only the sizes the club has on", async () => {
    stubApi({ sizeSquare: false, sizePortrait: true, sizeStory: false, sizeLandscape: false });
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create");
    fireEvent.click(await screen.findByRole("button", { name: "Blank design" }));
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=blank&step=4"));
    await waitFor(() => expect(screen.queryByRole("radio", { name: "Story" })).toBeNull());
    expect(screen.getByRole("radio", { name: "Portrait" })).toBeInTheDocument();
    // Never an older size, even one the club still has on.
    expect(screen.queryByRole("radio", { name: "Square" })).toBeNull();
  });

  it("makes a junior team's list from the junior tables only", async () => {
    const calls = stubApi();
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create");
    fireEvent.click(await screen.findByRole("button", { name: "Juniors" }));
    fireEvent.click(await screen.findByRole("button", { name: "Junior Team List" }));
    fireEvent.click(await screen.findByRole("button", { name: /One team/ }));
    await waitFor(() =>
      expect(url()).toBe("/admin/social/create?team=junior&kind=teamList&step=3"),
    );
    const team = await screen.findByRole("button", { name: /Year 6 Hawks vs Eagles/ });
    await waitFor(() => expect(team).toHaveTextContent("Selection Hub"));
    const later = screen.getByRole("button", { name: /Year 4 Hawks vs Falcons/ });
    expect(later).toHaveTextContent("PlayHQ");
    expect(later).toHaveTextContent("Sat, 5 Dec, 12:30pm · 8 players");
    expect(screen.getByRole("button", { name: /Year 8 Hawks vs Kites/ })).toHaveTextContent(
      "Fill in by hand",
    );
    fireEvent.click(team);
    await waitFor(() =>
      expect(url()).toBe("/admin/social/create?team=junior&kind=teamList&step=4"),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use Club Kit Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      cardInput: { kind: "teamList", junior: true, juniorFixtureId: 31 },
    });
    // Senior team lists and fixtures were never read.
    expect(calls.some((c) => /\/api\/fixtures|social-prefill\/team-list/.test(c.url))).toBe(false);
  });
  it("Carousel set asks which set first, each opening its own kind as a carousel", async () => {
    stubApi();
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create");
    fireEvent.click(await screen.findByRole("button", { name: "Carousel set" }));
    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=carousel&step=2"));
    const sets = screen.getByRole("list", { name: "Carousel sets" });
    const names = within(sets)
      .getAllByRole("button")
      .map((b) => b.querySelector("span")!.textContent);
    expect(names).toEqual(["Team List (round)", "Match Day", "Results", "Match Summary"]);
    // Team List and Match Day come from fixtures; Results and Match Summary any season.
    expect(within(sets).getByRole("button", { name: /Team List \(round\)/ })).toHaveTextContent(
      "Upcoming and recent games",
    );
    expect(within(sets).getByRole("button", { name: /^Match Day/ })).toHaveTextContent(
      "Upcoming and recent games",
    );
    expect(within(sets).getByRole("button", { name: /^Results/ })).toHaveTextContent(
      "Any round, from any season",
    );
    expect(
      screen.getByRole("button", { name: "Pick by hand: a blank carousel" }),
    ).toBeInTheDocument();
    fireEvent.click(within(sets).getByRole("button", { name: /^Results/ }));
    await waitFor(() =>
      expect(url()).toBe("/admin/social/create?kind=resultsSummary&mode=many&step=3"),
    );
  });

  it("Juniors' Carousel set keeps the junior sets, and a hand-picked one is a junior draft", async () => {
    const calls = stubApi();
    const { url } = renderWithHistory(
      <CreateWizard />,
      "/admin/social/create?team=junior&kind=carousel&step=2",
    );
    const sets = await screen.findByRole("list", { name: "Carousel sets" });
    expect(
      within(sets)
        .getAllByRole("button")
        .map((b) => b.querySelector("span")!.textContent),
    ).toEqual(["Junior Team List (round)", "Junior Match Day", "Junior Match Summary"]);
    fireEvent.click(screen.getByRole("button", { name: "Pick by hand: a blank carousel" }));
    await waitFor(() => expect(url()).toBe("/admin/social/set/501"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({ cardInput: { junior: true } });
  });

  // A prefill's onApply and onPlayer run in one click: the player must never put
  // the unfilled sample back (Jake Pattison's milestone opened as "1000 Career Runs").
  it("a milestone prefill fills the card and sets its player, not the sample", async () => {
    const calls = stubApi({}, [
      [
        "/api/milestones",
        {
          recencyWeeks: 4,
          items: [
            {
              id: "career-77-dismissals-25",
              kind: "career",
              playerId: 77,
              playerName: "Jake Pattison",
              season: 2026,
              boardKey: "dismissals",
              tierIndex: 1,
              label: "25 career dismissals",
              value: 26,
              threshold: 25,
              significance: 1,
              recent: true,
            },
          ],
        },
      ],
    ]);
    const { url } = renderWithHistory(
      <CreateWizard />,
      "/admin/social/create?kind=milestone&step=3",
    );
    const option = await screen.findByRole("option", {
      name: /Jake Pattison — 25 career dismissals/,
    });
    fireEvent.change(option.closest("select")!, { target: { value: "career-77-dismissals-25" } });
    fireEvent.click(screen.getByRole("button", { name: "Prefill" }));

    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=milestone&step=4"));
    await screen.findByRole("button", { name: "Use Club Kit Team List" });
    expect(screen.queryByText(/Filled with sample text/)).toBeNull();
    // The look is drawn from the milestone: its player, figures and label.
    const look = screen.getByRole("figure", { name: "Look preview" });
    expect(look).toHaveTextContent("Jake Pattison");
    expect(look).toHaveTextContent("25 Dismissals");
    expect(look).toHaveTextContent("Career Dismissals");
    expect(look).toHaveTextContent("26");
    expect(look).not.toHaveTextContent("Sample Player");

    fireEvent.click(screen.getByRole("button", { name: "Use Club Kit Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      cardInput: {
        kind: "milestone",
        playerName: "Jake Pattison",
        tierLabel: "25 Dismissals",
        milestoneLabel: "Career Dismissals",
        currentValue: 26,
        threshold: 25,
      },
      subjectPlayerId: 77,
    });
    expect(JSON.stringify(post.body)).not.toMatch(/Sample Player|1000/);
  });

  it("a recent century prefill fills the card and sets its player, not the sample", async () => {
    const calls = stubApi({}, [
      ["/api/grades", []],
      [
        "/social-prefill/moments",
        [
          {
            id: 901,
            kind: "century",
            playerId: 88,
            playerName: "Zachary Dreckow",
            grade: "A Grade",
            round: 4,
            opponent: "Mandurah",
            seenAt: "2026-11-20T00:00:00Z",
            input: {
              kind: "century",
              playerName: "Zachary Dreckow",
              grade: "A Grade",
              runs: 104,
              balls: 98,
              notOut: true,
              opponent: "Mandurah",
              round: 4,
              headline: "A century against Mandurah",
            },
          },
        ],
      ],
    ]);
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create?kind=century&step=3");
    const option = await screen.findByRole("option", { name: /Zachary Dreckow/ });
    fireEvent.change(option.closest("select")!, { target: { value: "901" } });
    // The century panel's Prefill (the match panel below has its own).
    fireEvent.click(screen.getAllByRole("button", { name: "Prefill" })[0]!);

    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=century&step=4"));
    await screen.findByRole("button", { name: "Use Club Kit Team List" });
    expect(screen.queryByText(/Filled with sample text/)).toBeNull();
    const look = screen.getByRole("figure", { name: "Look preview" });
    expect(look).toHaveTextContent("Zachary Dreckow");
    expect(look).toHaveTextContent("104");
    expect(look).toHaveTextContent("A century against Mandurah");
    expect(look).not.toHaveTextContent("Sample Player");

    fireEvent.click(screen.getByRole("button", { name: "Use Club Kit Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      cardInput: {
        kind: "century",
        playerName: "Zachary Dreckow",
        runs: 104,
        balls: 98,
        opponent: "Mandurah",
        headline: "A century against Mandurah",
      },
      subjectPlayerId: 88,
    });
  });
  // The Match prefill names the card's player (Ash, 23 Dec 2026): a debut card
  // is about the match's debutant, so its photo and sponsors follow them.
  const MATCH = {
    id: 301,
    grade: "A Grade",
    season: 2026,
    round: 5,
    opponent: "Mandurah",
    result: "Won",
    abandoned: false,
    playerCount: 11,
  };
  const matchRoutes = (extra: Array<[string, unknown]> = []): Array<[string, unknown]> => [
    ...extra,
    ["/api/grades", [{ grade: "A Grade" }]],
    ["/api/matches", [MATCH]],
  ];
  const pickMatch = async () => {
    const option = await screen.findByRole("option", { name: /vs Mandurah/ });
    fireEvent.change(option.closest("select")!, { target: { value: "301" } });
  };

  it("a debut Match prefill links the match's debutant, the match's fields kept", async () => {
    const calls = stubApi(
      {},
      matchRoutes([
        [
          "/caps/debutants",
          [
            // Another round's debutant is never this match's.
            {
              playerId: 76,
              name: "Sam Keeper",
              grade: "A Grade",
              category: "male",
              capNumber: 411,
              season: 2026,
              round: 4,
            },
            {
              playerId: 77,
              name: "Cameron Hill",
              grade: "A Grade",
              category: "male",
              capNumber: 412,
              season: 2026,
              round: 5,
            },
          ],
        ],
      ]),
    );
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create?kind=debut&step=3");
    await pickMatch();
    // The debutant is linked by itself, and can be changed.
    expect(await screen.findByText("Hill, Cameron")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Prefill" }));

    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=debut&step=4"));
    await screen.findByRole("button", { name: "Use Club Kit Team List" });
    expect(screen.queryByText(/Filled with sample text/)).toBeNull();
    const look = screen.getByRole("figure", { name: "Look preview" });
    expect(look).toHaveTextContent("Cameron Hill");
    expect(look).toHaveTextContent("Mandurah");

    fireEvent.click(screen.getByRole("button", { name: "Use Club Kit Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      cardInput: {
        kind: "debut",
        playerName: "Cameron Hill",
        grade: "A Grade",
        opponent: "Mandurah",
        round: 5,
        season: "2026/27",
        capNumber: 412,
      },
      subjectPlayerId: 77,
    });
    expect(JSON.stringify(post.body)).not.toMatch(/Sam Keeper/);
  });

  it("a player card's Match prefill waits for the player it is about, then links them", async () => {
    const calls = stubApi(
      {},
      matchRoutes([
        [
          "/api/players",
          {
            players: [{ id: 42, givenName: "Jarod", surname: "Little" }],
            total: 1,
            page: 1,
            limit: 10,
          },
        ],
      ]),
    );
    const { url } = renderWithHistory(<CreateWizard />, "/admin/social/create?kind=player&step=3");
    await pickMatch();
    // A match alone names no one: Prefill waits for the player.
    const prefill = screen.getByRole("button", { name: "Prefill" });
    expect(prefill).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("Search players…"), {
      target: { value: "Lit" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Little, Jarod/ }));
    expect(prefill).toBeEnabled();
    fireEvent.click(prefill);

    await waitFor(() => expect(url()).toBe("/admin/social/create?kind=player&step=4"));
    await screen.findByRole("button", { name: "Use Club Kit Team List" });
    expect(screen.queryByText(/Filled with sample text/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use Club Kit Team List" }));
    await waitFor(() => expect(url()).toBe("/admin/social/editor/501?format=portrait"));
    const post = calls.find((c) => c.method === "POST" && c.url.includes("/social-drafts"))!;
    expect(post.body).toMatchObject({
      cardInput: { kind: "player", playerName: "Jarod Little", gradesPlayed: "A Grade" },
      subjectPlayerId: 42,
    });
  });

  it("Juniors have no debut card, and a junior milestone never reads the senior debut list", async () => {
    const calls = stubApi();
    const { url } = renderWithHistory(
      <CreateWizard />,
      "/admin/social/create?team=junior&kind=debut&step=3",
    );
    // Back to the kinds: a debut is never a junior card.
    expect(await screen.findByRole("heading", { name: "What are you making?" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Debut/ })).toBeNull();
    expect(url()).toContain("team=junior");
    expect(screen.queryByText("Debutant")).toBeNull();
    expect(calls.some((c) => c.url.includes("/caps/debutants"))).toBe(false);
  });
});
