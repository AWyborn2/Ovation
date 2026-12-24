import { describe, expect, it } from "vitest";
import type { AwardsNightSlide } from "@workspace/api-client-react";
import {
  clampStep,
  fitWidescreen,
  formatElapsed,
  keyAction,
  showSteps,
  slideStep,
} from "./show-steps";

const slide = (type: AwardsNightSlide["type"], id = type): AwardsNightSlide =>
  ({ id, type, notes: "", skip: false }) as AwardsNightSlide;

describe("awards night show steps", () => {
  const slides = [slide("title"), slide("nominees"), slide("reveal"), slide("thanks")];
  const steps = showSteps(slides);

  it("gives a reveal two steps: the build-up, then the winner", () => {
    expect(steps).toEqual([
      { slide: 0, revealed: true },
      { slide: 1, revealed: true },
      { slide: 2, revealed: false },
      { slide: 2, revealed: true },
      { slide: 3, revealed: true },
    ]);
  });

  it("keeps a step inside the show", () => {
    expect(clampStep(-3, 5)).toBe(0);
    expect(clampStep(9, 5)).toBe(4);
    expect(clampStep(2.7, 5)).toBe(2);
    expect(clampStep(4, 0)).toBe(0);
  });

  it("jumps a whole slide, landing on a reveal's build-up", () => {
    expect(slideStep(steps, 1, 1)).toBe(2);
    expect(slideStep(steps, 3, -1)).toBe(1);
    expect(slideStep(steps, 4, -1)).toBe(2);
    expect(slideStep(steps, 4, 1)).toBe(4);
    expect(slideStep(steps, 0, -1)).toBe(0);
  });

  it("maps clicker and keyboard keys", () => {
    expect(keyAction("PageDown")).toBe("next");
    expect(keyAction("ArrowRight")).toBe("next");
    expect(keyAction(" ")).toBe("next");
    expect(keyAction("PageUp")).toBe("prev");
    expect(keyAction("ArrowLeft")).toBe("prev");
    expect(keyAction("b")).toBe("blank");
    expect(keyAction(".")).toBe("blank");
    expect(keyAction("F5")).toBe("fullscreen");
    expect(keyAction("Home")).toBe("first");
    expect(keyAction("End")).toBe("last");
    expect(keyAction("x")).toBeNull();
  });

  it("formats the presenter's clock", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(247_000)).toBe("4:07");
    expect(formatElapsed(3_729_000)).toBe("1:02:09");
  });

  it("fits a 16:9 box to any screen", () => {
    expect(fitWidescreen(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fitWidescreen(1920, 1200)).toEqual({ width: 1920, height: 1080 });
    expect(fitWidescreen(1600, 600)).toEqual({ width: 1066, height: 600 });
  });
});
