import { describe, expect, it } from "vitest";
import {
  cardSponsors,
  gradeMatchKey,
  maxSponsorLogos,
  sponsorsForCard,
  hasSponsorNameLine,
  sponsorShowOffered,
  sponsorShowsName,
  SPONSOR_SHOW_KINDS,
  SPONSOR_SHOW_PER_LOOK_KINDS,
  type CardSponsorContext,
  type SponsorLike,
} from "./card-sponsors";

const SPONSORS: SponsorLike[] = [
  { name: "Gallery", cardKinds: [], grades: [], isPresenting: false },
  { name: "Presenting", cardKinds: [], grades: [], isPresenting: true },
  { name: "A Grade Co", cardKinds: [], grades: ["A Grade"], isPresenting: false },
  { name: "Women Co", cardKinds: [], grades: ["Female B Grade"], isPresenting: false },
];

const names = (list: readonly SponsorLike[], ctx: CardSponsorContext) =>
  sponsorsForCard(list, ctx).map((s) => s.name);

describe("sponsorsForCard: sponsor per team", () => {
  it("gives a team list its team's own sponsor only", () => {
    expect(names(SPONSORS, { kind: "teamList", grade: "A Grade" })).toEqual(["A Grade Co"]);
    expect(names(SPONSORS, { kind: "teamList", grade: "female b grade" })).toEqual(["Women Co"]);
  });

  it("falls back to the presenting sponsor, never another team's", () => {
    expect(names(SPONSORS, { kind: "teamList", grade: "B Grade" })[0]).toBe("Presenting");
    expect(names(SPONSORS, { kind: "teamList", grade: "B Grade" })).not.toContain("A Grade Co");
    expect(names(SPONSORS, { kind: "teamList", grade: null })).toEqual(["Presenting", "Gallery"]);
  });

  it("leaves every other card as before (presenting first, team sponsors included)", () => {
    expect(names(SPONSORS, { kind: "ladder" })).toEqual([
      "Presenting",
      "Gallery",
      "A Grade Co",
      "Women Co",
    ]);
  });

  it("follows card types", () => {
    const list = [...SPONSORS, { name: "Results only", cardKinds: ["matchSummary"] }];
    expect(names(list, { kind: "matchSummary" })).toContain("Results only");
    expect(names(list, { kind: "ladder" })).not.toContain("Results only");
  });

  it("a team list shows one logo", () => {
    expect(maxSponsorLogos("teamList")).toBe(1);
    expect(maxSponsorLogos("milestone")).toBeUndefined();
  });

  it("matches grade labels loosely", () => {
    expect(gradeMatchKey(" A-Grade ")).toBe(gradeMatchKey("a grade"));
  });
});

describe("sponsorsForCard: player sponsors", () => {
  const PLAYER = [
    ...SPONSORS,
    { name: "Joe's Plumbing", cardKinds: [], players: [{ id: 42 }] },
    { name: "Bakery", cardKinds: [], players: [{ id: 42 }, { id: 7 }] },
    { name: "Club and Sam", cardKinds: ["matchSummary"], players: [{ id: 9 }] },
  ];

  it("a player's card carries their first sponsor only (one sponsor spot, Dec 2026)", () => {
    expect(names(PLAYER, { kind: "century", playerId: 42 })).toEqual(["Joe's Plumbing"]);
    expect(names(PLAYER, { kind: "milestone", playerId: 7 })).toEqual(["Bakery"]);
  });

  it("a Big Moment card follows its player too", () => {
    expect(names(PLAYER, { kind: "bigMoment", playerId: 42 })).toEqual(["Joe's Plumbing"]);
    expect(names(PLAYER, { kind: "bigMoment", playerId: 3 })).not.toContain("Bakery");
  });

  it("ignores the sponsor's card types on its players' cards", () => {
    expect(names(PLAYER, { kind: "debut", playerId: 9 })).toEqual(["Club and Sam"]);
  });

  it("a player without sponsors gets the club strip without other players' sponsors", () => {
    const strip = names(PLAYER, { kind: "fiveFor", playerId: 3 });
    expect(strip[0]).toBe("Presenting");
    expect(strip).not.toContain("Joe's Plumbing");
    expect(strip).not.toContain("Bakery");
    expect(strip).not.toContain("Club and Sam");
  });

  it("keeps personal sponsors off other cards unless card types are picked", () => {
    const results = names(PLAYER, { kind: "matchSummary" });
    expect(results).toContain("Club and Sam");
    expect(results).not.toContain("Joe's Plumbing");
    expect(names(PLAYER, { kind: "teamList", grade: null })).not.toContain("Bakery");
    expect(names(PLAYER, { kind: "ladder" })).not.toContain("Club and Sam");
  });

  it("only player-centred kinds follow the player", () => {
    expect(names(PLAYER, { kind: "record", playerId: 42 })).not.toContain("Joe's Plumbing");
    expect(names(PLAYER, { kind: "matchSummary", playerId: 42 })).not.toContain("Bakery");
  });

  it("never follows a fill-in or a missing player", () => {
    const fillIn = [{ name: "Fill", cardKinds: [], players: [{ id: 90001 }] }, ...SPONSORS];
    expect(names(fillIn, { kind: "milestone", playerId: 90001 })).not.toContain("Fill");
    expect(names(PLAYER, { kind: "milestone", playerId: null })[0]).toBe("Presenting");
  });
});

