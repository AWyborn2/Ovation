import { Router, type IRouter, type Request } from "express";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  db,
  awardPresentationsTable,
  awardsTable,
  awardVoteCountsTable,
  awardWinnersTable,
} from "@workspace/db";
import {
  DeleteVoteCountParams,
  FinaliseVoteCountBody,
  FinaliseVoteCountParams,
  ListAwardsNightAchievementsParams,
  ListVoteCountMatchesParams,
  SetVoteCountRoundMatchesBody,
  SetVoteCountRoundMatchesParams,
  ListVoteCountsQueryParams,
  ParseVoteCountFileParams,
  SaveVoteCountBody,
  SaveVoteCountParams,
} from "@workspace/api-zod";
import { seasonAllRoundLine } from "@workspace/scorecard/stat-awards";
import { cleanVoteName, voteCountTable } from "@workspace/scorecard/vote-count";
import { requireAdmin } from "../middlewares/require-admin";
import { requireEntitlement } from "../middlewares/require-entitlement";
import { adminWriteRateLimiter } from "../middlewares/rate-limit";
import { getTenantId } from "../middlewares/tenant-context";
import { shirtNumberFileUpload, type MulterRequest } from "../lib/import-upload";
import { withAwardRecipients } from "../lib/award-recipients";
import { replaceSeasonNominees, replaceSeasonWinners } from "../lib/award-presentation";
import { defaultPlayerPhotos, stampSeasonWinners } from "../lib/award-record";
import { seasonAchievements } from "../lib/award-season-feats";
import { gradeSeasonLines, type SeasonStatLine } from "../lib/stat-awards";
import { readVoteCountFile, VoteCountFileError } from "../lib/vote-count-upload";
import { countMatches, matchOptionLabel, withRoundLinks } from "../lib/vote-count-links";

/**
 * Vote counts (awards night part 2): a club uploads its own count spreadsheet
 * for an award, checks the preview, saves it per grade, and the awards night
 * announces it round by round. Admin only and tenant-scoped throughout; a
 * count is never public (the room hears it on the night).
 */
const router: IRouter = Router();

async function ownAward(tenantId: number, id: number) {
  const [award] = await db
    .select()
    .from(awardsTable)
    .where(and(eq(awardsTable.id, id), eq(awardsTable.tenantId, tenantId)));
  return award;
}

async function ownCount(tenantId: number, id: number) {
  const [count] = await db
    .select()
    .from(awardVoteCountsTable)
    .where(and(eq(awardVoteCountsTable.id, id), eq(awardVoteCountsTable.tenantId, tenantId)));
  return count;
}

router.post(
  "/awards/:id/vote-counts/parse",
  requireAdmin,
  adminWriteRateLimiter,
  shirtNumberFileUpload,
  async (req: Request, res): Promise<void> => {
    const params = ParseVoteCountFileParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!(await ownAward(getTenantId(req), params.data.id))) {
      res.status(404).json({ error: "Award not found" });
      return;
    }
    const file = (req as MulterRequest).file;
    if (!file) {
      res.status(400).json({ error: "Missing file field" });
      return;
    }
    try {
      res.json(await readVoteCountFile(file.buffer, file.originalname));
    } catch (e) {
      if (e instanceof VoteCountFileError) {
        res.status(400).json({ error: e.message });
        return;
      }
      throw e;
    }
  },
);

