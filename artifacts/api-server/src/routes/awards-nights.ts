import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  awardsTable,
  awardWinnersTable,
  awardNomineesTable,
  awardPresentationsTable,
  playerImagesTable,
  sponsorsTable,
  type AwardPresentationRow,
} from "@workspace/db";
import {
  CreateAwardsNightBody,
  GetAwardsNightParams,
  UpdateAwardsNightParams,
  UpdateAwardsNightBody,
  DeleteAwardsNightParams,
  RebuildAwardsNightParams,
} from "@workspace/api-zod";
import {
  AWARD_SLIDE_TYPES,
  awardsNightWarnings,
  buildAwardsNightSlides,
  type AwardsNightAwardState,
  type AwardsNightSlide,
} from "@workspace/scorecard/awards-night";
import { requireAdmin } from "../middlewares/require-admin";
import { requireEntitlement } from "../middlewares/require-entitlement";
import { getTenantId } from "../middlewares/tenant-context";
import { getTenantBrand } from "../lib/tenant-brand";
import { winnerPlayerIds } from "../lib/award-recipients";
import { seasonLabel } from "../lib/grades-helpers";
import { resolveActivePackId } from "@workspace/scorecard/queued-carousel";

/**
 * Awards night slide shows (plan 2026-12-23-001, Phase 2). Admin-only and
 * tenant-scoped throughout: every read and write filters on the request's
 * tenant, and a slide may only point at this club's own awards. Nothing here
 * is public; the presenter link (Phase 4) is the only way a deck is shown.
 */
const router: IRouter = Router();

/** The club's awards plus what the builder and warnings need for one season. */
async function seasonAwards(tenantId: number, season: number) {
  const awards = await db.select().from(awardsTable).where(eq(awardsTable.tenantId, tenantId));
  const ids = awards.map((a) => a.id);
  if (ids.length === 0) {
    return {
      awards,
      winners: [] as (typeof awardWinnersTable.$inferSelect)[],
      nomineeAwardIds: new Set<number>(),
    };
  }
  const [winners, nominees] = await Promise.all([
    db
      .select()
      .from(awardWinnersTable)
      .where(
        and(
          eq(awardWinnersTable.tenantId, tenantId),
          eq(awardWinnersTable.season, season),
          inArray(awardWinnersTable.awardId, ids),
        ),
      ),
    db
      .select({ awardId: awardNomineesTable.awardId })
      .from(awardNomineesTable)
      .where(
        and(
          eq(awardNomineesTable.tenantId, tenantId),
          eq(awardNomineesTable.season, season),
          inArray(awardNomineesTable.awardId, ids),
        ),
      ),
  ]);
  return { awards, winners, nomineeAwardIds: new Set(nominees.map((n) => n.awardId)) };
}

async function buildSlides(tenantId: number, season: number): Promise<AwardsNightSlide[]> {
  const [{ awards, winners, nomineeAwardIds }, brand, sponsors] = await Promise.all([
    seasonAwards(tenantId, season),
    getTenantBrand(tenantId),
    db
      .select({ id: sponsorsTable.id })
      .from(sponsorsTable)
      .where(eq(sponsorsTable.tenantId, tenantId))
      .limit(1),
  ]);
  const winnerAwardIds = new Set(winners.map((w) => w.awardId));
  // Only awards that belong on the night: published ones, and any with a
  // winner or runner-up this season. Retired drafts stay out.
  const onTheNight = awards.filter(
    (a) => a.published || winnerAwardIds.has(a.id) || nomineeAwardIds.has(a.id),
  );
  return buildAwardsNightSlides(
    onTheNight.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      displayOrder: a.displayOrder,
      hasNominees: nomineeAwardIds.has(a.id),
    })),
    { clubName: brand.name, seasonLabel: seasonLabel(season), hasSponsors: sponsors.length > 0 },
  );
}

