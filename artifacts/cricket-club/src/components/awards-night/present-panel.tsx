import { useMemo, useState } from "react";
import { Check, Copy, MonitorPlay, Presentation } from "lucide-react";
import type { AwardsNight } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/confirm-dialog";
import { handleAdminMutationError } from "@/lib/admin-auth";
import { DownloadPanel } from "./download-panel";
import { PublishPanel } from "./publish-panel";
import type { SlideAward } from "./slide-input";
import { deckPaths, useDeckKind, usePresenterLinkMutations } from "./deck-source";

const appBase = () => import.meta.env.BASE_URL.replace(/\/$/, "");

/**
 * Rehearse the show, and make the secret presenter link for the night
 * (plan 2026-12-23-001, Phase 4).
 */
export function PresentPanel({
  deck,
  awards,
  onChanged,
  dirty = false,
}: {
  deck: AwardsNight;
  /** The club's awards, for the downloads. */
  awards: readonly SlideAward[];
  onChanged: (deck: AwardsNight) => void;
  /** Slide edits not saved yet: rehearsal shows the saved slides, so say so. */
  dirty?: boolean;
}) {
  const confirm = useConfirm();
  const kind = useDeckKind();
  const paths = deckPaths(kind);
  const [copied, setCopied] = useState(false);
  // Hidden until asked for, in case the builder is on a shared screen.
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = deck.presenterToken;
  const link = useMemo(
    () => (token ? `${window.location.origin}${appBase()}${paths.present(token)}` : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- paths follow kind
    [token, kind],
  );
  const done = {
    onSuccess: (next: AwardsNight) => {
      setError(null);
      setCopied(false);
      onChanged(next);
    },
    onError: (e: unknown) =>
      setError(handleAdminMutationError(e) ?? "That didn't work. Try again."),
  };
  const { create, revoke } = usePresenterLinkMutations(kind, { mutation: done });
  const busy = create.isPending || revoke.isPending;
  const live = deck.status === "ready" || deck.status === "presented";

  const open = (path: string) => window.open(`${appBase()}${path}`, "_blank", "noopener");
  const rehearse = paths.rehearse(deck.id);
  const openRehearsal = async (path: string) => {
    if (dirty) {
      const ok = await confirm({
        title: "Rehearse without your latest changes?",
        description:
          "Rehearsal shows the last saved slides. Save your slide changes first to see them.",
        confirmText: "Rehearse anyway",
      });
      if (!ok) return;
    }
    open(path);
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy. Select the link and copy it yourself.");
    }
  };

  return (
    <section
      aria-labelledby="present-heading"
      className="space-y-3 rounded-md border border-border p-4"
    >
      <h3 id="present-heading" className="flex items-center gap-2 font-semibold">
        <Presentation className="h-4 w-4" aria-hidden /> Present
      </h3>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void openRehearsal(rehearse)}>
          <MonitorPlay className="mr-1 h-4 w-4" aria-hidden />
          Rehearse
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void openRehearsal(`${rehearse}?view=presenter`)}
        >
          Rehearse with presenter view
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Rehearsal shows the last saved slides. Save your changes first.
      </p>

      <div className="space-y-2 border-t border-border pt-3">
        <p className="text-sm font-medium">Presenter link for the night</p>
        <p className="text-xs text-muted-foreground">
          A secret link that opens the show with no sign-in, winners included. Share it only with
          whoever runs the screen. It works while the night is marked Ready.
        </p>
        {token && link ? (
          <>
            <div className="flex gap-2">
              <Input
                readOnly
                value={shown ? link : link.replace(/\/present\/.*$/, "/present/••••••••••••")}
                aria-label="Presenter link"
                onFocus={(e) => shown && e.target.select()}
              />
              <Button size="sm" variant="outline" onClick={() => setShown((v) => !v)}>
                {shown ? "Hide" : "Show"}
              </Button>
              <Button size="sm" variant="secondary" onClick={copy} aria-label="Copy presenter link">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
            {!live && (
              <p className="text-xs text-amber-700 dark:text-amber-400" role="status">
                Mark the night Ready for this link to work.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => open(`/present/${encodeURIComponent(token)}?view=presenter`)}
                disabled={!live}
              >
                Open presenter view
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const ok = await confirm({
                    title: "Make a new presenter link?",
                    description: "The current link stops working straight away.",
                    confirmText: "Make new link",
                  });
                  if (ok) create.mutate({ id: deck.id });
                }}
              >
                Make a new link
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const ok = await confirm({
                    title: "Turn off the presenter link?",
                    description: "The link stops working. You can make a new one at any time.",
                    confirmText: "Turn off",
                    destructive: true,
                  });
                  if (ok) revoke.mutate({ id: deck.id });
                }}
              >
                Turn off
              </Button>
            </div>
          </>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => create.mutate({ id: deck.id })}>
            {create.isPending ? "Making link…" : "Make presenter link"}
          </Button>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <DownloadPanel deck={deck} awards={awards} dirty={dirty} />

      <PublishPanel deck={deck} onChanged={onChanged} dirty={dirty} />
    </section>
  );
}
