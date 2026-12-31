import { describe, expect, it } from "vitest";
import { entranceFor, transitionOf } from "./slide-transitions";

const slides = [
  { transition: null },
  { transition: "zoom" as const },
  { transition: "none" as const },
  {},
];
const at = (slide: number, revealed = true) => ({ slide, revealed });

describe("awards night slide transitions", () => {
  it("fades when a slide has no choice of its own", () => {
    expect(transitionOf({})).toBe("fade");
    expect(transitionOf({ transition: null })).toBe("fade");
    expect(transitionOf({ transition: "rise" })).toBe("rise");
  });

  it("plays the arriving slide's own transition going forwards", () => {
    expect(entranceFor(slides, at(0), at(1), 0, 1)).toBe("zoom");
    expect(entranceFor(slides, at(2), at(3), 2, 3)).toBe("fade");
  });

  it("cuts straight to a slide set to none, even for a reveal", () => {
    expect(entranceFor(slides, at(1), at(2), 1, 2)).toBe("none");
    expect(entranceFor(slides, at(2, false), at(2, true), 2, 3)).toBe("none");
  });

  it("gives the winner its own reveal on the second click", () => {
    expect(entranceFor(slides, at(1, false), at(1, true), 1, 2)).toBe("reveal");
  });

  it("fades quietly going backwards and on a fresh start", () => {
    expect(entranceFor(slides, at(3), at(1), 3, 1)).toBe("fade");
    expect(entranceFor(slides, at(1, true), at(1, false), 2, 1)).toBe("fade");
    expect(entranceFor(slides, undefined, at(1), 0, 1)).toBe("fade");
  });
});
