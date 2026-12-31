import { Router, type IRouter } from "express";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  juniorMatchBattingTable,
  juniorMatchBowlingTable,
  juniorMatchRostersTable,
  juniorParticipantsTable,
  juniorPremiershipPlayersTable,
  juniorOfficeBearersTable,
  juniorParticipantMergesTable,
} from "@workspace/db";
import {
  UpdateJuniorParticipantParams,
  UpdateJuniorParticipantBody,
  MergeJuniorParticipantParams,
  MergeJuniorParticipantBody,
} from "@workspace/api-zod";
import { requireAdmin, type RequestWithAdmin } from "../middlewares/require-admin";
import { juniorEditRateLimiter, juniorMergeRateLimiter } from "../middlewares/rate-limit";
import { getTenantId } from "../middlewares/tenant-context";
import {
  journal,
  adminName,
  recomputeParticipantMetadata,
  renameClubLines,
} from "../lib/junior-admin-helpers";
import {
  juniorParticipantKey,
  tenantJuniorMatchIds,
  tenantJuniorPremiershipIds,
} from "../lib/junior-participant-scope";
import { planJuniorParticipantPatch, patchWithdrawsPhoto } from "../lib/junior-privacy";
import { withdrawJuniorPhotos } from "../lib/junior-photos";

/**
 * Juniors admin — participant profile corrections and duplicate merges.
 *
 * `PATCH /juniors/participants/:id` (display name / privacy / privacy override),
 * `GET /juniors/privacy-overrides` (the club's active overrides) and
 * `POST /juniors/participants/:id/merge` (absorb a duplicate PlayHQ GUID into
 * its keeper, recorded in junior_participant_merges so the ETL re-applies it).
 * See routes/juniors-admin.ts for the write-through + journal model. Mounted
 * there.
 */
const router: IRouter = Router();

/** Admin shape of a participant: full name and every privacy fact (KTD12, ADR-007). */
export function adminParticipant(p: typeof juniorParticipantsTable.$inferSelect) {
  return {
    participantId: p.participantId,
    displayName: p.displayName ?? "",
    isPrivate: p.isPrivate,
    privacyOverride: p.privacyOverride,
    privacyOverrideBy: p.privacyOverrideBy,
    privacyOverrideAt: p.privacyOverrideAt?.toISOString() ?? null,
    photoWithheld: p.photoWithheld,
    photoWithheldBy: p.photoWithheldBy,
    photoWithheldAt: p.photoWithheldAt?.toISOString() ?? null,
  };
}

// ---------------------------------------------------------------------------
// GET /juniors/privacy-overrides — the club's players named publicly although
// PlayHQ (or an admin) marked them private. Admin only, this tenant only.
// ---------------------------------------------------------------------------
router.get(
  "/juniors/privacy-overrides",
  requireAdmin,
  async (req: RequestWithAdmin, res): Promise<void> => {
    const rows = await db
      .select()
      .from(juniorParticipantsTable)
      .where(
        and(
          eq(juniorParticipantsTable.tenantId, getTenantId(req)),
          eq(juniorParticipantsTable.isPrivate, true),
          eq(juniorParticipantsTable.privacyOverride, true),
        ),
      )
      .orderBy(asc(juniorParticipantsTable.displayName));
    res.json(rows.map(adminParticipant));
  },
);

// ---------------------------------------------------------------------------
// PATCH /juniors/participants/:id — display name / privacy corrections, and the
// privacy override (KTD12): an admin may name a private player publicly. The
// override records who set it and when, and is journalled like every correction.
// It can only be switched ON for a player who is currently private — an override
// set in advance would silently name a child the moment PlayHQ marks them private —
// and making the player public clears it in the same journalled patch.
// ---------------------------------------------------------------------------