describe("cardSponsors", () => {
  const LIST = [
    ...SPONSORS,
    { name: "Joe's Plumbing", cardKinds: [], players: [{ id: 42 }] },
    { name: "Bakery", cardKinds: [], players: [{ id: 42 }] },
  ];

  it("names the player's first sponsor on their card", () => {
    const r = cardSponsors(LIST, { kind: "player", playerId: 42 });
    expect(r.sponsors.map((s) => s.name)).toEqual(["Joe's Plumbing"]);
    expect(r.presentingName).toBe("Joe's Plumbing");
    // Both stay on the player's sponsor fields (the Sponsored Player look names two).
    expect(r.playerSponsors.map((s) => s.name)).toEqual(["Joe's Plumbing", "Bakery"]);
  });

  it("names the club's presenting sponsor otherwise", () => {
    expect(cardSponsors(LIST, { kind: "player", playerId: 5 }).presentingName).toBe("Presenting");
    expect(cardSponsors(LIST, { kind: "ladder" }).presentingName).toBe("Presenting");
    expect(cardSponsors(SPONSORS.slice(0, 1), { kind: "ladder" }).presentingName).toBeNull();
  });
});

describe("cardSponsors: the player's own sponsors", () => {
  const LIST = [
    ...SPONSORS,
    { name: "Joe's Plumbing", cardKinds: [], players: [{ id: 42 }] },
    { name: "Bakery", cardKinds: [], players: [{ id: 42 }] },
  ];

  it("lists them for the {{playerSponsor…}} fields on the player's card", () => {
    expect(
      cardSponsors(LIST, { kind: "century", playerId: 42 }).playerSponsors.map((s) => s.name),
    ).toEqual(["Joe's Plumbing", "Bakery"]);
  });

  it("an announcement follows a player picked for it", () => {
    const r = cardSponsors(LIST, { kind: "announcement", playerId: 42 });
    expect(r.sponsors.map((s) => s.name)).toEqual(["Joe's Plumbing", "Bakery"]);
    expect(r.playerSponsors).toHaveLength(2);
  });

  it("is empty for a player without sponsors and on other cards", () => {
    expect(cardSponsors(LIST, { kind: "century", playerId: 7 }).playerSponsors).toEqual([]);
    expect(cardSponsors(LIST, { kind: "matchSummary", playerId: 42 }).playerSponsors).toEqual([]);
    expect(cardSponsors(LIST, { kind: "announcement" }).playerSponsors).toEqual([]);
  });
});

