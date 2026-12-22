/**
 * Photo position (New Studio): move a photo inside its frame on one card, as
 * the old card editor's photo sliders did. Left–right and Up–down set the
 * focal point (0–1) and Zoom the scale (0.5–3), the photo placement sliders'
 * ranges. A size is positioned on its own (Portrait and Story separately),
 * and Reset puts that size back to how the card draws it without one (the
 * photo's focus box, then its tag box).
 *
 * "Fit whole photo / Fill band" picks how the photo fills its frame at this
 * size (the position's `fit`, over the layer's own `photoFit`): fitted, the
 * whole photo shows over a blurred copy of itself and Zoom 1 is the whole
 * photo; filled, it crops to fill the frame as every photo did before.
 *
 * Fade (None / Soft / Strong, a side at a time, and a strength) fades the
 * photo's edges into whatever is behind it (the position's `fade`, over the
 * layer's own `photoFade`).
 *
 * The controls come as two sections, Photo (fit, Zoom, Left–right, Up–down,
 * Reset) and Fade edges, the same wherever a photo is adjusted: first in a
 * photo layer's Edit, in its Replace, and in a slide's Change photo.
 *
 * The renderer reads it as a photo layer's `photoPosition`
 * (`lib/pack-render/adjustments.ts`, `positionPhoto`); a set slide's own is
 * kept in the set's `arrangement.photoFor` and written onto its page's layers
 * wherever the slide is drawn (`slidePhotoPage`).
 */
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { RotateCcw } from "lucide-react";
import {
  PHOTO_FADE_MAX,
  PHOTO_FADE_PRESETS,
  PHOTO_FADE_SIDES,
  PHOTO_POSITION_ZOOM,
} from "@workspace/scorecard/kind-templates";
import type { FreeLayer, PhotoFade, PhotoFit, PhotoPosition } from "@/lib/pack-render";
import { DEFAULT_PHOTO_TRANSFORM, type CardSize } from "@/lib/share-card";
import { cn } from "@/lib/utils";
import { btn, optionBtn, Section } from "./design-controls";
import { SIZE_LABEL } from "./template-ops";

/** What the Photo position section edits: one photo layer's position at one size. */
export type PhotoPositionControl = {
  size: CardSize;
  /** The position at this size; null when none is set (the card's own crop). */
  value: PhotoPosition | null;
  /**
   * A new position (`null`: Reset). `done: false` is part of a slider drag:
   * the editor shows it and records the drag as one change when it ends.
   */
  onChange: (next: PhotoPosition | null, done?: boolean) => void;
  /** Whose photo moves: this slide alone (a set), or the card. */
  scope: "slide" | "card";
  /**
   * How the design draws this photo without a toggle (the layer's
   * `photoFit`): a design that fits the whole photo (the premiership team
   * photo band) names its frame a band.
   */
  defaultFit?: PhotoFit;
  /**
   * The design names this photo's frame a band (it sets the photo's fit
   * itself, as the premiership team photo band does): "Fill band" rather
   * than "Fill frame". Absent → a band only when the design fits the photo whole.
   */
  band?: boolean;
  /**
   * Where the photo sits when nobody moved it (the layer's `photoAnchor`, as
   * focal points 0–1), so the sliders start from what the card shows.
   */
  defaultPosition?: { focalX: number; focalY: number };
  /** The design's own edge fade (the layer's `photoFade`); absent → hard edges. */
  defaultFade?: PhotoFade;
};

const SLIDERS = [
  ["zoom", "Zoom", PHOTO_POSITION_ZOOM[0], PHOTO_POSITION_ZOOM[1], 0.01],
  ["focalX", "Left–right", 0, 1, 0.01],
  ["focalY", "Up–down", 0, 1, 0.01],
] as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A position kept in range, rounded so a saved design stays small. */
export function cleanPosition(p: PhotoPosition): PhotoPosition {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    focalX: r(clamp(Number.isFinite(p.focalX) ? p.focalX : 0.5, 0, 1)),
    focalY: r(clamp(Number.isFinite(p.focalY) ? p.focalY : 0.5, 0, 1)),
    zoom: r(clamp(Number.isFinite(p.zoom) ? p.zoom : 1, ...PHOTO_POSITION_ZOOM)),
    ...(p.fit === "contain" || p.fit === "cover" ? { fit: p.fit } : {}),
    ...(p.fade && typeof p.fade === "object" ? { fade: cleanFade(p.fade) } : {}),
  };
}

/** An edge fade with only the sides that fade, each 0–`PHOTO_FADE_MAX`, rounded. */
export function cleanFade(f: PhotoFade): PhotoFade {
  const out: PhotoFade = {};
  for (const side of PHOTO_FADE_SIDES) {
    const v = Number(f[side]);
    if (Number.isFinite(v) && v > 0) out[side] = Math.round(clamp(v, 0, PHOTO_FADE_MAX) * 10) / 10;
  }
  return out;
}