router.patch(
  "/juniors/participants/:id",
  requireAdmin,
  juniorEditRateLimiter,
  async (req: RequestWithAdmin, res): Promise<void> => {
    const params = UpdateJuniorParticipantParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateJuniorParticipantBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const [participant] = await db
      .select()
      .from(juniorParticipantsTable)
      .where(juniorParticipantKey(tenantId, params.data.id));
    if (!participant) {
      res.status(404).json({ error: "Participant not found" });
      return;
    }

    // An override is only ever switched on for a private player, and is cleared in the
    // same journalled patch when the player becomes public (junior-privacy.ts).
    const plan = planJuniorParticipantPatch(participant, body.data, adminName(req), new Date());
    if (!plan.ok) {
      res.status(400).json({ error: plan.error });
      return;
    }
    const { set, patch, prev } = plan;
    if (Object.keys(set).length === 0) {
      res.json(adminParticipant(participant));
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(juniorParticipantsTable)
        .set(set)
        .where(juniorParticipantKey(tenantId, participant.participantId))
        .returning();
      // A display-name change flows onto the participant's stored line names
      // so scorecards/rosters keep matching the directory — on this club's
      // matches only (another club's junior with the same GUID keeps theirs).
      // Journalled via the participant patch only — the ETL re-apply refreshes
      // line names from the participant row the same way.
      if (body.data.displayName !== undefined) {
        await renameClubLines(tx, tenantId, participant.participantId, body.data.displayName);
      }
      await journal(tx, {
        tenantId,
        targetTable: "junior_participants",
        targetId: participant.participantId,
        op: "update",
        patch,
        prevValues: prev,
        participantId: participant.participantId,
        createdBy: adminName(req),
      });
      return row;
    });

    // The player is no longer allowed a photo (consent withheld, or made private):
    // their photo comes off every open card now, not at the next sweep (R6, ADR-007).
    if (patchWithdrawsPhoto(participant, set)) {
      const outcome = await withdrawJuniorPhotos(tenantId, participant.participantId);
      req.log.info(
        { tenantId, participantId: participant.participantId, ...outcome },
        "junior photo withdrawn from cards",
      );
    }

    res.json(adminParticipant(updated));
  },
);

// ---------------------------------------------------------------------------
// POST /juniors/participants/:id/merge — absorb a duplicate junior profile
//
// PlayHQ occasionally minted two participant GUIDs for the same child. This
// PERMANENTLY merges the duplicate (:id) into the keeper: every junior line
// is reassigned, the duplicate profile row is deleted, and the merge is
// recorded in junior_participant_merges so the juniors ETL re-applies it
// after every full-replace reload (step 7) — without that record the dump
// would silently resurrect the duplicate. The map stays FLAT: absorbing a
// GUID that is itself a keeper re-points its merge rows to the new keeper.
// Requesting a keeper that has itself been merged away returns 409 with the
// canonical keeper rather than silently redirecting the merge.
// ---------------------------------------------------------------------------

