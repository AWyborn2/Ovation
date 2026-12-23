/**
 * The career stats line on a GAMES milestone card (Dec 2026), every look with
 * a milestone design, at Portrait and Story: "4,812 runs · 187 wickets · 96
 * catches" under the tribute line, and where the design has room "HS 142* ·
 * BB 6/23" under it. It never runs into the sponsor footer (#718) or any
 * other text; the bests line is the first thing a tight design drops. Runs
 * and wickets milestones, junior cards and cards with no career figures draw
 * exactly as before, and Square and Landscape never change.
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
/** Where a design has room for the bests line under the totals. */
const BEST_AT: Record<Look, readonly ("portrait" | "story")[]> = {
  "bold-type": ["story"],
  "broadcast-dark": [],
  "club-kit": [],
  "gold-foil": [],
  "neon-night": [],
  sunset: [],
  clubhouse: ["portrait", "story"],
  "broadcast-classic": [],
  "club-kit-classic": [],
  "sponsored-player": ["story"],
};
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
const LINE = "4,812 runs · 187 wickets · 96 catches";
const BEST = "HS 142* · BB 6/23";

const tokens = resolvePackTokens({ brand: brandDefaultTokens(null), theme: null, junior: false });
const doc = (look: string): CardAdjustments =>
  (
    JSON.parse(readFileSync(path.join(BUNDLES, look, "milestone.json"), "utf8")) as {
      document: CardAdjustments;
    }
  ).document;

