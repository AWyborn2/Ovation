/**
 * Junior awards night slide shows (plan 2026-12-23-001, Phase 7c). The junior
 * twin of `awards-nights.ts`, kept COMPLETELY SEPARATE (juniors isolation): it
 * reads only `junior_award*` tables, a junior deck may only name junior awards,
 * and its presenter link lives in its own table, so a senior link can never
 * open a junior show (or the reverse).
 *
 * It answers in the same shapes as the senior decks (AwardsNight,
 * AwardsNightShow), so the shared builder, player and downloads draw it
 * unchanged. Child privacy (Ash's decisions, 24/12/2026), applied on every
 * read by `lib/junior-awards`:
 *   - the show and the admin's deck carry each winner's full name, a private
 *     child as "Private Player";
 *   - a slide photo only while it passes the junior photo consent rule, else
 *     approved junior stock, else none;
 *   - publishing puts winners on the public junior honour board only (public
 *     names there) and drafts no social posts.
 */
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  juniorAwardsTable,
  juniorAwardWinnersTable,
  juniorAwardNomineesTable,
  juniorAwardPresentationsTable,
  sponsorsTable,
  type JuniorAwardPresentationRow,
  type JuniorAwardRow,
} from "@workspace/db";
import {
  CreateJuniorAwardsNightBody,
  GetJuniorAwardsNightParams,
  UpdateJuniorAwardsNightParams,
  UpdateJuniorAwardsNightBody,
  DeleteJuniorAwardsNightParams,
  RebuildJuniorAwardsNightParams,
  CreateJuniorAwardsNightPresenterLinkParams,
  RevokeJuniorAwardsNightPresenterLinkParams,
  GetJuniorAwardsNightShowParams,
  GetJuniorAwardsNightShowByTokenParams,
  PublishJuniorAwardsNightParams,
} from "@workspace/api-zod";
import {
  AWARD_SLIDE_TYPES,
  awardsNightWarnings,
  buildAwardsNightSlides,
  type AwardsNightAwardState,
  type AwardsNightSlide,
} from "@workspace/scorecard/awards-night";
import { resolveActivePackId } from "@workspace/scorecard/queued-carousel";
import { requireAdmin } from "../middlewares/require-admin";
import { requireEntitlement } from "../middlewares/require-entitlement";
import { getTenantId } from "../middlewares/tenant-context";
import { juniorAwardsNightShowRateLimiter } from "../middlewares/rate-limit";
import { getTenantBrand } from "../lib/tenant-brand";
import { perthDate } from "../lib/availability-grades";
import { seasonLabel } from "../lib/grades-helpers";
import { juniorAwardPhotoUrls, juniorRoomName, loadJuniorAwardFacts } from "../lib/junior-awards";
import { loadWithheldJuniorNames, redactJuniorText } from "../lib/junior-name-redaction";

const router: IRouter = Router();

const NOT_FOUND = "Junior awards night not found";
const write = [requireAdmin, requireEntitlement("curation")] as const;

// Admin replies carry the presenter link's code and unannounced winners.
router.use(["/juniors/awards-nights", "/juniors/awards-night-show"], (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  next();
});

/** How a junior award groups on the night: its category, else its age group. */
const groupOf = (a: JuniorAwardRow) => a.category ?? a.ageGroup ?? null;

