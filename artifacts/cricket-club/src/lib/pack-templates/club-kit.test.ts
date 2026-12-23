import { describe, expect, it } from "vitest";
import { CLUB_KIT_COVERAGE, CLUB_KIT_INTERNAL_KINDS, CLUB_KIT_PACK } from "./club-kit";
import { getPackManifest } from "./registry";
import { renderPackCard, resolveCardTokens, packColourModeFor } from "../pack-render";
import { buildPackData } from "../pack-card-data";
import { sampleCardInput } from "../sample-card-inputs";
import { contrastRatio } from "../pack-render/tokens";
import { deriveClubKitPalette, mixHex } from "../pack-render/club-kit-vars";
import { resolveTemplate } from "../pack-render/templates";
import { resultWord } from "../pack-render/bind";
import type { CardSize, ShareCardInput } from "../share-card";
import { cq, xiRow } from "./club-kit/parts";

/**
 * Club Kit (Club Colours handoff): the colour derivation, every design at
 * every size, the crest / monogram fallback, the junior palette and the
 * leader presets.
 */

const SIZES: CardSize[] = ["square", "portrait", "story", "landscape"];
const PLACEHOLDER_RE = /\{\{([A-Za-z0-9_.]+)\}\}/;
const ID = CLUB_KIT_PACK.packId;

const HALLS = {
  name: "Demo Districts Cricket Club",
  tagline: "CRICKET CLUB · EST. 1991",
  primaryColour: "#FBAC27",
  backgroundColour: "#333F48",
  juniorsColour: "#42342B",
};

function render(
  input: ShareCardInput,
  size: CardSize,
  brand: Record<string, string | null> | null = HALLS,
  junior = false,
) {
  const data = buildPackData({ brand, hashtag: "#DEMOCC" });
  const tokens = resolveCardTokens({ theme: null, junior, data, packId: ID });
  return renderPackCard(input, size, true, tokens, junior, data, ID);
}

