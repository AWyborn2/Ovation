import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { CardTheme as ApiCardTheme } from "@workspace/api-client-react";
import type { PageKey } from "@workspace/scorecard/kind-templates";
import type { ShareCardInput, CardSize } from "@/lib/share-card";
import { ensureCardFontsLoaded } from "@/lib/card-fonts";
import { prepareTeamNames } from "@/lib/pack-render/team-name-fit";
import { watchLogoPlates } from "@/lib/pack-render/logo-plate-fit";
import {
  renderPackCard,
  packNativeSize,
  resolveCardTokens,
  type CardAdjustments,
  type PackCardData,
} from "@/lib/pack-render";
import { renderablePackId } from "@/lib/pack-templates/registry";

/**
 * Live DOM preview of a Pack A card. Renders the bound template HTML at native
 * 1080-wide size and scales it to the display width via `transform: scale()`
 * (the bundle's own preview technique), so the size toggle switches format
 * natively with no cropping.
 */

export interface PackCardProps {
  input: ShareCardInput;
  size: CardSize;
  sponsorsOn: boolean;
  /**
   * The selected card theme. Per-card style-panel overrides (accent / panel /
   * display font) are folded onto this object by the caller before it reaches
   * here, so the same object drives both the live preview and the server still
   * render (KTD6 token resolution: junior > override > theme > brand).
   */
  theme?: ApiCardTheme | null;
  junior: boolean;
  /**
   * Per-render tenant data (logo, club name, hashtags, sponsors, uploaded
   * photo). Threaded verbatim into `renderPackCard` so the pack path carries the
   * same tenant branding the canvas path already gets. Omitted → sample defaults.
   */
  data?: PackCardData | null;
  /**
   * Which registered design pack supplies the layout. Omitted resolves to the
   * default pack, so existing callers are unchanged; a hidden legacy pack or an
   * unknown id renders as Club Kit (P9).
   */
  packId?: string | null;
  /** Editor overlay (U15). Omitted renders the pack as designed. */
  adjustments?: CardAdjustments | null;
  /** Play free-layer entrance animations (editor preview, video export). */
  animate?: boolean;
  /**
   * The template page to draw (format v2). Omitted: the page the input is (a
   * carousel title, sponsors or day slide, else the kind's own card); a v1
   * document always draws its one page.
   */
  page?: PageKey;
  /** Explicit display width (px). When omitted the card fills its parent. */
  width?: number;
  /**
   * Draw the size's layout in this pixel frame instead of the size's own
   * (awards night: `WIDESCREEN_FRAME` on the landscape layout).
   */
  frame?: { w: number; h: number };
  className?: string;
}

// React must not rewrite fitted DOM when only the outer preview scale changes.
// Keep the HTML prop boundary stable; fitting is reapplied when the HTML itself
// changes (including a format/input change), not on viewport resizes.
const PackMarkup = memo(function PackMarkup({
  html,
  contentRef,
}: {
  html: string;
  contentRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={contentRef}
      style={{ width: "100%", height: "100%" }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

export function PackCard({
  input,
  size,
  sponsorsOn,
  theme,
  junior,
  data,
  packId: savedPackId,
  adjustments,
  animate = false,
  page,
  width,
  className,
  frame,
}: PackCardProps) {
  const native = frame ?? packNativeSize(size);
  // Every preview, the editor canvas and the server render harness draw here, so
  // a saved legacy pack (P9) renders as Club Kit everywhere.
  const packId = renderablePackId(savedPackId);
  // Resolve tokens through `resolveCardTokens`, the one resolver every pack
  // surface shares (the server harness mounts this same component). The club's
  // per-pack colour mode rides on `data.packColourModes`:
  //   - "Club colours" (default): junior > per-card override > club brand
  //     (accent, panel, deep stage) > theme's font / text colour.
  //   - "Pack's own look": junior > override > theme > brand, as before.
  // Per-card overrides arrive on `data.tokenOverride` (and are still folded into
  // `theme` by the share modal for the pack-mode path).
  const tokens = useMemo(
    () => resolveCardTokens({ theme, junior, data, packId }),
    [theme, junior, data, packId],
  );

  const html = useMemo(
    () =>
      renderPackCard(input, size, sponsorsOn, tokens, junior, data, packId, adjustments, {
        animate,
        page,
        ...(frame ? { frame } : {}),
      }),
    [input, size, sponsorsOn, tokens, junior, data, packId, adjustments, animate, page, frame],
  );

  // Decorative pack fonts (Anton, Bebas Neue, Teko, Archivo Black, …) load on
  // demand so the DOM preview picks them up.
  useEffect(() => {
    ensureCardFontsLoaded();
  }, []);

  // Fill-parent mode: measure the container width and derive the scale factor.
  const outerRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  useEffect(() => {
    if (width != null) return;
    const el = outerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setMeasured(w);
    });
    ro.observe(el);
    setMeasured(el.clientWidth || null);
    return () => ro.disconnect();
  }, [width]);

  const displayWidth = width ?? measured ?? 0;
  const scale = displayWidth > 0 ? displayWidth / native.w : 0;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [fitError, setFitError] = useState<string | null>(null);
  const mounted = scale > 0;
  useEffect(() => {
    let cancelled = false;
    setFitError(null);
    const root = contentRef.current;
    // A sponsor's light plate hugs its logo once the logo has loaded (retest 7).
    const unwatch = root ? watchLogoPlates(root) : null;
    if (root)
      void prepareTeamNames(root).catch((error) => {
        if (!cancelled)
          setFitError(error instanceof Error ? error.message : "Unable to fit team names.");
      });
    return () => {
      cancelled = true;
      unwatch?.();
    };
  }, [html, mounted]);

  return (
    <div
      ref={outerRef}
      className={className}
      style={{
        position: "relative",
        width: width != null ? `${width}px` : "100%",
        height: width != null ? `${width * (native.h / native.w)}px` : undefined,
        aspectRatio: width != null ? undefined : `${native.w} / ${native.h}`,
        overflow: "hidden",
      }}
    >
      {scale > 0 && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: `${native.w}px`,
            height: `${native.h}px`,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          <PackMarkup html={html} contentRef={contentRef} />
        </div>
      )}
      {fitError && (
        <div
          role="alert"
          style={{
            position: "absolute",
            inset: 0,
            padding: 16,
            background: "#10151b",
            color: "white",
          }}
        >
          {fitError}
        </div>
      )}
    </div>
  );
}

export default PackCard;
