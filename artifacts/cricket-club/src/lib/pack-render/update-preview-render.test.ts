/**
 * What the template update preview draws (Dec 2026, Halls Head's 2211). See
 * update drew both sides at Square with the plain milestone sample (a runs
 * milestone with no career), and Broadcast Classic's #724 layout changes
 * nothing at Square: its stats row, premierships line, tribute line under the
 * badge and sponsor logo are Portrait and Story only, and the stats row shows
 * only with career values. So "After update" looked the same as "Yours now".
 * The preview now draws at Portrait with `updatePreviewInput`: a games
 * milestone with career values, and the club's sponsor logo when it has one.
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
import { sampleCardInput, updatePreviewInput } from "@/lib/sample-card-inputs";
import type { CardAdjustments } from "./adjustments";

const BUNDLES = path.resolve(__dirname, "../../../../../lib/template-bundles");
const LOGO = "https://example.test/club-sponsor-logo.png";
const tokens = resolvePackTokens({ brand: brandDefaultTokens(null), theme: null, junior: false });
const v10 = (
  JSON.parse(readFileSync(path.join(BUNDLES, "broadcast-classic", "milestone.json"), "utf8")) as {
    document: CardAdjustments;
  }
).document;

const render = (input: ShareCardInput, size: CardSize, logoUrl = LOGO) =>
  renderPackCard(
    input,
    size,
    true,
    tokens,
    false,
    {
      brand: { name: "Sample CC", logoUrl: "https://example.test/crest.png" },
      hashtag: "#SampleCC",
      sponsors: logoUrl ? [{ name: "Sample Sponsor", logoUrl }] : [],
      presentingSponsorName: "Sample Sponsor",
    } as Partial<PackCardData> as never,
    BLANK_PACK_ID,
    v10,
  );

/** The drawn top-level layer ids. */
function drawnIds(html: string): string[] {
  const host = document.createElement("div");
  host.innerHTML = html;
  const overlay = host.querySelector(".pack-free-layers");
  expect(overlay).toBeTruthy();
  return Array.from(overlay!.children)
    .filter((el) => el instanceof HTMLElement && el.hasAttribute("data-layer-id"))
    .map((el) => el.getAttribute("data-layer-id")!);
}

const statsRowText = (html: string) => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return (host.querySelector("[data-layer-id='card-stats-row']")?.textContent ?? "").trim();
};

describe("the update preview's card", () => {
  it("is a games milestone with career values, from the plain sample", () => {
    const input = updatePreviewInput(sampleCardInput("milestone", "Sample CC")) as Record<
      string,
      unknown
    >;
    expect(input.milestoneLabel).toBe("Career Games");
    expect(input.careerRuns).toBeGreaterThan(0);
    expect(input.careerPremierships).toBeGreaterThan(0);
  });

  it("keeps a club's own games milestone values, and fills only a card that has none", () => {
    const own = {
      kind: "milestone",
      playerName: "Jordan Smith",
      tierLabel: "150 Games",
      milestoneLabel: "Career Games",
      currentValue: 150,
      threshold: 150,
      careerRuns: 2001,
    } as unknown as ShareCardInput;
    expect(updatePreviewInput(own)).toBe(own);
    const bare = { ...own, careerRuns: undefined } as unknown as ShareCardInput;
    const filled = updatePreviewInput(bare) as Record<string, unknown>;
    expect(filled).toMatchObject({ playerName: "Jordan Smith", currentValue: 150 });
    expect(filled.careerRuns).toBeGreaterThan(0);
  });

  it("leaves junior cards and other kinds alone", () => {
    const junior = { ...sampleCardInput("milestone"), junior: true } as ShareCardInput;
    expect(updatePreviewInput(junior)).toBe(junior);
    const player = sampleCardInput("player");
    expect(updatePreviewInput(player)).toBe(player);
  });
});

describe("Broadcast Classic's #724 milestone in the preview", () => {
  const input = updatePreviewInput(sampleCardInput("milestone", "Sample CC"));

  it("draws the stats row, with the sample's career values, and the sponsor logo at Portrait", () => {
    const html = render(input, "portrait");
    const ids = drawnIds(html);
    expect(ids).toContain("card-stats-row");
    expect(statsRowText(html)).toMatch(/4,812/);
    expect(ids).toContain("card-premierships");
    expect(ids).toContain("card-sponsor-logo");
    expect(html).toContain(LOGO);
    // No tier label (it only repeats the milestone) and the tribute line under the badge.
    expect(ids).not.toContain("tier-1-ps");
    expect(ids).toContain("card-tribute-sub");
    expect(ids).not.toContain("headline-1-ps");
  });

  it("draws none of it at Square, or without career values (why the old preview looked unchanged)", () => {
    const square = drawnIds(render(input, "square"));
    for (const id of ["card-stats-row", "card-premierships", "card-sponsor-logo"])
      expect(square).not.toContain(id);
    const plain = drawnIds(render(sampleCardInput("milestone", "Sample CC"), "portrait"));
    expect(plain).not.toContain("card-stats-row");
  });
});
