import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { CardTheme as ApiCardTheme } from "@workspace/api-client-react";
import {
  type AnimationHandle,
  type ShareCardInput,
  type RenderOptions,
  type CardSize,
} from "@/lib/share-card";
import { prepareAnimation } from "@/lib/share-card-animation";
import { PackCard } from "@/components/pack-card";
import { packNativeSize, type CardAdjustments, type PackCardData } from "@/lib/pack-render";
import { stillFrame } from "@/lib/pack-render/still-frame";
import { ensureCardFontsLoaded } from "@/lib/card-fonts";
import { prepareTeamNames } from "@/lib/pack-render/team-name-fit";
import { fitLayersInDom } from "@/lib/pack-render/layer-fit";
import { ensureDocumentFonts, loadFontCatalogue } from "@/lib/document-fonts";
import type {
  LayoutWarning,
  PageKey,
  TemplateFitReport,
} from "@workspace/scorecard/kind-templates";
import { createFitMount } from "@/lib/pack-render/fit-mount";
import { runTemplateFit } from "@/lib/pack-render/template-fit";
import { imageProblemMessage, verifyImages, waitForImages } from "@/lib/pack-render/wait-images";
import { fitLogoPlates } from "@/lib/pack-render/logo-plate-fit";
import { clipDuration, seekAnimations } from "@/lib/pack-render/animation-clock";
import type { CaptureApi } from "@/lib/pack-render/capture";
import { CARD_RENDER_CONTRACT } from "@workspace/scorecard/render-contract";

// The pack converter's capture (social template library, L4-A1) exists on the
// dev server, in tests and in `vite build --mode capture` (CI) only. The mode
// is a build-time constant, so a production build drops the capture module
// entirely. Not `import.meta.env.DEV`: a dev server started with
// NODE_ENV=production reports DEV false.
const CAPTURE_ENABLED =
  import.meta.env.MODE === "development" ||
  import.meta.env.MODE === "test" ||
  import.meta.env.MODE === "capture";

// Metrics returned by init() so the server knows how many frames to capture.
type HarnessMeta = {
  width: number;
  height: number;
  durationMs: number;
  loop: boolean;
  /** Pack-card clips: the element the server screenshots after each seek(). */
  selector?: string;
};

// Static-mode payload: the same values that drive the live <PackCard> preview.
// `data` carries the tenant logo / name / hashtags / sponsors / uploaded photo
// so the server PNG matches the branded preview (options are opaque over the
// wire — `CardRenderStillInput.options` is `additionalProperties: true`, so no
// OpenAPI change was needed to add this field).
type StillOptions = {
  /** On-demand sets must not silently export a blank failed image. */
  strictImages?: boolean;
  size: CardSize;
  sponsorsOn: boolean;
  junior: boolean;
  theme?: ApiCardTheme | null;
  data?: PackCardData | null;
  /** Which design pack to render; omitted resolves to the default pack. */
  packId?: string | null;
  /** Editor overlay (U15), so server stills match the editor preview. */
  adjustments?: CardAdjustments | null;
  /** The template page to draw (format v2); omitted, the page the input is. */
  page?: PageKey;
  /**
   * A pixel frame other than the size's own (awards night slides: 1920×1080
   * drawn from the landscape layout). Ignored unless both sides are whole
   * numbers between 200 and 4096.
   */
  frame?: { w: number; h: number } | null;
};

// Clip-mode payload for an animated pack card: the still options plus `pack`.
type PackClipOptions = StillOptions & { pack?: boolean };

// Metrics returned by renderStill() so the server knows what to screenshot.
type StillMeta = {
  width: number;
  height: number;
  /** CSS selector of the mounted card element (stable id). */
  selector: string;
  /**
   * Layout warnings for this size (card kind templates, KTD9): live text that
   * still overflows at the minimum size. Empty when everything fits.
   */
  warnings: LayoutWarning[];
};

type HarnessApi = {
  ready: boolean;
  /** This build's render contract: the server refuses a harness from another build. */
  contract: number;
  init: (payload: { input: ShareCardInput; options: RenderOptions }) => Promise<HarnessMeta>;
  drawFrame: (t: number) => string;
  /** Pack-card clips: pause every animation at `t` (0..1) of the clip. */
  seek: (t: number) => Promise<void>;
  renderStill: (payload: { input: ShareCardInput; options: StillOptions }) => Promise<StillMeta>;
  /**
   * The template fit check (L2-B): every variant of `document` drawn with
   * worst-case content in this one page, and the report.
   */
  fitCheck: (payload: { document: unknown; kind: string }) => Promise<TemplateFitReport>;
  dispose: () => void;
} & Partial<CaptureApi>; // capture: dev and CI builds only, installed just after `ready`

