/**
 * The card kind × look matrix (`docs/testing/kind-look-matrix.md`), enforced.
 *
 * Every bundle template (enumerated from the bundle index,
 * `lib/template-bundles/index.ts`) at Portrait and Story, five checks:
 *
 *  1. Create prefill: the kind's Create prefill, fed realistic data, binds
 *     every live field the design draws; nothing shows a sample default.
 *  2. Photo: a design with a photo layer draws the photo Create picks
 *     (`PackCardData.photoUrl`, routed by `KIND_PHOTO_SLOT`); a junior card
 *     draws none.
 *  3. Sponsor logo: the sponsor's logo is drawn (the footer tile or the
 *     strip), and a name line names it only when it has no logo.
 *  4. Logo / Text switch: offered (`sponsorShowOffered`) for the kinds whose
 *     every look has the name line, and per look for the club kinds where the
 *     look's design has one; Text then names the sponsor once with no logo.
 *  5. Single sponsor on player cards: a player with their own sponsor shows
 *     exactly one logo, theirs; a player without one shows exactly one logo,
 *     the club's presenting sponsor's (Ash, 23 Dec 2026).
 *  6. Sponsor shown once: at every size, a card draws its sponsor once, as
 *     its logo or, with no logo, as its name line, never both.
 *
 * Where a check doesn't apply by design, or a gap is left for a decision, the
 * tables below say so; the doc lists the same.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLANK_PACK_ID,
  renderPackCard,
  resolveCardTokens,
  type CardAdjustments,
  type PackCardData,
} from "@/lib/pack-render";
import type { CardKind, CardSize, ShareCardInput } from "@/lib/share-card";
import { cardSponsorData } from "@/lib/pack-card-data";
import {
  PLAYER_SPONSOR_KINDS,
  SINGLE_SPONSOR_PLAYER_KINDS,
  SPONSOR_SHOW_KINDS,
  SPONSOR_SHOW_PER_LOOK_KINDS,
  sponsorShowOffered,
} from "@workspace/scorecard/card-sponsors";
import {
  isDocumentV2,
  normaliseDocument,
  pageForInput,
  primaryPage,
} from "@workspace/scorecard/kind-templates";
import {
  buildCardInput,
  initialCardState,
  type CardFormState,
} from "@/components/card-forms/logic";
import { DESCRIPTORS } from "@/components/card-forms/descriptors";
import {
  clubSeasonTotalsToState,
  fixtureRoundTeamsToState,
  fixtureRoundToState,
  fixtureToCountdownState,
  fixtureToMatchDayState,
  groupFixturesByRound,
  ladderRowsToState,
  milestoneItemToState,
  momentToBigMomentState,
  premiershipToState,
  roundResultsToResultsState,
  roundResultsToTeamOfWeekState,
  weekendWrapToState,
} from "@/components/card-forms/prefill";
import { isSetKind } from "@/lib/card-sets/plan";
import { applyPackData, bindInput, KIND_PHOTO_SLOT } from "./bind";
import { fieldDefaults, resolveTemplate } from "./templates";

const ROOT = path.resolve(__dirname, "../../../../..");
const BUNDLES = path.join(ROOT, "lib/template-bundles");

/** Every look/kind the bundle index ships (the web app never imports the index itself). */
const INDEX: Array<{ look: string; kind: string }> = [
  ...readFileSync(path.join(BUNDLES, "index.ts"), "utf8").matchAll(
    /from "\.\/([a-z0-9-]+)\/([a-zA-Z0-9]+)\.json"/g,
  ),
]
  .map(([, look, kind]) => ({ look: look!, kind: kind! }))
  .filter((t) => t.kind !== "look" && t.look !== "elements");

const doc = (look: string, kind: string): CardAdjustments =>
  (
    JSON.parse(readFileSync(path.join(BUNDLES, look, `${kind}.json`), "utf8")) as {
      document: CardAdjustments;
    }
  ).document;

