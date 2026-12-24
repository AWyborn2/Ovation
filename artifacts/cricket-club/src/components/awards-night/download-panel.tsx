import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  createCardRenderStill,
  getGetSocialSettingsQueryKey,
  useGetSocialSettings,
  type AwardsNight,
  type CardRenderStillInput,
  type SocialSettingsBundle,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-dialog";
import { saveFiles } from "@/lib/save-files";
import { titleSublineFor } from "./labels";
import { exportDeck, exportSteps, type ExportKind } from "./export-deck";
import type { SlideAward, SlideNominee } from "./slide-input";
import { fetchDeckDownloadData, useDeckKind } from "./deck-source";

const KIND_LABEL: Record<ExportKind, string> = {
  pptx: "PowerPoint",
  pdf: "PDF",
  png: "Pictures (zip)",
};

/**
 * Download the awards night (plan 2026-12-23-001, Phase 5): a PowerPoint with
 * the notes as speaker notes, a PDF, or the slides as pictures. Each slide is
 * drawn by the same renderer as the screen, at 1920×1080. Downloads hold the
 * winners, so they are for the club's admins only.
 */
export function DownloadPanel({
  deck,
  awards,
  dirty = false,
}: {
  deck: AwardsNight;
  awards: readonly SlideAward[];
  /** Slide edits not saved yet: a download uses the saved slides, so say so. */
  dirty?: boolean;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const kind_ = useDeckKind();
  const bundleQ = useGetSocialSettings({ query: { queryKey: getGetSocialSettingsQueryKey() } });
  const [busy, setBusy] = useState<{ kind: ExportKind; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async (kind: ExportKind) => {
    if (dirty) {
      const ok = await confirm({
        title: "Download without your latest changes?",
        description:
          "Downloads use the last saved slides. Save your slide changes first to include them.",
        confirmText: "Download anyway",
      });
      if (!ok) return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    setError(null);
    setSaved(null);
    setBusy({ kind, done: 0, total: exportSteps(deck.slides, kind).length });
    try {
      const ids = [
        ...new Set(
          deck.slides
            .filter((s) => s.type === "nominees" && !s.skip && s.awardId != null)
            .map((s) => s.awardId as number)
            // An award deleted since: its slide is left out, so no list to fetch.
            .filter((id) => awards.some((a) => a.id === id)),
        ),
      ];
      // A junior night reads its awards fresh (today's privacy and photo consent);
      // it must not fall back to the builder's list. A senior night carries on
      // without runners-up rather than fail.
      const fresh =
        kind_ === "junior"
          ? await fetchDeckDownloadData(kind_, qc, ids)
          : await fetchDeckDownloadData(kind_, qc, ids).catch(() => ({
              awards: undefined,
              nominees: new Map<number, SlideNominee[]>(),
            }));
      const nominees = fresh.nominees;
      const file = await exportDeck({
        kind,
        title: deck.title,
        slides: deck.slides,
        awards: fresh.awards ?? awards,
        season: deck.season,
        titleSubline: titleSublineFor(deck.venue, deck.eventDate),
        nomineesFor: (id) => nominees.get(id) ?? [],
        bundle: bundleQ.data as SocialSettingsBundle | undefined,
        junior: kind_ === "junior",
        render: async (body, signal) => {
          const blob = await createCardRenderStill(body as CardRenderStillInput, { signal });
          return new Uint8Array(await blob.arrayBuffer());
        },
        signal: ctrl.signal,
        onProgress: (done, total) => setBusy({ kind, done, total }),
      });
      if (ctrl.signal.aborted) return;
      const outcome = await saveFiles([file], {
        zipName: file.name,
        title: "Your awards night is ready",
      });
      // "waiting": the phone's save sheet takes over and asks for one more tap.
      if (outcome === "downloaded") setSaved(`${KIND_LABEL[kind]} downloaded.`);
      else if (outcome === "shared") setSaved(`${KIND_LABEL[kind]} saved.`);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      const status = (e as { status?: number } | null)?.status;
      setError(
        status === 503
          ? "The slide renderer is busy. Try again in a minute."
          : e instanceof Error && e.message
            ? `The download didn't finish: ${e.message.replace(/^HTTP \d+[^:]*:\s*/, "")}`
            : "The download didn't finish. Try again.",
      );
    } finally {
      if (abort.current === ctrl) abort.current = null;
      setBusy(null);
    }
  };

  const steps = exportSteps(deck.slides, "pdf").length;
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-sm font-medium">Download</p>
      <p className="text-xs text-muted-foreground">
        For running the night on someone else&apos;s computer, or keeping a copy. The PowerPoint has
        your notes as speaker notes and keeps each reveal as two slides. Downloads include the
        winners, so keep them private until the night.
      </p>
      <div className="flex flex-wrap gap-2">
        {(["pptx", "pdf", "png"] as const).map((kind) => (
          <Button
            key={kind}
            size="sm"
            variant="outline"
            disabled={busy !== null || steps === 0 || !bundleQ.data}
            onClick={() => void start(kind)}
          >
            <Download className="mr-1 h-4 w-4" aria-hidden />
            {KIND_LABEL[kind]}
          </Button>
        ))}
      </div>
      {bundleQ.isError && (
        <p className="text-xs text-destructive" role="alert">
          The club&apos;s Social Studio settings didn&apos;t load, so downloads are off. Reload the
          page to try again.
        </p>
      )}
      {busy && (
        <div className="flex items-center gap-3 text-sm" role="status">
          <span>
            Drawing slide {Math.min(busy.done + 1, busy.total)} of {busy.total} for the{" "}
            {KIND_LABEL[busy.kind]}…
          </span>
          <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
            Cancel
          </Button>
        </div>
      )}
      {saved && !busy && (
        <p className="text-sm text-muted-foreground" role="status">
          {saved}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
