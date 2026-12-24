import { describe, expect, it } from "vitest";
import { CLUB_KIT_PACK } from "./club-kit";
import { renderPackCard, resolveCardTokens } from "../pack-render";
import { buildPackData } from "../pack-card-data";
import { WIDESCREEN_FRAME } from "../pack-render/tokens";
import type { AwardSlideDesign, CardSize, ShareCardInput } from "../share-card";

/**
 * Club Kit's awards night layouts (plan 2026-12-23-001, Phase 3): every
 * layout renders at every size and on the 16:9 frame, optional lines drop out
 * (never a design sample), and the reveal's build-up line really shows.
 */

const ID = CLUB_KIT_PACK.packId;
const SIZES: CardSize[] = ["square", "portrait", "story", "landscape"];
const PLACEHOLDER_RE = /\{\{([A-Za-z0-9_.]+)\}\}/;
const DESIGNS: AwardSlideDesign[] = [
  "award-title",
  "award-section",
  "award-text",
  "award-nominees",
  "award-reveal",
  "award-winner",
  "award-sponsors",
];
const BRAND = {
  name: "Seaview Cricket Club",
  tagline: "CRICKET CLUB · EST 1991",
  primaryColour: "#f5b800",
  backgroundColour: "#00305c",
};

function render(input: ShareCardInput, size: CardSize = "landscape", frame = true) {
  const data = buildPackData({ brand: BRAND, hashtag: "#SEAVIEW" });
  const tokens = resolveCardTokens({ theme: null, junior: false, data, packId: ID });
  return renderPackCard(
    input,
    size,
    false,
    tokens,
    false,
    data,
    ID,
    null,
    frame ? { frame: WIDESCREEN_FRAME } : {},
  );
}

/** Every sample string the award layouts declare: none may leak onto a real slide. */
const SAMPLES = CLUB_KIT_PACK.designs
  .filter((d) => d.kind === "awardSlide")
  .flatMap((d) => d.template.fields.map((f) => f.sample))
  .filter((s) => s.length > 8);

describe("Club Kit awards night slides", () => {
  it("has a design for every layout", () => {
    const keys = CLUB_KIT_PACK.designs
      .filter((d) => d.kind === "awardSlide")
      .map((d) => d.designKey);
    expect(new Set(keys)).toEqual(new Set(DESIGNS));
  });

  for (const design of DESIGNS) {
    it(`${design}: renders at every size and 16:9 with only the headline, no samples or placeholders`, () => {
      const input: ShareCardInput = { kind: "awardSlide", design, headline: "Club Champion" };
      for (const size of SIZES) {
        const html = render(input, size, false);
        expect(html.toLowerCase(), `${design}/${size}`).toContain("club champion");
        expect(html).not.toMatch(PLACEHOLDER_RE);
      }
      const wide = render(input);
      expect(wide).toContain("width:1920px");
      expect(wide).toContain("height:1080px");
      for (const sample of SAMPLES)
        expect(wide, `${design} leaked "${sample}"`).not.toContain(sample);
    });
  }

  it("shows the reveal's build-up line on the section layout", () => {
    const html = render({
      kind: "awardSlide",
      design: "award-section",
      eyebrow: "CLUB AWARDS · 2026/27",
      headline: "Club Champion",
      subline: "And the winner is…",
    });
    expect(html).toContain("And the winner is…");
    expect(html).toContain("CLUB AWARDS · 2026/27");
  });

  it("escapes what the admin typed", () => {
    const html = render({
      kind: "awardSlide",
      design: "award-text",
      headline: "<img src=x onerror=alert(1)>",
      body: "Fish & chips <b>night</b>",
    });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain("Fish &amp; chips &lt;b&gt;night&lt;/b&gt;");
  });

  it("lists nominees and sponsor logos", () => {
    const nominees = render({
      kind: "awardSlide",
      design: "award-nominees",
      headline: "Club Champion",
      names: ["Alex Morgan", "Casey Brooks"],
    });
    expect(nominees).toContain("Alex Morgan");
    expect(nominees).toContain("Casey Brooks");
    const sponsors = render({
      kind: "awardSlide",
      design: "award-sponsors",
      headline: "Thank you to our sponsors",
      logos: ["/objects/logo-a.png", "/objects/logo-b.png"],
    });
    expect(sponsors).toContain("/objects/logo-a.png");
    expect(sponsors).toContain("/objects/logo-b.png");
  });

  it("puts the winner's photo in the frame on the reveal, and none on the plain winner layout", () => {
    const withPhoto = render({
      kind: "awardSlide",
      design: "award-reveal",
      headline: "Sam Taylor",
      photoUrl: "/objects/sam.jpg",
    });
    expect(withPhoto).toContain("/objects/sam.jpg");
    // The side photo frame starts 54% across (club-kit parts `sideFrame`).
    expect(withPhoto).toContain("left:54cqw");
    const plain = render({ kind: "awardSlide", design: "award-winner", headline: "Sam Taylor" });
    expect(plain).toContain("Sam Taylor");
    expect(plain).not.toContain("left:54cqw");
  });
});
