/**
 * The player cards' footer sponsor (Milestone, Century, Five-for, Debut,
 * Player, New Signing, Big Moment; every look, Portrait and Story). A
 * Create-prefilled Milestone named its sponsor in text with no logo
 * (Clubhouse, Broadcast Classic and Club Kit Classic had only a name line),
 * Dec 2026. Every creative shows the sponsor's logo by default: the classic
 * looks now draw it on the look's `--accent-ink` tile as the premiership
 * footer does (#710), and the strip looks keep their logo row. The name line
 * is the fallback, shown with no logo or when the draft is set to Text (the
 * Fields panel's Logo / Text, `sponsorShow`). Square and Landscape keep their
 * own footers.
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
import { previewSample } from "@/lib/kind-templates/samples";
import type { CardAdjustments } from "./adjustments";
import { LOGO_PLATE_ATTR } from "./logo-plate-fit";

const BUNDLES = path.resolve(__dirname, "../../../../../lib/template-bundles");
/** The looks that design the player cards, the classic (name line) looks last. */
const STRIP_LOOKS = [
  "bold-type",
  "broadcast-dark",
  "club-kit",
  "gold-foil",
  "neon-night",
  "sunset",
] as const;
const CLASSIC_LOOKS = ["clubhouse", "broadcast-classic", "club-kit-classic"] as const;
const LOOKS = [...STRIP_LOOKS, ...CLASSIC_LOOKS] as const;
const KINDS = [
  "milestone",
  "century",
  "fiveFor",
  "debut",
  "player",
  "newSigning",
  "bigMoment",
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
const input = (kind: string) =>
  ({
    ...previewSample(kind as ShareCardInput["kind"], "Sample CC"),
    kind,
  }) as unknown as ShareCardInput;

const doc = (look: string, kind: string): CardAdjustments =>
  (
    JSON.parse(readFileSync(path.join(BUNDLES, look, `${kind}.json`), "utf8")) as {
      document: CardAdjustments;
    }
  ).document;

const BRAND = { name: "Sample CC", logoUrl: "https://example.test/crest.png" };

/** A player card whose one sponsor is the club's presenting one, with or without a logo. */
const render = (
  look: string,
  kind: string,
  size: CardSize,
  logoUrl: string,
  sponsorShow?: CardAdjustments["sponsorShow"],
) =>
  renderPackCard(
    input(kind),
    size,
    true,
    tokens,
    false,
    {
      brand: BRAND,
      hashtag: "#SampleCC",
      sponsors: [{ name: NAME, logoUrl }],
      presentingSponsorName: NAME,
    } as Partial<PackCardData> as never,
    BLANK_PACK_ID,
    sponsorShow ? { ...doc(look, kind), sponsorShow } : doc(look, kind),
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

/** Whether the footer draws the sponsor's logo, and how many text lines name the sponsor. */
function footerSponsor(html: string, size: CardSize) {
  const layers = drawnLayers(html, size);
  return {
    logo: layers.some((l) => l.el.querySelector(`img[src="${LOGO}"]`)),
    named: layers.filter((l) => /Sample Sports/i.test(l.el.textContent ?? "")).length,
  };
}

describe("a player card's footer sponsor with a logo, every look", () => {
  for (const look of LOOKS)
    for (const kind of KINDS)
      for (const size of SIZES)
        it(`${look} ${kind} at ${size}: draws the sponsor's logo, not its name`, () => {
          const layers = drawnLayers(render(look, kind, size, LOGO), size);
          const logo = layers.find((l) => l.el.querySelector(`img[src="${LOGO}"]`));
          expect(logo, "the sponsor logo is drawn").toBeTruthy();
          expect(logo!.el.querySelector("img")!.getAttribute("style")).toContain(
            "object-fit:contain",
          );
          // In the footer, on the card.
          expect(logo!.rect.y).toBeGreaterThan(PX[size].h * 0.88);
          expect(logo!.rect.x).toBeGreaterThan(0);
          expect(logo!.rect.y + logo!.rect.h).toBeLessThanOrEqual(PX[size].h);
          if ((CLASSIC_LOOKS as readonly string[]).includes(look)) {
            // The classic looks' new tile: the look's light plate, hugging the logo.
            expect(logo!.id).toBe("card-sponsor-logo");
            const plate = layers.find((l) => l.id === "card-sponsor-plate");
            expect(plate, "the logo has its plate").toBeTruthy();
            expect(plate!.el.hasAttribute(LOGO_PLATE_ATTR)).toBe(true);
            expect(plate!.el.innerHTML.toUpperCase()).toContain("#FFFFFF");
            expect(crosses(plate!.rect, logo!.rect)).toBe(true);
          }
          // Labelled, and the sponsor isn't named in text as well.
          const text = layers.map((l) => l.el.textContent ?? "").join(" ");
          expect(text).not.toMatch(/physiotherapy/i);
          expect(text).toMatch(/ by\b/i);
          expect(layers.some((l) => l.id === "card-sponsor-text-ps")).toBe(false);
          // Nothing in the footer's type runs into the logo, or into each other.
          const words = footerText(layers, size);
          for (const t of words) expect(crosses(t.rect, logo!.rect), t.id).toBe(false);
          for (const a of words)
            for (const b of words) if (a !== b) expect(crosses(a.rect, b.rect), a.id).toBe(false);
        });
});

describe("a player card's footer sponsor without a logo, every look", () => {
  for (const look of LOOKS)
    for (const kind of KINDS)
      for (const size of SIZES)
        it(`${look} ${kind} at ${size}: names the sponsor in text, unclipped and on its own`, () => {
          const layers = drawnLayers(render(look, kind, size, ""), size);
          expect(layers.some((l) => l.el.querySelector("img[src*='sponsor']"))).toBe(false);
          expect(layers.some((l) => l.id === "card-sponsor-plate")).toBe(false);
          expect(layers.some((l) => l.id === "card-sponsor-label")).toBe(false);
          const named = layers.filter((l) => /Sample Sports/i.test(l.el.textContent ?? ""));
          expect(named, "one text line names the sponsor").toHaveLength(1);
          const line = named[0]!;
          expect(line.id).toBe("card-sponsor-text-ps");
          // Inside the card, from the footer's own margin: nothing cut off.
          expect(line.rect.x).toBeGreaterThanOrEqual(PX[size].w * 0.05);
          expect(line.rect.x + line.rect.w).toBeLessThanOrEqual(PX[size].w);
          expect(line.el.innerHTML).not.toMatch(/text-indent:-|margin-left:-|left:-/);
          expect(line.el.innerHTML).not.toMatch(/text-overflow:\s*ellipsis/);
          // No separate label is drawn to run into the name.
          for (const t of footerText(layers, size))
            if (t !== line)
              expect(t.el.textContent ?? "", t.id).not.toMatch(/(supported|presented) by/i);
        });
});

describe("the player cards' Square and Landscape keep their own footers", () => {
  for (const look of LOOKS)
    for (const kind of KINDS)
      for (const size of ["square", "landscape"] as const)
        it(`${look} ${kind} at ${size}: none of the Portrait and Story sponsor layers draw`, () => {
          for (const logoUrl of [LOGO, ""]) {
            const ids = drawnLayers(render(look, kind, size, logoUrl), size).map((l) => l.id);
            for (const id of [
              "card-sponsor-text-ps",
              "card-sponsor-label",
              "card-sponsor-plate",
              "card-sponsor-logo",
            ])
              expect(ids).not.toContain(id);
          }
        });
});

describe("the player cards' sponsor switch (Logo / Text), every look", () => {
  for (const look of LOOKS)
    for (const kind of KINDS)
      for (const size of SIZES)
        it(`${look} ${kind} at ${size}: Logo, the default, draws the logo; Text names the sponsor`, () => {
          // No choice saved: exactly the card as before the switch.
          expect(render(look, kind, size, LOGO, "logo")).toBe(render(look, kind, size, LOGO));
          expect(footerSponsor(render(look, kind, size, LOGO), size)).toEqual({
            logo: true,
            named: 0,
          });
          expect(footerSponsor(render(look, kind, size, LOGO, "text"), size)).toEqual({
            logo: false,
            named: 1,
          });
          // Text draws as a sponsor with no logo does; with none uploaded, Logo names it.
          expect(render(look, kind, size, LOGO, "text")).toBe(render(look, kind, size, ""));
          expect(footerSponsor(render(look, kind, size, "", "logo"), size)).toEqual({
            logo: false,
            named: 1,
          });
        });

  it("Text drops every logo in a strip look's row, not just the first", () => {
    const html = (sponsorShow?: "text") =>
      renderPackCard(
        input("milestone"),
        "portrait",
        true,
        tokens,
        false,
        {
          brand: BRAND,
          sponsors: [
            { name: NAME, logoUrl: LOGO },
            { name: "Second Co", logoUrl: "https://example.test/second.png" },
          ],
          presentingSponsorName: NAME,
        } as Partial<PackCardData> as never,
        BLANK_PACK_ID,
        sponsorShow
          ? { ...doc("bold-type", "milestone"), sponsorShow }
          : doc("bold-type", "milestone"),
      );
    expect(html()).toContain("second.png");
    expect(html("text")).not.toContain("second.png");
    expect(html("text")).not.toContain(LOGO);
    expect(footerSponsor(html("text"), "portrait").named).toBe(1);
  });

  it("switches a team list per look: its strip name line at Portrait and Story only", () => {
    const html = (look: string, size: CardSize, sponsorShow?: "text") =>
      renderPackCard(
        { ...previewSample("teamList", "Sample CC"), kind: "teamList" } as never,
        size,
        true,
        tokens,
        false,
        {
          brand: BRAND,
          sponsors: [{ name: NAME, logoUrl: LOGO }],
          presentingSponsorName: NAME,
        } as Partial<PackCardData> as never,
        BLANK_PACK_ID,
        sponsorShow ? { ...doc(look, "teamList"), sponsorShow } : doc(look, "teamList"),
      );
    // Broadcast Dark has the name line (kind × look matrix follow-up): Text names it once.
    expect(html("broadcast-dark", "portrait")).toContain(LOGO);
    expect(footerSponsor(html("broadcast-dark", "portrait", "text"), "portrait")).toEqual({
      logo: false,
      named: 1,
    });
    // Square keeps its logo, as before the switch.
    expect(html("broadcast-dark", "square", "text")).toBe(html("broadcast-dark", "square"));
    // Duotone draws a lone logo with no name line: Text leaves it alone.
    expect(html("duotone", "portrait")).toContain(LOGO);
    expect(html("duotone", "portrait", "text")).toBe(html("duotone", "portrait"));
  });
});

/**
 * The club's sponsors as the Studio has them, through the shared rule
 * (`cardSponsorData` → `cardSponsors`) to the card: the bug's Milestone, its
 * player with no sponsor of their own, the presenting sponsor ticked only for
 * team lists.
 */
describe("a player card's footer sponsor from the club's sponsors", () => {
  const PRESENTING_LOGO = "https://example.test/4-life.png";
  const OWN_LOGO = "https://example.test/sams-sponsor.png";
  const bundle = {
    activeSponsors: [
      {
        name: "4 Life Physiotherapy",
        logoUrl: PRESENTING_LOGO,
        cardKinds: ["teamList", "teamListRound"],
        isPresenting: true,
      },
      { name: "Sam's Sponsor", logoUrl: OWN_LOGO, cardKinds: [], players: [{ id: 42 }] },
    ],
  };
  const card = (
    look: string,
    kind: string,
    size: CardSize,
    playerId: number | null,
    junior = false,
  ) => {
    const cardInput = { ...(input(kind) as object), junior } as ShareCardInput;
    const sponsors = cardSponsorData(bundle, cardInput, true, playerId);
    const html = renderPackCard(
      cardInput,
      size,
      true,
      tokens,
      false,
      { brand: BRAND, hashtag: "#SampleCC", ...sponsors } as Partial<PackCardData> as never,
      BLANK_PACK_ID,
      doc(look, kind),
    );
    const layers = drawnLayers(html, size);
    return {
      sponsors,
      logo: (url: string) => layers.some((l) => l.el.querySelector(`img[src="${url}"]`)),
      text: layers.map((l) => l.el.textContent ?? "").join(" "),
    };
  };

  for (const look of LOOKS)
    for (const size of SIZES)
      it(`${look} Milestone at ${size}: no player sponsor draws the presenting sponsor's logo`, () => {
        const c = card(look, "milestone", size, 7);
        expect(c.sponsors.presentingSponsorName).toBe("4 Life Physiotherapy");
        expect(c.logo(PRESENTING_LOGO)).toBe(true);
        expect(c.text).not.toMatch(/4 Life/i);
      });

  it("a player with their own sponsor shows that sponsor", () => {
    for (const look of LOOKS) {
      const c = card(look, "milestone", "portrait", 42);
      expect(c.logo(OWN_LOGO), look).toBe(true);
      expect(c.logo(PRESENTING_LOGO), look).toBe(false);
      expect(c.text, look).not.toMatch(/4 Life/i);
    }
  });

  it("a junior player card gets no presenting fallback", () => {
    for (const look of LOOKS) {
      const c = card(look, "milestone", "portrait", 7, true);
      expect(c.sponsors.sponsors, look).toEqual([]);
      expect(c.logo(PRESENTING_LOGO), look).toBe(false);
    }
  });
});
