import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SlideStage } from "./slide-stage";
import type { StageEntrance } from "./slide-transitions";

function stage(key: string, entrance: StageEntrance, text: string) {
  return (
    <SlideStage stepKey={key} entrance={entrance} width={160} height={90}>
      <p>{text}</p>
    </SlideStage>
  );
}

describe("SlideStage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows the first slide with no entrance", () => {
    render(stage("a:1", "zoom", "First"));
    expect(screen.getByTestId("slide-stage").dataset.entrance).toBe("none");
    expect(screen.queryByTestId("slide-leaving")).toBeNull();
  });

  it("plays the entrance over the outgoing slide, then drops it", () => {
    const { rerender } = render(stage("a:1", "fade", "First"));
    rerender(stage("b:1", "zoom", "Second"));
    expect(screen.getByTestId("slide-stage").dataset.entrance).toBe("zoom");
    expect(screen.getByTestId("slide-leaving").textContent).toBe("First");
    expect(screen.getByText("Second")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByTestId("slide-leaving")).toBeNull();
    expect(screen.getByTestId("slide-stage").dataset.entrance).toBe("none");
  });

  it("cuts straight over for a slide set to none", () => {
    const { rerender } = render(stage("a:1", "fade", "First"));
    rerender(stage("b:1", "none", "Second"));
    expect(screen.queryByTestId("slide-leaving")).toBeNull();
    expect(screen.queryByText("First")).toBeNull();
  });

  it("cuts straight over when the device asks for less motion", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { rerender } = render(stage("a:1", "fade", "First"));
    rerender(stage("b:1", "reveal", "Second"));
    expect(screen.queryByTestId("slide-leaving")).toBeNull();
  });
});