describe("sponsorShowsName (Season sponsor: Logo / Text)", () => {
  it("is the premiership card set to Text only", () => {
    expect(sponsorShowsName("premiership", "text")).toBe(true);
    expect(sponsorShowsName("premiership", "logo")).toBe(false);
    expect(sponsorShowsName("premiership", undefined)).toBe(false);
    // A match result and a team list with no name line to show instead keep the logo.
    expect(sponsorShowsName("matchSummary", "text")).toBe(false);
    expect(sponsorShowsName("teamList", "text")).toBe(false);
  });

  it("offers a club kind per look: only where the design has the name line", () => {
    const named = {
      pages: { card: { layers: [{ id: "n", showWhen: { noField: "sponsor1" } }] } },
    };
    const nested = {
      pages: { team: { layers: [{ id: "g", children: [{ showWhen: { noField: "sponsor1" } }] }] } },
    };
    const logoOnly = { pages: { result: { layers: [{ id: "l", content: "{{sponsor1}}" }] } } };
    for (const kind of SPONSOR_SHOW_PER_LOOK_KINDS) {
      expect(hasSponsorNameLine(named)).toBe(true);
      expect(sponsorShowOffered(kind, named), kind).toBe(true);
      expect(sponsorShowOffered(kind, nested), kind).toBe(true);
      expect(sponsorShowsName(kind, "text", named), kind).toBe(true);
      expect(sponsorShowsName(kind, "logo", named), kind).toBe(false);
      // Duotone's lone logo: no name line, so Text would leave no sponsor at all.
      expect(sponsorShowOffered(kind, logoOnly), kind).toBe(false);
      expect(sponsorShowsName(kind, "text", logoOnly), kind).toBe(false);
    }
    // A club kind's name line is at Portrait and Story: Square and Landscape keep the logo.
    expect(sponsorShowsName("ladder", "text", named, "portrait")).toBe(true);
    expect(sponsorShowsName("ladder", "text", named, "story")).toBe(true);
    expect(sponsorShowsName("ladder", "text", named, "square")).toBe(false);
    expect(sponsorShowsName("ladder", "text", named, "landscape")).toBe(false);
    expect(sponsorShowsName("milestone", "text", logoOnly, "square")).toBe(true);
    // The every-look kinds don't depend on the document.
    expect(sponsorShowOffered("milestone", logoOnly)).toBe(true);
    // A set has no switch.
    expect(sponsorShowOffered("weekendWrap", named)).toBe(false);
  });

  it("covers the player cards too, whose footers now have a name line (Dec 2026)", () => {
    const PLAYER_CARDS = ["milestone", "century", "fiveFor", "debut", "player", "newSigning"];
    for (const kind of [...PLAYER_CARDS, "bigMoment"]) {
      expect(sponsorShowsName(kind, "text"), kind).toBe(true);
      expect(sponsorShowsName(kind, "logo"), kind).toBe(false);
      expect(sponsorShowsName(kind, undefined), kind).toBe(false);
    }
    expect([...SPONSOR_SHOW_KINDS].sort()).toEqual(
      [
        "premiership",
        ...PLAYER_CARDS,
        "bigMoment",
        "announcement",
        ...SPONSOR_SHOW_PER_LOOK_KINDS,
      ].sort(),
    );
    // Sets (carousels) stay off the switch.
    for (const kind of ["weekendWrap", "roundFixtures", "resultsSummary", "teamListRound"])
      expect(SPONSOR_SHOW_KINDS.has(kind), kind).toBe(false);
  });
});

/**
 * A player card's footer sponsor (a Create-prefilled Milestone, Dec 2026):
 * with no sponsor of the player's own, the card carries the club's presenting
 * sponsor, as every other card does, so its logo shows where its name does.
 */
describe("sponsorsForCard: a player card's presenting sponsor fallback", () => {
  const CLUB = [
    {
      name: "4 Life Physiotherapy",
      cardKinds: ["teamList"],
      isPresenting: true,
      logoUrl: "4l.png",
    },
    { name: "Gallery", cardKinds: ["teamList"], logoUrl: "gallery.png" },
    { name: "Sam's Sponsor", cardKinds: [], players: [{ id: 42 }], logoUrl: "sam.png" },
  ];
  const PLAYER_KINDS = ["milestone", "century", "fiveFor", "debut", "player", "newSigning"];

  it("a player with no sponsor of their own carries the presenting sponsor, and names it", () => {
    for (const kind of [...PLAYER_KINDS, "bigMoment"]) {
      const r = cardSponsors(CLUB, { kind, playerId: 7 });
      expect(
        r.sponsors.map((s) => s.name),
        kind,
      ).toEqual(["4 Life Physiotherapy"]);
      expect(r.presentingName, kind).toBe("4 Life Physiotherapy");
      expect(r.playerSponsors, kind).toEqual([]);
    }
    // No player picked: the same.
    expect(names(CLUB, { kind: "milestone", playerId: null })).toEqual(["4 Life Physiotherapy"]);
  });

  it("a player with a sponsor of their own carries that sponsor only", () => {
    const r = cardSponsors(CLUB, { kind: "milestone", playerId: 42 });
    expect(r.sponsors.map((s) => s.name)).toEqual(["Sam's Sponsor"]);
    expect(r.presentingName).toBe("Sam's Sponsor");
  });

  it("a junior player card gets no presenting fallback", () => {
    for (const kind of [...PLAYER_KINDS, "bigMoment"])
      expect(names(CLUB, { kind, playerId: 7, junior: true }), kind).toEqual([]);
  });

  it("keeps the strip's cap: player cards carry up to three, a premiership one", () => {
    expect(maxSponsorLogos("milestone")).toBeUndefined();
    expect(maxSponsorLogos("premiership")).toBe(1);
  });
});

