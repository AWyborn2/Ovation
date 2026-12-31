import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, awardsTable, awardWinnersTable, playerImagesTable } from "@workspace/db";
import {
  GetStatAwardLeaderboardParams,
  GetStatAwardLeaderboardQueryParams,
  FinaliseStatAwardParams,
  FinaliseStatAwardBody,
} from "@workspace/api-zod";
import { isGeneratedStatLine, type StatAwardRule } from "@workspace/scorecard/stat-awards";
import { requireAdmin } from "../middlewares/require-admin";
import { requireEntitlement } from "../middlewares/require-entitlement";
import { getTenantId } from "../middlewares/tenant-context";
import { withAwardRecipients } from "../lib/award-recipients";
import { assertPlayerInTenantSpace } from "../lib/curated-player-space";
import { replaceSeasonNominees, replaceSeasonWinners } from "../lib/award-presentation";
import { statAwardBoard, type KeyedCandidate } from "../lib/stat-awards";

/**
 * Stat awards (awards night part 2): batting and bowling awards decided from
 * a grade's season figures under the club's qualifying rules. Admin only and
 * tenant-scoped: an award is always looked up with the requesting club's id.
 */
const router: IRouter = Router();

/** The club's stat award, ready to rank, or the reason it can't be. */
type Loaded =
  | { status: 404 | 409; error: string }
  | { award: typeof awardsTable.$inferSelect; grade: string; rule: StatAwardRule };

async function loadStatAward(tenantId: number, id: number): Promise<Loaded> {
  const [award] = await db
    .select()
    .from(awardsTable)
    .where(and(eq(awardsTable.id, id), eq(awardsTable.tenantId, tenantId)));
  if (!award) return { status: 404, error: "Award not found" };
  if (award.mechanism !== "stat") {
    return { status: 409, error: "This award is not decided from stats." };
  }
  if (!award.pointsGrade || !award.statRule) {
    return { status: 409, error: "Set the award's grade and rule first." };
  }
  return { award, grade: award.pointsGrade, rule: award.statRule as StatAwardRule };
}

router.get("/awards/:id/stat-leaderboard", requireAdmin, async (req, res): Promise<void> => {
  const params = GetStatAwardLeaderboardParams.safeParse(req.params);
  const query = GetStatAwardLeaderboardQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const found = await loadStatAward(getTenantId(req), params.data.id);
  if ("error" in found) {
    res.status(found.status).json({ error: found.error });
    return;
  }
  const board = await statAwardBoard(
    found.award.tenantId,
    found.grade,
    query.data.season,
    found.rule,
  );
  res.set("Cache-Control", "no-store").json({
    awardId: found.award.id,
    season: query.data.season,
    grade: found.grade,
    rule: found.rule,
    ...board,
  });
});

/** How many runners-up are kept as nominees for the awards night. */
const RUNNERS_UP = 2;