/** The deck as the API returns it, with its warnings worked out fresh. */
async function present(row: AwardPresentationRow) {
  const { awards, winners } = await seasonAwards(row.tenantId, row.season);
  const linked = [...new Set(winners.flatMap((w) => winnerPlayerIds(w)))];
  const withPhotos = new Set(
    linked.length === 0
      ? []
      : (
          await db
            .select({ playerId: playerImagesTable.playerId })
            .from(playerImagesTable)
            .where(
              and(
                eq(playerImagesTable.tenantId, row.tenantId),
                inArray(playerImagesTable.playerId, linked),
              ),
            )
        ).map((r) => r.playerId),
  );
  const states: AwardsNightAwardState[] = awards.map((a) => ({
    id: a.id,
    title: a.title,
    awardPublished: a.published,
    winners: winners
      .filter((w) => w.awardId === a.id)
      .map((w) => ({
        name: w.name,
        published: w.published,
        citation: w.citation,
        photoUrl: w.photoUrl,
        hasDefaultPhoto: winnerPlayerIds(w).some((id) => withPhotos.has(id)),
      })),
  }));
  const slides = row.slides as AwardsNightSlide[];
  return {
    id: row.id,
    season: row.season,
    title: row.title,
    eventDate: row.eventDate,
    venue: row.venue,
    status: row.status as "draft" | "ready" | "presented" | "published",
    packId: row.packId,
    slides,
    warnings: awardsNightWarnings(slides, states, row.status),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function tenantDeck(tenantId: number, id: number) {
  const [row] = await db
    .select()
    .from(awardPresentationsTable)
    .where(and(eq(awardPresentationsTable.tenantId, tenantId), eq(awardPresentationsTable.id, id)));
  return row;
}

function bad(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

/**
 * Slide ids are unique, and no slide names another club's award. An award id
 * that no longer exists (deleted since) is allowed: the deck still saves and
 * the builder warns about that slide. Returns the slides with any award id
 * dropped from slide types that don't show an award.
 */
async function checkSlides(
  tenantId: number,
  slides: readonly AwardsNightSlide[],
): Promise<AwardsNightSlide[]> {
  const ids = slides.map((s) => s.id);
  if (new Set(ids).size !== ids.length) throw bad(400, "Each slide needs its own id.");
  const clean = slides.map((s) => (AWARD_SLIDE_TYPES.has(s.type) ? s : { ...s, awardId: null }));
  const awardIds = [...new Set(clean.flatMap((s) => (s.awardId == null ? [] : [s.awardId])))];
  if (awardIds.length === 0) return clean;
  // Serial ids are never reused, so an id that exists for another club can
  // only be that club's award.
  const foreign = await db
    .select({ id: awardsTable.id })
    .from(awardsTable)
    .where(and(ne(awardsTable.tenantId, tenantId), inArray(awardsTable.id, awardIds)))
    .limit(1);
  if (foreign.length > 0) {
    throw bad(422, "A slide points at an award that isn't one of this club's awards.");
  }
  return clean;
}

/** Statuses an admin can set here: only between draft and ready, and only from them. */
const EDITABLE_STATUSES = new Set(["draft", "ready"]);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

router.get("/awards-nights", requireAdmin, async (req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(awardPresentationsTable)
    .where(eq(awardPresentationsTable.tenantId, getTenantId(req)))
    .orderBy(desc(awardPresentationsTable.season), desc(awardPresentationsTable.updatedAt));
  res.json(
    rows.map((r) => ({
      id: r.id,
      season: r.season,
      title: r.title,
      status: r.status,
      eventDate: r.eventDate,
      slideCount: r.slides.length,
      updatedAt: r.updatedAt.toISOString(),
    })),
  );
});

router.post(
  "/awards-nights",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const body = CreateAwardsNightBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const { season } = body.data;
    const title =
      body.data.title?.trim() ||
      `${(await getTenantBrand(tenantId)).name} ${seasonLabel(season)} Awards Night`;
    const [row] = await db
      .insert(awardPresentationsTable)
      .values({ tenantId, season, title, slides: await buildSlides(tenantId, season) })
      .returning();
    res.status(201).json(await present(row));
  },
);

router.get("/awards-nights/:id", requireAdmin, async (req, res): Promise<void> => {
  const params = GetAwardsNightParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const row = await tenantDeck(getTenantId(req), params.data.id);
  if (!row) {
    res.status(404).json({ error: "Awards night not found" });
    return;
  }
  res.json(await present(row));
});

router.patch(
  "/awards-nights/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = UpdateAwardsNightParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateAwardsNightBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    if (Object.keys(body.data).length === 0) {
      res.status(400).json({ error: "Nothing to update" });
      return;
    }
    const tenantId = getTenantId(req);
    const d = body.data;
    // The event date is a calendar date: take the YYYY-MM-DD the client sent,
    // never a Date converted through UTC (Perth would lose a day).
    const rawDate = (req.body as { eventDate?: unknown }).eventDate;
    if (d.eventDate != null && !(typeof rawDate === "string" && DATE_ONLY.test(rawDate))) {
      res.status(400).json({ error: "eventDate must be a date like 2027-03-20" });
      return;
    }
    const existing = await tenantDeck(tenantId, params.data.id);
    if (!existing) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    // Presenting and publishing are their own steps: a presented or published
    // night can't be moved back to draft or ready here (that would revive an
    // old presenter link in Phase 4).
    if (d.status !== undefined && !EDITABLE_STATUSES.has(existing.status)) {
      res
        .status(409)
        .json({ error: "This awards night has been presented; its status can't change here." });
      return;
    }
    const slides = d.slides ? await checkSlides(tenantId, d.slides) : undefined;
    const [row] = await db
      .update(awardPresentationsTable)
      .set({
        ...(d.title === undefined ? {} : { title: d.title.trim() }),
        // Stored exactly as sent (checked YYYY-MM-DD above).
        ...(d.eventDate === undefined
          ? {}
          : { eventDate: d.eventDate == null ? null : (rawDate as string) }),
        ...(d.venue === undefined ? {} : { venue: d.venue?.trim() || null }),
        ...(d.status === undefined ? {} : { status: d.status }),
        // Only a known Social Studio look (unknown ids fall back to the default).
        ...(d.packId === undefined
          ? {}
          : { packId: d.packId ? resolveActivePackId(d.packId) : null }),
        ...(slides === undefined ? {} : { slides }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(awardPresentationsTable.tenantId, tenantId),
          eq(awardPresentationsTable.id, params.data.id),
        ),
      )
      .returning();
    if (!row) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    res.json(await present(row));
  },
);

router.post(
  "/awards-nights/:id/rebuild",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = RebuildAwardsNightParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const current = await tenantDeck(tenantId, params.data.id);
    if (!current) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    const [row] = await db
      .update(awardPresentationsTable)
      .set({ slides: await buildSlides(tenantId, current.season), updatedAt: new Date() })
      .where(
        and(
          eq(awardPresentationsTable.tenantId, tenantId),
          eq(awardPresentationsTable.id, current.id),
        ),
      )
      .returning();
    if (!row) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    res.json(await present(row));
  },
);

router.delete(
  "/awards-nights/:id",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = DeleteAwardsNightParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [row] = await db
      .delete(awardPresentationsTable)
      .where(
        and(
          eq(awardPresentationsTable.tenantId, getTenantId(req)),
          eq(awardPresentationsTable.id, params.data.id),
        ),
      )
      .returning();
    if (!row) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    res.sendStatus(204);
  },
);

export default router;