/**
 * Team sponsor first, then the presenting sponsor as a fallback (Dec 2026).
 * Modelled on Halls Head: every sponsor ticks only Team List and Round Team
 * Lists, Community Bank sponsors the Female A and B teams, and a premiership
 * card used to get an empty strip while its "presented by" line still named
 * the presenting sponsor.
 */
describe("sponsorsForCard: team sponsor first, presenting sponsor fallback", () => {
  const TEAM_LISTS = ["teamList", "teamListRound"];
  const CLUB = [
    { name: "Major Partner", cardKinds: TEAM_LISTS, isPresenting: true, logoUrl: "major.png" },
    {
      name: "Community Bank Halls Head",
      cardKinds: TEAM_LISTS,
      grades: ["Female A Grade", "Female B Grade"],
      logoUrl: "bank.png",
    },
    { name: "A Grade Co", cardKinds: TEAM_LISTS, grades: ["A Grade"], logoUrl: "a.png" },
    { name: "Gallery", cardKinds: TEAM_LISTS, logoUrl: "gallery.png" },
    { name: "Sam's Sponsor", cardKinds: [], players: [{ id: 42 }], logoUrl: "sam.png" },
  ];
  const strip = (ctx: CardSponsorContext, list: SponsorLike[] = CLUB) => names(list, ctx);

  it("a premiership card with no sponsor ticked for it carries the presenting sponsor", () => {
    expect(strip({ kind: "premiership", grade: "B Grade" })).toEqual(["Major Partner"]);
    expect(strip({ kind: "premiership" })).toEqual(["Major Partner"]);
    const r = cardSponsors(CLUB, { kind: "premiership", grade: "B Grade" });
    expect(r.sponsors[0]!.logoUrl).toBe("major.png");
    expect(r.presentingName).toBe("Major Partner");
  });

  it("a Female A Grade premiership carries the Female A team sponsor, and the name line agrees", () => {
    const r = cardSponsors(CLUB, { kind: "premiership", grade: "Female A Grade" });
    expect(r.sponsors.map((s) => s.name)).toEqual(["Community Bank Halls Head"]);
    expect(r.presentingName).toBe("Community Bank Halls Head");
    expect(r.playerSponsors).toEqual([]);
  });

  it("a game day fixture card follows its team's sponsor too", () => {
    expect(strip({ kind: "matchDay", grade: "female b grade" })).toEqual([
      "Community Bank Halls Head",
    ]);
    expect(cardSponsors(CLUB, { kind: "matchDay", grade: "A Grade" }).presentingName).toBe(
      "A Grade Co",
    );
    // No team sponsor: the presenting sponsor, as for any other card.
    expect(strip({ kind: "matchDay", grade: "C Grade" })).toEqual(["Major Partner"]);
  });

  it("other kinds with a grade keep the club strip, not the team's sponsor", () => {
    for (const kind of ["gradeLeader", "record", "matchSummary", "ladder"])
      expect(strip({ kind, grade: "Female A Grade" }), kind).toEqual(["Major Partner"]);
  });

  it("a sponsor ticked for the kind still wins over the presenting fallback", () => {
    const list = [...CLUB, { name: "Flags Co", cardKinds: ["premiership"], logoUrl: "f.png" }];
    expect(strip({ kind: "premiership", grade: "B Grade" }, list)).toEqual(["Flags Co"]);
    expect(cardSponsors(list, { kind: "premiership", grade: "B Grade" }).presentingName).toBe(
      "Major Partner",
    );
  });

  it("leaves a team list as it was", () => {
    expect(strip({ kind: "teamList", grade: "Female A Grade" })).toEqual([
      "Community Bank Halls Head",
    ]);
    expect(strip({ kind: "teamList", grade: "B Grade" })).toEqual(["Major Partner", "Gallery"]);
    expect(strip({ kind: "teamList", grade: null })).toEqual(["Major Partner", "Gallery"]);
    // The existing team list fixtures (top of this file) still read the same.
    expect(names(SPONSORS, { kind: "teamList", grade: "A Grade" })).toEqual(["A Grade Co"]);
    expect(names(SPONSORS, { kind: "teamList", grade: "B Grade" })).toEqual([
      "Presenting",
      "Gallery",
    ]);
  });

  it("names a team list's own sponsor on its name line (it used to name the presenting one)", () => {
    expect(cardSponsors(CLUB, { kind: "teamList", grade: "A Grade" }).presentingName).toBe(
      "A Grade Co",
    );
    expect(cardSponsors(CLUB, { kind: "teamList", grade: "B Grade" }).presentingName).toBe(
      "Major Partner",
    );
  });

  it("leaves a player's card as it was", () => {
    const r = cardSponsors(CLUB, { kind: "century", grade: "Female A Grade", playerId: 42 });
    expect(r.sponsors.map((s) => s.name)).toEqual(["Sam's Sponsor"]);
    expect(r.presentingName).toBe("Sam's Sponsor");
    // A player without sponsors: never another player's, never the team's.
    const other = cardSponsors(CLUB, { kind: "century", grade: "Female A Grade", playerId: 7 });
    expect(other.sponsors.map((s) => s.name)).toEqual(["Major Partner"]);
    expect(other.presentingName).toBe("Major Partner");
    expect(other.playerSponsors).toEqual([]);
  });

  it("never falls back to a presenting sponsor that step 3 leaves out", () => {
    // A presenting sponsor tagged with another team stays off a team list.
    const teamPresenting = [
      { name: "Big Co", cardKinds: ["ladder"], grades: ["A Grade"], isPresenting: true },
    ];
    expect(strip({ kind: "teamList", grade: "B Grade" }, teamPresenting)).toEqual([]);
    // A presenting sponsor tagged with a player stays off another player's card.
    const playerPresenting = [
      { name: "Big Co", cardKinds: ["ladder"], players: [{ id: 9 }], isPresenting: true },
    ];
    expect(strip({ kind: "milestone", playerId: 3 }, playerPresenting)).toEqual([]);
  });

  it("with no presenting sponsor, a card with nothing ticked keeps an empty strip", () => {
    const noPresenting = CLUB.map((s) => ({ ...s, isPresenting: false }));
    const r = cardSponsors(noPresenting, { kind: "premiership", grade: "B Grade" });
    expect(r.sponsors).toEqual([]);
    expect(r.presentingName).toBeNull();
    expect(strip({ kind: "ladder" }, noPresenting)).toEqual([]);
  });

  it("keeps the one-sponsor cap on the kinds that had it", () => {
    expect(maxSponsorLogos("premiership")).toBe(1);
    expect(maxSponsorLogos("matchSummary")).toBe(1);
    expect(maxSponsorLogos("teamList")).toBe(1);
    expect(maxSponsorLogos("matchDay")).toBeUndefined();
  });
});