router.post(
  "/awards/:id/stat-finalise",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = FinaliseStatAwardParams.safeParse(req.params);
    const body = FinaliseStatAwardBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const found = await loadStatAward(getTenantId(req), params.data.id);
    if ("error" in found) {
      res.status(found.status).json({ error: found.error });
      return;
    }
    const { award, grade, rule } = found;
    const season = body.data.season;
    if (season < 1800 || season > 3000) {
      res.status(400).json({ error: "That season is out of range." });
      return;
    }
    const board = await statAwardBoard(award.tenantId, grade, season, rule);

    // The winners: the admin's picks from the list, else the suggestion.
    let winners: KeyedCandidate[];
    if (body.data.candidateKeys && body.data.candidateKeys.length > 0) {
      const byKey = new Map(board.candidates.map((c) => [c.key, c]));
      const picked = [...new Set(body.data.candidateKeys)].map((k) => byKey.get(k));
      if (picked.some((c) => !c)) {
        res.status(422).json({ error: "That player is not on this award's list." });
        return;
      }
      winners = picked as KeyedCandidate[];
    } else {
      winners = board.candidates.filter((c) => c.suggested);
    }
    if (winners.length === 0) {
      res.status(409).json({ error: "Nobody qualifies, so there is no winner to record." });
      return;
    }
    await assertPlayerInTenantSpace(
      award.tenantId,
      winners.flatMap((w) => (w.playerId == null ? [] : [w.playerId])),
    );

    // Runners-up for the nominees slide: the next players down the group the
    // winner came from. A player outside it (one game at 90.00, say) is never
    // announced as a runner-up. Level players share a place.
    const taken = new Set(winners.map((w) => w.key));
    const next = board.candidates
      .filter((c) => !taken.has(c.key) && c.inPool && c.value != null)
      .slice(0, RUNNERS_UP);
    const runnersUp = next.map((c, i) => {
      const prev = next[i - 1];
      return {
        playerId: c.playerId,
        name: c.name,
        points: i,
        placing: winners.length + 1 + (prev && prev.place === c.place ? i - 1 : i),
        label: c.valueLabel,
      };
    });

    // Each linked winner's own photo (their default, else their first), so the
    // slide shows them without an admin picking one. No photo: name only.
    const winnerIds = winners.flatMap((w) => (w.playerId == null ? [] : [w.playerId]));
    const images =
      winnerIds.length === 0
        ? []
        : await db
            .select({
              playerId: playerImagesTable.playerId,
              imageUrl: playerImagesTable.imageUrl,
            })
            .from(playerImagesTable)
            .where(
              and(
                eq(playerImagesTable.tenantId, award.tenantId),
                inArray(playerImagesTable.playerId, winnerIds),
              ),
            )
            .orderBy(
              desc(playerImagesTable.isDefault),
              asc(playerImagesTable.sortOrder),
              asc(playerImagesTable.id),
            );
    const photoOf = new Map<number, string>();
    for (const i of images) if (!photoOf.has(i.playerId)) photoOf.set(i.playerId, i.imageUrl);

    // One transaction: winners, stat lines and runners-up change together.
    // Recording again (a late scorecard, a correction) replaces the winners and
    // refreshes a stat line this route wrote, but keeps a citation, a photo or
    // a stat line in the admin's own words.
    await db.transaction(async (tx) => {
      await replaceSeasonWinners(
        tx,
        award,
        season,
        winners.map((w) => ({ playerId: w.playerId, name: w.name, published: award.published })),
      );
      // The rows just written, in the winners' order: each is updated by its
      // own id, so two unlinked winners who share a name keep their own line.
      const written = await tx
        .select()
        .from(awardWinnersTable)
        .where(and(eq(awardWinnersTable.awardId, award.id), eq(awardWinnersTable.season, season)))
        .orderBy(asc(awardWinnersTable.displayOrder), asc(awardWinnersTable.id));
      for (const [i, w] of winners.entries()) {
        const row = written[i];
        if (!row) continue;
        const line = row.statLineOverride;
        const photo = w.playerId == null ? undefined : photoOf.get(w.playerId);
        const set = {
          ...(line == null || isGeneratedStatLine(line) ? { statLineOverride: w.statLine } : {}),
          ...(photo && row.photoUrl == null ? { photoUrl: photo } : {}),
        };
        if (Object.keys(set).length > 0) {
          await tx.update(awardWinnersTable).set(set).where(eq(awardWinnersTable.id, row.id));
        }
      }
      await replaceSeasonNominees(tx, award, season, runnersUp, (i) => runnersUp[i]?.label ?? "");
    });

    const rows = await db
      .select()
      .from(awardWinnersTable)
      .where(eq(awardWinnersTable.awardId, award.id))
      .orderBy(
        desc(awardWinnersTable.season),
        asc(awardWinnersTable.displayOrder),
        asc(awardWinnersTable.id),
      );
    res.json({ ...award, winners: await withAwardRecipients(award.tenantId, rows) });
  },
);

export default router;
