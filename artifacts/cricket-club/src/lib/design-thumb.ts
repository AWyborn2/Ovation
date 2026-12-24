/**
 * What a design's small tile (Studio home's Continue designing, Your designs,
 * the template pickers) draws, so a tile shows the design as last saved:
 *
 * - a draft at the size its editor opens it at (the size it was last designed
 *   at, among the sizes its design draws), not always Square: the Portrait and
 *   Story layouts are the ones a club edits, and Square can still hold an
 *   older look;
 * - a club template at the size its editor opens it at (Portrait, else the
 *   first size it covers);
 * - a club template's document fetched under a key that carries its version
 *   and last save, so a save, Take update or a followed library redraw (each
 *   bumps both) asks for the new document instead of showing a cached one.
 */
import { getGetClubTemplateQueryKey, type SocialDraft } from "@workspace/api-client-react";
import { designSizes } from "@workspace/scorecard/design-sizes";
import { editorOpeningSize } from "@/lib/draft-design-size";
import { openingSizeAmong } from "@/lib/offered-sizes";
import type { CardSize } from "@/lib/share-card";

/** The size a draft's tile draws: the one its editor opens at. */
export function draftThumbSize(
  draft: Pick<
    SocialDraft,
    "designSize" | "cardInput" | "olderSizes" | "adjustments" | "templateVersion"
  >,
): CardSize {
  return openingSizeAmong(designSizes(draft) as CardSize[], editorOpeningSize("", draft));
}

/** The size a club template's tile draws: the one its editor opens at. */
export function templateThumbSize(template: { coverage: { sizes: string[] } }): CardSize {
  return openingSizeAmong(template.coverage.sizes as CardSize[]);
}

/**
 * The query key a club template's tile reads its document under: the template's
 * own key (so invalidating that still reaches it) plus its version and last save.
 */
export function clubTemplateDocumentKey(template: {
  id: number;
  version: number;
  updatedAt: string | null;
}) {
  return [
    ...getGetClubTemplateQueryKey(template.id),
    { version: template.version, updatedAt: template.updatedAt },
  ] as const;
}

/**
 * What a draft's tile is drawn from, as one key: when it was last changed, the
 * template version it copied and the size it draws. A save, a redraw from its
 * template or a new size changes the key, and the tile draws afresh.
 */
export function draftThumbKey(
  draft: Pick<
    SocialDraft,
    | "id"
    | "editedAt"
    | "designEditedAt"
    | "createdAt"
    | "templateVersion"
    | "designSize"
    | "cardInput"
    | "olderSizes"
    | "adjustments"
    | "photoUrl"
  >,
): string {
  return [
    draft.id,
    draft.editedAt ?? draft.designEditedAt ?? draft.createdAt,
    draft.templateVersion ?? "pack",
    draftThumbSize(draft),
    draft.photoUrl ?? "",
  ].join("|");
}