describe("sponsorsForCard: junior cards keep their rule", () => {
  const TEAM_LISTS = ["teamList"];
  const CLUB = [
    { name: "Major Partner", cardKinds: TEAM_LISTS, isPresenting: true },
    { name: "Junior Co", cardKinds: TEAM_LISTS, grades: ["Under 12 Gold"] },
    { name: "Results Co", cardKinds: ["matchSummary"] },
  ];
  const strip = (ctx: CardSponsorContext) => names(CLUB, ctx);

  it("never reaches the presenting sponsor by the fallback", () => {
    for (const kind of ["premiership", "matchDay", "ladder", "juniorHighlights", "bigMoment"])
      expect(strip({ kind, grade: "Under 13", junior: true }), kind).toEqual([]);
    // The same cards, senior, do.
    expect(strip({ kind: "ladder" })).toEqual(["Major Partner"]);
  });

  it("takes no team sponsor beyond a team list's", () => {
    expect(strip({ kind: "matchDay", grade: "Under 12 Gold", junior: true })).toEqual([]);
    expect(strip({ kind: "premiership", grade: "Under 12 Gold", junior: true })).toEqual([]);
    // A junior team list carries its team's own sponsor, as it always did.
    expect(strip({ kind: "teamList", grade: "Under 12 Gold", junior: true })).toEqual([
      "Junior Co",
    ]);
  });

  it("still carries the club-wide sponsors ticked for its kind", () => {
    expect(strip({ kind: "matchSummary", junior: true })).toEqual(["Results Co"]);
    expect(strip({ kind: "teamList", grade: "Under 9", junior: true })).toEqual(["Major Partner"]);
  });

  it("keeps its name line on the club's presenting sponsor", () => {
    expect(cardSponsors(CLUB, { kind: "ladder", junior: true }).presentingName).toBe(
      "Major Partner",
    );
    expect(
      cardSponsors(CLUB, { kind: "matchDay", grade: "Under 12 Gold", junior: true }).presentingName,
    ).toBe("Major Partner");
  });
});