const CAREER = {
  careerRuns: 4812,
  careerWickets: 187,
  careerCatches: 96,
  careerHighScore: "142*",
  careerBestBowling: "6/23",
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

const render = (look: string, size: CardSize, input: ShareCardInput, logoUrl = LOGO) =>
  renderPackCard(
    input,
    size,
    true,
    tokens,
    false,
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

const CAREER_IDS = ["card-career-line", "card-career-best"];

describe("a games milestone's career line, every look at Portrait and Story", () => {
  for (const look of LOOKS)
    for (const size of SIZES)
      for (const withBest of [true, false])
        it(`${look} at ${size}, ${withBest ? "with" : "without"} HS/BB: under the tribute line, clear of the footer and every other line`, () => {
          const input = milestone(
            withBest ? CAREER : { ...CAREER, careerHighScore: null, careerBestBowling: null },
          );
          for (const logoUrl of [LOGO, ""]) {
            const layers = drawn(render(look, size, input, logoUrl), size);
            const line = layers.find((l) => l.id === "card-career-line");
            expect(line, "the career line is drawn").toBeTruthy();
            expect(line!.text).toBe(LINE);
            const best = layers.find((l) => l.id === "card-career-best");
            if (withBest && BEST_AT[look].includes(size)) {
              expect(best, "the bests line is drawn").toBeTruthy();
              expect(best!.text).toBe(BEST);
              expect(best!.rect.y).toBeGreaterThanOrEqual(line!.rect.y + line!.rect.h);
            } else {
              expect(best, "no bests line here").toBeUndefined();
            }
            const ours = [line!, ...(best ? [best] : [])];
            // Under the tribute line, on the card.
            const tribute = layers.find((l) => l.text === "200 career games");
            expect(tribute, "the tribute line").toBeTruthy();
            for (const c of ours) {
              expect(c.rect.y, c.id).toBeGreaterThanOrEqual(tribute!.rect.y + tribute!.rect.h);
              expect(c.rect.x, c.id).toBeGreaterThanOrEqual(0);
              expect(c.rect.x + c.rect.w, c.id).toBeLessThanOrEqual(PX[size].w);
            }
            // Clear of the sponsor footer: above its top, whatever it draws.
            const footer = layers.filter(
              (l) =>
                l.el.querySelector(`img[src="${LOGO}"]`) ||
                /supported by|#SampleCC|Sample Sports/i.test(l.text),
            );
            expect(footer.length, "the footer is drawn").toBeGreaterThan(0);
            const footerTop = Math.min(...footer.map((f) => f.rect.y));
            for (const c of ours) expect(c.rect.y + c.rect.h, c.id).toBeLessThanOrEqual(footerTop);
            // Clear of every other text box and logo.
            for (const other of layers) {
              if (CAREER_IDS.includes(other.id) || BACKDROP.has(other.id)) continue;
              const isText = other.text !== "";
              const isLogo = !!other.el.querySelector("img") && !/photo/i.test(other.id);
              if (!isText && !isLogo) continue;
              if (isLogo && !other.el.querySelector(`img[src="${LOGO}"]`)) continue;
              for (const c of ours)
                expect(crosses(c.rect, other.rect), `${c.id} × ${other.id}`).toBe(false);
            }
          }
        });
});

describe("cards that show no career line draw exactly as before", () => {
  const ALL_SIZES = ["square", "portrait", "story", "landscape"] as const;
  const plain = (over: Record<string, unknown>) => {
    const out = milestone(over) as unknown as Record<string, unknown>;
    for (const k of Object.keys(CAREER)) delete out[k];
    return out as unknown as ShareCardInput;
  };

  for (const look of LOOKS)
    it(`${look}: runs and wickets milestones, junior cards and empty figures`, () => {
      for (const size of ALL_SIZES) {
        const cases: Array<[string, Record<string, unknown>]> = [
          ["runs", { milestoneLabel: "Career Runs", tierLabel: "5000 Runs", currentValue: 5000 }],
          ["wickets", { milestoneLabel: "Wickets", tierLabel: "200 Wickets", currentValue: 200 }],
          ["junior", { junior: true }],
        ];
        for (const [name, over] of cases) {
          const withFigures = render(look, size, milestone({ ...over, ...CAREER }));
          const ids = drawn(withFigures, size).map((l) => l.id);
          for (const id of CAREER_IDS) expect(ids, `${name} at ${size}`).not.toContain(id);
          expect(withFigures, `${name} at ${size}`).toBe(render(look, size, plain(over)));
        }
        // A games milestone whose figures are all zero or empty: no line at all.
        const empty = milestone({
          careerRuns: 0,
          careerWickets: null,
          careerCatches: 0,
          careerHighScore: "",
          careerBestBowling: null,
        });
        expect(drawn(render(look, size, empty), size).map((l) => l.id)).not.toContain(
          "card-career-line",
        );
        expect(render(look, size, empty)).toBe(render(look, size, plain({})));
      }
    });

  for (const look of LOOKS)
    for (const size of ["square", "landscape"] as const)
      it(`${look} at ${size}: a games milestone with its figures is unchanged`, () => {
        const html = render(look, size, milestone(CAREER));
        expect(html).toBe(render(look, size, plain({})));
        for (const id of CAREER_IDS) expect(html).not.toContain(`data-layer-id="${id}"`);
      });
});

describe("drop rules on the card", () => {
  it("a bowler with no runs shows wickets only; nothing shows nothing", () => {
    const layers = drawn(
      render(
        "broadcast-dark",
        "portrait",
        milestone({ careerRuns: 0, careerWickets: 187, careerCatches: null }),
      ),
      "portrait",
    );
    expect(layers.find((l) => l.id === "card-career-line")!.text).toBe("187 wickets");
  });

  it("a keeper is counted by dismissals", () => {
    const layers = drawn(
      render("clubhouse", "story", milestone({ ...CAREER, careerStumpings: 21 })),
      "story",
    );
    expect(layers.find((l) => l.id === "card-career-line")!.text).toBe(
      "4,812 runs · 187 wickets · 117 dismissals",
    );
  });
});

describe("the career fields are bound for the Fields panel", () => {
  it("each figure, and both lines, empty when absent (never a template sample)", () => {
    const bound = bindInput(milestone({ ...CAREER, careerStumpings: 3 }));
    expect(bound.values).toMatchObject({
      careerLine: "4,812 runs · 187 wickets · 99 dismissals",
      careerBestLine: BEST,
      careerRuns: "4,812",
      careerWickets: "187",
      careerCatches: "96",
      careerStumpings: "3",
      careerHighScore: "142*",
      careerBestBowling: "6/23",
    });
    const none = bindInput(milestone({ milestoneLabel: "Career Runs" }));
    for (const k of [
      "careerLine",
      "careerBestLine",
      "careerRuns",
      "careerWickets",
      "careerCatches",
      "careerStumpings",
      "careerHighScore",
      "careerBestBowling",
    ])
      expect(none.values[k], k).toBe("");
  });
});

describe("design details", () => {
  it("Neon Night's rule steps down onto the footer's border only when the line shows", () => {
    for (const size of SIZES) {
      const on = drawn(render("neon-night", size, milestone(CAREER)), size).map((l) => l.id);
      expect(on).toContain("card-l8-career");
      expect(on).not.toContain("card-l8-ps");
      const off = drawn(render("neon-night", size, milestone()), size).map((l) => l.id);
      expect(off).toContain("card-l8-ps");
      expect(off).not.toContain("card-l8-career");
    }
  });

  it("Clubhouse's corner paint strokes make way for the line, and only then", () => {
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
