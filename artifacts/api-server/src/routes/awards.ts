import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, awardsTable, awardWinnersTable, awardNomineesTable } from "@workspace/db";
import {
  CreateAwardBody,
  UpdateAwardBody,
  UpdateAwardParams,
  DeleteAwardParams,
  CreateAwardWinnerBody,
  CreateAwardWinnerParams,
  UpdateAwardWinnerBody,
  UpdateAwardWinnerParams,
  DeleteAwardWinnerParams,
  ListAwardNomineesParams,
  CreateAwardNomineeParams,
  CreateAwardNomineeBody,
  UpdateAwardNomineeParams,
  UpdateAwardNomineeBody,
  DeleteAwardNomineeParams,
} from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/require-admin";
import { requireEntitlement } from "../middlewares/require-entitlement";
import { getTenantId } from "../middlewares/tenant-context";
import {
  patchWinnerLinks,
  validateWinnerLinks,
  withAwardRecipients,
} from "../lib/award-recipients";
import { assertPlayerInTenantSpace } from "../lib/curated-player-space";
import { assertPhotoInTenant, assertSponsorInTenant } from "../lib/award-presentation";
import { statAwardRuleProblem, type StatAwardRule } from "@workspace/scorecard/stat-awards";

const router: IRouter = Router();

/**
 * The rule to store for an award: a checked rule for a stat award (required),
 * null for every other kind. A string is the problem to send back.
 */
function statRuleFor(
  mechanism: string,
  rule: StatAwardRule | null | undefined,
): StatAwardRule | null | string {
  if (mechanism !== "stat") return null;
  if (!rule) return "A stat award needs its rule.";
  return statAwardRuleProblem(rule) ?? rule;
}

async function loadWinners(tenantId: number, awardIds: number[], publishedOnly: boolean) {
  const where = publishedOnly
    ? and(inArray(awardWinnersTable.awardId, awardIds), eq(awardWinnersTable.published, true))
    : inArray(awardWinnersTable.awardId, awardIds);
  const rows = await db
    .select()
    .from(awardWinnersTable)
    .where(and(eq(awardWinnersTable.tenantId, tenantId), where))
    .orderBy(
      desc(awardWinnersTable.season),
      asc(awardWinnersTable.displayOrder),
      asc(awardWinnersTable.id),
    );
  const enriched = await withAwardRecipients(tenantId, rows, publishedOnly);
  const byAward = new Map<number, typeof enriched>();
  for (const r of enriched) {
    if (!byAward.has(r.awardId)) byAward.set(r.awardId, []);
    byAward.get(r.awardId)!.push(r);
  }
  return byAward;
}

// Public: only published awards, with only their published winners.
router.get("/awards", async (req, res): Promise<void> => {
  const awards = await db
    .select()
    .from(awardsTable)
    .where(and(eq(awardsTable.tenantId, getTenantId(req)), eq(awardsTable.published, true)))
    .orderBy(asc(awardsTable.displayOrder), asc(awardsTable.id));

  const byAward = await loadWinners(
    getTenantId(req),
    awards.map((a) => a.id),
    true,
  );
  res.json(awards.map((a) => ({ ...a, winners: byAward.get(a.id) ?? [] })));
});

// Admin: every award (incl. drafts) with every winner (incl. unpublished) —
// scoped to the requesting tenant so one club's console never lists another's.
router.get("/admin/awards", requireAdmin, async (req, res): Promise<void> => {
  const awards = await db
    .select()
    .from(awardsTable)
    .where(eq(awardsTable.tenantId, getTenantId(req)))
    .orderBy(asc(awardsTable.displayOrder), asc(awardsTable.id));

  const byAward = await loadWinners(
    getTenantId(req),
    awards.map((a) => a.id),
    false,
  );
  res.json(awards.map((a) => ({ ...a, winners: byAward.get(a.id) ?? [] })));
});