/**
 * Ash, 23 Dec 2026: a player card has one sponsor spot, no duplicates. The
 * player's own sponsor when they have one, else the club's presenting sponsor,
 * never both. Junior cards and every other kind keep their rule.
 */
describe("sponsorsForCard: one sponsor on a senior player card", () => {
  const PLAYER_CARDS = [
    "milestone",
    "century",
    "fiveFor",
    "debut",
    "player",
    "newSigning",
    "bigMoment",
  ];
  const CLUB = [
    { name: "Gallery", cardKinds: [] },
    {
      name: "Ticked",
      cardKinds: ["milestone", "century", "fiveFor", "debut", "player", "newSigning", "bigMoment"],
    },
    { name: "Presenting", cardKinds: ["teamList"], isPresenting: true },
    { name: "Own One", cardKinds: [], players: [{ id: 42 }] },
    { name: "Own Two", cardKinds: [], players: [{ id: 42 }] },
  ];

  for (const kind of PLAYER_CARDS) {
    it(`${kind}: the player's own sponsor, else the presenting sponsor, never both`, () => {
      expect(names(CLUB, { kind, playerId: 42 })).toEqual(["Own One"]);
      expect(names(CLUB, { kind, playerId: 7 })).toEqual(["Presenting"]);
      expect(names(CLUB, { kind })).toEqual(["Presenting"]);
      expect(cardSponsors(CLUB, { kind, playerId: 7 }).presentingName).toBe("Presenting");
    });
  }

  it("with no presenting sponsor, the first club sponsor of the kind, alone", () => {
    const noPresenting = CLUB.filter((sp) => !sp.isPresenting);
    expect(names(noPresenting, { kind: "milestone", playerId: 7 })).toEqual(["Gallery"]);
  });

  it("a presenting sponsor that is someone's player sponsor stays off", () => {
    const list = [
      { name: "Gallery", cardKinds: [] },
      { name: "Presenting Sam", cardKinds: [], isPresenting: true, players: [{ id: 9 }] },
    ];
    expect(names(list, { kind: "century", playerId: 7 })).toEqual(["Gallery"]);
  });

  it("a junior player card keeps its rule: the club sponsors ticked, no presenting fallback", () => {
    expect(names(CLUB, { kind: "milestone", playerId: 7, junior: true })).toEqual([
      "Gallery",
      "Ticked",
    ]);
    const presentingOnly = CLUB.filter((sp) => sp.isPresenting);
    expect(names(presentingOnly, { kind: "milestone", junior: true })).toEqual([]);
  });

  it("an announcement and the club's cards keep their strip", () => {
    expect(names(CLUB, { kind: "announcement", playerId: 7 })).toEqual(["Gallery"]);
    expect(names(CLUB, { kind: "announcement", playerId: 42 })).toEqual(["Own One", "Own Two"]);
    expect(names(CLUB, { kind: "ladder" })).toEqual(["Gallery"]);
  });
});
