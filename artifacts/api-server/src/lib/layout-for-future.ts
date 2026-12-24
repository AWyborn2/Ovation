/**
 * A card's layout for future cards (Studio, Dec 2026). After a card's layout
 * changes in the card editor, the admin may carry it into the club's template
 * for the kind: the default (`is_kind_default`) that new drafts copy, from
 * Create and from the automatic sweep alike (`templatedDesignFor`).
 *
 * Only the layout goes (`layoutForTemplate`, shared with the web's change
 * check); the card's data stays on the card. The write is an ordinary club
 * save (`saveCopy`): the copy counts as edited, so library updates only add
 * their new layers to it (`followLibraryUpdates`' additive merge) or wait on
 * "Update available", and nothing is applied to drafts already made, queued
 * ones included.
 *
 * Scope: single cards. A set or carousel keeps its layout on the card. A
 * junior card can only update a template that draws junior cards alone
 * (`JUNIOR_TEMPLATE_KINDS`); every other kind's template is shared with
 * senior cards, so a junior card's layout stays on the card. A template that
 * draws junior cards keeps no photo but approved junior stock (ADR-007).
 */
import { eq } from "drizzle-orm";
import { db, libraryTemplatesTable, templateLooksTable, type SocialDraftRow } from "@workspace/db";
import {
  kindDisplayLabel,
  layoutForTemplate,
  isSetDocument,
  isSingleCardLayout,
  setTypeOfKind,
} from "@workspace/scorecard/kind-templates";
import { isJuniorDesignDraft, juniorSafeDesign } from "./junior-stock-photos";
import { resolveDraftPack } from "./draft-enrich";
import {
  BLANK_PACK_ID,
  ensureKindTemplate,
  isTemplateKind,
  loadKindTemplate,
} from "./kind-templates";
import { saveCopy } from "./template-library/copies";
import { TemplateLibraryError } from "./template-library/errors";

/**
 * Kinds whose template draws junior cards only: a junior card of one of these
 * may update it. Every other kind's template is shared with senior cards.
 */
export const JUNIOR_TEMPLATE_KINDS: ReadonlySet<string> = new Set(["juniorHighlights"]);

export type LayoutForFuture = {
  eligible: boolean;
  kind: string;
  kindLabel: string;
  lookName: string | null;
  reason: string | null;
};

const draftKind = (draft: SocialDraftRow): string => {
  const kind = (draft.cardInput as { kind?: unknown } | null)?.kind;
  return typeof kind === "string" ? kind : "";
};

/** Why a draft's layout can't update its kind's template, or null when it can. */
export function layoutRefusal(draft: SocialDraftRow): string | null {
  const kind = draftKind(draft);
  const input = draft.cardInput as Record<string, unknown> | null;
  if (
    setTypeOfKind(kind) !== null ||
    (input && "weekendCarousel" in input) ||
    isSetDocument(draft.adjustments)
  ) {
    return "A set keeps its layout on this card only.";
  }
  if (!isTemplateKind(kind)) return "This kind of card has no template to update.";
  if (draft.packId !== BLANK_PACK_ID || !isSingleCardLayout(draft.adjustments)) {
    return "This card's design isn't a template layout, so it can only be saved on this card.";
  }
  if (isJuniorDesignDraft(draft) && !JUNIOR_TEMPLATE_KINDS.has(kind)) {
    return "Junior cards share this template with senior cards, so a junior card's layout stays on this card.";
  }
  return null;
}

/** The look the club's template for a kind came from, if it came from the library. */
async function lookNameOf(tenantId: number, kind: string): Promise<string | null> {
  const row = await loadKindTemplate(tenantId, kind);
  if (!row?.originTemplateId) return null;
  const [found] = await db
    .select({ name: templateLooksTable.name })
    .from(libraryTemplatesTable)
    .innerJoin(templateLooksTable, eq(templateLooksTable.id, libraryTemplatesTable.lookId))
    .where(eq(libraryTemplatesTable.id, row.originTemplateId));
  return found?.name ?? null;
}

/** What the editor's prompt needs: whether it applies, and the names it shows. Reads only. */
export async function layoutForFuture(
  tenantId: number,
  draft: SocialDraftRow,
): Promise<LayoutForFuture> {
  const kind = draftKind(draft);
  const reason = layoutRefusal(draft);
  return {
    eligible: reason === null,
    kind,
    kindLabel: kind ? kindDisplayLabel(kind) : "",
    lookName: reason === null ? await lookNameOf(tenantId, kind) : null,
    reason,
  };
}

/**
 * Write the draft's saved layout into the club's template for its kind,
 * creating the club's copy from the library first when it has none (as a new
 * draft would). Throws `TemplateLibraryError` (400 refused, 409 changed).
 */
export async function saveLayoutForFuture(
  tenantId: number,
  draft: SocialDraftRow,
  adminId: number | null,
): Promise<{ templateId: number; kind: string; version: number }> {
  const refused = layoutRefusal(draft);
  if (refused) throw new TemplateLibraryError(400, { error: refused });
  const kind = draftKind(draft);
  const template = await ensureKindTemplate(tenantId, kind, await resolveDraftPack(tenantId, kind));
  let document: unknown = layoutForTemplate(draft.adjustments, template.adjustments, {
    kind,
    cardInput: draft.cardInput,
  });
  if (JUNIOR_TEMPLATE_KINDS.has(kind)) {
    // Every card this template draws is a junior card: it keeps approved junior
    // stock only, and never this card's own photo (fails closed, ADR-007).
    document = (
      await juniorSafeDesign(
        tenantId,
        { sourceMatchIsJunior: true, cardInput: draft.cardInput, photoUrl: null },
        document,
      )
    ).design;
  }
  const saved = await saveCopy(
    tenantId,
    template.id,
    { baseVersion: template.version, document },
    adminId,
  );
  return { templateId: saved.id, kind, version: saved.version };
}