router.post(
  "/awards",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const parsed = CreateAwardBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    await assertSponsorInTenant(getTenantId(req), parsed.data.sponsorId);
    const mechanism = parsed.data.mechanism ?? "manual";
    const statRule = statRuleFor(mechanism, parsed.data.statRule);
    if (typeof statRule === "string") {
      res.status(400).json({ error: statRule });
      return;
    }
    const [row] = await db
      .insert(awardsTable)
      .values({
        tenantId: getTenantId(req),
        key: parsed.data.key,
        title: parsed.data.title,
        description: parsed.data.description ?? "",
        displayOrder: parsed.data.displayOrder ?? 0,
        votingEnabled: parsed.data.votingEnabled ?? false,
        mechanism,
        statRule,
        published: parsed.data.published ?? false,
        pointsGrade: parsed.data.pointsGrade ?? null,
        grade: parsed.data.grade ?? null,
        category: parsed.data.category ?? null,
        sponsorId: parsed.data.sponsorId ?? null,
        presenterName: parsed.data.presenterName ?? null,
      })
      .returning();
    res.status(201).json({ ...row, winners: [] });
  },
);

router.patch(
  "/awards/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = UpdateAwardParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateAwardBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    await assertSponsorInTenant(getTenantId(req), body.data.sponsorId);
    const patch: Partial<typeof awardsTable.$inferInsert> = { ...body.data };
    if (body.data.mechanism !== undefined || body.data.statRule !== undefined) {
      const [current] = await db
        .select({ mechanism: awardsTable.mechanism, statRule: awardsTable.statRule })
        .from(awardsTable)
        .where(and(eq(awardsTable.tenantId, getTenantId(req)), eq(awardsTable.id, params.data.id)));
      if (!current) {
        res.status(404).json({ error: "Award not found" });
        return;
      }
      const statRule = statRuleFor(
        body.data.mechanism ?? current.mechanism,
        body.data.statRule === undefined
          ? (current.statRule as StatAwardRule | null)
          : body.data.statRule,
      );
      if (typeof statRule === "string") {
        res.status(400).json({ error: statRule });
        return;
      }
      patch.statRule = statRule;
    }
    const [row] = await db
      .update(awardsTable)
      .set(patch)
      .where(and(eq(awardsTable.tenantId, getTenantId(req)), eq(awardsTable.id, params.data.id)))
      .returning();
    if (!row) {
      res.status(404).json({ error: "Award not found" });
      return;
    }
    const byAward = await loadWinners(getTenantId(req), [row.id], false);
    res.json({ ...row, winners: byAward.get(row.id) ?? [] });
  },
);

router.delete(
  "/awards/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = DeleteAwardParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [row] = await db
      .delete(awardsTable)
      .where(and(eq(awardsTable.tenantId, getTenantId(req)), eq(awardsTable.id, params.data.id)))
      .returning();
    if (!row) {
      res.status(404).json({ error: "Award not found" });
      return;
    }
    res.sendStatus(204);
  },
);

router.post(
  "/awards/:id/winners",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = CreateAwardWinnerParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = CreateAwardWinnerBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const [award] = await db
      .select()
      .from(awardsTable)
      .where(and(eq(awardsTable.tenantId, tenantId), eq(awardsTable.id, params.data.id)));
    if (!award) {
      res.status(404).json({ error: "Award not found" });
      return;
    }
    const ids = patchWinnerLinks(body.data) ?? [];
    await validateWinnerLinks(tenantId, ids);
    await assertPhotoInTenant(tenantId, body.data.photoUrl);
    const [row] = await db
      .insert(awardWinnersTable)
      .values({
        tenantId,
        awardId: params.data.id,
        season: body.data.season,
        playerId: ids[0] ?? null,
        playerIds: ids,
        name: body.data.name,
        displayOrder: body.data.displayOrder ?? 0,
        published: body.data.published ?? true,
        citation: body.data.citation ?? "",
        photoUrl: body.data.photoUrl || null,
        statLineOverride: body.data.statLineOverride ?? null,
      })
      .returning();
    res.status(201).json((await withAwardRecipients(tenantId, [row]))[0]);
  },
);

router.patch(
  "/award-winners/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = UpdateAwardWinnerParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateAwardWinnerBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const where = and(
      eq(awardWinnersTable.tenantId, tenantId),
      eq(awardWinnersTable.id, params.data.id),
    );
    const row = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(awardWinnersTable).where(where).for("update");
      if (!current) return undefined;
      const ids = patchWinnerLinks(body.data, current);
      if (ids !== undefined) await validateWinnerLinks(tenantId, ids);
      await assertPhotoInTenant(tenantId, body.data.photoUrl);
      const { playerId: _legacy, playerIds: _links, ...rest } = body.data;
      const fields = rest.photoUrl === "" ? { ...rest, photoUrl: null } : rest;
      const [updated] = await tx
        .update(awardWinnersTable)
        .set({
          ...fields,
          ...(ids === undefined ? {} : { playerIds: ids, playerId: ids[0] ?? null }),
        })
        .where(where)
        .returning();
      return updated;
    });
    if (!row) {
      res.status(404).json({ error: "Winner not found" });
      return;
    }
    res.json((await withAwardRecipients(tenantId, [row]))[0]);
  },
);