const SIZES = ["portrait", "story"] as const;
const ALL_SIZES = ["square", "portrait", "story", "landscape"] as const;
const CLUB = "Seaview Park CC";
const CREST = "https://cdn.example.org/crest.png";
const PHOTO = "https://cdn.example.org/create-picked.jpg";
const PRESENTING_LOGO = "https://cdn.example.org/presenting-logo.png";
const TICKED_LOGO = "https://cdn.example.org/ticked-logo.png";
const OWN_LOGO = "https://cdn.example.org/own-logo.png";
const PRESENTING = "Harbourside Physio";
const OWN = "Coastal Plumbing";

/** The club's sponsors: a presenting one, one ticked for every card, a player's own. */
const SPONSOR_BUNDLE = {
  activeSponsors: [
    { name: "Ticked Bakery", logoUrl: TICKED_LOGO, cardKinds: [] },
    { name: PRESENTING, logoUrl: PRESENTING_LOGO, cardKinds: [], isPresenting: true },
    { name: OWN, logoUrl: OWN_LOGO, cardKinds: [], players: [{ id: 42 }] },
  ],
};

/** The pages of a v2 document with layers at `size`. */
function coversSize(adj: CardAdjustments, kind: string, size: CardSize): boolean {
  if (!isDocumentV2(adj)) return false;
  const d = normaliseDocument(adj, kind);
  const layers = d.pages[primaryPage(kind)]?.layers ?? [];
  const on = (l: { sizes?: string[]; children?: unknown[] }): boolean =>
    !l.sizes || l.sizes.includes(size);
  return layers.some((l) => on(l as never));
}

type Drawn = { id: string; el: HTMLElement };
function drawn(html: string): Drawn[] {
  const host = document.createElement("div");
  host.innerHTML = html;
  return Array.from(host.querySelectorAll<HTMLElement>("[data-layer-id]")).map((el) => ({
    id: el.getAttribute("data-layer-id")!,
    el,
  }));
}

/** Every layer of a document by id (groups' children too), across its pages. */
function layersById(adj: CardAdjustments): Map<string, { content?: string; kind?: string }> {
  const out = new Map<string, { content?: string; kind?: string }>();
  const visit = (list: unknown[]) => {
    for (const raw of list) {
      const l = raw as { id: string; children?: unknown[] };
      out.set(l.id, l as never);
      if (l.children) visit(l.children);
    }
  };
  for (const page of Object.values(
    (adj as { pages?: Record<string, { layers?: unknown[] }> }).pages ?? {},
  ))
    visit(page?.layers ?? []);
  return out;
}

const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;
const tokensOf = (text: string | undefined) => [...(text ?? "").matchAll(TOKEN)].map((m) => m[1]!);

/** Tokens the club's own data fills on every card (brand, sponsors), not the prefill. */
const CLUB_TOKENS = new Set([
  "clubName",
  "clubHashtag",
  "hashtags",
  "hashtagsExtra",
  "clubTagline",
  "clubMonogram",
  "sponsorPresentedBy",
  "playerSponsorName",
  "playerSponsor2Name",
]);

const realData = (over: Partial<PackCardData> = {}): PackCardData =>
  ({
    brand: { name: CLUB, logoUrl: CREST, primaryColour: "#1f6f43", tagline: "Est. 1962" },
    hashtag: "#SeaviewPark",
    photoUrl: PHOTO,
    sponsors: [{ name: PRESENTING, logoUrl: PRESENTING_LOGO }],
    presentingSponsorName: PRESENTING,
    ...over,
  }) as PackCardData;

function draw(
  input: ShareCardInput,
  adj: CardAdjustments,
  size: CardSize,
  data: PackCardData,
  junior = false,
) {
  const tokens = resolveCardTokens({ theme: null, junior, data, packId: BLANK_PACK_ID });
  return renderPackCard(input, size, true, tokens, junior, data, BLANK_PACK_ID, adj);
}

/* ------------------------------------------------------------ 1. Prefill */

