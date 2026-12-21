import { describe, it, expect } from "vitest";
import { matchLabel } from "@/lib/utils";

describe("matchLabel", () => {
  it("prefers the finals stage, then the round number", () => {
    expect(matchLabel(null, "Grand Final", "Finals Round 2")).toBe("Grand Final");
    expect(matchLabel(11, null, "Round 11")).toBe("Round 11");
  });

  it("falls back to PlayHQ's own round name when there's no round or stage", () => {
    // The Colts' first finals match: a finals round with a generic name, so no stage.
    expect(matchLabel(null, null, "Finals Round 1")).toBe("Finals Round 1");
  });

  it("is null when there's nothing to show", () => {
    expect(matchLabel(null, null)).toBeNull();
    expect(matchLabel(null, null, "  ")).toBeNull();
    expect(matchLabel(undefined, undefined, null)).toBeNull();
  });
});
