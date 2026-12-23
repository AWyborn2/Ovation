/**
 * The games milestone's stats row (Ash, Dec 2026), every look with a milestone
 * design, at Portrait and Story. The milestone shows at most twice: the small
 * tier label above the big number is gone, the tribute line ("200 career
 * games") moves under the MILESTONE badge (Broadcast Classic) or is dropped
 * (every other look), and under the player's name a stats row (RUNS WKTS CTS
 * ST HS BB, a column per figure, spread evenly) and a premierships line take
 * the place of #720's career line. Nothing runs into the sponsor footer (logo
 * or text). Runs and wickets milestones only lose a tier label that repeats
 * their number; junior cards and Square and Landscape never change.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLANK_PACK_ID,
  brandDefaultTokens,
  renderPackCard,
  resolvePackTokens,
  type PackCardData,
} from "@/lib/pack-render";
import type { CardSize, ShareCardInput } from "@/lib/share-card";
import type { CardAdjustments } from "./adjustments";
import { bindInput } from "./bind";

const BUNDLES = path.resolve(__dirname, "../../../../../lib/template-bundles");
const LOOKS = [
  "bold-type",
  "broadcast-dark",
  "club-kit",
  "gold-foil",
  "neon-night",
  "sunset",
  "clubhouse",
  "broadcast-classic",
  "club-kit-classic",
  "sponsored-player",
] as const;
type Look = (typeof LOOKS)[number];
const SIZES = ["portrait", "story"] as const;
/** Where the tribute line moves under the MILESTONE badge; every other look drops it. */
const TRIBUTE_UNDER_BADGE: readonly Look[] = ["broadcast-classic"];
/** Decorative type a design sets behind its text on purpose (Bold Type's outlined "EPIC"). */
const BACKDROP = new Set(["card-l3", "card-l4"]);
const PX: Record<CardSize, { w: number; h: number }> = {
  square: { w: 1080, h: 1080 },
  portrait: { w: 1080, h: 1350 },
  story: { w: 1080, h: 1920 },
  landscape: { w: 1920, h: 1080 },
};
const LOGO = "https://example.test/sample-sponsor-logo.png";
const SPONSOR = "Sample Sports Physiotherapy";
const COLUMN_IDS = ["runs", "wickets", "catches", "stumpings", "highScore", "bestBowling"].map(
  (k) => `card-stat-${k}`,
);
const STATS_IDS = ["card-stats-row", "card-premierships"];
const OLD_LINE_IDS = ["card-career-line", "card-career-best"];

const tokens = resolvePackTokens({ brand: brandDefaultTokens(null), theme: null, junior: false });
const doc = (look: string): CardAdjustments =>
  (
    JSON.parse(readFileSync(path.join(BUNDLES, look, "milestone.json"), "utf8")) as {
      document: CardAdjustments;
    }
  ).document;

/** Ash's example row, a keeper with three premierships. */
const CAREER = {
  careerRuns: 2454,
  careerWickets: 4,
  careerCatches: 140,
  careerStumpings: 14,
  careerHighScore: "107*",
  careerBestBowling: "3/49",
  careerPremierships: 3,
  careerPremiershipList: "A Grade 2019/20 · A Grade 2016/17 · B Grade 2012/13",
};
const milestone = (over: Record<string, unknown> = {}): ShareCardInput =>
  ({
    kind: "milestone",
    playerName: "Sample Player",
    tierLabel: "200 Games",
    tierIndex: 3,
    milestoneLabel: "Career Games",
    currentValue: 200,
    threshold: 200,
    headline: "200 career games",
    shirtNumber: "23",
    ...over,
  }) as unknown as ShareCardInput;
const plain = (over: Record<string, unknown> = {}) => {
  const out = milestone(over) as unknown as Record<string, unknown>;
  for (const k of Object.keys(CAREER)) delete out[k];
  return out as unknown as ShareCardInput;
};