const fixture = (over: Record<string, unknown> = {}) =>
  ({
    id: 501,
    grade: "B Grade",
    roundLabel: "Round 11",
    opponentName: "Rockingham Districts",
    opponentLogoUrl: "https://cdn.example.org/rockingham.png",
    venue: "Lark Hill Oval 2",
    startAt: "2027-01-23T02:30:00.000Z",
    isHome: false,
    source: "playhq",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as never;

const ROUND = {
  roundLabel: "Round 11",
  dateLabel: "SATURDAY 23RD JANUARY 2027",
  results: [
    {
      grade: "B Grade",
      clubScore: "7/231",
      oppName: "Rockingham Districts",
      oppScore: "188",
      outcome: "WON",
      note: null,
      batters: [
        { name: "Riley Carver", figure: "88" },
        { name: "Owen Pike", figure: "41" },
      ],
      bowlers: [
        { name: "Tom Brandt", figure: "4/31" },
        { name: "Ash Lowe", figure: "3/40" },
      ],
    },
  ],
  teamOfWeek: [
    { name: "Riley Carver", figure: "88", grade: "B Grade", photoUrl: null },
    { name: "Tom Brandt", figure: "4/31", grade: "B Grade", photoUrl: null },
  ],
} as never;

/** The grade's latest completed round (`GET /social-prefill/ladder-round`). */
const LADDER_ROUND = 10;

/**
 * Each kind's Create prefill with realistic data, as its panel applies it
 * (`{ ...card.state, ...patch }`), or why it isn't driven here.
 */
const PREFILL: Record<string, { patch: () => CardFormState } | { none: string }> = {
  milestone: {
    patch: () =>
      milestoneItemToState({
        kind: "career",
        playerName: "Riley Carver",
        boardKey: "games",
        threshold: 150,
        value: 150,
        tierIndex: 2,
        career: {
          runs: 3120,
          wickets: 41,
          catches: 66,
          stumpings: 0,
          highScore: "117*",
          bestBowling: "4/22",
        },
      } as never),
  },
  premiership: {
    patch: () =>
      premiershipToState({
        grade: "C Grade",
        year: 2019,
        matchDate: "2019-03-16",
        competition: "Peel Cricket Association",
        result: "Won by 4 wickets",
        mom: "Owen Pike",
      } as never),
  },
  bigMoment: {
    patch: () =>
      momentToBigMomentState({
        id: 9,
        kind: "century",
        playerId: 42,
        playerName: "Riley Carver",
        grade: "B Grade",
        round: 11,
        opponent: "Rockingham Districts",
        input: { runs: 112, balls: 96, notOut: true },
      } as never),
  },
  matchDay: { patch: () => fixtureToMatchDayState(fixture()) },
  countdown: { patch: () => fixtureToCountdownState(fixture()) },
  ladder: {
    patch: () =>
      ladderRowsToState(
        "B Grade",
        [
          "Seaview Park",
          "Rockingham Districts",
          "Baldivis",
          "Mandurah",
          "Halls Head",
          "Pinjarra",
        ].map(
          (team, i) =>
            ({
              pos: i + 1,
              team,
              played: 11,
              won: 9 - i,
              lost: 2 + i,
              points: 54 - 6 * i,
              isClub: i === 0,
            }) as never,
        ),
        LADDER_ROUND,
      ),
  },
  clubLeaderboard: {
    patch: () =>
      clubSeasonTotalsToState(2026, "Wickets", [
        {
          gradeLabel: "A Grade",
          topRunScorer: { playerName: "Riley Carver", value: 512 },
          topWicketTaker: { playerName: "Tom Brandt", value: 27 },
          topDismissals: null,
          topCatches: null,
        },
        {
          gradeLabel: "B Grade",
          topRunScorer: { playerName: "Owen Pike", value: 377 },
          topWicketTaker: null,
          topDismissals: null,
          topCatches: null,
        },
      ] as never),
  },
  weekendWrap: {
    patch: () =>
      weekendWrapToState({
        roundLabel: "ROUND 11 WRAP",
        dateLabel: "23–24 JAN",
        dateRange: "23–24 JAN",
        matches: [
          {
            gradeLabel: "A",
            resultLine: "Won by 43 runs",
            performers: "Carver 88",
            outcome: "WON",
          },
          {
            gradeLabel: "B",
            resultLine: "Lost by 2 wickets",
            performers: "Brandt 4/31",
            outcome: "LOST",
          },
        ],
      } as never),
  },
  roundFixtures: {
    patch: () =>
      fixtureRoundToState(
        groupFixturesByRound([
          fixture({ id: 601, grade: "A Grade" }),
          fixture({ id: 602, grade: "B Grade", startAt: "2027-01-23T03:00:00.000Z" }),
        ])[0]!,
      ),
  },
  teamListRound: {
    patch: () => {
      const round = groupFixturesByRound([fixture({ id: 701, grade: "A Grade" })])[0]!;
      const players = ["Riley Carver", "Owen Pike", "Tom Brandt", "Ash Lowe"].map(
        (displayName, i) => ({
          playerId: 100 + i,
          displayName,
          order: i + 1,
        }),
      );
      return fixtureRoundTeamsToState(
        round,
        new Map([[701, { isPublished: true, players, debutPlayerIds: [] } as never]]),
      ) as CardFormState;
    },
  },
  resultsSummary: { patch: () => roundResultsToResultsState(ROUND, CLUB) },
  teamOfWeek: { patch: () => roundResultsToTeamOfWeekState(ROUND) },
  // The match prefill fills a match card's context only; the player and their
  // figures are the admin's to enter, so nothing false is asserted.
  player: {
    none: "match context only; player linking handled in create/link-player-match-prefill",
  },
  debut: { none: "match context only; player linking handled in create/link-player-match-prefill" },
  record: { none: "match context only (grade); the record is typed" },
  gradeLeader: { none: "match context only (grade); the leader is typed" },
  // The server builds these cards (ADR-010 P7); the panel clears the sample first.
  matchSummary: { none: "server-built card (the panel clears the sample)" },
  teamList: { none: "server-built card (the panel clears the sample)" },
  century: { none: "server-built moment card (the panel clears the sample)" },
  fiveFor: { none: "server-built moment card (the panel clears the sample)" },
  // Form only: no data source.
  newSigning: { none: "no prefill (form only)" },
  tradingCard: { none: "no prefill (form only)" },
  juniorHighlights: { none: "no prefill (form only)" },
  announcement: { none: "no prefill (form only)" },
  awardWinner: { none: "no prefill (form only)" },
  sponsor: { none: "no prefill (form only)" },
};

/**
 * Lines a prefill leaves as the kind's own editorial default, by kind: copy
 * that fits any card of the kind ("THE WAIT IS ALMOST OVER", "SENIOR TEAM OF
 * THE WEEK"), for the admin to reword. Not sample data.
 */
const HAND_FILLED: Record<string, readonly string[]> = {
  countdown: ["hypeLine1", "hypeLine2"],
  teamOfWeek: ["title"],
};

/** A kind's sample card with its Create prefill applied, as the panel applies it. */
function prefilled(kind: string, patch: CardFormState): ShareCardInput {
  const k = kind as CardKind;
  return buildCardInput(k, { ...initialCardState(k, CLUB), ...patch }, false);
}

/** The live fields a drawn design shows from the template's sample or the kind's sample card. */
function sampleLeaks(look: string, kind: string, size: CardSize): string[] {
  const spec = PREFILL[kind];
  if (!spec || "none" in spec) return [];
  const k = kind as CardKind;
  const filled = prefilled(kind, spec.patch());
  const sample = buildCardInput(k, initialCardState(k, CLUB), false);
  const data = realData();
  const adj = doc(look, kind);
  const bound = bindInput(filled, BLANK_PACK_ID);
  applyPackData(bound, data, kind);
  const sampleBound = bindInput(sample, BLANK_PACK_ID);
  applyPackData(sampleBound, data, kind);
  const template = resolveTemplate(filled, null);
  const defaults = template ? fieldDefaults(template) : {};
  const byId = layersById(adj);
  const leaks = new Set<string>();
  for (const { id } of drawn(draw(filled, adj, size, data))) {
    const layer = byId.get(id);
    if (!layer || layer.kind !== "text") continue;
    for (const t of tokensOf(layer.content)) {
      if (CLUB_TOKENS.has(t) || HAND_FILLED[kind]?.includes(t)) continue;
      const value = bound.values[t];
      if (value === undefined) {
        if (defaults[t]) leaks.add(`${t} (template sample)`);
        continue;
      }
      if (value && value === sampleBound.values[t]) leaks.add(`${t} (sample card)`);
    }
  }
  return [...leaks].sort();
}

/* ---------------------------------------------------------- the matrix */

/** Looks drawn for the player's own sponsor only (no club sponsor layer by design). */
const PLAYER_SPONSOR_LOOKS = new Set(["sponsored-player"]);
/** Looks with no sponsor on their match result by design (Ovation Match Graphics). */
const NO_SPONSOR_LOOK = (look: string) => look.startsWith("omg-");

/**
 * Known sponsor gaps left for a decision (`Not fixed here`): look/kind → why.
 * Anything else must draw the sponsor's logo at Portrait and Story.
 */
const SPONSOR_GAPS: Record<string, string> = {
  "sponsored-player/announcement": "the look draws the player's own sponsor only",
  "sponsored-player/sponsor": "the card is the sponsor's own (its art), no club sponsor layer",
};

/**
 * Looks whose club kinds draw a lone logo with no name line to fall back to
 * (Duotone's match day, match result and team list): the Logo / Text switch
 * is per look for those kinds (`sponsorShowOffered`), so it isn't offered here.
 */
const NO_NAME_LINE_LOOKS = new Set(["duotone"]);

const covered = INDEX.flatMap(({ look, kind }) =>
  SIZES.filter((size) => coversSize(doc(look, kind), kind, size)).map((size) => ({
    look,
    kind,
    size,
  })),
);

const sponsorLogos = (html: string) =>
  drawn(html)
    .flatMap(({ el }) => Array.from(el.querySelectorAll("img")))
    .map((img) => img.getAttribute("src") ?? "")
    .filter((src) => [PRESENTING_LOGO, TICKED_LOGO, OWN_LOGO].includes(src));

const namesSponsor = (html: string, name: string) =>
  drawn(html)
    .filter(({ el }) => el.children.length === 0 || !el.querySelector("[data-layer-id]"))
    .filter(({ el }) => (el.textContent ?? "").includes(name)).length;

const sampleInput = (kind: string, junior = false) =>
  ({
    ...buildCardInput(kind as CardKind, initialCardState(kind as CardKind, CLUB), junior),
    kind,
  }) as ShareCardInput;

describe("kind × look matrix: the bundle index", () => {
  it("covers every look and kind it ships, Portrait and Story", () => {
    expect(INDEX.length).toBeGreaterThan(200);
    expect(covered.length).toBeGreaterThan(390);
    for (const { kind } of INDEX) expect(DESCRIPTORS[kind as CardKind], kind).toBeTruthy();
  });
});

describe("1. Create prefill binds every drawn field", () => {
  it("names a prefill (or why there is none) for every kind", () => {
    for (const { kind } of INDEX) expect(PREFILL[kind], kind).toBeTruthy();
    // The descriptor and the table agree on which kinds have no data source.
    for (const [kind, spec] of Object.entries(PREFILL))
      if ("none" in spec && spec.none.startsWith("no prefill"))
        expect(DESCRIPTORS[kind as CardKind].prefill, kind).toBe("none");
  });

  for (const { look, kind, size } of covered) {
    const spec = PREFILL[kind];
    if (!spec || "none" in spec) continue;
    it(`${look}/${kind} at ${size}: no sample text left`, () => {
      expect(sampleLeaks(look, kind, size)).toEqual([]);
    });
  }

  /** The text a drawn card shows (every layer's own text). */
  const textOf = (html: string) =>
    drawn(html)
      .map(({ el }) => el.textContent ?? "")
      .join(" | ");
  const tokenDrawn = (look: string, kind: string, token: string) =>
    JSON.stringify(doc(look, kind)).includes(`{{${token}}}`);

  // Match Day (fixed in the audit follow-up): the fixture's grade, no sample note.
  const matchDay = prefilled("matchDay", fixtureToMatchDayState(fixture({ grade: "B Grade" })));
  it("a Create-prefilled Match Day card draws the fixture page (the other pages are a carousel's)", () => {
    expect(pageForInput(matchDay)).toBe("fixture");
  });
  for (const { look, kind, size } of covered) {
    if (kind !== "matchDay") continue;
    it(`${look}/matchDay at ${size}: the fixture's grade, and no sample note`, () => {
      const text = textOf(draw(matchDay, doc(look, kind), size, realData()));
      if (tokenDrawn(look, kind, "grade")) expect(text.toUpperCase()).toContain("B GRADE");
      expect(text).not.toContain("SELECTION NOTE");
      expect(text).not.toContain("Squad announced");
    });
  }

  // Ladder (fixed in the audit follow-up): the latest completed round, or no line.
  const ladderRows = (PREFILL.ladder as { patch: () => CardFormState }).patch().rows;
  for (const { look, kind, size } of covered) {
    if (kind !== "ladder") continue;
    it(`${look}/ladder at ${size}: AFTER ROUND ${LADDER_ROUND}, or no line with no round`, () => {
      const withRound = prefilled("ladder", ladderRowsToState("B Grade", [], LADDER_ROUND));
      const noRound = prefilled("ladder", ladderRowsToState("B Grade", [], null));
      for (const input of [withRound, noRound]) Object.assign(input, { rows: ladderRows });
      expect(textOf(draw(withRound, doc(look, kind), size, realData()))).toContain(
        `AFTER ROUND ${LADDER_ROUND}`,
      );
      const html = draw(noRound, doc(look, kind), size, realData());
      expect(textOf(html)).not.toContain("AFTER ROUND");
      // A line of its own is hidden by its showWhen; a shared line drops the separator.
      for (const { id, el } of drawn(html))
        if (layersById(doc(look, kind)).get(id)?.content === "{{asOfLabel}}")
          expect(el.textContent ?? "", id).toBe("");
      expect(textOf(html)).not.toMatch(/·\s*(\||$)/);
    });
  }
  it("every look's own round line is hidden with no round (showWhen field)", () => {
    for (const { look, kind } of INDEX) {
      if (kind !== "ladder") continue;
      for (const layer of layersById(doc(look, kind)).values()) {
        const l = layer as { content?: string; showWhen?: { field?: string } };
        if (l.content?.trim() === "{{asOfLabel}}")
          expect(l.showWhen?.field, `${look} ladder`).toBe("asOfLabel");
      }
    }
  });
});

/** Whether the page a kind's card draws has a photo layer (`kind: "photo"`) at `size`. */
function hasPhotoLayer(adj: CardAdjustments, kind: string, size: CardSize): boolean {
  const layers = normaliseDocument(adj, kind).pages[primaryPage(kind)]?.layers ?? [];
  const on = (list: readonly unknown[]): boolean =>
    list.some((raw) => {
      const l = raw as { kind?: string; sizes?: string[]; children?: unknown[] };
      if (l.sizes && !l.sizes.includes(size)) return false;
      return l.kind === "photo" || on(l.children ?? []);
    });
  return on(layers);
}

/** Kinds that are always junior cards: no picked photo by design (ADR-007). */
const JUNIOR_KINDS = new Set(["juniorHighlights"]);

describe("2. Photo: the design's photo slot draws the photo Create picks", () => {
  for (const { look, kind, size } of covered) {
    const adj = doc(look, kind);
    if (JUNIOR_KINDS.has(kind) || !hasPhotoLayer(adj, kind, size)) continue;
    it(`${look}/${kind} at ${size}: draws the picked photo`, () => {
      const html = draw(sampleInput(kind), adj, size, realData());
      expect(html).toContain(PHOTO);
      // Routed into the kind's own slot where it names one.
      if (KIND_PHOTO_SLOT[kind]) expect(KIND_PHOTO_SLOT[kind]).toMatch(/Photo$/);
    });
  }

  it("a junior card draws no photo, whatever it is handed", () => {
    for (const { look, kind, size } of covered) {
      if (kind !== "juniorHighlights") continue;
      const html = draw(sampleInput(kind, true), doc(look, kind), size, realData(), true);
      expect(html, `${look} ${size}`).not.toContain(PHOTO);
    }
  });
});

describe("3. Sponsor logo: drawn, with the name line only as the fallback", () => {
  for (const { look, kind, size } of covered) {
    // The Sponsored Player look's player cards: check 5.
    if (PLAYER_SPONSOR_LOOKS.has(look) && SINGLE_SPONSOR_PLAYER_KINDS.has(kind)) continue;
    const gap =
      SPONSOR_GAPS[`${look}/${kind}`] ?? (NO_SPONSOR_LOOK(look) ? "no sponsor by design" : null);
    it(`${look}/${kind} at ${size}: ${gap ? `recorded: ${gap}` : "draws the sponsor logo"}`, () => {
      const input = sampleInput(kind);
      const withLogo = draw(input, doc(look, kind), size, realData());
      if (gap) {
        expect(sponsorLogos(withLogo)).toEqual([]);
        return;
      }
      expect(sponsorLogos(withLogo), "the sponsor's logo").toContain(PRESENTING_LOGO);
      // One sponsor display (the strip looks' match result included): the logo, no name.
      expect(namesSponsor(withLogo, PRESENTING), "named beside its logo").toBe(0);
      // With no logo, a design with a name line names it there instead.
      if (hasNameLine(doc(look, kind))) {
        const noLogo = draw(
          input,
          doc(look, kind),
          size,
          realData({ sponsors: [{ name: PRESENTING, logoUrl: "" }] }),
        );
        expect(sponsorLogos(noLogo)).toEqual([]);
        expect(namesSponsor(noLogo, PRESENTING)).toBe(1);
      }
    });
  }
});

/** Whether a document draws a name line for a sponsor with no logo (Portrait / Story). */
const hasNameLine = (adj: CardAdjustments) => JSON.stringify(adj).includes('"noField":"sponsor1"');

describe("4. Logo / Text switch", () => {
  it("is offered on every single-card kind with a club sponsor; sets have none", () => {
    const kinds = new Set(INDEX.map((t) => t.kind));
    for (const kind of kinds) {
      // A set (a carousel) has no switch: the Fields panel offers it on single cards.
      if (isSetKind(kind)) {
        expect(SPONSOR_SHOW_KINDS.has(kind), kind).toBe(false);
        continue;
      }
      const looks = INDEX.filter(
        (t) => t.kind === kind && !NO_SPONSOR_LOOK(t.look) && !PLAYER_SPONSOR_LOOKS.has(t.look),
      );
      if (looks.length === 0) continue;
      expect(SPONSOR_SHOW_KINDS.has(kind), kind).toBe(true);
      // Every look has the name line, but Duotone for the per-look kinds (recorded:
      // this fails once one is added, so the matrix is kept true).
      for (const t of looks) {
        const named = hasNameLine(doc(t.look, kind));
        const perLook = SPONSOR_SHOW_PER_LOOK_KINDS.has(kind);
        expect(named, `${t.look}/${kind}`).toBe(!(perLook && NO_NAME_LINE_LOOKS.has(t.look)));
        // Offered exactly where Text has a name line to show.
        expect(sponsorShowOffered(kind, doc(t.look, kind)), `${t.look}/${kind}`).toBe(
          perLook ? named : true,
        );
      }
    }
  });

  it("the strip looks offer it on the club kinds (audit follow-up)", () => {
    for (const look of [
      "bold-type",
      "broadcast-dark",
      "club-kit",
      "gold-foil",
      "neon-night",
      "sunset",
    ])
      for (const t of INDEX.filter(
        (x) => x.look === look && SPONSOR_SHOW_PER_LOOK_KINDS.has(x.kind),
      ))
        expect(sponsorShowOffered(t.kind, doc(look, t.kind)), `${look}/${t.kind}`).toBe(true);
  });

  for (const { look, kind, size } of covered) {
    if (!sponsorShowOffered(kind, doc(look, kind)) || PLAYER_SPONSOR_LOOKS.has(look)) continue;
    it(`${look}/${kind} at ${size}: Text names the sponsor once, with no logo`, () => {
      const adj = { ...doc(look, kind), sponsorShow: "text" } as CardAdjustments;
      const html = draw(sampleInput(kind), adj, size, realData());
      expect(sponsorLogos(html)).toEqual([]);
      expect(namesSponsor(html, PRESENTING)).toBe(1);
    });
  }
});

describe("5. Single sponsor on player cards", () => {
  const playerLooks = [
    ...new Set(INDEX.filter((t) => SINGLE_SPONSOR_PLAYER_KINDS.has(t.kind)).map((t) => t.look)),
  ];

  it("covers every look with player cards", () => {
    expect(playerLooks.length).toBeGreaterThanOrEqual(10);
    for (const kind of SINGLE_SPONSOR_PLAYER_KINDS)
      expect(PLAYER_SPONSOR_KINDS.has(kind)).toBe(true);
  });

  for (const { look, kind, size } of covered) {
    if (!SINGLE_SPONSOR_PLAYER_KINDS.has(kind)) continue;
    const render = (playerId: number, sponsorShow?: "text") => {
      const input = sampleInput(kind);
      const sponsors = cardSponsorData(SPONSOR_BUNDLE, input, true, playerId);
      const adj = doc(look, kind);
      return draw(
        input,
        sponsorShow ? ({ ...adj, sponsorShow } as CardAdjustments) : adj,
        size,
        realData(sponsors),
      );
    };
    it(`${look}/${kind} at ${size}: a sponsored player shows one logo, theirs`, () => {
      expect(sponsorLogos(render(42))).toEqual([OWN_LOGO]);
    });
    it(`${look}/${kind} at ${size}: any other player shows one logo, the presenting sponsor's`, () => {
      expect(sponsorLogos(render(7))).toEqual([PRESENTING_LOGO]);
    });
    if (!PLAYER_SPONSOR_LOOKS.has(look))
      it(`${look}/${kind} at ${size}: Text names that one sponsor once, with no logo`, () => {
        for (const [id, name] of [
          [42, OWN],
          [7, PRESENTING],
        ] as const) {
          const html = render(id, "text");
          expect(sponsorLogos(html), name).toEqual([]);
          expect(namesSponsor(html, name), name).toBe(1);
        }
      });
  }
});

/**
 * 6. Sponsor shown once (fixed in the audit follow-up): wherever a card draws its
 * sponsor, at every size it ships, it draws it once: the logo when there is
 * one, else the name line (with no logo, or set to Text), never both and
 * never twice. The strip looks' match result used to name the sponsor in its
 * "presented by" line beside the strip logo.
 */
describe("6. Sponsor shown once", () => {
  const everySize = INDEX.flatMap(({ look, kind }) =>
    ALL_SIZES.filter((size) => coversSize(doc(look, kind), kind, size)).map((size) => ({
      look,
      kind,
      size,
    })),
  );

  it("covers every look and kind at every size it ships", () => {
    expect(everySize.length).toBeGreaterThan(covered.length);
  });

  for (const { look, kind, size } of everySize) {
    // The Sponsored Player look's player cards draw the player's own sponsor (check 5).
    if (PLAYER_SPONSOR_LOOKS.has(look) && SINGLE_SPONSOR_PLAYER_KINDS.has(kind)) continue;
    if (SPONSOR_GAPS[`${look}/${kind}`] || NO_SPONSOR_LOOK(look)) continue;
    it(`${look}/${kind} at ${size}: the logo, or the name, once`, () => {
      const input = sampleInput(kind);
      const adj = doc(look, kind);
      const logo = draw(input, adj, size, realData());
      const shown = sponsorLogos(logo).filter((src) => src === PRESENTING_LOGO).length;
      const named = namesSponsor(logo, PRESENTING);
      expect(shown + named, "drawn and named").toBeLessThanOrEqual(1);
      if (shown === 1) expect(named, "named beside its logo").toBe(0);
      const noLogo = draw(
        input,
        adj,
        size,
        realData({ sponsors: [{ name: PRESENTING, logoUrl: "" }] }),
      );
      expect(namesSponsor(noLogo, PRESENTING), "named with no logo").toBeLessThanOrEqual(1);
      if (size === "portrait" || size === "story") {
        // The Portrait and Story designs always show it: the logo, or the name line.
        expect(shown, "the logo").toBe(1);
        if (hasNameLine(adj)) expect(namesSponsor(noLogo, PRESENTING), "the name").toBe(1);
        if (sponsorShowOffered(kind, adj)) {
          const text = draw(
            input,
            { ...adj, sponsorShow: "text" } as CardAdjustments,
            size,
            realData(),
          );
          expect(sponsorLogos(text), "Text: no logo").toEqual([]);
          expect(namesSponsor(text, PRESENTING), "Text: the name").toBe(1);
        }
      } else if (SPONSOR_SHOW_PER_LOOK_KINDS.has(kind)) {
        // A club kind's name line is at Portrait and Story: Square and Landscape keep the logo.
        const text = { ...adj, sponsorShow: "text" } as CardAdjustments;
        expect(draw(input, text, size, realData()), "Text at Square / Landscape").toBe(logo);
      }
    });
  }
});