const SIDE_LABEL: Record<(typeof PHOTO_FADE_SIDES)[number], string> = {
  top: "Top",
  bottom: "Bottom",
  left: "Left",
  right: "Right",
};

/** Which Fade preset an edge fade is: none, soft, strong, or a custom strength. */
export function fadePreset(f: PhotoFade): "none" | "soft" | "strong" | "custom" {
  const on = PHOTO_FADE_SIDES.map((s) => f[s] ?? 0).filter((v) => v > 0);
  if (on.length === 0) return "none";
  if (on.every((v) => v === PHOTO_FADE_PRESETS.soft)) return "soft";
  if (on.every((v) => v === PHOTO_FADE_PRESETS.strong)) return "strong";
  return "custom";
}

/** A photo layer's `photoPosition` with one size's set or cleared. */
export function withLayerPhotoPosition(
  layer: Pick<FreeLayer, "photoPosition">,
  size: CardSize,
  next: PhotoPosition | null,
): FreeLayer["photoPosition"] {
  const all = { ...(layer.photoPosition ?? {}) };
  if (next) all[size] = cleanPosition(next);
  else delete all[size];
  return Object.keys(all).length ? all : undefined;
}

/** Which section of a photo's Edit to move to as it opens. */
export type PhotoEditFocus = "replace" | "photo";

/**
 * Everything that adjusts one photo, in one place and one order: Replace
 * photo (the host's Change photo: library, Random, Focused only, back to
 * automatic, under the same junior rules), then Photo and Fade edges. A photo
 * layer's Edit shows it first; a slide's Change photo shows it alone.
 */
export function PhotoEditSections({
  replace,
  control,
  focus,
  onFocused,
}: {
  /** The Replace photo controls (the host's Change photo); absent → none offered. */
  replace?: ReactNode;
  /** The Photo and Fade edges controls; absent (a template) → none. */
  control?: PhotoPositionControl;
  /** Move to this section (scroll it into view and focus it); `onFocused` clears the request. */
  focus?: PhotoEditFocus | null;
  onFocused?: () => void;
}) {
  const replaceRef = useRef<HTMLElement>(null);
  const photoRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focus) return;
    const el = (focus === "replace" ? replaceRef : photoRef).current ?? replaceRef.current;
    if (el) {
      el.scrollIntoView?.({ block: "start", behavior: "smooth" });
      el.focus({ preventScroll: true });
    }
    onFocused?.();
  }, [focus, onFocused]);
  return (
    <>
      {replace && (
        <Section title="Replace photo" sectionRef={replaceRef}>
          {replace}
        </Section>
      )}
      {control && <PhotoPositionSection control={control} photoRef={photoRef} />}
    </>
  );
}

