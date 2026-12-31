import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  awardsTable,
  awardWinnersTable,
  awardNomineesTable,
  awardPresentationsTable,
  playerImagesTable,
  socialDraftsTable,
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
  CreateAwardsNightPresenterLinkParams,
  RevokeAwardsNightPresenterLinkParams,
  GetAwardsNightShowParams,
  GetAwardsNightShowByTokenParams,
  PublishAwardsNightParams,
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
import { awardsNightShowRateLimiter } from "../middlewares/rate-limit";
import { getTenantBrand } from "../lib/tenant-brand";
import { upsertDraftByKey } from "../lib/draft-upsert";
import { playerPath } from "../lib/roundup";
import { FILL_IN_ID_FLOOR } from "../lib/club-overlay";
import { getRequestEntitlements } from "../lib/tenant";
import { perthDate } from "../lib/availability-grades";
import { isJuniorGradeLabel } from "@workspace/scorecard";
import { winnerPlayerIds } from "../lib/award-recipients";
import { assertPhotoInTenant } from "../lib/award-presentation";
import { seasonLabel } from "../lib/grades-helpers";
import { resolveActivePackId } from "@workspace/scorecard/queued-carousel";

/**
 * Awards night slide shows (plan 2026-12-23-001, Phase 2). Admin-only and
 * tenant-scoped throughout: every read and write filters on the request's
 * tenant, and a slide may only point at this club's own awards. Nothing here
 * is public; the presenter link (Phase 4) is the only way a deck is shown.
 */
const router: IRouter = Router();

// Admin replies carry the presenter link's code and unannounced winners:
// never cached by a browser or a proxy.
router.use("/awards-nights", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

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
    presenterToken: row.presenterToken,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Statuses the secret presenter link serves; a draft is for rehearsal only. */
const SHOWABLE = new Set(["ready", "presented"]);

/** A long random code for the presenter link: 192 bits, URL-safe. */
function newPresenterToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * The full-screen show for one deck (Phase 4): the slides to show, and for the
 * awards those slides name only what they print. No player ids, no other
 * awards, no other season, and no deck id: the public link serves exactly this.
 */
async function showFor(row: AwardPresentationRow) {
  const slides = (row.slides as AwardsNightSlide[]).filter((s) => !s.skip);
  const awardIds = [
    ...new Set(slides.map((s) => s.awardId).filter((id): id is number => id != null)),
  ];
  const [awards, winners, nominees] =
    awardIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          db
            .select()
            .from(awardsTable)
            .where(and(eq(awardsTable.tenantId, row.tenantId), inArray(awardsTable.id, awardIds))),
          db
            .select()
            .from(awardWinnersTable)
            .where(
              and(
                eq(awardWinnersTable.tenantId, row.tenantId),
                eq(awardWinnersTable.season, row.season),
                inArray(awardWinnersTable.awardId, awardIds),
              ),
            ),
          db
            .select()
            .from(awardNomineesTable)
            .where(
              and(
                eq(awardNomineesTable.tenantId, row.tenantId),
                eq(awardNomineesTable.season, row.season),
                inArray(awardNomineesTable.awardId, awardIds),
              ),
            ),
        ]);
  // A nominees or reveal slide whose award is gone (deleted, or never this
  // club's) has nothing to show: leave it out rather than draw a blank.
  const found = new Set(awards.map((a) => a.id));
  return {
    title: row.title,
    season: row.season,
    eventDate: row.eventDate,
    venue: row.venue,
    status: row.status as "draft" | "ready" | "presented" | "published",
    slides: slides.filter((s) => !AWARD_SLIDE_TYPES.has(s.type) || found.has(s.awardId ?? -1)),
    awards: awards.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      sponsorId: a.sponsorId,
      presenterName: a.presenterName,
      winners: winners
        .filter((w) => w.awardId === a.id)
        .map((w) => ({
          id: w.id,
          season: w.season,
          name: w.name,
          displayOrder: w.displayOrder,
          citation: w.citation,
          photoUrl: w.photoUrl,
          statLineOverride: w.statLineOverride,
        })),
      nominees: nominees
        .filter((n) => n.awardId === a.id)
        .sort((x, y) => x.placing - y.placing)
        .map((n) => ({ season: n.season, placing: n.placing, name: n.name })),
    })),
  };
}