router.post(
  "/juniors/participants/:id/merge",
  requireAdmin,
  juniorMergeRateLimiter,
  async (req: RequestWithAdmin, res): Promise<void> => {
    const params = MergeJuniorParticipantParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = MergeJuniorParticipantBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const duplicateId = params.data.id;
    const keeperId = body.data.keeperParticipantId;
    if (duplicateId === keeperId) {
      res.status(400).json({ error: "Cannot merge a profile into itself" });
      return;
    }
    const tenantId = getTenantId(req);

    try {
      const result = await db.transaction(async (tx) => {
        const [dup] = await tx
          .select()
          .from(juniorParticipantsTable)
          .where(juniorParticipantKey(tenantId, duplicateId));
        if (!dup) throw new Error("__DUP_NOT_FOUND__");
        const [keeper] = await tx
          .select()
          .from(juniorParticipantsTable)
          .where(juniorParticipantKey(tenantId, keeperId));
        if (!keeper) {
          // A missing keeper that is a recorded duplicate means the client is
          // stale — refuse with the canonical keeper instead of silently
          // merging into a profile the admin never looked at.
          const [merged] = await tx
            .select({
              keeper: juniorParticipantMergesTable.keeperParticipantId,
            })
            .from(juniorParticipantMergesTable)
            .where(
              and(
                eq(juniorParticipantMergesTable.tenantId, tenantId),
                eq(juniorParticipantMergesTable.duplicateParticipantId, keeperId),
              ),
            );
          if (merged) {
            const err = new Error("__KEEPER_MERGED_AWAY__") as Error & {
              canonicalKeeper?: string;
            };
            err.canonicalKeeper = merged.keeper;
            throw err;
          }
          throw new Error("__KEEPER_NOT_FOUND__");
        }

        // Reassign every junior line from the duplicate to the keeper, on
        // this club's matches only: another club's junior with the same GUID
        // is a different row and is never touched. The HH flag is untouched —
        // a line carrying this GUID is the same human whichever side of the
        // card it sits on.
        const batting = await tx
          .update(juniorMatchBattingTable)
          .set({ participantId: keeperId })
          .where(
            and(
              inArray(juniorMatchBattingTable.matchId, tenantJuniorMatchIds(tenantId)),
              eq(juniorMatchBattingTable.participantId, duplicateId),
            ),
          )
          .returning({ id: juniorMatchBattingTable.id });
        const bowling = await tx
          .update(juniorMatchBowlingTable)
          .set({ participantId: keeperId })
          .where(
            and(
              inArray(juniorMatchBowlingTable.matchId, tenantJuniorMatchIds(tenantId)),
              eq(juniorMatchBowlingTable.participantId, duplicateId),
            ),
          )
          .returning({ id: juniorMatchBowlingTable.id });
        const rosters = await tx
          .update(juniorMatchRostersTable)
          .set({ participantId: keeperId })
          .where(
            and(
              inArray(juniorMatchRostersTable.matchId, tenantJuniorMatchIds(tenantId)),
              eq(juniorMatchRostersTable.participantId, duplicateId),
            ),
          )
          .returning({ id: juniorMatchRostersTable.id });

        // Same-match roster duplicates cannot double-count Games (canonical
        // figure is COUNT(DISTINCT match_id)) but are deduped for tidiness.
        const dedupedRes = await tx.execute(sql`
          DELETE FROM junior_match_rosters a
          USING junior_match_rosters b, junior_matches m
          WHERE a.participant_id = ${keeperId}
            AND b.participant_id = ${keeperId}
            AND a.match_id = b.match_id
            AND a.id > b.id
            AND m.id = a.match_id
            AND m.tenant_id = ${tenantId}
        `);
        const rostersDeduped = Number(
          (dedupedRes as unknown as { rowCount?: number }).rowCount ?? 0,
        );

        const premPlayers = await tx
          .update(juniorPremiershipPlayersTable)
          .set({ participantId: keeperId })
          .where(
            and(
              inArray(
                juniorPremiershipPlayersTable.premiershipId,
                tenantJuniorPremiershipIds(tenantId),
              ),
              eq(juniorPremiershipPlayersTable.participantId, duplicateId),
            ),
          )
          .returning({ id: juniorPremiershipPlayersTable.id });
        await tx.execute(sql`
          DELETE FROM junior_premiership_players a
          USING junior_premiership_players b, junior_premierships pr
          WHERE a.participant_id = ${keeperId}
            AND b.participant_id = ${keeperId}
            AND a.premiership_id = b.premiership_id
            AND a.id > b.id
            AND pr.id = a.premiership_id
            AND pr.tenant_id = ${tenantId}
        `);
        const officeBearers = await tx
          .update(juniorOfficeBearersTable)
          .set({ participantId: keeperId })
          .where(
            and(
              eq(juniorOfficeBearersTable.participantId, duplicateId),
              eq(juniorOfficeBearersTable.tenantId, tenantId),
            ),
          )
          .returning({ id: juniorOfficeBearersTable.id });
        // Junior award winners and runners-up (awards night Phase 7) follow the
        // keeper too; a winner linked to both profiles keeps the keeper once.
        await tx.execute(sql`
          UPDATE junior_award_winners
          SET participant_ids = ARRAY(
            SELECT s.pid FROM (
              SELECT CASE WHEN lower(u.p) = lower(${duplicateId}) THEN ${keeperId} ELSE u.p END AS pid,
                     min(u.ord) AS ord
              FROM unnest(participant_ids) WITH ORDINALITY AS u(p, ord)
              GROUP BY 1
            ) s ORDER BY s.ord
          )
          WHERE tenant_id = ${tenantId}
            AND EXISTS (SELECT 1 FROM unnest(participant_ids) AS x(p) WHERE lower(x.p) = lower(${duplicateId}))
        `);
        await tx.execute(sql`
          UPDATE junior_award_nominees SET participant_id = ${keeperId}
          WHERE tenant_id = ${tenantId} AND lower(participant_id) = lower(${duplicateId})
        `);

        // Keeper's directory name flows onto its (now combined) HH lines so
        // scorecards keep matching the directory — mirrors the rename
        // propagation in PATCH /juniors/participants/:id.
        if (keeper.displayName) {
          await renameClubLines(tx, tenantId, keeperId, keeper.displayName);
        }

        // The duplicate's photos (its own and the ones it is tagged in) move to
        // the keeper; a photo already tagged with both keeps one tag. Kept
        // apart from the consent rule: the flag below decides if they show.
        await tx.execute(sql`
          DELETE FROM junior_photo_participants d
          WHERE d.tenant_id = ${tenantId} AND lower(d.participant_id) = lower(${duplicateId})
            AND EXISTS (
              SELECT 1 FROM junior_photo_participants k
              WHERE k.tenant_id = ${tenantId} AND k.photo_id = d.photo_id
                AND lower(k.participant_id) = lower(${keeperId})
            )
        `);
        await tx.execute(sql`
          UPDATE junior_photo_participants SET participant_id = ${keeperId}
          WHERE tenant_id = ${tenantId} AND lower(participant_id) = lower(${duplicateId})
        `);
        await tx.execute(sql`
          UPDATE junior_photos SET participant_id = ${keeperId}, is_default = false
          WHERE tenant_id = ${tenantId} AND lower(participant_id) = lower(${duplicateId})
        `);

        // Carry the senior cross-link (keeper's own wins), privacy and the
        // photo-withheld flag (both sticky: if either side was private or had
        // its photo withheld, the keeper is too).
        const photoWithheld = keeper.photoWithheld || dup.photoWithheld;
        const withheldFrom = keeper.photoWithheld ? keeper : dup;
        const [updatedKeeper] = await tx
          .update(juniorParticipantsTable)
          .set({
            seniorPlayerId: keeper.seniorPlayerId ?? dup.seniorPlayerId,
            isPrivate: keeper.isPrivate || dup.isPrivate,
            photoWithheld,
            ...(photoWithheld
              ? {
                  photoWithheldBy: withheldFrom.photoWithheldBy,
                  photoWithheldAt: withheldFrom.photoWithheldAt,
                }
              : {}),
          })
          .where(juniorParticipantKey(tenantId, keeperId))
          .returning();

        await recomputeParticipantMetadata(tx, tenantId, keeperId);

        // Snapshot then delete the absorbed profile row (this club's only).
        await tx.delete(juniorParticipantsTable).where(juniorParticipantKey(tenantId, duplicateId));

        // Keep the map flat: earlier merges that pointed at the duplicate now
        // point at the new keeper.
        await tx
          .update(juniorParticipantMergesTable)
          .set({ keeperParticipantId: keeperId })
          .where(
            and(
              eq(juniorParticipantMergesTable.tenantId, tenantId),
              eq(juniorParticipantMergesTable.keeperParticipantId, duplicateId),
            ),
          );

        await tx.insert(juniorParticipantMergesTable).values({
          tenantId,
          duplicateParticipantId: duplicateId,
          keeperParticipantId: keeperId,
          duplicateRow: {
            participant_id: dup.participantId,
            display_name: dup.displayName,
            is_private: dup.isPrivate,
            scorecard_lines: dup.scorecardLines,
            roster_appearances: dup.rosterAppearances,
            first_season: dup.firstSeason,
            last_season: dup.lastSeason,
            teams: dup.teams,
            senior_player_id: dup.seniorPlayerId,
          },
          createdBy: adminName(req),
        });

        return {
          keeper: updatedKeeper,
          counts: {
            batting: batting.length,
            bowling: bowling.length,
            rosters: rosters.length,
            rostersDeduped,
            premiershipPlayers: premPlayers.length,
            officeBearers: officeBearers.length,
          },
        };
      });

      res.json({
        keeperParticipantId: result.keeper.participantId,
        duplicateParticipantId: duplicateId,
        displayName: result.keeper.displayName ?? "",
        isPrivate: result.keeper.isPrivate,
        seniorPlayerId: result.keeper.seniorPlayerId,
        reassigned: result.counts,
      });
    } catch (err) {
      const e = err as Error & { canonicalKeeper?: string };
      if (e.message === "__DUP_NOT_FOUND__") {
        res.status(404).json({ error: "Duplicate participant not found" });
        return;
      }
      if (e.message === "__KEEPER_NOT_FOUND__") {
        res.status(404).json({ error: "Keeper participant not found" });
        return;
      }
      if (e.message === "__KEEPER_MERGED_AWAY__") {
        res.status(409).json({
          error:
            "The requested keeper has itself been merged away — retry with the canonical keeper",
          canonicalKeeperParticipantId: e.canonicalKeeper,
        });
        return;
      }
      throw err;
    }
  },
);

export default router;