router.delete(
  "/award-winners/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = DeleteAwardWinnerParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [row] = await db
      .delete(awardWinnersTable)
      .where(
        and(
          eq(awardWinnersTable.tenantId, getTenantId(req)),
          eq(awardWinnersTable.id, params.data.id),
        ),
      )
      .returning();
    if (!row) {
      res.status(404).json({ error: "Winner not found" });
      return;
    }
    res.sendStatus(204);
  },
);

// ---- Runners-up and nominees (awards night, plan 2026-12-23-001 U0c/U1a) ----
// Admin-only: award_nominees is never read by a public honour roll.

function serializeNominee(n: typeof awardNomineesTable.$inferSelect) {
  return {
    id: n.id,
    awardId: n.awardId,
    season: n.season,
    placing: n.placing,
    playerId: n.playerId,
    name: n.name,
    scoreLabel: n.scoreLabel,
  };
}

async function tenantAward(tenantId: number, awardId: number) {
  const [award] = await db
    .select({ id: awardsTable.id })
    .from(awardsTable)
    .where(and(eq(awardsTable.tenantId, tenantId), eq(awardsTable.id, awardId)));
  return award;
}

router.get("/awards/:id/nominees", requireAdmin, async (req, res): Promise<void> => {
  const params = ListAwardNomineesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  if (!(await tenantAward(tenantId, params.data.id))) {
    res.status(404).json({ error: "Award not found" });
    return;
  }
  const rows = await db
    .select()
    .from(awardNomineesTable)
    .where(
      and(
        eq(awardNomineesTable.tenantId, tenantId),
        eq(awardNomineesTable.awardId, params.data.id),
      ),
    )
    .orderBy(
      desc(awardNomineesTable.season),
      asc(awardNomineesTable.placing),
      asc(awardNomineesTable.id),
    );
  res.json(rows.map(serializeNominee));
});

router.post(
  "/awards/:id/nominees",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = CreateAwardNomineeParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = CreateAwardNomineeBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    if (!(await tenantAward(tenantId, params.data.id))) {
      res.status(404).json({ error: "Award not found" });
      return;
    }
    await assertPlayerInTenantSpace(tenantId, body.data.playerId);
    const [row] = await db
      .insert(awardNomineesTable)
      .values({
        tenantId,
        awardId: params.data.id,
        season: body.data.season,
        placing: body.data.placing,
        playerId: body.data.playerId ?? null,
        name: body.data.name,
        scoreLabel: body.data.scoreLabel ?? null,
      })
      .returning();
    res.status(201).json(serializeNominee(row));
  },
);

router.patch(
  "/award-nominees/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = UpdateAwardNomineeParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateAwardNomineeBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    if (Object.keys(body.data).length === 0) {
      res.status(400).json({ error: "Nothing to update" });
      return;
    }
    const tenantId = getTenantId(req);
    await assertPlayerInTenantSpace(tenantId, body.data.playerId);
    const [row] = await db
      .update(awardNomineesTable)
      .set(body.data)
      .where(
        and(eq(awardNomineesTable.tenantId, tenantId), eq(awardNomineesTable.id, params.data.id)),
      )
      .returning();
    if (!row) {
      res.status(404).json({ error: "Nominee not found" });
      return;
    }
    res.json(serializeNominee(row));
  },
);

router.delete(
  "/award-nominees/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = DeleteAwardNomineeParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [row] = await db
      .delete(awardNomineesTable)
      .where(
        and(
          eq(awardNomineesTable.tenantId, getTenantId(req)),
          eq(awardNomineesTable.id, params.data.id),
        ),
      )
      .returning();
    if (!row) {
      res.status(404).json({ error: "Nominee not found" });
      return;
    }
    res.sendStatus(204);
  },
);

export default router;