const render = (look: string, size: CardSize, input: ShareCardInput, logoUrl = LOGO) =>
  renderPackCard(
    input,
    size,
    true,
    tokens,
    (input as { junior?: boolean }).junior === true,
    {
      brand: { name: "Sample CC", logoUrl: "https://example.test/crest.png" },
      hashtag: "#SampleCC",
      sponsors: [{ name: SPONSOR, logoUrl }],
      presentingSponsorName: SPONSOR,
    } as Partial<PackCardData> as never,
    BLANK_PACK_ID,
    doc(look),
  );

type Rect = { x: number; y: number; w: number; h: number };
const crosses = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The card's drawn top-level layers: id, element, box (card pixels) and text. */
function drawn(html: string, size: CardSize) {
  const host = document.createElement("div");
  host.innerHTML = html;
  const overlay = host.querySelector(".pack-free-layers");
  expect(overlay).toBeTruthy();
  const { w, h } = PX[size];
  return Array.from(overlay!.children)
    .filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-layer-id"),
    )
    .map((el) => {
      const pct = (prop: string) => parseFloat(el.style.getPropertyValue(prop));
      const rect: Rect = {
        x: (pct("left") / 100) * w,
        y: (pct("top") / 100) * h,
        w: (pct("width") / 100) * w,
        h: (pct("height") / 100) * h,
      };
      return {
        id: el.getAttribute("data-layer-id")!,
        el,
        rect,
        text: (el.textContent ?? "").trim(),
      };
    });
}

/** A group's drawn text layers' texts, one space apart. */
const words = (el: Element) =>
  Array.from(el.querySelectorAll("[data-layer-id]"))
    .map((t) => (t.textContent ?? "").trim())
    .filter(Boolean)
    .join(" ");

/** The stats row's drawn columns: their ids, labels and values. */
function columns(html: string, size: CardSize) {
  const row = drawn(html, size).find((l) => l.id === "card-stats-row");
  if (!row) return [];
  return Array.from(row.el.querySelectorAll<HTMLElement>("[data-layer-id^='card-stat-']"))
    .filter((el) => /^card-stat-[a-zA-Z]+$/.test(el.getAttribute("data-layer-id")!))
    .map((el) => ({
      id: el.getAttribute("data-layer-id")!,
      text: words(el),
      el,
    }));
}

/** Drawn text that names the milestone: its number, and "games". */
function mentions(layers: ReturnType<typeof drawn>, n = "200", word = /games/i) {
  const text = layers.filter((l) => !STATS_IDS.includes(l.id)).map((l) => l.text);
  return {
    number: text.filter((t) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(t)).length,
    word: text.filter((t) => word.test(t)).length,
  };
}

