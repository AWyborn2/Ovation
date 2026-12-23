/**
 * The premiership card's footer sponsor (every look, Portrait and Story). A
 * premiership card carries one sponsor (`ONE_SPONSOR_KINDS`): the sponsor
 * strip's first, the presenting sponsor ahead of the rest. With a logo the
 * footer draws that logo on its tile, as the other kinds do: the look's
 * `--accent-ink` plate drawn light and hugging the logo (`data-logo-plate`).
 * Without one it names the sponsor in text, as before. Square and Landscape
 * keep their own footers. A draft can choose to name its sponsor even with a
 * logo (the Fields panel's "Season sponsor" Logo / Text, `sponsorShow`).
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
import { cardSponsorData } from "@/lib/pack-card-data";
import type { CardAdjustments } from "./adjustments";
import { LOGO_PLATE_ATTR } from "./logo-plate-fit";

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
] as const;
const SIZES = ["portrait", "story"] as const;
const PX: Record<CardSize, { w: number; h: number }> = {
  square: { w: 1080, h: 1080 },
  portrait: { w: 1080, h: 1350 },
  story: { w: 1080, h: 1920 },
  landscape: { w: 1920, h: 1080 },
};
const LOGO = "https://example.test/sample-sponsor-logo.png";
const NAME = "Sample Sports Physiotherapy";

const tokens = resolvePackTokens({ brand: brandDefaultTokens(null), theme: null, junior: false });
const premiership = {
  kind: "premiership",
  grade: "A Grade",
  year: 2025,
  competition: "Sample Association A Grade Two Day",
  result: "Sample CC 8/245 def Riverside 187",
  mom: "J. Citizen",
  headline: "PREMIERS",
} as unknown as ShareCardInput;

const doc = (look: string): CardAdjustments =>
  (
    JSON.parse(readFileSync(path.join(BUNDLES, look, "premiership.json"), "utf8")) as {
      document: CardAdjustments;
    }
  ).document;

/** The premiership card with one sponsor, the presenting one, with or without a logo. */
const render = (
  look: string,
  size: CardSize,
  logoUrl: string,
  sponsorShow?: CardAdjustments["sponsorShow"],
) =>
  renderPackCard(
    premiership,
    size,
    true,
    tokens,
    false,
    {
      brand: { name: "Sample CC", logoUrl: "https://example.test/crest.png" },
      hashtag: "#SampleCC",
      sponsors: [{ name: NAME, logoUrl }],
      presentingSponsorName: NAME,
    } as Partial<PackCardData> as never,
    BLANK_PACK_ID,
    sponsorShow ? { ...doc(look), sponsorShow } : doc(look),
  );

type Rect = { x: number; y: number; w: number; h: number };

/** The overlay's layers, with their boxes in card pixels. */
function drawnLayers(html: string, size: CardSize) {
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
      return { id: el.getAttribute("data-layer-id")!, el, rect };
    });
}

const crosses = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The footer's text layers (below 88% of the card): the sponsor line, label and hashtags. */
const footerText = (layers: ReturnType<typeof drawnLayers>, size: CardSize) =>
  layers.filter(
    (l) =>
      l.rect.y > PX[size].h * 0.88 &&
      !l.el.querySelector("img") &&
      (l.el.textContent ?? "").trim() !== "",
  );

describe("the premiership footer sponsor with a logo, every look", () => {
  for (const look of LOOKS)
    for (const size of SIZES)
      it(`${look} at ${size}: draws the sponsor's logo on its tile, not its name`, () => {
        const html = render(look, size, LOGO);
        const layers = drawnLayers(html, size);
        // The logo, drawn whole.
        const logo = layers.find((l) => l.el.querySelector(`img[src="${LOGO}"]`));
        expect(logo, "the sponsor logo is drawn").toBeTruthy();
        expect(logo!.el.querySelector("img")!.getAttribute("style")).toContain(
          "object-fit:contain",
        );
        // On the look's light plate, which hugs the logo as drawn.
        const plate = layers.find((l) => l.id === "card-sponsor-plate");
        expect(plate, "the logo has its plate").toBeTruthy();
        expect(plate!.el.hasAttribute(LOGO_PLATE_ATTR)).toBe(true);
        expect(plate!.el.innerHTML.toUpperCase()).toContain("#FFFFFF");
        expect(crosses(plate!.rect, logo!.rect)).toBe(true);
        // The sponsor isn't named in text as well.
        const text = layers.map((l) => l.el.textContent ?? "").join(" ");
        expect(text).not.toMatch(/physiotherapy/i);
        expect(text).toMatch(/supported by/i);
        // Nothing in the footer's type runs into the tile, or into each other.
        const words = footerText(layers, size);
        for (const t of words) expect(crosses(t.rect, logo!.rect), t.id).toBe(false);
        for (const a of words)
          for (const b of words) if (a !== b) expect(crosses(a.rect, b.rect), a.id).toBe(false);
        // The tile is on the card.
        expect(logo!.rect.x).toBeGreaterThan(0);
        expect(logo!.rect.y + logo!.rect.h).toBeLessThanOrEqual(PX[size].h);
      });
});