describe("Club Kit palette (handoff §1)", () => {
  it("matches the handoff's Halls Head derivation", () => {
    const p = deriveClubKitPalette({
      primary: "#FBAC27",
      secondary: "#333F48",
      chalk: "#F2F5F8",
    });
    expect(p.base).toBe("#10151B");
    expect(p.base2).toBe(mixHex("#10151B", "#333F48", 0.35));
    // Ink reads better than white on amber.
    expect(p.onp).toBe("#10151B");
    // Amber already clears 4.5:1 on the base: used as-is for text.
    expect(p.pt).toBe("#FBAC27");
  });

  it("keeps type legible for dark and saturated primaries", () => {
    const primaries = ["#1D2A6B", "#C8102E", "#7C3AED", "#0B6E4F", "#FFFFFF", "#000000", "#E63946"];
    for (const primary of primaries) {
      const p = deriveClubKitPalette({
        primary,
        secondary: "#14213D",
        chalk: "#F2F5F8",
      });
      expect(contrastRatio(p.pt, p.base), `${primary} as text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.onp, p.p), `on ${primary}`).toBeGreaterThanOrEqual(
        Math.min(contrastRatio("#FFFFFF", p.p), contrastRatio("#10151B", p.p)),
      );
    }
  });

  it("junior cards wear the same kit as senior cards (R18)", () => {
    const senior = render(sampleCardInput("milestone"), "square", HALLS, false);
    const junior = render(sampleCardInput("milestone"), "square", HALLS, true);
    expect(junior).toContain("--ck-base:#10151B");
    expect(junior).not.toContain(mixHex("#42342B", "#000000", 0.45));
    expect(junior.match(/--ck-[a-z0-9]+:[^;"]+/g)).toEqual(senior.match(/--ck-[a-z0-9]+:[^;"]+/g));
  });
});

describe("Club Kit designs", () => {
  it.each(SIZES)("opts only Team Selection into measured fitting at %s", (size) => {
    const base = sampleCardInput("teamList") as Extract<ShareCardInput, { kind: "teamList" }>;
    const html = render(base, size);
    expect(html).toContain('data-xi-fit="1"');
    expect(html).toContain('data-xi-name="1"');
    expect(html).toContain("repeat(2,minmax(0,1fr))");
    expect(render({ ...base, design: "starting-xi" }, size)).not.toContain("data-xi-fit");
    const studioRow = xiRow(cq, { n: "12", name: "Unchanged", tag: "WK" });
    expect(studioRow).not.toContain("data-xi-name");
    expect(studioRow).toContain("text-overflow:ellipsis");
  });
  it("declares its coverage literally for the server parity test", () => {
    // Internal kinds (awards night slides) are drawn but never offered to tenants.
    expect(new Set(CLUB_KIT_COVERAGE.map((c) => c.kind))).toEqual(
      new Set(
        CLUB_KIT_PACK.designs.map((d) => d.kind).filter((k) => !CLUB_KIT_INTERNAL_KINDS.has(k)),
      ),
    );
  });

  it("is always in club colours, with no pack look", () => {
    expect(getPackManifest(ID).colourMode).toBe("club-only");
    const data = buildPackData({ brand: HALLS, packColourModes: { [ID]: "pack" } });
    expect(packColourModeFor(data, ID)).toBe("club");
  });

  it("renders every design natively at all four sizes, sponsors on and off", () => {
    for (const entry of CLUB_KIT_PACK.designs) {
      const f = entry.template.formats as Record<string, string>;
      for (const k of ["story", "portrait", "square", "landscape"]) {
        expect(f[k]?.length ?? 0, `${entry.designKey}.${k}`).toBeGreaterThan(0);
      }
      const input = sampleCardInput(entry.kind as ShareCardInput["kind"]);
      for (const size of SIZES) {
        for (const brand of [HALLS, null]) {
          const html = render(input, size, brand);
          const ctx = `${entry.designKey}/${size}/${brand ? "brand" : "brandless"}`;
          expect(html, ctx).not.toMatch(PLACEHOLDER_RE);
          expect(html, ctx).not.toContain("pack-landscape-fallback");
          expect(html, ctx).toContain('data-ck-rule="1"');
          expect(html, ctx).toContain("--ck-pt:");
        }
      }
    }
  });

  it("puts the frame beside the body on square / landscape and above it on tall formats", () => {
    const input = { ...sampleCardInput("milestone"), photoUrl: "https://cdn.example/p.jpg" };
    expect(render(input as ShareCardInput, "square")).toContain('data-ck-frame="side"');
    expect(render(input as ShareCardInput, "landscape")).toContain('data-ck-frame="side"');
    expect(render(input as ShareCardInput, "portrait")).toContain('data-ck-frame="top"');
    const story = render(input as ShareCardInput, "story");
    expect(story).toContain('data-ck-frame="top"');
    // The frame grows down to the copy, never shorter than the story minimum.
    expect(story).toContain('data-ck-frame-space="1"');
    expect(story).toContain("min-height:46cqh");
    // Frame photos favour the top of the shot until a focal point is set.
    expect(story).toContain("object-position:50% 22%");
    expect(story).toContain('<img src="https://cdn.example/p.jpg"');
  });

  it("shows the monogram without a crest and the crest (plus watermark) with one", () => {
    const input = sampleCardInput("matchSummary");
    const noCrest = render(input, "square");
    expect(noCrest).toContain(">DD</div>");
    expect(noCrest).not.toContain("opacity:.07");
    const crest = render(input, "square", { ...HALLS, logoUrl: "https://cdn.example/crest.png" });
    expect(crest).not.toContain(">DD</div>");
    expect(crest.match(/crest\.png/g)?.length).toBe(2);
    expect(crest).toContain("opacity:.07");
  });

  it("headlines the result in one word, the club on the top bar", () => {
    expect(resultWord("club", "Won by 5 wickets")).toBe("WIN");
    expect(resultWord("opposition", "Lost by 12 runs")).toBe("RESULT");
    expect(resultWord("draw", "Match drawn")).toBe("DRAW");
    expect(resultWord("draw", "Match tied")).toBe("TIE");
    expect(resultWord("opposition", "No result — rain")).toBe("NO RESULT");
    expect(resultWord("draw", "Match abandoned")).toBe("ABANDONED");
    const html = render(sampleCardInput("matchSummary"), "square");
    expect(html).toMatch(/>WIN<\/div>/);
    expect(html.indexOf("Sample Club")).toBeLessThan(html.indexOf("Rival Club"));
  });

  it("leads each score bar with the club's logo, the name only when there's no logo", () => {
    const base = sampleCardInput("matchSummary") as Extract<
      ShareCardInput,
      { kind: "matchSummary" }
    >;
    const input = {
      ...base,
      club: { ...base.club, name: "Rockingham-Mandurah", logoUrl: "https://cdn.example/rm.png" },
      opposition: { ...base.opposition, name: "Subiaco-Floreat", logoUrl: null },
    };
    for (const size of ["square", "portrait", "story", "landscape"] as const) {
      const html = render(input, size);
      expect(html, size).toContain("rm.png");
      expect(html, size).toContain("display:none");
      // The opposition (no logo) is named; the club's name sits only in the header.
      expect(html, size).toMatch(/>Subiaco-Floreat<\/div>/);
      expect(html, size).not.toMatch(/>Rockingham-Mandurah<\/div>/);
      expect(html, size).not.toMatch(/\{\{/);
    }
  });

  it("leads carousel results with the grade and puts outcome - round above it", () => {
    const base = sampleCardInput("matchSummary") as Extract<
      ShareCardInput,
      { kind: "matchSummary" }
    >;
    for (const [resultWinner, result, word] of [
      ["club", "Won by 15 runs", "WIN"],
      ["opposition", "Lost by 15 runs", "RESULT"],
      ["draw", "Match abandoned", "ABANDONED"],
      ["draw", "Match tied", "TIE"],
      ["draw", "No result", "NO RESULT"],
    ] as const) {
      for (const size of SIZES) {
        const input = {
          ...base,
          matchTitle: "F Grade • Round 2",
          roundLabel: "R2",
          carouselDetail: false,
          resultWinner,
          result,
        };
        const before = JSON.stringify(input);
        const html = render(input, size);
        const doc = new DOMParser().parseFromString(html, "text/html");
        expect(doc.body.textContent).toContain(`${word} - Round 2`);
        const headline = [...doc.querySelectorAll("div")].find(
          (el) => el.textContent === "F Grade",
        );
        expect(headline?.getAttribute("style")).toContain("font-weight:900");
        expect(JSON.stringify(input)).toBe(before);
      }
    }
    // Historical saved sets have the round only in their title.
    expect(
      render({ ...base, matchTitle: "F Grade • Round 2", carouselDetail: false }, "portrait"),
    ).toContain("WIN - Round 2");
    expect(
      render({ ...base, matchTitle: "F Grade", roundLabel: "", carouselDetail: false }, "portrait"),
    ).not.toContain("WIN - ");
    expect(
      render({ ...base, matchTitle: "F Grade • Grand Final", carouselDetail: false }, "story"),
    ).toContain("WIN - Grand Final");
    const long = render(
      {
        ...base,
        matchTitle: "Women's Premier Competition • Round 2",
        carouselDetail: false,
      },
      "square",
    );
    expect(new DOMParser().parseFromString(long, "text/html").body.textContent).toContain(
      "Women's Premier Competition",
    );
    expect(long).toContain("--fit:");
    // Ordinary standalone cards keep their existing result headline.
    expect(render({ ...base, matchTitle: "F Grade • Round 2" }, "portrait")).toMatch(/>WIN<\/div>/);
  });

  it("the Starting XI is picked by name, badges only where they apply, one sponsor logo", () => {
    const base = sampleCardInput("teamList") as Extract<ShareCardInput, { kind: "teamList" }>;
    expect(resolveTemplate(base, ID)?.designKey).toBe("team-list");
    const input = { ...base, design: "starting-xi" as const };
    expect(resolveTemplate(input, ID)?.designKey).toBe("starting-xi");
    const data = buildPackData({
      brand: HALLS,
      sponsors: [
        { name: "One", logoUrl: "https://cdn.example/one.png" },
        { name: "Two", logoUrl: "https://cdn.example/two.png" },
      ],
    });
    const tokens = resolveCardTokens({ theme: null, junior: false, data, packId: ID });
    const html = renderPackCard(input, "portrait", true, tokens, false, data, ID);
    expect(html).toContain("STARTING");
    expect(html).toContain("vs Sample Rivals");
    // C and WK on their rows, DEBUT on Talbot's, no empty chips elsewhere.
    expect(html.match(/data-badge="1"/g)).toHaveLength(3);
    expect(html).toContain(">DEBUT</span>");
    // A team list carries one sponsor: the team's own (or the presenting one).
    expect(html).toContain("one.png");
    expect(html).not.toContain("two.png");
    // A pack without a Starting XI keeps its usual team list.
    expect(resolveTemplate(input, "broadcast-dark-v1")?.designKey).toBe("team-list");
  });

  it("serves Runs, Wickets, Catches and Dismissals leaderboards", () => {
    const base = sampleCardInput("clubLeaderboard") as Extract<
      ShareCardInput,
      { kind: "clubLeaderboard" }
    >;
    for (const category of ["Runs", "Wickets", "Catches", "Dismissals"] as const) {
      const t = resolveTemplate({ ...base, category } as ShareCardInput, ID);
      expect(t?.designKey).toBe(`club-leaderboard-${category.toLowerCase()}`);
    }
    // A pack without a Catches design keeps serving it from Runs.
    const bd = resolveTemplate({ ...base, category: "Catches" } as ShareCardInput);
    expect(bd?.designKey).toBe("club-leaderboard-runs");
  });

  it("draws leader bars proportional to the best value, the best row on primary", () => {
    const base = sampleCardInput("clubLeaderboard") as Extract<
      ShareCardInput,
      { kind: "clubLeaderboard" }
    >;
    const input = {
      ...base,
      leaders: [
        { gradeLabel: "A GRADE", playerName: "Leader One", value: "200" },
        { gradeLabel: "B GRADE", playerName: "Leader Two", value: "400" },
      ],
    } as ShareCardInput;
    const html = render(input, "square");
    expect(html).toContain("width:50%");
    const two = html.indexOf("Leader Two");
    const topBar = html.lastIndexOf("width:100%;background:var(--ck-p", two);
    expect(topBar).toBeGreaterThan(html.indexOf("Leader One"));
  });
});

describe("Club Kit-only kinds", () => {
  it.each(SIZES)("doubles match-day sponsor logos without changing other cards in %s", (size) => {
    const data = buildPackData({
      brand: HALLS,
      sponsors: [{ name: "Team sponsor", logoUrl: "https://cdn.example/sponsor.png" }],
    });
    const tokens = resolveCardTokens({ theme: null, junior: false, data, packId: ID });
    const match = renderPackCard(sampleCardInput("matchDay"), size, true, tokens, false, data, ID);
    expect(match).toContain("width:18cqmin;height:8cqmin");
    expect(match).toContain('src="https://cdn.example/sponsor.png"');
    const other = renderPackCard(
      sampleCardInput("roundFixtures"),
      size,
      true,
      tokens,
      false,
      data,
      ID,
    );
    expect(other).toContain("width:9cqmin;height:4cqmin");
    expect(other).not.toContain("width:18cqmin;height:8cqmin");
  });
  it.each(["square", "portrait", "story", "landscape"] as CardSize[])(
    "makes the grade the game-day heading and shows the opponent crest in %s",
    (size) => {
      const input = {
        ...sampleCardInput("matchDay"),
        grade: "A Grade",
        oppositionName: "Visitors",
        oppositionLogoUrl: "https://cdn.example/opponent.png",
      } as ShareCardInput;
      const html = render(input, size);
      expect(html).toMatch(/data-match-day-heading="1"><div[^>]*>A Grade<\/div>/);
      expect(html).toContain(">GAME DAY</div>");
      expect(html).not.toContain(">GAME<br>");
      expect(html).toContain('<img src="https://cdn.example/opponent.png"');
      expect(html.indexOf(">v</div>")).toBeLessThan(
        html.indexOf('<img src="https://cdn.example/opponent.png"'),
      );
      expect(html.indexOf('<img src="https://cdn.example/opponent.png"')).toBeLessThan(
        html.indexOf(">Visitors</div>"),
      );
      expect(html).toContain(">v</div>");
      expect(html).toContain(">Visitors</div>");
      expect(html).not.toContain("{{");
      const noLogo = render({ ...input, oppositionLogoUrl: null } as ShareCardInput, size);
      expect(noLogo).not.toContain("https://cdn.example/opponent.png");
      expect(noLogo).not.toContain('data-slot="opposition.logo"');
      expect(noLogo).toContain(">v</div>");
      expect(noLogo).toContain(">Visitors</div>");
      const noGrade = render({ ...input, grade: undefined } as ShareCardInput, size);
      expect(noGrade).toMatch(/data-match-day-heading="1"><div[^>]*>GAME DAY<\/div>/);
    },
  );

  it("game day lists every grade this round", () => {
    const html = render(sampleCardInput("roundFixtures"), "portrait");
    for (const opp of ["Baldivis", "Rockingham", "Pinjarra", "Mandurah"]) {
      expect(html).toContain(`v ${opp}`);
    }
    expect(html).toContain(">GAME<br>");
  });

  it("the trading card binds its stats, cap and card photo", () => {
    const input = {
      ...sampleCardInput("tradingCard"),
      photoUrl: "https://cdn.example/card.jpg",
    } as ShareCardInput;
    const html = render(input, "story");
    expect(html).toContain("#242");
    expect(html).toContain("1,294");
    expect(html).toContain('<img src="https://cdn.example/card.jpg"');
    expect(html).toContain("rotate(-3deg)");
    const noCap = render({ ...input, capNumber: null } as ShareCardInput, "square");
    expect(noCap).not.toContain("#242");
  });

  it("junior highlights are always junior: club kit palette, first name + initial only", () => {
    const html = render(sampleCardInput("juniorHighlights"), "square");
    // The club's own kit (R18): no junior brown.
    expect(html).toContain("--ck-base:#10151B");
    expect(html).toContain("Riley T.");
    expect(html).not.toContain("Thompson");
    expect(html).not.toContain("Morgan");
    expect(html).toContain("First names and initials only");
  });
});
