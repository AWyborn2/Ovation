import { describe, expect, it } from "vitest";
import { stillFrame } from "./still-frame";
import { packNativeSize } from "./tokens";

describe("stillFrame", () => {
  it("draws the awards night 1920×1080 frame from the landscape layout", () => {
    expect(stillFrame({ size: "landscape", frame: { w: 1920, h: 1080 } })).toEqual({
      w: 1920,
      h: 1080,
    });
  });

  it("falls back to the size's own frame when none or a silly one is given", () => {
    const own = packNativeSize("square");
    expect(stillFrame({ size: "square" })).toEqual(own);
    expect(stillFrame({ size: "square", frame: { w: 99999, h: 1080 } })).toEqual(own);
    expect(stillFrame({ size: "square", frame: { w: 1920.5, h: 1080 } })).toEqual(own);
    expect(
      stillFrame({
        size: "square",
        frame: { w: "1920", h: 1080 } as unknown as { w: number; h: number },
      }),
    ).toEqual(own);
  });
});