declare global {
  interface Window {
    __cardRenderHarness?: HarnessApi;
  }
}

// The offscreen container id the server screenshots in static (pack) mode.
const STILL_CONTAINER_ID = "pack-still-root";

// Hidden route (`/__card-render`) used ONLY by the server-side renderers. It has
// two modes over one page:
//  - ANIMATED (init/drawFrame): Puppeteer drives the EXACT same `prepareAnimation`
//    renderer the live preview uses, frame by frame, so server MP4 clips are
//    pixel-identical to the preview. With `options.pack`, init() instead mounts
//    the animated <PackCard> (editor layer entrances) and the server seeks its
//    paused CSS animations frame by frame with seek(), screenshotting the
//    element (MP4/GIF downloads, U18).
//  - STATIC / PACK (renderStill): mounts <PackCard> unscaled at native px and
//    exposes the element so the server can `page.screenshot` a single PNG. Pack
//    cards are static, so this bypasses the ffmpeg pipeline entirely.
// Both share one source of truth (no second renderer to drift out of sync).
export default function CardRenderHarness() {
  const [status, setStatus] = useState("ready");

  useEffect(() => {
    let handle: AnimationHandle | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let stillRoot: Root | null = null;
    let stillContainer: HTMLDivElement | null = null;
    // Animated pack-card clip (seek mode): its paused animations and length.
    let packAnimations: Animation[] = [];
    let packDurationMs = 0;

    const teardownStill = () => {
      if (stillRoot) {
        stillRoot.unmount();
        stillRoot = null;
      }
      if (stillContainer) {
        stillContainer.remove();
        stillContainer = null;
      }
    };

    const api: HarnessApi = {
      ready: true,
      contract: CARD_RENDER_CONTRACT,
      async init(payload) {
        handle?.cleanup();
        const packOptions = payload.options as unknown as PackClipOptions;
        if (packOptions.pack) {
          // An animated pack card: mount it at native px with its layer
          // animations, pause them, and seek per frame (see seek()).
          const native = await mountPack(payload.input, packOptions, true);
          packAnimations = stillContainer!.getAnimations({ subtree: true });
          packDurationMs = clipDuration(packAnimations);
          seekAnimations(packAnimations, 0);
          setStatus("initialised");
          return {
            width: native.w,
            height: native.h,
            durationMs: packDurationMs,
            loop: false,
            selector: `#${STILL_CONTAINER_ID}`,
          };
        }
        handle = await prepareAnimation(payload.input, payload.options);
        canvas = document.createElement("canvas");
        canvas.width = handle.width;
        canvas.height = handle.height;
        ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Could not get canvas 2D context");
        setStatus("initialised");
        return {
          width: handle.width,
          height: handle.height,
          durationMs: handle.durationMs,
          loop: handle.loop,
        };
      },
      drawFrame(t) {
        if (!handle || !ctx || !canvas) {
          throw new Error("Harness not initialised");
        }
        handle.draw(ctx, Math.max(0, Math.min(1, t)));
        return canvas.toDataURL("image/png");
      },
      async seek(t) {
        seekAnimations(packAnimations, Math.max(0, Math.min(1, t)) * packDurationMs);
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      },
      async renderStill(payload) {
        const native = await mountPack(payload.input, payload.options, false);
        // Shrink live text that overflows, then repaint before the screenshot.
        const size = payload.options.size;
        const warnings: LayoutWarning[] = [
          // A template font that didn't load would post in a fallback (KTD12).
          ...lastFontFailures.map((family) => ({ reason: "font" as const, size, detail: family })),
          ...(stillContainer ? fitLayersInDom(stillContainer, size) : []),
        ];
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        setStatus("still");
        return {
          width: native.w,
          height: native.h,
          selector: `#${STILL_CONTAINER_ID}`,
          warnings,
        };
      },
      async fitCheck(payload) {
        teardownStill();
        const fit = createFitMount();
        try {
          const catalogue = await loadFontCatalogue().catch(() => []);
          const report = await runTemplateFit(payload.document, payload.kind, fit.mount, {
            fonts: `google-fonts:${catalogue.length}`,
          });
          setStatus("fit-checked");
          return report;
        } finally {
          fit.dispose();
        }
      },
      dispose() {
        handle?.cleanup();
        handle = null;
        ctx = null;
        canvas = null;
        packAnimations = [];
        teardownStill();
        setStatus("disposed");
      },
    };

    // Mount <PackCard> at native px in a fixed top-left container the server
    // screenshots; `animate` plays its layer entrances (for clip export).
    let lastFontFailures: string[] = [];

    async function mountPack(
      input: ShareCardInput,
      options: StillOptions,
      animate: boolean,
    ): Promise<{ w: number; h: number }> {
      const size = options.size;
      const native = stillFrame(options);
      const customFrame =
        native.w !== packNativeSize(size).w || native.h !== packNativeSize(size).h;

      // Fresh offscreen container mounted at native px (unscaled). Fixed at the
      // top-left so its bounding box is a clean native-size clip to screenshot.
      teardownStill();
      stillContainer = document.createElement("div");
      stillContainer.id = STILL_CONTAINER_ID;
      Object.assign(stillContainer.style, {
        position: "fixed",
        top: "0",
        left: "0",
        width: `${native.w}px`,
        height: `${native.h}px`,
        margin: "0",
        padding: "0",
        overflow: "hidden",
        background: "#000",
        zIndex: "2147483647",
      } as Partial<CSSStyleDeclaration>);
      document.body.appendChild(stillContainer);

      // Reuse the SAME <PackCard> the modal previews. Passing an explicit width
      // equal to the native width makes its internal scale factor exactly 1, so
      // the DOM renders at true 1080-wide native resolution with no cropping.
      stillRoot = createRoot(stillContainer);
      // Committed now, so every image tag is in the page before the wait below
      // looks for them (round 6 retest: never wait before a src is set).
      const root = stillRoot;
      flushSync(() =>
        root.render(
          <PackCard
            input={input}
            size={size}
            sponsorsOn={options.sponsorsOn}
            theme={options.theme ?? null}
            junior={options.junior}
            data={options.data ?? null}
            packId={options.packId ?? null}
            adjustments={options.adjustments ?? null}
            page={options.page}
            animate={animate}
            width={native.w}
            {...(customFrame ? { frame: native } : {})}
          />,
        ),
      );

      // Settle web fonts, then wait for slot images, then two animation frames
      // so the screenshot is stable and fully painted.
      await ensureCardFontsLoaded();
      // Card kind templates may use any Google Font: load exactly those faces
      // before measuring, and remember any that failed (KTD12).
      lastFontFailures = await ensureDocumentFonts(options.adjustments ?? null);
      try {
        const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
        if (fonts?.ready) await fonts.ready;
      } catch {
        // Font Loading API unavailable — proceed with system fallback.
      }
      // Let React commit so the <img> slots exist, then wait for every slot
      // image to finish loading/decoding before we screenshot (see
      // waitForImages) — otherwise the first card in a batch exports a blank
      // photo while the image is still fetching.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (options.strictImages) {
        // Downloads and posts: every image loaded, decoded and whole, or the
        // render fails naming them; never a file with a blank tile (round 6).
        const problems = await verifyImages(stillContainer);
        if (problems.length) throw new Error(imageProblemMessage(problems));
      } else {
        await waitForImages(stillContainer);
      }
      // Every logo has loaded: each sponsor's light plate hugs its logo (retest 7).
      fitLogoPlates(stillContainer);
      await prepareTeamNames(stillContainer);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      return native;
    }

    window.__cardRenderHarness = api;
    if (CAPTURE_ENABLED)
      void import("@/lib/pack-render/capture").then(({ captureApi }) => {
        if (window.__cardRenderHarness === api) Object.assign(api, captureApi());
      });
    return () => {
      api.dispose();
      if (window.__cardRenderHarness === api) {
        delete window.__cardRenderHarness;
      }
    };
  }, []);

  return (
    <div
      data-testid="card-render-harness"
      style={{ padding: 8, fontFamily: "monospace", fontSize: 12 }}
    >
      card-render-harness: {status}
    </div>
  );
}