describe("the premiership footer sponsor without a logo, every look", () => {
  for (const look of LOOKS)
    for (const size of SIZES)
      it(`${look} at ${size}: names the sponsor in text, unclipped and on its own`, () => {
        const layers = drawnLayers(render(look, size, ""), size);
        expect(layers.some((l) => l.el.querySelector("img[src*='sponsor']"))).toBe(false);
        expect(layers.some((l) => l.id === "card-sponsor-plate")).toBe(false);
        expect(layers.some((l) => l.id === "card-sponsor-label")).toBe(false);
        const named = layers.filter((l) => /Sample Sports/i.test(l.el.textContent ?? ""));
        expect(named, "one text line names the sponsor").toHaveLength(1);
        const line = named[0]!;
        // Inside the card, from the footer's own margin: nothing cut off on the left.
        expect(line.rect.x).toBeGreaterThanOrEqual(PX[size].w * 0.05);
        expect(line.rect.x + line.rect.w).toBeLessThanOrEqual(PX[size].w);
        expect(line.el.innerHTML).not.toMatch(/text-indent:-|margin-left:-|left:-/);
        // Its label and the name are one line of text: no separate "supported
        // by" label is drawn to run into the name.
        for (const t of footerText(layers, size))
          if (t !== line) expect(t.el.textContent ?? "", t.id).not.toMatch(/supported by/i);
      });
});

describe("Square and Landscape keep their own footers", () => {
  for (const look of LOOKS)
    for (const size of ["square", "landscape"] as const)
      it(`${look} at ${size}: none of the Portrait and Story sponsor layers draw`, () => {
        const ids = drawnLayers(render(look, size, LOGO), size).map((l) => l.id);
        for (const id of [
          "card-sponsor-text-ps",
          "card-sponsor-label",
          "card-sponsor-plate",
          "card-sponsor-logo",
        ])
          expect(ids).not.toContain(id);
      });
});

/** Whether the footer draws the sponsor's logo tile, and whether it names the sponsor. */
function footerSponsor(html: string, size: CardSize) {
  const layers = drawnLayers(html, size);
  return {
    logo: layers.some((l) => l.el.querySelector(`img[src="${LOGO}"]`)),
    plate: layers.some((l) => l.id === "card-sponsor-plate"),
    named: layers.filter((l) => /Sample Sports/i.test(l.el.textContent ?? "")).length,
  };
}

describe("the Season sponsor switch (Logo / Text), every look", () => {
  for (const look of LOOKS)
    for (const size of SIZES) {
      it(`${look} at ${size}: Logo, the default, draws the logo; Text names the sponsor`, () => {
        // No choice saved: exactly the card as before the switch.
        expect(render(look, size, LOGO, "logo")).toBe(render(look, size, LOGO));
        expect(footerSponsor(render(look, size, LOGO), size)).toEqual({
          logo: true,
          plate: true,
          named: 0,
        });
        expect(footerSponsor(render(look, size, LOGO, "text"), size)).toEqual({
          logo: false,
          plate: false,
          named: 1,
        });
        // Text draws as a sponsor with no logo does.
        expect(render(look, size, LOGO, "text")).toBe(render(look, size, ""));
      });

      it(`${look} at ${size}: with no logo uploaded, Logo shows the name`, () => {
        expect(footerSponsor(render(look, size, "", "logo"), size)).toEqual({
          logo: false,
          plate: false,
          named: 1,
        });
      });
    }

  it("leaves other kinds' sponsor logos alone", () => {
    const html = (sponsorShow?: "text") =>
      renderPackCard(
        // A kind without a footer name line (the switch isn't offered there).
        { kind: "record", title: "Highest score" } as never,
        "portrait",
        true,
        tokens,
        false,
        {
          brand: { name: "Sample CC" },
          sponsors: [{ name: NAME, logoUrl: LOGO }],
          presentingSponsorName: NAME,
        } as Partial<PackCardData> as never,
        BLANK_PACK_ID,
        {
          formatVersion: 2,
          pages: {
            card: {
              layers: [
                {
                  id: "logo",
                  kind: "image",
                  content: "{{sponsor1}}",
                  geometry: { portrait: { x: 0, y: 80, w: 20, h: 10 } },
                },
              ],
            },
          },
          ...(sponsorShow ? { sponsorShow } : {}),
        } as unknown as CardAdjustments,
      );
    expect(html()).toContain(LOGO);
    expect(html("text")).toContain(LOGO);
  });
});