/** Winners before the reveal: never cached by a browser or a proxy. */
function noStore(res: Response) {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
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
/** Slides whose content is a snapshot in `data` (a vote round, an achievement). */
const DATA_SLIDE_TYPES = new Set<string>(["voteRound", "achievement"]);
const MAX_SLIDE_DATA_CHARS = 12_000;

async function checkSlides(
  tenantId: number,
  slides: readonly AwardsNightSlide[],
): Promise<AwardsNightSlide[]> {
  const ids = slides.map((s) => s.id);
  if (new Set(ids).size !== ids.length) throw bad(400, "Each slide needs its own id.");
  const clean = slides.map((s) => {
    const base = AWARD_SLIDE_TYPES.has(s.type) ? s : { ...s, awardId: null };
    // Only snapshot slides carry data, and a snapshot is small.
    if (!DATA_SLIDE_TYPES.has(s.type)) return { ...base, data: null };
    if (JSON.stringify(s.data ?? null).length > MAX_SLIDE_DATA_CHARS) {
      throw bad(400, "A slide holds too much to save. Remove it and add it again.");
    }
    return base;
  });
  // An achievement's photo is one of this club's own photos, like a winner's.
  for (const s of clean) {
    const photo = s.type === "achievement" ? s.data?.photoUrl : null;
    if (photo != null && typeof photo !== "string") throw bad(400, "That photo can't be used.");
    if (typeof photo === "string") await assertPhotoInTenant(tenantId, photo);
  }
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

// The secret presenter link: make (or replace) it, or turn it off. A new code
// stops the old one at once, so a leaked link is fixed with one click.
async function setPresenterToken(req: Request, res: Response, id: number, token: string | null) {
  const [row] = await db
    .update(awardPresentationsTable)
    .set({ presenterToken: token, updatedAt: new Date() })
    .where(
      and(
        eq(awardPresentationsTable.tenantId, getTenantId(req)),
        eq(awardPresentationsTable.id, id),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: "Awards night not found" });
    return;
  }
  noStore(res);
  res.json(await present(row));
}

router.post(
  "/awards-nights/:id/presenter-link",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = CreateAwardsNightPresenterLinkParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    await setPresenterToken(req, res, params.data.id, newPresenterToken());
  },
);

router.delete(
  "/awards-nights/:id/presenter-link",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = RevokeAwardsNightPresenterLinkParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    await setPresenterToken(req, res, params.data.id, null);
  },
);

/**
 * The award winner card a winner's post starts from: the award, season and
 * group over the winner's name, a line about them (the stat line, else a short
 * citation) and their award photo. The admin edits it in the Social Studio
 * queue before anything posts.
 */
export function winnerCard(
  award: { title: string; category: string | null },
  winner: {
    name: string;
    citation: string;
    statLineOverride: string | null;
    photoUrl: string | null;
  },
  season: number,
) {
  const citation = winner.citation.trim();
  const line =
    winner.statLineOverride?.trim() || (citation && citation.length <= 140 ? citation : "");
  return {
    kind: "awardWinner",
    awardTitle: award.title,
    seasonLabel: seasonLabel(season),
    playerName: winner.name,
    category: award.category ?? null,
    line: line || null,
    // The photo travels on the draft (`photo`), not in the card input: clearing
    // it in the queue must really clear it.
    photoUrl: null,
  };
}

