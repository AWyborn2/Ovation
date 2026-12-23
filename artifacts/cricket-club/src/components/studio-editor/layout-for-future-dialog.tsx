/**
 * After a card's Save changed its layout (Studio, Dec 2026): carry the layout
 * into the club's template for the kind, so future cards start from it, or
 * keep it on this card. The card is already saved when this asks. "Just this
 * card" is the default: it has the focus, and Esc or closing means it too.
 * Only the layout goes; the card's wording, photo and sponsor settings stay on
 * the card (`layoutForTemplate`, on the server).
 */
import { useRef, useState } from "react";
import { saveDraftLayoutForFuture } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** The prompt's title. */
export const layoutPromptTitle = (kindLabel: string) =>
  `Update the ${kindLabel} template's layout for future cards?`;

/** The prompt's warning: what changes, what doesn't, and the way back. */
export function layoutPromptWarning(
  kindLabel: string,
  clubName: string,
  lookName: string | null,
): { warning: string; undo: string } {
  const design = lookName ? `${lookName} ${kindLabel}` : `the ${kindLabel} design you want`;
  return {
    warning:
      `All new ${kindLabel} cards for ${clubName} will start from this layout, at every size ` +
      `you've edited. Cards already made won't change. Your ${kindLabel} design keeps this ` +
      `layout: library updates will only add new elements to it by themselves, and any other ` +
      `change shows as 'Update available', which keeps your layout when you take it.`,
    undo: `To go back to the library design: Studio → Templates → Library → ${design} → Use as default.`,
  };
}

export function LayoutForFutureDialog({
  open,
  draftId,
  kindLabel,
  clubName,
  lookName,
  onClose,
}: {
  open: boolean;
  draftId: number;
  kindLabel: string;
  clubName: string;
  lookName: string | null;
  /** Closed: `updated` when the template took the layout; `stopAsking` for this card's session. */
  onClose: (result: { updated: boolean; stopAsking: boolean }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopAsking, setStopAsking] = useState(false);
  const justThisCard = useRef<HTMLButtonElement>(null);
  const { warning, undo } = layoutPromptWarning(kindLabel, clubName, lookName);

  const finish = (updated: boolean) => {
    setError(null);
    onClose({ updated, stopAsking });
    setStopAsking(false);
  };

  const update = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveDraftLayoutForFuture(draftId);
      finish(true);
    } catch (err) {
      const body = (err as { data?: { error?: unknown } }).data;
      setError(
        typeof body?.error === "string"
          ? body.error
          : "Couldn't update the template. Your card is saved; try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Esc, the close button or a click outside: the card stays as saved.
        if (!next && !busy) finish(false);
      }}
    >
      <DialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          justThisCard.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{layoutPromptTitle(kindLabel)}</DialogTitle>
          <DialogDescription>{warning}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{undo}</p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={stopAsking}
            onChange={(e) => setStopAsking(e.target.checked)}
          />
          Don&apos;t ask again for this card
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => void update()}>
            Update template
          </Button>
          <Button ref={justThisCard} disabled={busy} onClick={() => finish(false)}>
            Just this card
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