/**
 * The club's sponsors as the Studio has them, through the shared rule
 * (`cardSponsorData` → `cardSponsors`) to the card. Every sponsor ticks only
 * the team list card types, as Halls Head's do: a premiership card used to get
 * no logo while its name line named the presenting sponsor.
 */
describe("the premiership footer sponsor from the club's sponsors", () => {
  const PRESENTING_LOGO = "https://example.test/major-partner.png";
  const BANK_LOGO = "https://example.test/community-bank.png";
  const bundle = (presenting: boolean) => ({
    activeSponsors: [
      {
        name: "Major Partner",
        logoUrl: PRESENTING_LOGO,
        cardKinds: ["teamList", "teamListRound"],
        isPresenting: presenting,
      },
      {
        name: "Community Bank Halls Head",
        logoUrl: BANK_LOGO,
        cardKinds: ["teamList", "teamListRound"],
        grades: ["Female A Grade", "Female B Grade"],
      },
    ],
  });
  const card = (grade: string, presenting = true, sponsorShow?: "text") => {
    const input = { ...(premiership as object), grade } as ShareCardInput;
    const sponsors = cardSponsorData(bundle(presenting), input, true);
    const html = renderPackCard(
      input,
      "portrait",
      true,
      tokens,
      false,
      {
        brand: { name: "Sample CC", logoUrl: "https://example.test/crest.png" },
        hashtag: "#SampleCC",
        ...sponsors,
      } as Partial<PackCardData> as never,
      BLANK_PACK_ID,
      sponsorShow ? { ...doc("broadcast-dark"), sponsorShow } : doc("broadcast-dark"),
    );
    const layers = drawnLayers(html, "portrait");
    return {
      sponsors,
      logo: (url: string) => layers.some((l) => l.el.querySelector(`img[src="${url}"]`)),
      plate: layers.some((l) => l.id === "card-sponsor-plate"),
      text: layers.map((l) => l.el.textContent ?? "").join(" "),
    };
  };

  it("with no sponsor ticked for premierships, draws the presenting sponsor's logo tile", () => {
    const c = card("B Grade");
    expect(c.sponsors.presentingSponsorName).toBe("Major Partner");
    expect(c.logo(PRESENTING_LOGO)).toBe(true);
    expect(c.plate).toBe(true);
    // Set to Text, the name line names the same sponsor.
    const t = card("B Grade", true, "text");
    expect(t.logo(PRESENTING_LOGO)).toBe(false);
    expect(t.text).toMatch(/Major Partner/i);
  });

  it("a Female A Grade premiership draws the Female A team sponsor, and names it", () => {
    const c = card("Female A Grade");
    expect(c.sponsors.presentingSponsorName).toBe("Community Bank Halls Head");
    expect(c.logo(BANK_LOGO)).toBe(true);
    expect(c.logo(PRESENTING_LOGO)).toBe(false);
    const t = card("Female A Grade", true, "text");
    expect(t.text).toMatch(/Community Bank Halls Head/i);
    expect(t.text).not.toMatch(/Major Partner/i);
  });

  it("with no presenting sponsor and none ticked, draws no sponsor at all", () => {
    const c = card("B Grade", false);
    expect(c.sponsors.sponsors).toEqual([]);
    expect(c.sponsors.presentingSponsorName).toBeNull();
    expect(c.logo(PRESENTING_LOGO)).toBe(false);
    expect(c.plate).toBe(false);
    expect(c.text).not.toMatch(/Major Partner/i);
  });
});
