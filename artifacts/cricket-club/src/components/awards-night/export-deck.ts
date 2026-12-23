import JSZip from "jszip";
import type { AwardsNightSlide, SocialSettingsBundle } from "@workspace/api-client-react";
import { WIDESCREEN_FRAME } from "@/lib/pack-render/tokens";
import { SLIDE_TYPE_LABEL } from "./labels";
import { buildImagePdf, buildPptx, PPTX_MIME } from "./export-files";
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
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Cancelled", "AbortError"));
    });
  });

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
  render: RenderStill;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Wait before retrying a busy renderer, times the attempt number. */
  retryDelayMs?: number;
}): Promise<File> {
  const steps = exportSteps(args.slides, args.kind);
  if (steps.length === 0) throw new Error("There are no slides to download.");
  const format = args.kind === "pdf" ? "jpg" : "png";
  const pictures: Uint8Array[] = [];
  args.onProgress?.(0, steps.length);

  for (const [i, step] of steps.entries()) {
    const { input, data, sponsorsOn } = awardSlideRender({
      slide: step.slide,
      awards: args.awards,
      season: args.season,
      revealed: step.revealed,
      titleSubline: args.titleSubline,
      nominees: step.slide.awardId != null ? args.nomineesFor(step.slide.awardId) : [],
      bundle: args.bundle,
    });
    const body = {
      input,
      options: {
        size: "landscape",
        frame: WIDESCREEN_FRAME,
        sponsorsOn,
        junior: false,
        data,
        packId: AWARDS_NIGHT_PACK_ID,
        strictImages: true,
      },
      format,
    } as const;
    for (let attempt = 1; ; attempt++) {
      try {
        pictures.push(await args.render(body, args.signal));
        break;
      } catch (err) {
        if (args.signal.aborted) throw err;
        if (statusOf(err) !== 503 || attempt >= 5) throw err;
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
        png: pictures[i],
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
    zip.file(`${String(i + 1).padStart(2, "0")}-${what}.png`, pictures[i]);
  });
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([part(bytes)], name, { type: "application/zip" });
}
