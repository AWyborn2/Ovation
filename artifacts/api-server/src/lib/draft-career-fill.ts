/**
 * Career fields for games milestone cards made before they existed (Dec 2026).
 *
 * A games milestone card carries the player's club career up to and including
 * the milestone match (`careerRuns` … `careerBestBowling`, #720), filled by
 * Create's milestone prefill and the automatic achievement drafts. A card made
 * before then has none, so its template's career line stays empty. When such
 * a card is opened, its career is filled from the same source Create uses: the
 * club's milestone board (`GET /milestones`, central-data clubs), matched on
 * the card's player and tier.
 *
 * Only a card that is still waiting (not posted), senior, a games milestone,
 * and has none of the career fields at all: a field an admin typed, cleared or
 * blanked is present and is never overwritten. The draft keeps a revision of
 * what it was, and owes a layout check, as any content change does.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db, socialDraftsTable, type SocialDraftRow } from "@workspace/db";
import { careerCardFields } from "./milestone-career";
import { recordDraftRevision } from "./draft-revisions";
import { layoutCheckOwed } from "./layout-check-state";
import { UNPOSTED_STATUSES } from "./kind-templates";
import { logger } from "./logger";
import { getTenantCentralClubId, tenantReadsFromCentral } from "./tenant";

/** The card fields a games milestone's career fills. */
export const CAREER_FIELDS = [
  "careerRuns",
  "careerWickets",
  "careerCatches",
  "careerStumpings",
  "careerHighScore",
  "careerBestBowling",
] as const;

const isGames = (v: unknown) => typeof v === "string" && /\bgames\b/i.test(v);

/** Whether a draft is a waiting senior games milestone with no career fields at all. */
export function needsCareerFill(draft: SocialDraftRow): boolean {
  if (!(UNPOSTED_STATUSES as readonly string[]).includes(draft.status)) return false;
  if (draft.sourceMatchIsJunior) return false;
  const input = draft.cardInput as Record<string, unknown> | null;
  if (!input || input.kind !== "milestone" || input.junior === true) return false;
  if (!isGames(input.milestoneLabel) && !isGames(input.tierLabel)) return false;
  if (typeof input.threshold !== "number") return false;
  return CAREER_FIELDS.every((k) => !(k in input));
}

const sameName = (a: unknown, b: unknown) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.trim().toLowerCase() === b.trim().toLowerCase() &&
  a.trim() !== "";

/**
 * Fill a draft's career fields when it needs them (`needsCareerFill`) and the
 * club's milestone board has that player's games tier with a career. Returns
 * the draft as stored afterwards (the same row when nothing changed). Never
 * throws: a failed read leaves the card as it was.
 */
export async function fillDraftCareer(draft: SocialDraftRow): Promise<SocialDraftRow> {
  if (!needsCareerFill(draft)) return draft;
  try {
    const tenantId = draft.tenantId;
    if (!(await tenantReadsFromCentral(tenantId))) return draft;
    const clubId = await getTenantCentralClubId(tenantId);
    const { buildMilestonesForSource } = await import("../routes/milestones");
    const board = await buildMilestonesForSource({ kind: "central", tenantId, clubId });
    const input = draft.cardInput as Record<string, unknown>;
    const games = board.items.filter(
      (i) =>
        i.kind === "career" &&
        (i.boardKey ?? "games") === "games" &&
        (i.threshold ?? i.value) === input.threshold &&
        i.career,
    );
    const match =
      draft.subjectPlayerId !== null
        ? games.find((i) => i.playerId === draft.subjectPlayerId)
        : games.filter((i) => sameName(i.playerName, input.playerName)).length === 1
          ? games.find((i) => sameName(i.playerName, input.playerName))
          : undefined;
    if (!match?.career) return draft;
    const fields = careerCardFields(match.career);
    return await db.transaction(async (tx) => {
      // Locked and re-checked: posted, or given career fields, since the read.
      const [current] = await tx
        .select()
        .from(socialDraftsTable)
        .where(
          and(
            eq(socialDraftsTable.id, draft.id),
            eq(socialDraftsTable.tenantId, tenantId),
            inArray(socialDraftsTable.status, [...UNPOSTED_STATUSES]),
          ),
        )
        .for("update");
      if (!current || !needsCareerFill(current)) return current ?? draft;
      await recordDraftRevision(current, "refresh", tx);
      const [saved] = await tx
        .update(socialDraftsTable)
        .set({
          cardInput: { ...(current.cardInput as Record<string, unknown>), ...fields },
          ...layoutCheckOwed(),
        })
        .where(eq(socialDraftsTable.id, current.id))
        .returning();
      logger.info({ draftId: draft.id, tenantId }, "milestone card given its career fields");
      return saved ?? current;
    });
  } catch (err) {
    logger.warn(
      { err, draftId: draft.id },
      "milestone card career fill failed; card left as it is",
    );
    return draft;
  }
}
