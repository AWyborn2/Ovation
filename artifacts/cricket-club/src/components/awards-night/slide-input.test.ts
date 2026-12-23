import { describe, expect, it } from "vitest";
import type { Award, AwardNominee, AwardsNightSlide } from "@workspace/api-client-react";
import { slideToCardInput } from "./slide-input";

const slide = (type: AwardsNightSlide["type"], extra: Partial<AwardsNightSlide> = {}) =>
  ({
    id: "s",
    type,
    awardId: null,
    heading: null,
    body: null,
    notes: "",
    skip: false,
    ...extra,
  }) as AwardsNightSlide;

const award = {
  id: 11,
  key: "champ",
  title: "Club Champion",
  description: "",
  displayOrder: 1,
  votingEnabled: false,
  mechanism: "manual",
  published: true,
  pointsGrade: null,
  category: "Club awards",
  sponsorId: null,
  winners: [
    {
      id: 1,
      awardId: 11,
      season: 2026,
      playerId: null,
      name: "Sam Star",
      displayOrder: 0,
      published: false,
      citation: "Best all-rounder.",
      photoUrl: "/objects/sam.jpg",
      statLineOverride: "612 runs",
    },
    {
      id: 2,
      awardId: 11,
      season: 2025,
      playerId: null,
      name: "Last Year",
      displayOrder: 0,
      published: true,
      citation: "",
      photoUrl: null,
      statLineOverride: null,
    },
  ],
} as unknown as Award;

const ctx = { awards: [award], season: 2026 };

describe("slideToCardInput", () => {
  it("draws a reveal with this season's winner, photo, stat line and citation", () => {
    expect(slideToCardInput(slide("reveal", { awardId: 11 }), ctx)).toEqual({
      kind: "awardSlide",
      design: "award-reveal",
      eyebrow: "CLUB AWARDS · 2026/27",
      subline: "Club Champion",
      headline: "Sam Star",
      body: "612 runs · Best all-rounder.",
      photoUrl: "/objects/sam.jpg",
    });
  });

  it("holds the winner back before the reveal", () => {
    const input = slideToCardInput(slide("reveal", { awardId: 11 }), ctx, false);
    expect(input).toMatchObject({
      design: "award-section",
      headline: "Club Champion",
      subline: "And the winner is…",
    });
    expect(JSON.stringify(input)).not.toContain("Sam Star");
  });

  it("lists the season's runners-up in placing order on a nominees slide", () => {
    const nominees = [
      {
        id: 2,
        awardId: 11,
        season: 2026,
        placing: 3,
        playerId: null,
        name: "Third",
        scoreLabel: null,
      },
      {
        id: 1,
        awardId: 11,
        season: 2026,
        placing: 2,
        playerId: null,
        name: "Second",
        scoreLabel: null,
      },
      {
        id: 3,
        awardId: 11,
        season: 2025,
        placing: 2,
        playerId: null,
        name: "Old",
        scoreLabel: null,
      },
    ] as AwardNominee[];
    const input = slideToCardInput(slide("nominees", { awardId: 11 }), {
      ...ctx,
      nomineesByAward: new Map([[11, nominees]]),
    });
    expect(input).toMatchObject({ design: "award-nominees", headline: "Club Champion" });
    expect(input.names).toEqual(["Second", "Third"]);
  });

  it("uses the slide's own words for title and text slides", () => {
    expect(
      slideToCardInput(slide("title", { heading: "Awards Night" }), {
        ...ctx,
        titleSubline: "Clubrooms",
      }),
    ).toMatchObject({
      design: "award-title",
      headline: "Awards Night",
      eyebrow: "2026/27",
      subline: "Clubrooms",
    });
    expect(
      slideToCardInput(slide("thanks", { heading: "Thank you", body: "See you" }), ctx),
    ).toMatchObject({
      design: "award-text",
      headline: "Thank you",
      body: "See you",
    });
  });

  it("asks for an award when a slide has none", () => {
    expect(slideToCardInput(slide("reveal"), ctx).headline).toBe("Pick an award for this slide");
  });

  it("uses the full-width winner layout when there is no photo", () => {
    const noPhoto = {
      ...award,
      winners: [{ ...award.winners[0], photoUrl: null }],
    } as unknown as Award;
    expect(
      slideToCardInput(slide("reveal", { awardId: 11 }), { awards: [noPhoto], season: 2026 }),
    ).toMatchObject({ design: "award-winner", headline: "Sam Star", photoUrl: null });
  });

  it("leads co-winners in the club's order, with the first one's photo", () => {
    const shared = {
      ...award,
      winners: [
        { ...award.winners[0], id: 5, name: "Second Listed", displayOrder: 1, photoUrl: "/b.jpg" },
        { ...award.winners[0], id: 6, name: "First Listed", displayOrder: 0, photoUrl: "/a.jpg" },
      ],
    } as unknown as Award;
    expect(
      slideToCardInput(slide("reveal", { awardId: 11 }), { awards: [shared], season: 2026 }),
    ).toMatchObject({ headline: "First Listed & Second Listed", photoUrl: "/a.jpg" });
  });

  it("shows up to eight sponsor logos on the sponsors slide", () => {
    const logos = Array.from({ length: 10 }, (_, i) => `/logo-${i}.png`);
    const input = slideToCardInput(slide("sponsors", { heading: "Thank you" }), {
      ...ctx,
      sponsorLogos: logos,
    });
    expect(input).toMatchObject({ design: "award-sponsors", headline: "Thank you" });
    expect(input.logos).toEqual(logos.slice(0, 8));
  });

  it("never says 'No winner recorded yet' to the room", () => {
    const none = { ...award, winners: [] } as unknown as Award;
    const ctxNone = { awards: [none], season: 2026 };
    expect(slideToCardInput(slide("reveal", { awardId: 11 }), ctxNone, false)).toMatchObject({
      subline: "No winner recorded yet",
    });
    const room = { ...ctxNone, forAudience: true };
    expect(slideToCardInput(slide("reveal", { awardId: 11 }), room, false)).toMatchObject({
      subline: "And the winner is…",
    });
    expect(slideToCardInput(slide("reveal", { awardId: 11 }), room, true)).toMatchObject({
      design: "award-section",
      subline: "",
    });
  });
});
