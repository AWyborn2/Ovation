import { eq } from "drizzle-orm";
import { db, socialSettingsTable } from "@workspace/db";
import { photoFrameAspect, type TemplateSize } from "@workspace/scorecard/kind-templates";
import { loadKindTemplate } from "./kind-templates";

/**
 * The size a club's cards post at first (its first switched-on size; square if
 * none). Read-only: a club with no settings yet posts square.
 */
async function primarySize(tenantId: number): Promise<TemplateSize> {
  const [s] = await db
    .select({
      sizeSquare: socialSettingsTable.sizeSquare,
      sizePortrait: socialSettingsTable.sizePortrait,
      sizeStory: socialSettingsTable.sizeStory,
      sizeLandscape: socialSettingsTable.sizeLandscape,
    })
    .from(socialSettingsTable)
    .where(eq(socialSettingsTable.tenantId, tenantId))
    .limit(1);
  if (!s || s.sizeSquare) return "square";
  if (s.sizePortrait) return "portrait";
  if (s.sizeStory) return "story";
  if (s.sizeLandscape) return "landscape";
  return "square";
}

/**
 * Card kinds whose photo is ranked by the frame at the draft's own size, not
 * the club's first posting size: a premiership card draws its team photo in a
 * full-width landscape band at Portrait and Story (#708), while its Square
 * layout may still draw a tall photo, so ranking by the club's first size
 * could rank a landscape team photo down, or leave it out, for a card that
 * shows it in the band.
 */
export const DRAFT_SIZE_FRAME_KINDS: ReadonlySet<string> = new Set(["premiership"]);

/**
 * The size a new draft of `kind` is designed at before it has a row: Portrait,
 * the size every kind template draws (`initialDesignSize`).
 */
export const NEW_DRAFT_FRAME_SIZE: TemplateSize = "portrait";

/**
 * The shape (width / height) of the photo frame a draft of `kind` posts with
 * (photo focus areas): the draft's own design when it has one, else the club's
 * template for the kind. Measured at the club's first posting size, except for
 * {@link DRAFT_SIZE_FRAME_KINDS}, measured at the draft's own size
 * (`draftSize`; a draft not made yet is designed at Portrait). Null when
 * neither draws a photo, or the kind has no template; the picker then ignores
 * shape. Read-only: it never creates the club's template copy.
 */
export async function draftFrameAspect(
  tenantId: number,
  kind: string | null | undefined,
  design?: unknown,
  draftSize?: TemplateSize | null,
): Promise<number | null> {
  if (!kind) return null;
  const doc = design ?? (await loadKindTemplate(tenantId, kind))?.adjustments;
  if (!doc) return null;
  const size = DRAFT_SIZE_FRAME_KINDS.has(kind)
    ? (draftSize ?? NEW_DRAFT_FRAME_SIZE)
    : await primarySize(tenantId);
  return photoFrameAspect(doc, kind, size);
}
