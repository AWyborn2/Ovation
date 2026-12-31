import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import type { AwardsNight, AwardsNightPublishResult } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-dialog";
import { handleAdminMutationError } from "@/lib/admin-auth";
import { deckAwardKeys, useDeckKind, usePublishMutation } from "./deck-source";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * After the night (plan 2026-12-23-001, Phase 6): put the winners on the
 * website and draft a post for each, for review in the Social Studio queue.
 */
export function PublishPanel({
  deck,
  onChanged,
  dirty = false,
}: {
  deck: AwardsNight;
  onChanged: (deck: AwardsNight) => void;
  /** Slide edits not saved yet: publishing reads the saved slides (a new Skip included). */
  dirty?: boolean;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [result, setResult] = useState<AwardsNightPublishResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kind = useDeckKind();
  const junior = kind === "junior";
  const awardKeys = deckAwardKeys(kind);
  const publish = usePublishMutation(kind, {
    mutation: {
      onSuccess: (res) => {
        setError(null);
        setResult(res);
        onChanged(res.night);
        for (const queryKey of awardKeys) void qc.invalidateQueries({ queryKey });
      },
      onError: (e) => setError(handleAdminMutationError(e) ?? "Publishing didn't work. Try again."),
    },
  });
  const done = deck.status === "published";
  const canPublish = deck.status !== "draft";

  const go = async () => {
    const ok = await confirm({
      title: done ? "Publish again?" : "Publish the results?",
      description: junior
        ? done
          ? "Any junior winner added since goes on the junior awards honour board. A winner you hid after it was public stays hidden. Nothing already published changes."
          : "The winners of every junior award revealed on the night go on the public junior awards honour board, in your junior name style, with private players as “Private Player”. A junior award still hidden from the honour board becomes public too, with any earlier winners it holds that were published. A winner you hid after it was public stays hidden. The presenter link stops working. No social posts are drafted for junior awards."
        : done
          ? "Any winner added since goes on the website, with a post drafted for review. Nothing already published changes."
          : "The winners of every award revealed on the night go on the club's website. An award still hidden from the website becomes public too, with any past winners it holds. The presenter link stops working, and a post is drafted for each winner (not junior awards) in the Social Studio queue. Nothing posts until you approve it.",
      confirmText: done ? "Publish again" : "Publish results",
    });
    if (ok) publish.mutate({ id: deck.id });
  };

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-sm font-medium">After the night</p>
      <p className="text-xs text-muted-foreground">
        {junior
          ? "Put the winners on the junior awards honour board. No posts are drafted for juniors. Skipped reveals stay private."
          : "Put the winners on the website and draft a post for each. Skipped reveals stay private."}
      </p>
      {dirty && canPublish && (
        <p className="text-xs text-amber-700 dark:text-amber-400" role="status">
          Save your slide changes first: publishing uses the saved slides.
        </p>
      )}
      {!canPublish && (
        <p className="text-xs text-amber-700 dark:text-amber-400" role="status">
          Mark the night Ready to publish the results after it.
        </p>
      )}
      <Button
        size="sm"
        disabled={!canPublish || dirty || publish.isPending}
        onClick={() => void go()}
      >
        {publish.isPending ? "Publishing…" : done ? "Publish again" : "Publish results"}
      </Button>
      {result && (
        <p className="text-sm" role="status">
          {plural(result.winnersPublished, "winner")} newly on the{" "}
          {junior ? "junior awards honour board" : "website"}.{" "}
          {junior ? null : result.draftsCreated > 0 ? (
            <>
              {plural(result.draftsCreated, "post")} waiting for you in the{" "}
              <Link href="/admin/social/queue" className="underline">
                Social Studio queue
              </Link>
              .
            </>
          ) : (
            "No new posts to draft."
          )}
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