router.put(
  "/awards/:id/vote-counts",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = SaveVoteCountParams.safeParse(req.params);
    const body = SaveVoteCountBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const award = await ownAward(tenantId, params.data.id);
    if (!award) {
      res.status(404).json({ error: "Award not found" });
      return;
    }
    if (award.mechanism !== "count") {
      res.status(409).json({ error: "This award is not decided by a vote count." });
      return;
    }
    // "a grade" replaces the saved "A Grade" count, not a second one beside it.
    const typed = body.data.grade.trim();
    const sameSeason = await db
      .select({ grade: awardVoteCountsTable.grade })
      .from(awardVoteCountsTable)
      .where(
        and(
          eq(awardVoteCountsTable.awardId, award.id),
          eq(awardVoteCountsTable.season, body.data.season),
        ),
      );
    const grade =
      sameSeason.find((c) => c.grade.toLowerCase() === typed.toLowerCase())?.grade ?? typed;
    const rounds = body.data.rounds.map((r) => r.trim());
    const rows = body.data.rows.map((r) => ({ name: cleanVoteName(r.name), votes: r.votes }));
    if (grade === "" || rows.some((r) => r.name === "" || r.votes.length !== rounds.length)) {
      res.status(400).json({ error: "Every player needs a name and one entry per round." });
      return;
    }
    // A corrected upload keeps the club's own match picks while the rounds are
    // the same; new rounds start again from their headings.
    const [before] = await db
      .select({
        rounds: awardVoteCountsTable.rounds,
        roundMatches: awardVoteCountsTable.roundMatches,
      })
      .from(awardVoteCountsTable)
      .where(
        and(
          eq(awardVoteCountsTable.awardId, award.id),
          eq(awardVoteCountsTable.season, body.data.season),
          eq(awardVoteCountsTable.grade, grade),
        ),
      );
    const roundMatches =
      before && JSON.stringify(before.rounds) === JSON.stringify(rounds)
        ? before.roundMatches
        : null;
    const [saved] = await db
      .insert(awardVoteCountsTable)
      .values({ tenantId, awardId: award.id, season: body.data.season, grade, rounds, rows })
      .onConflictDoUpdate({
        target: [
          awardVoteCountsTable.awardId,
          awardVoteCountsTable.season,
          awardVoteCountsTable.grade,
        ],
        set: { rounds, rows, roundMatches, updatedAt: new Date() },
      })
      .returning();
    const [linked] = await withRoundLinks(tenantId, [saved!]);
    res.json({ ...linked, awardTitle: award.title });
  },
);

router.get("/award-vote-counts", requireAdmin, async (req, res): Promise<void> => {
  const query = ListVoteCountsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const rows = await db
    .select({ count: awardVoteCountsTable, awardTitle: awardsTable.title })
    .from(awardVoteCountsTable)
    .innerJoin(awardsTable, eq(awardsTable.id, awardVoteCountsTable.awardId))
    .where(
      and(
        eq(awardVoteCountsTable.tenantId, getTenantId(req)),
        eq(awardVoteCountsTable.season, query.data.season),
        query.data.awardId == null
          ? undefined
          : eq(awardVoteCountsTable.awardId, query.data.awardId),
      ),
    )
    .orderBy(asc(awardsTable.displayOrder), asc(awardVoteCountsTable.id));
  const linked = await withRoundLinks(
    getTenantId(req),
    rows.map((r) => ({ ...r.count, awardTitle: r.awardTitle })),
  );
  res.set("Cache-Control", "no-store").json(linked);
});

// The matches a count's rounds can be linked to: the club's own, in the
// count's grade and season.
router.get("/award-vote-counts/:countId/matches", requireAdmin, async (req, res): Promise<void> => {
  const params = ListVoteCountMatchesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  const count = await ownCount(tenantId, params.data.countId);
  if (!count) {
    res.status(404).json({ error: "Vote count not found" });
    return;
  }
  const matches = await countMatches(tenantId, count.grade, count.season);
  res
    .set("Cache-Control", "no-store")
    .json(matches.map((m) => ({ id: m.id, label: matchOptionLabel(m) })));
});

router.put(
  "/award-vote-counts/:countId/round-matches",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = SetVoteCountRoundMatchesParams.safeParse(req.params);
    const body = SetVoteCountRoundMatchesBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const count = await ownCount(tenantId, params.data.countId);
    if (!count) {
      res.status(404).json({ error: "Vote count not found" });
      return;
    }
    const picks = body.data.matchIds;
    if (picks.length !== count.rounds.length) {
      res.status(400).json({ error: "Send one entry per round." });
      return;
    }
    // Only this club's own matches for the count's grade and season.
    const own = new Set((await countMatches(tenantId, count.grade, count.season)).map((m) => m.id));
    if (picks.some((id) => id != null && id !== 0 && !own.has(id))) {
      res.status(422).json({ error: "That match isn't one of this club's for the grade." });
      return;
    }
    const roundMatches = picks.every((id) => id == null) ? null : picks;
    const [saved] = await db
      .update(awardVoteCountsTable)
      .set({ roundMatches, updatedAt: new Date() })
      .where(eq(awardVoteCountsTable.id, count.id))
      .returning();
    const [award] = await db
      .select({ title: awardsTable.title })
      .from(awardsTable)
      .where(eq(awardsTable.id, count.awardId));
    const [linked] = await withRoundLinks(tenantId, [saved!]);
    res.json({ ...linked, awardTitle: award?.title ?? "" });
  },
);

router.delete(
  "/award-vote-counts/:countId",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = DeleteVoteCountParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const count = await ownCount(getTenantId(req), params.data.countId);
    if (!count) {
      res.status(404).json({ error: "Vote count not found" });
      return;
    }
    await db.delete(awardVoteCountsTable).where(eq(awardVoteCountsTable.id, count.id));
    res.sendStatus(204);
  },
);

