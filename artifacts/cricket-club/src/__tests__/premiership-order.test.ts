import { describe, it, expect } from "vitest";
import {
  newestPremiershipsFirst,
  premiershipDateKey,
} from "@/components/premierships/premiership-cards";

const prem = (grade: string, year: number, matchDate: string | null) => ({
  grade,
  year,
  matchDate,
});

describe("premiershipDateKey", () => {
  it("reads the date formats premierships are stored in", () => {
    expect(premiershipDateKey(prem("A", 2026, "2026-03-21"))).toBe(20260321);
    expect(premiershipDateKey(prem("A", 2026, "12:00 PM, Saturday, 21 Mar 2026"))).toBe(20260321);
    expect(premiershipDateKey(prem("A", 2026, "20 December 2026"))).toBe(20261220);
    expect(premiershipDateKey(prem("A", 2026, "21/03/2026"))).toBe(20260321);
  });

  it("falls back to the year when there's no readable date", () => {
    expect(premiershipDateKey(prem("A", 2026, null))).toBe(20260000);
    expect(premiershipDateKey(prem("A", 2026, "TBC"))).toBe(20260000);
  });
});

describe("newestPremiershipsFirst", () => {
  it("puts a December T20 final ahead of the same year's March grand finals", () => {
    // The order the API sends: year, then grade A–Z.
    const fromApi = [
      prem("B Grade", 2026, "2026-03-21"),
      prem("Colts", 2026, "2026-12-20"),
      prem("D Grade", 2026, "12:00 PM, Saturday, 21 Mar 2026"),
      prem("E Grade", 2026, "2026-03-21"),
      prem("PPL", 2025, "2025-03-15"),
    ];
    expect(newestPremiershipsFirst(fromApi).map((p) => p.grade)).toEqual([
      "Colts",
      "B Grade",
      "D Grade",
      "E Grade",
      "PPL",
    ]);
  });

  it("keeps a win with no date at the end of its year", () => {
    const list = [prem("A Grade", 2026, null), prem("B Grade", 2026, "2026-03-21")];
    expect(newestPremiershipsFirst(list).map((p) => p.grade)).toEqual(["B Grade", "A Grade"]);
  });
});
