import type { AwardsNightSlide } from "@workspace/api-client-react";

/**
 * The awards night show as a list of steps (plan 2026-12-23-001, Phase 4).
 * A winner reveal is two clicks: the build-up ("And the winner is…"), then the
 * winner. A vote round is two as well: the votes, then the ladder moves. Every
 * other slide is one.
 */
export interface ShowStep {
  /** Index into the show's slides. */
  slide: number;
  /** For a reveal: false is the build-up, true shows the winner. */
  revealed: boolean;
}

export function showSteps(slides: readonly AwardsNightSlide[]): ShowStep[] {
  return slides.flatMap((s, i) =>
    s.type === "reveal" || s.type === "voteRound"
      ? [
          { slide: i, revealed: false },
          { slide: i, revealed: true },
        ]
      : [{ slide: i, revealed: true }],
  );
}

/**
 * What identifies the thing on screen. A vote round keeps one key across its
 * two steps: the slide stays mounted, so its ladder glides to the new order.
 */
export function stageKey(slide: Pick<AwardsNightSlide, "id" | "type">, step: ShowStep): string {
  return slide.type === "voteRound" ? slide.id : `${slide.id}:${step.revealed ? 1 : 0}`;
}

/** Keep a step number inside the show. */
export function clampStep(step: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(0, Math.trunc(step)), count - 1);
}

/** The first step of the slide after (or before) the current one. */
export function slideStep(steps: readonly ShowStep[], from: number, dir: 1 | -1): number {
  const here = steps[from]?.slide ?? 0;
  if (dir === 1) {
    const next = steps.findIndex((s) => s.slide > here);
    return next === -1 ? from : next;
  }
  for (let i = from - 1; i >= 0; i--) {
    if (steps[i].slide < here) {
      // The first step of that earlier slide.
      const target = steps[i].slide;
      return steps.findIndex((s) => s.slide === target);
    }
  }
  return 0;
}

export type ShowAction = "next" | "prev" | "first" | "last" | "blank" | "fullscreen";

/**
 * What a key does. Presentation clickers send Page Down / Page Up (some the
 * arrows), "b" or "." to blank the screen and F5 to start the show.
 */
export function keyAction(key: string): ShowAction | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
    case " ":
    case "Enter":
    case "n":
    case "N":
      return "next";
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
    case "Backspace":
    case "p":
    case "P":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "b":
    case "B":
    case ".":
      return "blank";
    case "f":
    case "F":
    case "F5":
      return "fullscreen";
    default:
      return null;
  }
}

/** "4:07" or "1:02:09": elapsed time for the presenter's clock. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** The biggest 16:9 box that fits the screen. */
export function fitWidescreen(width: number, height: number): { width: number; height: number } {
  const w = Math.max(0, Math.min(width, (height * 16) / 9));
  return { width: Math.floor(w), height: Math.floor((w * 9) / 16) };
}