const key = (name: string) => cleanVoteName(name).toLowerCase();

/** How many runners-up are kept as nominees for the awards night. */
const RUNNERS_UP = 2;

router.post(
  "/award-vote-counts/:countId/finalise",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = FinaliseVoteCountParams.safeParse(req.params);
    const body = FinaliseVoteCountBody.safeParse(req.body ?? {});
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const count = await ownCount(tenantId, params.data.countId);
    const award = count ? await ownAward(tenantId, count.awardId) : undefined;
    if (!count || !award) {
      res.status(404).json({ error: "Vote count not found" });
      return;
    }
    if (award.mechanism !== "count") {
      res.status(409).json({ error: "This award is not decided by a vote count." });
      return;
    }
    const table = voteCountTable(count.rows);
    let winners = table.filter((r) => r.total === table[0]?.total);
    if (body.data.names && body.data.names.length > 0) {
      const wanted = [...new Set(body.data.names.map(key))];
      const picked = wanted.map((k) => table.find((r) => key(r.name) === k));
      if (picked.some((p) => !p)) {
        res.status(422).json({ error: "That player is not on this count." });
        return;
      }
      winners = picked as typeof table;
    }
    if (winners.length === 0) {
      res.status(422).json({ error: "This count has no votes." });
      return;
    }

    // The count holds names only. A name that matches exactly one player of the
    // grade's season links the winner to them, for their photo and season
    // figures. No match, or two players with that name: the name alone.
    let lines: SeasonStatLine[] = [];
    try {
      lines = await gradeSeasonLines(tenantId, count.grade, count.season, true);
    } catch {
      lines = []; // a label that is not one of the club's grades
    }
    const lineOf = (name: string) => {
      const found = lines.filter(
        (l) => !l.hidden && l.playerId != null && key(l.name) === key(name),
      );
      return found.length === 1 ? found[0] : undefined;
    };
    const linked = winners.map((w) => ({ ...w, line: lineOf(w.name) }));
    const photoOf = await defaultPlayerPhotos(
      tenantId,
      linked.flatMap((w) => (w.line?.playerId == null ? [] : [w.line.playerId])),
    );
    const taken = new Set(winners.map((w) => key(w.name)));
    // The next places, with players level on votes sharing one (and all kept).
    const rest = table.filter((r) => !taken.has(key(r.name)) && r.total > 0);
    const cut = rest[RUNNERS_UP - 1]?.total ?? 0;
    const runnersUp = rest
      .filter((r) => r.total >= cut)
      .slice(0, 8)
      .map((r) => ({
        playerId: lineOf(r.name)?.playerId ?? null,
        name: r.name,
        points: r.total,
        placing: winners.length + 1 + rest.filter((o) => o.total > r.total).length,
      }));

    await db.transaction(async (tx) => {
      await replaceSeasonWinners(
        tx,
        award,
        count.season,
        linked.map((w) => ({
          playerId: w.line?.playerId ?? null,
          name: w.name,
          published: award.published,
        })),
      );
      await stampSeasonWinners(
        tx,
        award,
        count.season,
        linked.map((w) => ({
          statLine: w.line
            ? `${w.total} votes · ${seasonAllRoundLine(w.line)}`
            : `${w.total} votes`,
          photoUrl: w.line?.playerId == null ? null : (photoOf.get(w.line.playerId) ?? null),
        })),
      );
      await replaceSeasonNominees(
        tx,
        award,
        count.season,
        runnersUp,
        (points) => `${points} votes`,
      );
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
    res.json({ ...award, winners: await withAwardRecipients(tenantId, rows) });
  },
);

// The season's centuries, five wicket hauls and hat-tricks for a deck, to add
// as achievement slides. Admin only; the deck must be this club's.
router.get("/awards-nights/:id/achievements", requireAdmin, async (req, res): Promise<void> => {
  const params = ListAwardsNightAchievementsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  const [deck] = await db
    .select({ season: awardPresentationsTable.season })
    .from(awardPresentationsTable)
    .where(
      and(
        eq(awardPresentationsTable.tenantId, tenantId),
        eq(awardPresentationsTable.id, params.data.id),
      ),
    );
  if (!deck) {
    res.status(404).json({ error: "Awards night not found" });
    return;
  }
  res.set("Cache-Control", "no-store").json(await seasonAchievements(tenantId, deck.season));
});

export default router;
