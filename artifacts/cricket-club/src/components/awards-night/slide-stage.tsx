import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ENTRANCE_MS, type StageEntrance } from "./slide-transitions";

/**
 * The big screen's stage: when the step changes, the new slide plays its
 * entrance over the old one, which stays underneath until the entrance ends.
 * Only the current and the outgoing slide are ever in the page, so a coming
 * winner is still nowhere on screen before its click.
 *
 * People who ask their device for less motion get a straight cut (the CSS in
 * index.css switches the animations off; the outgoing slide is dropped at once).
 */
export function SlideStage({
  stepKey,
  entrance,
  width,
  height,
  children,
}: {
  /** Changes whenever what is on screen changes. */
  stepKey: string;
  entrance: StageEntrance;
  width: number;
  height: number;
  children: ReactNode;
}) {
  // The slide as last put on screen. Read during render, written after each
  // commit, so a repeated render (React's development mode) sees the same value.
  const shown = useRef<{ key: string; node: ReactNode } | null>(null);
  const [leaving, setLeaving] = useState<{ key: string; node: ReactNode } | null>(null);
  const [playing, setPlaying] = useState<{ key: string; entrance: StageEntrance } | null>(null);
  const previous = shown.current;

  // Before paint, so the new slide never flashes on screen at full strength.
  useLayoutEffect(() => {
    if (!previous || previous.key === stepKey) return;
    const ms = reducedMotion() ? 0 : ENTRANCE_MS[entrance];
    if (ms === 0) {
      setLeaving(null);
      setPlaying(null);
      return;
    }
    setLeaving(previous);
    setPlaying({ key: stepKey, entrance });
    const t = window.setTimeout(() => {
      setLeaving(null);
      setPlaying(null);
    }, ms + 50);
    return () => window.clearTimeout(t);
    // Runs once per step change; `previous` and `entrance` belong to that change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey]);
  useEffect(() => {
    shown.current = { key: stepKey, node: children };
  });

  const anim = playing?.key === stepKey ? playing.entrance : null;
  return (
    <div
      className="relative overflow-hidden"
      style={{ width, height }}
      data-testid="slide-stage"
      data-entrance={anim ?? "none"}
    >
      {leaving && leaving.key !== stepKey && (
        <div className="absolute inset-0" aria-hidden data-testid="slide-leaving">
          {leaving.node}
        </div>
      )}
      <div
        key={stepKey}
        className={`absolute inset-0 ${anim ? `an-enter an-enter-${anim}` : ""}`}
        style={anim ? { animationDuration: `${ENTRANCE_MS[anim]}ms` } : undefined}
      >
        {children}
      </div>
    </div>
  );
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