describe("a games milestone, every look at Portrait and Story", () => {
  for (const look of LOOKS)
    for (const size of SIZES)
      it(`${look} at ${size}: the milestone at most twice, the stats row and premierships clear of the footer`, () => {
        for (const logoUrl of [LOGO, ""]) {
          const html = render(look, size, milestone(CAREER), logoUrl);
          const layers = drawn(html, size);
          const ids = layers.map((l) => l.id);

          // At most twice: the big number with its label, and the tribute line where it stays.
          const m = mentions(layers);
          expect(m.number, "the milestone number").toBeLessThanOrEqual(2);
          expect(m.word, "the milestone label").toBeLessThanOrEqual(2);
          expect(
            layers.some((l) => l.text === "200 Games"),
            "no tier label",
          ).toBe(false);
          const tribute = layers.filter((l) => l.text === "200 career games");
          if (TRIBUTE_UNDER_BADGE.includes(look)) {
            expect(tribute.map((t) => t.id)).toEqual(["card-tribute-sub"]);
            const badge = layers.find((l) => l.text === "MILESTONE")!;
            const value = layers.find((l) => l.text === "200")!;
            expect(tribute[0]!.rect.y).toBeGreaterThanOrEqual(badge.rect.y + badge.rect.h);
            expect(tribute[0]!.rect.y + tribute[0]!.rect.h).toBeLessThanOrEqual(value.rect.y);
          } else expect(tribute, "the tribute line is dropped").toEqual([]);

          // The stats row and premierships replace the career line.
          for (const id of OLD_LINE_IDS) expect(ids).not.toContain(id);
          expect(columns(html, size).map((c) => c.id)).toEqual(COLUMN_IDS);
          expect(columns(html, size).map((c) => c.text)).toEqual([
            "RUNS 2,454",
            "WKTS 4",
            "CTS 140",
            "ST 14",
            "HS 107*",
            "BB 3/49",
          ]);
          const prem = layers.find((l) => l.id === "card-premierships");
          expect(prem && words(prem.el)).toBe("PREMIERSHIPS 3");

          // Under the player's name, on the card, above the footer, clear of everything else.
          const ours = layers.filter((l) => STATS_IDS.includes(l.id));
          expect(ours).toHaveLength(2);
          const name = layers.find((l) => l.text === "Sample Player")!;
          const footer = layers.filter(
            (l) =>
              l.el.querySelector(`img[src="${LOGO}"]`) ||
              /supported by|#SampleCC|Sample Sports/i.test(l.text),
          );
          expect(footer.length, "the footer is drawn").toBeGreaterThan(0);
          const footerTop = Math.min(...footer.map((f) => f.rect.y));
          for (const c of ours) {
            expect(c.rect.y, c.id).toBeGreaterThanOrEqual(name.rect.y + name.rect.h);
            expect(c.rect.x, c.id).toBeGreaterThanOrEqual(0);
            expect(c.rect.x + c.rect.w, c.id).toBeLessThanOrEqual(PX[size].w);
            expect(c.rect.y + c.rect.h, c.id).toBeLessThanOrEqual(footerTop);
          }
          for (const other of layers) {
            if (STATS_IDS.includes(other.id) || BACKDROP.has(other.id)) continue;
            const isText = other.text !== "";
            const isLogo = !!other.el.querySelector(`img[src="${LOGO}"]`);
            if (!isText && !isLogo) continue;
            for (const c of ours)
              expect(crosses(c.rect, other.rect), `${c.id} × ${other.id}`).toBe(false);
          }
        }
      });
});

describe("the stats row's columns", () => {
  it("drops a column with no value and spreads the rest evenly", () => {
    for (const look of LOOKS)
      for (const size of SIZES) {
        const html = render(
          look,
          size,
          milestone({ ...CAREER, careerWickets: 0, careerHighScore: null }),
        );
        const cols = columns(html, size);
        expect(
          cols.map((c) => c.id),
          `${look} ${size}`,
        ).toEqual([
          "card-stat-runs",
          "card-stat-catches",
          "card-stat-stumpings",
          "card-stat-bestBowling",
        ]);
        // The row lays its columns out evenly across its width (CSS flex), each
        // a sixth of it, so the columns left close up and re-spread.
        const row = drawn(html, size).find((l) => l.id === "card-stats-row")!;
        const flex = row.el.querySelector<HTMLElement>("[data-stack='row']")!;
        expect(flex.style.justifyContent).toBe("space-evenly");
        for (const c of cols) expect(parseFloat(c.el.style.width)).toBeCloseTo(100 / 6, 1);
      }
  });

  it("ST shows only when the player has a stumping", () => {
    for (const look of LOOKS)
      for (const size of SIZES) {
        const ids = (stumpings: number | null) =>
          columns(
            render(look, size, milestone({ ...CAREER, careerStumpings: stumpings })),
            size,
          ).map((c) => c.id);
        expect(ids(14)).toContain("card-stat-stumpings");
        expect(ids(0)).not.toContain("card-stat-stumpings");
        expect(ids(null)).not.toContain("card-stat-stumpings");
        // Catches stay their own column either way (no dismissals sum).
        expect(
          columns(render(look, size, milestone({ ...CAREER, careerStumpings: 0 })), size).find(
            (c) => c.id === "card-stat-catches",
          )!.text,
        ).toBe("CTS 140");
      }
  });

  it("HS and BB drop first when the row is crowded", () => {
    const keeper = {
      ...CAREER,
      careerRuns: 12345,
      careerWickets: 1234,
      careerCatches: 456,
      careerStumpings: 78,
      careerHighScore: "287*",
      careerBestBowling: "10/100",
    };
    for (const look of LOOKS)
      for (const size of SIZES) {
        expect(columns(render(look, size, milestone(keeper)), size).map((c) => c.text)).toEqual([
          "RUNS 12,345",
          "WKTS 1,234",
          "CTS 456",
          "ST 78",
          "HS 287*",
        ]);
        expect(
          columns(
            render(look, size, milestone({ ...keeper, careerCatches: 4567, careerStumpings: 789 })),
            size,
          ).map((c) => c.id),
        ).toEqual([
          "card-stat-runs",
          "card-stat-wickets",
          "card-stat-catches",
          "card-stat-stumpings",
        ]);
      }
  });
});

