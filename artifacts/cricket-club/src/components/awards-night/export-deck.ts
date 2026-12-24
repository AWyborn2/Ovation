import JSZip from "jszip";
import type { AwardsNightSlide, SocialSettingsBundle } from "@workspace/api-client-react";
import { WIDESCREEN_FRAME } from "@/lib/pack-render/tokens";
import { SLIDE_TYPE_LABEL } from "./labels";
import { buildImagePdf, buildPptx, pictureSize, PPTX_MIME } from "./export-files";
import type { SlideAward, SlideNominee } from "./slide-input";
import { AWARDS_NIGHT_PACK_ID, awardSlideRender } from "./slide-render";

export type ExportKind = "pdf" | "pptx" | "png";

/** These bytes are always backed by a plain ArrayBuffer (never shared memory). */
const part = (bytes: Uint8Array): BlobPart => bytes as Uint8Array<ArrayBuffer>;

/** One picture in a download. */
export interface ExportStep {
  slide: AwardsNightSlide;
  /** For a reveal: false is the "And the winner is…" build-up. */
  revealed: boolean;
}

/**
 * What a download holds (plan 2026-12-23-001, Phase 5). Skipped slides are
 * left out. The PowerPoint keeps a reveal's two steps, so it can be presented
 * from someone else's laptop; the PDF and the pictures show each slide once,
 * with the winner.
 */
export function exportSteps(slides: readonly AwardsNightSlide[], kind: ExportKind): ExportStep[] {
  return slides
    .filter((s) => !s.skip)
    .flatMap((slide) =>
      slide.type === "reveal" && kind === "pptx"
        ? [
            { slide, revealed: false },
            { slide, revealed: true },
          ]
        : [{ slide, revealed: true }],
    );
}

/** "seaview-cc-2026-27-awards-night.pptx" */
export function exportFileName(title: string, kind: ExportKind): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "awards-night";
  return kind === "png" ? `${base}-slides.zip` : `${base}.${kind}`;
}

/** What a slide picture says, for screen readers and the PowerPoint alt text. */
function stepAlt(step: ExportStep, awards: readonly SlideAward[]): string {
  const award = awards.find((a) => a.id === step.slide.awardId);
  const what = award?.title ?? step.slide.heading ?? "";
  const label = SLIDE_TYPE_LABEL[step.slide.type];
  const suffix = step.slide.type === "reveal" && !step.revealed ? " (before the winner)" : "";
  return what ? `${label}: ${what}${suffix}` : `${label}${suffix}`;
}

/** The server's still endpoint, as the export calls it: the picture's bytes. */
export type RenderStill = (
  body: { input: unknown; options: Record<string, unknown>; format: "png" | "jpg" },
  signal: AbortSignal,
) => Promise<Uint8Array>;

const statusOf = (err: unknown) => (err as { status?: number } | null)?.status;
const cancelled = () => new DOMException("Cancelled", "AbortError");
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(cancelled());
    const onAbort = () => {
      clearTimeout(t);
      reject(cancelled());
    };
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

/** The renderer drew a picture the wrong size (an older build without the 16:9 frame). */
class WrongSizeError extends Error {}

/** A download stopped at one slide: says which, so the admin can look at it. */
export class ExportSlideError extends Error {
  constructor(
    readonly slideNumber: number,
    override readonly cause: unknown,
  ) {
    const why = cause instanceof Error && cause.message ? cause.message : "it couldn't be drawn";
    super(`Slide ${slideNumber}: ${why.replace(/^HTTP \d+[^:]*:\s*/, "")}`);
  }
}

/**
 * Draw every picture of a download through the server's still renderer (the
 * same renderer as the screen, at 1920×1080) and package them: a PDF, a
 * PowerPoint with the notes as speaker notes, or a zip of PNGs. A busy render
 * queue (503) is waited out and retried; anything else stops the download.
 */