// After the night: publish the winners of every award revealed on it (and
// those awards), mark the night published, and draft one announcement per
// winner for review. Safe to repeat; nothing posts by itself.
router.post(
  "/awards-nights/:id/publish",
  requireAdmin,
  requireEntitlement("curation"),
  async (req, res): Promise<void> => {
    const params = PublishAwardsNightParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const tenantId = getTenantId(req);
    const deck = await tenantDeck(tenantId, params.data.id);
    if (!deck) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    if (deck.status === "draft") {
      res.status(409).json({ error: "Mark the night Ready before publishing its results." });
      return;
    }
    // Never before the night: one early click would put every winner online.
    if (deck.eventDate && perthDate(new Date()) < deck.eventDate) {
      res.status(409).json({
        error: `The night is on ${deck.eventDate}. Publish the results after it.`,
      });
      return;
    }
    const revealed = [
      ...new Set(
        (deck.slides as AwardsNightSlide[])
          .filter((s) => s.type === "reveal" && !s.skip && s.awardId != null)
          .map((s) => s.awardId as number),
      ),
    ];
    const awards =
      revealed.length === 0
        ? []
        : await db
            .select()
            .from(awardsTable)
            .where(and(eq(awardsTable.tenantId, tenantId), inArray(awardsTable.id, revealed)));
    const awardIds = awards.map((a) => a.id);
    const winners =
      awardIds.length === 0
        ? []
        : await db
            .select()
            .from(awardWinnersTable)
            .where(
              and(
                eq(awardWinnersTable.tenantId, tenantId),
                eq(awardWinnersTable.season, deck.season),
                inArray(awardWinnersTable.awardId, awardIds),
              ),
            );
    // Only awards with a winner go public: an empty award stays as it was.
    const withWinner = new Set(winners.map((w) => w.awardId));
    const awardsToPublish = awards
      .filter((a) => !a.published && withWinner.has(a.id))
      .map((a) => a.id);
    const winnersToPublish = winners.filter((w) => !w.published).map((w) => w.id);

    const row = await db.transaction(async (tx) => {
      if (winnersToPublish.length > 0) {
        await tx
          .update(awardWinnersTable)
          .set({ published: true })
          .where(
            and(
              eq(awardWinnersTable.tenantId, tenantId),
              inArray(awardWinnersTable.id, winnersToPublish),
            ),
          );
      }
      if (awardsToPublish.length > 0) {
        await tx
          .update(awardsTable)
          .set({ published: true })
          .where(and(eq(awardsTable.tenantId, tenantId), inArray(awardsTable.id, awardsToPublish)));
      }
      const [updated] = await tx
        .update(awardPresentationsTable)
        .set({ status: "published", updatedAt: new Date() })
        .where(
          and(
            eq(awardPresentationsTable.tenantId, tenantId),
            eq(awardPresentationsTable.id, deck.id),
          ),
        )
        .returning();
      return updated;
    });

    // The drafts come after the publish is saved: a failed draft never undoes it,
    // and a repeat run fills in what's missing (each draft has a fixed key). A
    // post the admin dismissed stays dismissed. Junior awards get no post: a
    // child's name and photo follow the junior rules, which an announcement
    // drafted here would skip. No drafts for a plan without Social Studio.
    let draftsCreated = 0;
    const { entitlements } = await getRequestEntitlements(req);
    const dismissed = new Set(
      entitlements.socialStudio && winners.length > 0
        ? (
            await db
              .select({ key: socialDraftsTable.sourceKey })
              .from(socialDraftsTable)
              .where(
                and(
                  eq(socialDraftsTable.tenantId, tenantId),
                  eq(socialDraftsTable.status, "dismissed"),
                  inArray(
                    socialDraftsTable.sourceKey,
                    winners.map((w) => `awards-night:${deck.id}:winner:${w.id}`),
                  ),
                ),
              )
          ).map((r) => r.key)
        : [],
    );
    const byId = new Map(awards.map((a) => [a.id, a]));
    const ordered = [...winners].sort(
      (a, b) =>
        revealed.indexOf(a.awardId) - revealed.indexOf(b.awardId) ||
        a.displayOrder - b.displayOrder,
    );
    for (const w of entitlements.socialStudio ? ordered : []) {
      const award = byId.get(w.awardId);
      if (!award || isJuniorGradeLabel(award.grade)) continue;
      const sourceKey = `awards-night:${deck.id}:winner:${w.id}`;
      if (dismissed.has(sourceKey)) continue;
      // The winner's own player (never a fill-in), if one is linked.
      const playerId = winnerPlayerIds(w).find((id) => id < FILL_IN_ID_FLOOR) ?? null;
      try {
        const result = await upsertDraftByKey({
          tenantId,
          engine: "awards",
          family: "achievements",
          sourceKey,
          cardInput: winnerCard(award, w, deck.season),
          // The post links to the winner's page when there is one. The link is
          // also how a later photo re-pick finds the player again.
          appPath: playerId != null ? playerPath(playerId) : "/honour-boards?tab=awards",
          playerId,
          // The photo the admin chose for the award: a manual choice, so no
          // automatic re-pick ever replaces it.
          ...(w.photoUrl ? { photo: { url: w.photoUrl, source: "manual" as const } } : {}),
          season: deck.season,
          // Never posts by itself: an admin approves every one.
          autoReady: false,
        });
        if (result.action === "inserted") draftsCreated++;
      } catch (err) {
        req.log.warn({ err, winnerId: w.id }, "awards night winner draft failed");
      }
    }

    if (!row) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    res.json({
      night: await present(row),
      winnersPublished: winnersToPublish.length,
      awardsPublished: awardsToPublish.length,
      draftsCreated,
    });
  },
);

// Rehearsal: the same show, at any status, for the club's admins.
router.get("/awards-nights/:id/show", requireAdmin, async (req, res): Promise<void> => {
  const params = GetAwardsNightShowParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const row = await tenantDeck(getTenantId(req), params.data.id);
  if (!row) {
    res.status(404).json({ error: "Awards night not found" });
    return;
  }
  noStore(res);
  res.json(await showFor(row));
});

// The night itself: no sign-in, the secret code is the key. Only this club's
// decks, only while ready or presented; everything else is the same 404.
router.get(
  "/awards-night-show/:token",
  awardsNightShowRateLimiter,
  async (req, res): Promise<void> => {
    noStore(res);
    const params = GetAwardsNightShowByTokenParams.safeParse(req.params);
    if (!params.success || params.data.token.length < 20) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    // Matched in SQL on the unique index: a timing attack on a 192-bit random
    // code through a btree lookup is not practical.
    const [row] = await db
      .select()
      .from(awardPresentationsTable)
      .where(
        and(
          eq(awardPresentationsTable.tenantId, getTenantId(req)),
          eq(awardPresentationsTable.presenterToken, params.data.token),
        ),
      );
    if (!row || !SHOWABLE.has(row.status)) {
      res.status(404).json({ error: "Awards night not found" });
      return;
    }
    res.json(await showFor(row));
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