export function PhotoPositionSection({
  control,
  photoRef,
}: {
  control: PhotoPositionControl;
  /** The Photo section, for a panel that moves to it. */
  photoRef?: RefObject<HTMLElement | null>;
}) {
  const { size, value, onChange, scope } = control;
  const sizeName = SIZE_LABEL[size];
  // The fit the card draws now: this size's own toggle, else the design's.
  // Both buttons read it, so the design's default shows picked before any
  // choice is saved.
  const defaultFit = control.defaultFit ?? "cover";
  const fit: PhotoFit = value?.fit ?? defaultFit;
  // A filling photo nobody moved sits where the design puts it.
  const shown: PhotoPosition =
    value ??
    (fit === "cover" && control.defaultPosition
      ? { ...DEFAULT_PHOTO_TRANSFORM, ...control.defaultPosition }
      : DEFAULT_PHOTO_TRANSFORM);
  const frameName = (control.band ?? defaultFit === "contain") ? "band" : "frame";
  const change = (key: "focalX" | "focalY" | "zoom", raw: string, done: boolean) =>
    onChange(cleanPosition({ ...shown, [key]: Number(raw) }), done);
  const setFit = (next: PhotoFit) => {
    if (next === fit) return;
    // Back to the design's own way with nothing else moved: no position at all.
    // A photo nobody moved switches from the middle (a fitted photo has no anchor).
    const base: PhotoPosition = { ...(value ?? DEFAULT_PHOTO_TRANSFORM) };
    delete base.fit;
    const moved = value !== null;
    if (next === defaultFit && !moved) return onChange(null, true);
    onChange(cleanPosition(next === defaultFit ? base : { ...base, fit: next }), true);
  };
  const fade: PhotoFade = value?.fade ?? control.defaultFade ?? {};
  const preset = fadePreset(fade);
  const onSides = PHOTO_FADE_SIDES.filter((side) => (fade[side] ?? 0) > 0);
  const strength = onSides.length ? Math.max(...onSides.map((side) => fade[side] ?? 0)) : 0;
  const setFade = (next: PhotoFade, done = true) =>
    onChange(cleanPosition({ ...shown, fade: cleanFade(next) }), done);
  const pickPreset = (p: "none" | "soft" | "strong") => {
    if (p === "none") return setFade({});
    const sides = onSides.length ? onSides : PHOTO_FADE_SIDES;
    setFade(Object.fromEntries(sides.map((side) => [side, PHOTO_FADE_PRESETS[p]])));
  };
  const toggleSide = (side: (typeof PHOTO_FADE_SIDES)[number]) =>
    setFade({ ...fade, [side]: (fade[side] ?? 0) > 0 ? 0 : strength || PHOTO_FADE_PRESETS.soft });
  const setStrength = (raw: string, done: boolean) => {
    const v = Number(raw);
    const sides = onSides.length ? onSides : PHOTO_FADE_SIDES;
    setFade(Object.fromEntries(sides.map((side) => [side, v])), done);
  };
  return (
    <>
      <Section title="Photo" sectionRef={photoRef}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-[var(--ed-ink2)]">
            {scope === "slide" ? `This slide only, at ${sizeName}.` : `This card, at ${sizeName}.`}{" "}
            {value ? "" : "Not moved yet."}
          </p>
          <button
            type="button"
            className={btn}
            disabled={!value}
            onClick={() => onChange(null, true)}
            aria-label="Reset photo position"
          >
            <RotateCcw className="mr-1 inline h-3 w-3" aria-hidden /> Reset
          </button>
        </div>
        <div
          role="radiogroup"
          aria-label="How the photo fills its frame"
          className="flex gap-1 rounded-md bg-[var(--ed-bg2,transparent)]"
        >
          {(
            [
              ["contain", "Fit whole photo"],
              ["cover", `Fill ${frameName}`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={fit === key}
              className={cn(optionBtn(fit === key), "flex-1")}
              onClick={() => setFit(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {SLIDERS.map(([key, title, min, max, step]) => (
          <label
            key={key}
            className="block space-y-1 text-[11px] font-semibold text-[var(--ed-ink2)]"
          >
            <span className="flex justify-between">
              <span>{title}</span>
              <span className="font-mono">
                {key === "zoom" ? `${shown.zoom.toFixed(2)}×` : `${Math.round(shown[key] * 100)}%`}
              </span>
            </span>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={shown[key]}
              aria-label={`Photo ${title.toLowerCase()}`}
              onChange={(e) => change(key, e.target.value, false)}
              onPointerUp={(e) => change(key, e.currentTarget.value, true)}
              onKeyUp={(e) => change(key, e.currentTarget.value, true)}
              onBlur={(e) => value && change(key, e.currentTarget.value, true)}
              className="h-6 w-full cursor-pointer accent-[var(--ed-accent)]"
            />
          </label>
        ))}
        <p className="text-[11px] text-[var(--ed-ink2)]">
          {fit === "contain"
            ? `Set separately for each size. Zoom 1× shows the whole photo in the ${frameName}, with a blurred copy of it behind any spare space; zoom in to crop closer, then move the photo left-right or up-down.`
            : "Set separately for each size. A photo that already fills its box top to bottom (or side to side) has no room to move that way: zoom in for more photo to move through, or zoom out below 1× to move a smaller photo around its box."}
        </p>
      </Section>
      <Section title="Fade edges">
        <div className="space-y-1 text-[11px] font-semibold text-[var(--ed-ink2)]">
          <div role="radiogroup" aria-label="Photo edge fade" className="flex gap-1">
            {(
              [
                ["none", "None"],
                ["soft", "Soft"],
                ["strong", "Strong"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={preset === key}
                className={cn(optionBtn(preset === key), "flex-1")}
                onClick={() => pickPreset(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-1" aria-label="Sides that fade">
            {PHOTO_FADE_SIDES.map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={(fade[side] ?? 0) > 0}
                aria-label={`Fade ${SIDE_LABEL[side].toLowerCase()} edge`}
                className={cn(optionBtn((fade[side] ?? 0) > 0), "flex-1")}
                onClick={() => toggleSide(side)}
              >
                {SIDE_LABEL[side]}
              </button>
            ))}
          </div>
          <label className="block space-y-1">
            <span className="flex justify-between">
              <span>Fade strength</span>
              <span className="font-mono">{Math.round(strength)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={PHOTO_FADE_MAX}
              step={1}
              value={strength}
              aria-label="Photo fade strength"
              onChange={(e) => setStrength(e.target.value, false)}
              onPointerUp={(e) => setStrength(e.currentTarget.value, true)}
              onKeyUp={(e) => setStrength(e.currentTarget.value, true)}
              className="h-6 w-full cursor-pointer accent-[var(--ed-accent)]"
            />
          </label>
        </div>
      </Section>
    </>
  );
}
