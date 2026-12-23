import { describe, expect, it } from "vitest";
import {
  awardsNightWarnings,
  buildAwardsNightSlides,
  duplicateSlide,
  type AwardsNightAwardState,
} from "./awards-night";

const award = (id: number, displayOrder: number, category: string | null, hasNominees = false) => ({
  id,
  title: `Award ${id}`,
  category,
  displayOrder,
  hasNominees,
});

const opts = { clubName: "Seaview CC", seasonLabel: "2026/27", hasSponsors: true };
const shape = (slides: ReturnType<typeof buildAwardsNightSlides>) =>
  slides.map((s) =>
    s.awardId ? `${s.type}:${s.awardId}` : s.heading ? `${s.type}:${s.heading}` : s.type,
  );

describe("buildAwardsNightSlides", () => {
  it("builds the default running order, grouped by category in display order", () => {
    const slides = buildAwardsNightSlides(
      [
        award(3, 30, "Club awards", true),
        award(1, 10, "Grade awards", true),
        award(2, 20, "Grade awards"),
        award(4, 5, null),
      ],
      opts,
    );
    expect(shape(slides)).toEqual([
      "title:Seaview CC 2026/27 Awards Night",
      "welcome:Welcome",
      "section:Awards",
      "reveal:4",
      "section:Grade awards",
      "nominees:1",
      "reveal:1",
      "reveal:2",
      "section:Club awards",
      "nominees:3",
      "reveal:3",
      "seasonInNumbers:2026/27 in numbers",
      "sponsors:Thank you to our sponsors",
      "thanks:Thank you",
    ]);
    expect(new Set(slides.map((s) => s.id)).size).toBe(slides.length);
    expect(slides.every((s) => s.notes === "" && s.skip === false)).toBe(true);
  });

  it("reveals the club's last-listed award last, whatever category it is in", () => {
    const slides = buildAwardsNightSlides(
      [
        award(1, 1, "Club awards"), // Fielding award, early in the list
        award(2, 5, "Grade awards"),
        award(3, 16, "club Awards "), // the club champion: same category, other spelling
      ],
      opts,
    );
    const reveals = slides.filter((s) => s.type === "reveal").map((s) => s.awardId);
    expect(reveals.at(-1)).toBe(3);
    // One section per category, case and spacing ignored, first spelling kept.
    expect(slides.filter((s) => s.type === "section").map((s) => s.heading)).toEqual([
      "Grade awards",
      "Club awards",
    ]);
  });

  it("leaves out the sponsors slide when the club has none", () => {
    const slides = buildAwardsNightSlides([award(1, 1, null)], { ...opts, hasSponsors: false });
    expect(slides.some((s) => s.type === "sponsors")).toBe(false);
  });

  it("duplicates a slide with a new id", () => {
    const slides = buildAwardsNightSlides([award(1, 1, null)], opts);
    const copy = duplicateSlide(slides[3], slides);
    expect(copy).toMatchObject({ type: slides[3].type, awardId: slides[3].awardId });
    expect(slides.map((s) => s.id)).not.toContain(copy.id);
  });
});

const state = (over: Partial<AwardsNightAwardState> = {}): AwardsNightAwardState => ({
  id: 1,
  title: "Club Champion",
  awardPublished: true,
  winners: [
    { name: "Sam", published: false, citation: "", photoUrl: "/p.jpg", hasDefaultPhoto: true },
  ],
  ...over,
});
const reveal = (awardId: number | null, skip = false) => ({
  id: `r${awardId}`,
  type: "reveal" as const,
  awardId,
  heading: null,
  body: null,
  notes: "",
  skip,
});

describe("awardsNightWarnings", () => {
  it("is quiet when everything is ready", () => {
    expect(awardsNightWarnings([reveal(1)], [state()], "draft")).toEqual([]);
  });

  it("flags a missing winner, photo, long citation and a spoiler", () => {
    expect(
      awardsNightWarnings([reveal(1)], [state({ winners: [] })], "draft").map((w) => w.kind),
    ).toEqual(["noWinner"]);
    const w = awardsNightWarnings(
      [reveal(1)],
      [
        state({
          winners: [
            {
              name: "Sam",
              published: true,
              citation: "x".repeat(251),
              photoUrl: null,
              hasDefaultPhoto: false,
            },
          ],
        }),
      ],
      "ready",
    );
    expect(w.map((x) => x.kind)).toEqual(["noPhoto", "longCitation", "publicWinner"]);
  });

  it("doesn't call a published winner a spoiler once the night has been presented", () => {
    const winners = [
      { name: "Sam", published: true, citation: "", photoUrl: "/p.jpg", hasDefaultPhoto: true },
    ];
    expect(awardsNightWarnings([reveal(1)], [state({ winners })], "presented")).toEqual([]);
  });

  it("flags a slide whose award was deleted, and ignores skipped slides", () => {
    expect(awardsNightWarnings([reveal(99)], [state()], "draft").map((w) => w.kind)).toEqual([
      "missingAward",
    ]);
    expect(awardsNightWarnings([reveal(99, true)], [state({ winners: [] })], "draft")).toEqual([]);
  });
});