/** The club's junior awards plus this season's winners and which awards have runners-up. */
async function seasonAwards(tenantId: number, season: number) {
  const awards = await db
    .select()
    .from(juniorAwardsTable)
    .where(eq(juniorAwardsTable.tenantId, tenantId));
  const ids = awards.map((a) => a.id);
  if (ids.length === 0) {
    return {
      awards,
      winners: [] as (typeof juniorAwardWinnersTable.$inferSelect)[],
      nomineeAwardIds: new Set<number>(),
    };
  }
  const [winners, nominees] = await Promise.all([
    db
      .select()
      .from(juniorAwardWinnersTable)
      .where(
        and(
          eq(juniorAwardWinnersTable.tenantId, tenantId),
          eq(juniorAwardWinnersTable.season, season),
          inArray(juniorAwardWinnersTable.awardId, ids),
        ),
      ),
    db
      .select({ awardId: juniorAwardNomineesTable.awardId })
      .from(juniorAwardNomineesTable)
      .where(
        and(
          eq(juniorAwardNomineesTable.tenantId, tenantId),
          eq(juniorAwardNomineesTable.season, season),
          inArray(juniorAwardNomineesTable.awardId, ids),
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
  const onTheNight = awards.filter(
    (a) => a.published || winnerAwardIds.has(a.id) || nomineeAwardIds.has(a.id),
  );
  return buildAwardsNightSlides(
    onTheNight.map((a) => ({
      id: a.id,
      title: a.title,
      category: groupOf(a),
      displayOrder: a.displayOrder,
      hasNominees: nomineeAwardIds.has(a.id),
    })),
    { clubName: brand.name, seasonLabel: seasonLabel(season), hasSponsors: sponsors.length > 0 },
  );
}

/** The deck as the API returns it, with its warnings worked out fresh. */
async function present(row: JuniorAwardPresentationRow) {
  const { awards, winners } = await seasonAwards(row.tenantId, row.season);
  const [facts, photos] = await Promise.all([
    loadJuniorAwardFacts(
      row.tenantId,
      winners.flatMap((w) => w.participantIds),
    ),
    juniorAwardPhotoUrls(row.tenantId, winners),
  ]);
  const states: AwardsNightAwardState[] = awards.map((a) => ({
    id: a.id,
    title: a.title,
    awardPublished: a.published,
    winners: winners
      .map((w, i) => ({ w, photoUrl: photos[i] }))
      .filter(({ w }) => w.awardId === a.id)
      .map(({ w, photoUrl }) => ({
        name: juniorRoomName(w.participantIds, w.name, facts),
        published: w.published,
        citation: w.citation,
        photoUrl,
        // Juniors have no automatic photo pick: only the photo the admin chose.
        hasDefaultPhoto: false,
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

function newPresenterToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * The full-screen show: the slides to show and, for the junior awards they
 * name, only what they print. No participant ids, no other awards or seasons.
 * Names are the night's names (full, or "Private Player"); photos only while
 * consent allows.
 */
async function showFor(row: JuniorAwardPresentationRow) {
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
            .from(juniorAwardsTable)
            .where(
              and(
                eq(juniorAwardsTable.tenantId, row.tenantId),
                inArray(juniorAwardsTable.id, awardIds),
              ),
            ),
          db
            .select()
            .from(juniorAwardWinnersTable)
            .where(
              and(
                eq(juniorAwardWinnersTable.tenantId, row.tenantId),
                eq(juniorAwardWinnersTable.season, row.season),
                inArray(juniorAwardWinnersTable.awardId, awardIds),
              ),
            ),
          db
            .select()
            .from(juniorAwardNomineesTable)
            .where(
              and(
                eq(juniorAwardNomineesTable.tenantId, row.tenantId),
                eq(juniorAwardNomineesTable.season, row.season),
                inArray(juniorAwardNomineesTable.awardId, awardIds),
              ),
            ),
        ]);
  const [facts, photos, withheld] = await Promise.all([
    loadJuniorAwardFacts(row.tenantId, [
      ...winners.flatMap((w) => w.participantIds),
      ...nominees.map((n) => n.participantId),
    ]),
    juniorAwardPhotoUrls(row.tenantId, winners),
    loadWithheldJuniorNames(row.tenantId),
  ]);
  // Typed text (a typed name, citation, stat line, slide words, notes) can name
  // a private child: every one goes through the same withheld-name redaction as
  // the downloads, read now, so a child made private since is caught.
  const text = (v: string) => redactJuniorText(v, withheld);
  const maybe = (v: string | null | undefined) => (v == null ? v : text(v));
  const photoOf = new Map(winners.map((w, i) => [w.id, photos[i]]));
  const found = new Set(awards.map((a) => a.id));
  return {
    title: text(row.title),
    season: row.season,
    eventDate: row.eventDate,
    venue: maybe(row.venue) ?? null,
    status: row.status as "draft" | "ready" | "presented" | "published",
    slides: slides
      .filter((s) => !AWARD_SLIDE_TYPES.has(s.type) || found.has(s.awardId ?? -1))
      .map((s) => ({ ...s, heading: maybe(s.heading), body: maybe(s.body), notes: text(s.notes) })),
    awards: awards.map((a) => ({
      id: a.id,
      title: text(a.title),
      category: maybe(groupOf(a)) ?? null,
      sponsorId: a.sponsorId,
      presenterName: maybe(a.presenterName) ?? null,
      winners: winners
        .filter((w) => w.awardId === a.id)
        .map((w) => ({
          id: w.id,
          season: w.season,
          name: text(juniorRoomName(w.participantIds, w.name, facts)),
          displayOrder: w.displayOrder,
          citation: text(w.citation),
          photoUrl: photoOf.get(w.id) ?? null,
          statLineOverride: maybe(w.statLineOverride) ?? null,
        }))
        .filter((w) => w.name !== ""),
      nominees: nominees
        .filter((n) => n.awardId === a.id)
        .sort((x, y) => x.placing - y.placing)
        .map((n) => ({
          season: n.season,
          placing: n.placing,
          name: text(juniorRoomName(n.participantId ? [n.participantId] : [], n.name, facts)),
        }))
        .filter((n) => n.name !== ""),
    })),
  };
}

async function tenantDeck(tenantId: number, id: number) {
  const [row] = await db
    .select()
    .from(juniorAwardPresentationsTable)
    .where(
      and(
        eq(juniorAwardPresentationsTable.tenantId, tenantId),
        eq(juniorAwardPresentationsTable.id, id),
      ),
    );
  return row;
}

function bad(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

/**
 * Slide ids are unique, and no slide names another club's junior award. A
 * deleted award is allowed (the builder warns). Award ids are dropped from
 * slide types that don't show an award.
 */
async function checkSlides(
  tenantId: number,
  slides: readonly AwardsNightSlide[],
): Promise<AwardsNightSlide[]> {
  const ids = slides.map((s) => s.id);
  if (new Set(ids).size !== ids.length) throw bad(400, "Each slide needs its own id.");
  // Vote counts and achievements are senior content: a junior deck never holds them.
  if (slides.some((s) => s.type === "voteRound" || s.type === "achievement")) {
    throw bad(400, "A junior awards night can't hold vote count or achievement slides.");
  }
  const clean = slides.map((s) => ({
    ...(AWARD_SLIDE_TYPES.has(s.type) ? s : { ...s, awardId: null }),
    data: null,
  }));
  const awardIds = [...new Set(clean.flatMap((s) => (s.awardId == null ? [] : [s.awardId])))];
  if (awardIds.length === 0) return clean;
  const foreign = await db
    .select({ id: juniorAwardsTable.id })
    .from(juniorAwardsTable)
    .where(and(ne(juniorAwardsTable.tenantId, tenantId), inArray(juniorAwardsTable.id, awardIds)))
    .limit(1);
  if (foreign.length > 0) {
    throw bad(422, "A slide points at an award that isn't one of this club's junior awards.");
  }
  return clean;
}

const EDITABLE_STATUSES = new Set(["draft", "ready"]);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

router.get("/juniors/awards-nights", requireAdmin, async (req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(juniorAwardPresentationsTable)
    .where(eq(juniorAwardPresentationsTable.tenantId, getTenantId(req)))
    .orderBy(
      desc(juniorAwardPresentationsTable.season),
      desc(juniorAwardPresentationsTable.updatedAt),
    );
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

router.post("/juniors/awards-nights", ...write, async (req, res): Promise<void> => {
  const body = CreateJuniorAwardsNightBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  const { season } = body.data;
  const title =
    body.data.title?.trim() ||
    `${(await getTenantBrand(tenantId)).name} ${seasonLabel(season)} Junior Awards Night`;
  const [row] = await db
    .insert(juniorAwardPresentationsTable)
    .values({ tenantId, season, title, slides: await buildSlides(tenantId, season) })
    .returning();
  res.status(201).json(await present(row));
});

router.get("/juniors/awards-nights/:id", requireAdmin, async (req, res): Promise<void> => {
  const params = GetJuniorAwardsNightParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const row = await tenantDeck(getTenantId(req), params.data.id);
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json(await present(row));
});

router.patch("/juniors/awards-nights/:id", ...write, async (req, res): Promise<void> => {
  const params = UpdateJuniorAwardsNightParams.safeParse(req.params);
  const body = UpdateJuniorAwardsNightBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: (params.error ?? body.error)?.message });
    return;
  }
  if (Object.keys(body.data).length === 0) {
    res.status(400).json({ error: "Nothing to update" });
    return;
  }
  const tenantId = getTenantId(req);
  const d = body.data;
  // A calendar date: keep the YYYY-MM-DD the client sent (never through UTC).
  const rawDate = (req.body as { eventDate?: unknown }).eventDate;
  if (d.eventDate != null && !(typeof rawDate === "string" && DATE_ONLY.test(rawDate))) {
    res.status(400).json({ error: "eventDate must be a date like 2027-03-20" });
    return;
  }
  const existing = await tenantDeck(tenantId, params.data.id);
  if (!existing) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  if (d.status !== undefined && !EDITABLE_STATUSES.has(existing.status)) {
    res
      .status(409)
      .json({ error: "This awards night has been presented; its status can't change here." });
    return;
  }
  const slides = d.slides ? await checkSlides(tenantId, d.slides) : undefined;
  const [row] = await db
    .update(juniorAwardPresentationsTable)
    .set({
      ...(d.title === undefined ? {} : { title: d.title.trim() }),
      ...(d.eventDate === undefined
        ? {}
        : { eventDate: d.eventDate == null ? null : (rawDate as string) }),
      ...(d.venue === undefined ? {} : { venue: d.venue?.trim() || null }),
      ...(d.status === undefined ? {} : { status: d.status }),
      ...(d.packId === undefined
        ? {}
        : { packId: d.packId ? resolveActivePackId(d.packId) : null }),
      ...(slides === undefined ? {} : { slides }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(juniorAwardPresentationsTable.tenantId, tenantId),
        eq(juniorAwardPresentationsTable.id, params.data.id),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json(await present(row));
});

router.post("/juniors/awards-nights/:id/rebuild", ...write, async (req, res): Promise<void> => {
  const params = RebuildJuniorAwardsNightParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  const current = await tenantDeck(tenantId, params.data.id);
  if (!current) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  const [row] = await db
    .update(juniorAwardPresentationsTable)
    .set({ slides: await buildSlides(tenantId, current.season), updatedAt: new Date() })
    .where(
      and(
        eq(juniorAwardPresentationsTable.tenantId, tenantId),
        eq(juniorAwardPresentationsTable.id, current.id),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json(await present(row));
});

async function setPresenterToken(req: Request, res: Response, id: number, token: string | null) {
  const [row] = await db
    .update(juniorAwardPresentationsTable)
    .set({ presenterToken: token, updatedAt: new Date() })
    .where(
      and(
        eq(juniorAwardPresentationsTable.tenantId, getTenantId(req)),
        eq(juniorAwardPresentationsTable.id, id),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json(await present(row));
}

router.post(
  "/juniors/awards-nights/:id/presenter-link",
  ...write,
  async (req, res): Promise<void> => {
    const params = CreateJuniorAwardsNightPresenterLinkParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    await setPresenterToken(req, res, params.data.id, newPresenterToken());
  },
);

router.delete(
  "/juniors/awards-nights/:id/presenter-link",
  ...write,
  async (req, res): Promise<void> => {
    const params = RevokeJuniorAwardsNightPresenterLinkParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    await setPresenterToken(req, res, params.data.id, null);
  },
);

// After the night: the winners of every junior award revealed on it (and those
// awards) go on the public junior honour board, and the night is marked
// published, which stops the presenter link. No social posts (decision 3).
router.post("/juniors/awards-nights/:id/publish", ...write, async (req, res): Promise<void> => {
  const params = PublishJuniorAwardsNightParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  const deck = await tenantDeck(tenantId, params.data.id);
  if (!deck) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  if (deck.status === "draft") {
    res.status(409).json({ error: "Mark the night Ready before publishing its results." });
    return;
  }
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
          .from(juniorAwardsTable)
          .where(
            and(eq(juniorAwardsTable.tenantId, tenantId), inArray(juniorAwardsTable.id, revealed)),
          );
  const awardIds = awards.map((a) => a.id);
  const winners =
    awardIds.length === 0
      ? []
      : await db
          .select()
          .from(juniorAwardWinnersTable)
          .where(
            and(
              eq(juniorAwardWinnersTable.tenantId, tenantId),
              eq(juniorAwardWinnersTable.season, deck.season),
              inArray(juniorAwardWinnersTable.awardId, awardIds),
            ),
          );
  // Only winners that have never been public: a winner an admin hid after it
  // was public (a parent's request, say) is never put back by a publish, the
  // first or a repeat one.
  const fresh = winners.filter((w) => !w.published && w.firstPublishedAt == null);
  const winnersToPublish = fresh.map((w) => w.id);
  // An award goes public only with a winner going public now: an award the
  // admin hid again later stays hidden on a repeat publish.
  const withWinner = new Set(fresh.map((w) => w.awardId));
  const awardsToPublish = awards
    .filter((a) => !a.published && withWinner.has(a.id))
    .map((a) => a.id);

  const row = await db.transaction(async (tx) => {
    if (winnersToPublish.length > 0) {
      await tx
        .update(juniorAwardWinnersTable)
        .set({ published: true, firstPublishedAt: new Date() })
        .where(
          and(
            eq(juniorAwardWinnersTable.tenantId, tenantId),
            inArray(juniorAwardWinnersTable.id, winnersToPublish),
          ),
        );
    }
    if (awardsToPublish.length > 0) {
      await tx
        .update(juniorAwardsTable)
        .set({ published: true })
        .where(
          and(
            eq(juniorAwardsTable.tenantId, tenantId),
            inArray(juniorAwardsTable.id, awardsToPublish),
          ),
        );
    }
    const [updated] = await tx
      .update(juniorAwardPresentationsTable)
      .set({ status: "published", updatedAt: new Date() })
      .where(
        and(
          eq(juniorAwardPresentationsTable.tenantId, tenantId),
          eq(juniorAwardPresentationsTable.id, deck.id),
        ),
      )
      .returning();
    return updated;
  });
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json({
    night: await present(row),
    winnersPublished: winnersToPublish.length,
    awardsPublished: awardsToPublish.length,
    draftsCreated: 0,
  });
});

// Rehearsal: the same show, at any status, for the club's admins.
router.get("/juniors/awards-nights/:id/show", requireAdmin, async (req, res): Promise<void> => {
  const params = GetJuniorAwardsNightShowParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const row = await tenantDeck(getTenantId(req), params.data.id);
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json(await showFor(row));
});

// The night itself: no sign-in, the secret code is the key. Only this club's
// junior decks, only while ready or presented; everything else is the same 404.
router.get(
  "/juniors/awards-night-show/:token",
  juniorAwardsNightShowRateLimiter,
  async (req, res): Promise<void> => {
    const params = GetJuniorAwardsNightShowByTokenParams.safeParse(req.params);
    if (!params.success || params.data.token.length < 20) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    const [row] = await db
      .select()
      .from(juniorAwardPresentationsTable)
      .where(
        and(
          eq(juniorAwardPresentationsTable.tenantId, getTenantId(req)),
          eq(juniorAwardPresentationsTable.presenterToken, params.data.token),
        ),
      );
    if (!row || !SHOWABLE.has(row.status)) {
      res.status(404).json({ error: NOT_FOUND });
      return;
    }
    res.json(await showFor(row));
  },
);

router.delete("/juniors/awards-nights/:id", ...write, async (req, res): Promise<void> => {
  const params = DeleteJuniorAwardsNightParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .delete(juniorAwardPresentationsTable)
    .where(
      and(
        eq(juniorAwardPresentationsTable.tenantId, getTenantId(req)),
        eq(juniorAwardPresentationsTable.id, params.data.id),
      ),
    )
    .returning({ id: juniorAwardPresentationsTable.id });
  if (!row) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.sendStatus(204);
});

export default router;