describe("the premierships line", () => {
  it("shows above 0 and hides at 0 (or with none)", () => {
    for (const look of LOOKS)
      for (const size of SIZES) {
        const ids = (n: number | null) =>
          drawn(render(look, size, milestone({ ...CAREER, careerPremierships: n })), size).map(
            (l) => l.id,
          );
        expect(ids(1)).toContain("card-premierships");
        expect(ids(0)).not.toContain("card-premierships");
        expect(ids(null)).not.toContain("card-premierships");
        // The stats row stays either way.
        expect(ids(0)).toContain("card-stats-row");
      }
  });
});

describe("cards without the stats row", () => {
  for (const look of LOOKS)
    it(`${look}: a games milestone with no figures keeps its tribute line under the name`, () => {
      for (const size of SIZES) {
        const layers = drawn(render(look, size, plain()), size);
        const ids = layers.map((l) => l.id);
        for (const id of [...STATS_IDS, ...OLD_LINE_IDS, "card-tribute-sub"])
          expect(ids, `${size}`).not.toContain(id);
        expect(layers.filter((l) => l.text === "200 career games")).toHaveLength(1);
        expect(
          layers.some((l) => l.text === "200 Games"),
          "no tier label",
        ).toBe(false);
        expect(mentions(layers).number).toBeLessThanOrEqual(2);
      }
    });

  for (const look of LOOKS)
    it(`${look}: runs and wickets milestones lose only a tier label repeating their number`, () => {
      for (const size of SIZES) {
        const runs = {
          milestoneLabel: "Career Runs",
          tierLabel: "5000 Runs",
          currentValue: 5000,
          threshold: 5000,
          headline: "5000 career runs",
        };
        const layers = drawn(render(look, size, milestone({ ...runs, ...CAREER })), size);
        const ids = layers.map((l) => l.id);
        for (const id of [...STATS_IDS, ...OLD_LINE_IDS, "card-tribute-sub"])
          expect(ids).not.toContain(id);
        expect(layers.some((l) => l.text === "5000 Runs")).toBe(false);
        expect(layers.filter((l) => l.text === "5000 career runs")).toHaveLength(1);
        expect(mentions(layers, "5000", /runs/i).number).toBeLessThanOrEqual(2);
        // Figures never draw on a runs milestone.
        expect(render(look, size, milestone({ ...runs, ...CAREER }))).toBe(
          render(look, size, plain(runs)),
        );
        // A named tier is not a repeat: it stays.
        const named = drawn(
          render(look, size, milestone({ ...runs, tierLabel: "Ten Thousand Club" })),
          size,
        );
        expect(named.some((l) => l.text === "Ten Thousand Club")).toBe(true);
        const wickets = drawn(
          render(
            look,
            size,
            milestone({
              milestoneLabel: "Wickets",
              tierLabel: "200 Wickets",
              currentValue: 200,
              threshold: 200,
              headline: "200 career wickets",
            }),
          ),
          size,
        );
        expect(wickets.some((l) => l.text === "200 Wickets")).toBe(false);
        expect(wickets.filter((l) => l.text === "200 career wickets")).toHaveLength(1);
      }
    });

  for (const look of LOOKS)
    it(`${look}: a junior card is unchanged, figures or none`, () => {
      for (const size of ["square", "portrait", "story", "landscape"] as const) {
        const junior = { junior: true, milestoneLabel: "Games", tierLabel: "50 Games" };
        const html = render(look, size, milestone({ ...junior, ...CAREER }));
        expect(html).toBe(render(look, size, plain(junior)));
        const ids = drawn(html, size).map((l) => l.id);
        for (const id of [...STATS_IDS, ...OLD_LINE_IDS, "card-tribute-sub"])
          expect(ids).not.toContain(id);
      }
    });

  for (const look of LOOKS)
    for (const size of ["square", "landscape"] as const)
      it(`${look} at ${size}: a games milestone with its figures draws as one without`, () => {
        const html = render(look, size, milestone(CAREER));
        expect(html).toBe(render(look, size, plain()));
        for (const id of [...STATS_IDS, ...OLD_LINE_IDS, "card-tribute-sub"])
          expect(html).not.toContain(`data-layer-id="${id}"`);
      });
});