export async function exportDeck(args: {
  kind: ExportKind;
  title: string;
  slides: readonly AwardsNightSlide[];
  awards: readonly SlideAward[];
  season: number;
  titleSubline: string;
  nomineesFor: (awardId: number) => readonly SlideNominee[];
  bundle: SocialSettingsBundle | undefined;
  /** A junior awards night: slides are drawn as junior cards (see awardSlideRender). */
  junior?: boolean;
  render: RenderStill;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Wait before retrying a busy renderer, times the attempt number. */
  retryDelayMs?: number;
}): Promise<File> {
  // A nominees or reveal slide whose award is gone has nothing to show, as on the night.
  const known = new Set(args.awards.map((a) => a.id));
  const steps = exportSteps(args.slides, args.kind).filter(
    (s) =>
      (s.slide.type !== "nominees" && s.slide.type !== "reveal") ||
      known.has(s.slide.awardId ?? -1),
  );
  if (steps.length === 0) throw new Error("There are no slides to download.");
  // The pictures zip keeps lossless PNGs; the PDF and PowerPoint use JPEGs so a
  // long night stays a sensible size to email.
  const format = args.kind === "png" ? "png" : "jpg";
  const pictures: Uint8Array[] = [];
  args.onProgress?.(0, steps.length);

  for (const [i, step] of steps.entries()) {
    const { input, data, sponsorsOn, junior } = awardSlideRender({
      slide: step.slide,
      awards: args.awards,
      season: args.season,
      revealed: step.revealed,
      // Exactly what the room sees: never "No winner recorded yet" on a screen.
      forAudience: true,
      titleSubline: args.titleSubline,
      nominees: step.slide.awardId != null ? args.nomineesFor(step.slide.awardId) : [],
      bundle: args.bundle,
      junior: args.junior,
    });
    const body = {
      input,
      options: {
        size: "landscape",
        frame: WIDESCREEN_FRAME,
        sponsorsOn,
        junior,
        data,
        packId: AWARDS_NIGHT_PACK_ID,
        strictImages: true,
      },
      format,
    } as const;
    for (let attempt = 1; ; attempt++) {
      try {
        const picture = await args.render(body, args.signal);
        // A renderer from another build may not know the 16:9 frame: never
        // stretch a wrong-sized picture into the file.
        const { width, height } = pictureSize(picture);
        if (width !== WIDESCREEN_FRAME.w || height !== WIDESCREEN_FRAME.h) {
          throw new WrongSizeError(
            `the slide came back ${width}×${height}, not ${WIDESCREEN_FRAME.w}×${WIDESCREEN_FRAME.h}. Reload the page and try again.`,
          );
        }
        pictures.push(picture);
        break;
      } catch (err) {
        if (args.signal.aborted) throw err;
        const status = statusOf(err);
        // A busy queue is waited out; one network or server fault is retried once.
        const busy = status === 503 && attempt < 5;
        const transient = (status === undefined || status >= 500) && attempt < 2;
        if (err instanceof WrongSizeError || !(busy || transient)) {
          throw new ExportSlideError(i + 1, err);
        }
        await wait((args.retryDelayMs ?? 1500) * attempt, args.signal);
      }
    }
    args.onProgress?.(i + 1, steps.length);
  }

  const name = exportFileName(args.title, args.kind);
  if (args.kind === "pdf") {
    return new File([part(buildImagePdf(pictures, args.title))], name, { type: "application/pdf" });
  }
  if (args.kind === "pptx") {
    const bytes = await buildPptx(
      steps.map((step, i) => ({
        picture: pictures[i],
        notes: step.slide.notes ?? "",
        alt: stepAlt(step, args.awards),
      })),
      args.title,
    );
    return new File([part(bytes)], name, { type: PPTX_MIME });
  }
  const zip = new JSZip();
  steps.forEach((step, i) => {
    const what = (
      stepAlt(step, args.awards)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-") || "slide"
    )
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    zip.file(`${String(i + 1).padStart(2, "0")}-${what}.png`, pictures[i], {
      createFolders: false,
      compression: "STORE",
    });
  });
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([part(bytes)], name, { type: "application/zip" });
}