describe("design details", () => {
  it("Neon Night's rule steps down onto the footer's border only when the stats show", () => {
    for (const size of SIZES) {
      const on = drawn(render("neon-night", size, milestone(CAREER)), size).map((l) => l.id);
      expect(on).toContain("card-l8-career");
      expect(on).not.toContain("card-l8-ps");
      const off = drawn(render("neon-night", size, milestone()), size).map((l) => l.id);
      expect(off).toContain("card-l8-ps");
      expect(off).not.toContain("card-l8-career");
    }
  });

  it("Clubhouse's corner paint strokes make way for the stats, and only then", () => {
    for (const size of SIZES) {
      const on = drawn(render("clubhouse", size, milestone(CAREER)), size).map((l) => l.id);
      expect(on).not.toContain("stroke-1-ps");
      expect(on).not.toContain("stroke-2-ps");
      const off = drawn(render("clubhouse", size, milestone()), size).map((l) => l.id);
      expect(off).toContain("stroke-1-ps");
      expect(off).toContain("stroke-2-ps");
    }
  });
});

describe("the stats fields are bound for the Fields panel", () => {
  it("each column, the row, premierships and the conditions; empty when absent", () => {
    const bound = bindInput(milestone(CAREER));
    expect(bound.values).toMatchObject({
      statRuns: "2,454",
      statWickets: "4",
      statCatches: "140",
      statStumpings: "14",
      statHighScore: "107*",
      statBestBowling: "3/49",
      careerStatsRow: "RUNS 2,454 · WKTS 4 · CTS 140 · ST 14 · HS 107* · BB 3/49",
      careerPremierships: "3",
      careerPremiershipList: "A Grade 2019/20 · A Grade 2016/17 · B Grade 2012/13",
      careerStatsBlock: "1",
      gamesMilestone: "1",
      tierRepeats: "1",
      // #720's line stays bound for club copies that still draw it.
      careerLine: "2,454 runs · 4 wickets · 154 dismissals",
    });
    const runs = bindInput(milestone({ ...CAREER, milestoneLabel: "Career Runs" }));
    for (const k of [
      "statRuns",
      "statWickets",
      "statCatches",
      "statStumpings",
      "statHighScore",
      "statBestBowling",
      "careerStatsRow",
      "careerPremierships",
      "careerPremiershipList",
      "careerStatsBlock",
      "gamesMilestone",
    ])
      expect(runs.values[k], k).toBe("");
    const junior = bindInput(milestone({ ...CAREER, junior: true }));
    for (const k of [
      "statRuns",
      "careerPremierships",
      "careerStatsBlock",
      "gamesMilestone",
      "tierRepeats",
    ])
      expect(junior.values[k], k).toBe("");
  });
});
