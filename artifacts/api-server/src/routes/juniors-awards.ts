/**
 * Junior awards (plan 2026-12-23-001, Phase 7): junior awards, their winners
 * and runners-up. Kept COMPLETELY SEPARATE from the senior /awards routes
 * (juniors isolation): only `junior_award*` tables, only under /api/juniors.
 *
 * Every name a non-admin can see is worked out on read by `lib/junior-awards`
 * (club name style, "Private Player"); the public list carries no participant
 * ids. Winners are saved unpublished unless the admin says otherwise.
 */
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  juniorAwardsTable,
  juniorAwardWinnersTable,
  juniorAwardNomineesTable,
  type JuniorAwardRow,
  type JuniorAwardWinnerRow,
  type JuniorAwardNomineeRow,
} from "@workspace/db";
import {
  CreateJuniorAwardBody,
  UpdateJuniorAwardParams,
  UpdateJuniorAwardBody,
  DeleteJuniorAwardParams,
  CreateJuniorAwardWinnerParams,
  CreateJuniorAwardWinnerBody,
  UpdateJuniorAwardWinnerParams,
  UpdateJuniorAwardWinnerBody,
  DeleteJuniorAwardWinnerParams,
  CreateJuniorAwardNomineeParams,
  CreateJuniorAwardNomineeBody,
  UpdateJuniorAwardNomineeParams,
  UpdateJuniorAwardNomineeBody,
  DeleteJuniorAwardNomineeParams,
} from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/require-admin";
import { requireEntitlement } from "../middlewares/require-entitlement";
import { getTenantId } from "../middlewares/tenant-context";
import { assertSponsorInTenant } from "../lib/award-presentation";
import { getJuniorNameStyle } from "../lib/junior-helpers";
import { loadWithheldJuniorNames, redactJuniorText } from "../lib/junior-name-redaction";
import {
  assertJuniorAwardPhotos,
  assertJuniorParticipants,
  juniorAwardPeople,
  juniorAwardPhotoUrls,
  juniorAwardPublicName,
  juniorRoomName,
  loadJuniorAwardFacts,
} from "../lib/junior-awards";

const router: IRouter = Router();

// Junior award data never sits in a shared cache (unpublished winners, admin names).
router.use(
  ["/juniors/awards", "/juniors/award-winners", "/juniors/award-nominees"],
  (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  },
);

const write = [requireAdmin, requireEntitlement("curation")] as const;

/** A key from a title: "Most Improved (Year 6)" → "most-improved-year-6". */
function keyFrom(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "award";
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === "23505" || e.cause?.code === "23505";
}

const awardsOrdered = (tenantId: number, ids?: number[]) =>
  db
    .select()
    .from(juniorAwardsTable)
    .where(
      and(
        eq(juniorAwardsTable.tenantId, tenantId),
        ids ? inArray(juniorAwardsTable.id, ids) : undefined,
      ),
    )
    .orderBy(asc(juniorAwardsTable.displayOrder), asc(juniorAwardsTable.id));

async function winnersOf(tenantId: number, awardIds: number[]) {
  if (!awardIds.length) return [];
  return db
    .select()
    .from(juniorAwardWinnersTable)
    .where(
      and(
        eq(juniorAwardWinnersTable.tenantId, tenantId),
        inArray(juniorAwardWinnersTable.awardId, awardIds),
      ),
    )
    .orderBy(
      desc(juniorAwardWinnersTable.season),
      asc(juniorAwardWinnersTable.displayOrder),
      asc(juniorAwardWinnersTable.id),
    );
}

async function nomineesOf(tenantId: number, awardIds: number[]) {
  if (!awardIds.length) return [];
  return db
    .select()
    .from(juniorAwardNomineesTable)
    .where(
      and(
        eq(juniorAwardNomineesTable.tenantId, tenantId),
        inArray(juniorAwardNomineesTable.awardId, awardIds),
      ),
    )
    .orderBy(
      desc(juniorAwardNomineesTable.season),
      asc(juniorAwardNomineesTable.placing),
      asc(juniorAwardNomineesTable.id),
    );
}

/** Admin view of winners: full names, the night's name, the public name and the photo now allowed. */
export async function presentJuniorWinners(tenantId: number, rows: JuniorAwardWinnerRow[]) {
  const [facts, style, photos] = await Promise.all([
    loadJuniorAwardFacts(
      tenantId,
      rows.flatMap((w) => w.participantIds),
    ),
    getJuniorNameStyle(tenantId),
    juniorAwardPhotoUrls(tenantId, rows),
  ]);
  return rows.map((w, i) => ({
    id: w.id,
    awardId: w.awardId,
    season: w.season,
    participantIds: w.participantIds,
    people: juniorAwardPeople(w.participantIds, facts),
    name: w.name,
    roomName: juniorRoomName(w.participantIds, w.name, facts),
    publicName: juniorAwardPublicName(w.participantIds, w.name, facts, style),
    citation: w.citation,
    photoId: w.photoId,
    stockPhotoId: w.stockPhotoId,
    photoUrl: photos[i],
    photoAllowed: (w.photoId == null && w.stockPhotoId == null) || photos[i] != null,
    statLineOverride: w.statLineOverride,
    displayOrder: w.displayOrder,
    published: w.published,
  }));
}

async function presentJuniorNominees(tenantId: number, rows: JuniorAwardNomineeRow[]) {
  const facts = await loadJuniorAwardFacts(
    tenantId,
    rows.map((n) => n.participantId),
  );
  return rows.map((n) => ({
    id: n.id,
    awardId: n.awardId,
    season: n.season,
    placing: n.placing,
    participantId: n.participantId,
    name: n.name,
    roomName: juniorRoomName(n.participantId ? [n.participantId] : [], n.name, facts),
    scoreLabel: n.scoreLabel,
  }));
}

async function presentAdminAwards(tenantId: number, awards: JuniorAwardRow[]) {
  const ids = awards.map((a) => a.id);
  const [winners, nominees] = await Promise.all([
    winnersOf(tenantId, ids).then((rows) => presentJuniorWinners(tenantId, rows)),
    nomineesOf(tenantId, ids).then((rows) => presentJuniorNominees(tenantId, rows)),
  ]);
  return awards.map((a) => ({
    id: a.id,
    key: a.key,
    title: a.title,
    description: a.description,
    ageGroup: a.ageGroup,
    category: a.category,
    sponsorId: a.sponsorId,
    presenterName: a.presenterName,
    displayOrder: a.displayOrder,
    published: a.published,
    winners: winners.filter((w) => w.awardId === a.id),
    nominees: nominees.filter((n) => n.awardId === a.id),
  }));
}

async function presentOne(tenantId: number, awardId: number) {
  const [award] = await awardsOrdered(tenantId, [awardId]);
  return award ? (await presentAdminAwards(tenantId, [award]))[0] : null;
}

async function ownAward(tenantId: number, id: number) {
  const [row] = await db
    .select()
    .from(juniorAwardsTable)
    .where(and(eq(juniorAwardsTable.id, id), eq(juniorAwardsTable.tenantId, tenantId)));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Public honour board: published awards, published winners, public names only.
// ---------------------------------------------------------------------------
router.get("/juniors/awards", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req);
  const awards = (await awardsOrdered(tenantId)).filter((a) => a.published);
  const winners = (
    await winnersOf(
      tenantId,
      awards.map((a) => a.id),
    )
  ).filter((w) => w.published);
  const [facts, style, withheld] = await Promise.all([
    loadJuniorAwardFacts(
      tenantId,
      winners.flatMap((w) => w.participantIds),
    ),
    getJuniorNameStyle(tenantId),
    loadWithheldJuniorNames(tenantId),
  ]);
  // Typed award text can name a private child too.
  const text = (v: string) => redactJuniorText(v, withheld);
  res.json(
    awards.map((a) => ({
      id: a.id,
      title: text(a.title),
      description: text(a.description),
      ageGroup: a.ageGroup,
      category: a.category == null ? null : text(a.category),
      displayOrder: a.displayOrder,
      winners: winners
        .filter((w) => w.awardId === a.id)
        .map((w) => ({
          id: w.id,
          season: w.season,
          name: juniorAwardPublicName(w.participantIds, w.name, facts, style),
          displayOrder: w.displayOrder,
        }))
        .filter((w) => w.name !== ""),
    })),
  );
});

router.get("/juniors/awards/all", requireAdmin, async (req, res): Promise<void> => {
  const tenantId = getTenantId(req);
  res.json(await presentAdminAwards(tenantId, await awardsOrdered(tenantId)));
});

// ---------------------------------------------------------------------------
// Awards
// ---------------------------------------------------------------------------
router.post("/juniors/awards", ...write, async (req, res): Promise<void> => {
  const parsed = CreateJuniorAwardBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const tenantId = getTenantId(req);
  const b = parsed.data;
  if (!b.title.trim()) {
    res.status(400).json({ error: "The award needs a title." });
    return;
  }
  await assertSponsorInTenant(tenantId, b.sponsorId);
  const typedKey = b.key?.trim();
  // The form never sends a key: make one from the title and age group, and on a
  // clash try "-2", "-3"... A typed key that clashes is the admin's to change.
  const base = keyFrom([b.title, b.ageGroup ?? ""].join(" "));
  const candidates = typedKey
    ? [typedKey]
    : [base, ...Array.from({ length: 49 }, (_, i) => `${base}-${i + 2}`)];
  for (const key of candidates) {
    try {
      const [row] = await db
        .insert(juniorAwardsTable)
        .values({
          tenantId,
          key,
          title: b.title.trim(),
          description: b.description ?? "",
          ageGroup: b.ageGroup?.trim() || null,
          category: b.category?.trim() || null,
          sponsorId: b.sponsorId ?? null,
          presenterName: b.presenterName?.trim() || null,
          displayOrder: b.displayOrder ?? 0,
          published: b.published ?? false,
        })
        .returning();
      res.status(201).json(await presentOne(tenantId, row.id));
      return;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  res.status(409).json({
    error: typedKey
      ? "Another junior award already uses that key."
      : "Too many junior awards share this title and age group.",
  });
});

router.patch("/juniors/awards/:id", ...write, async (req, res): Promise<void> => {
  const params = UpdateJuniorAwardParams.safeParse(req.params);
  const body = UpdateJuniorAwardBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: (params.error ?? body.error)?.message });
    return;
  }
  const tenantId = getTenantId(req);
  if (!(await ownAward(tenantId, params.data.id))) {
    res.status(404).json({ error: "Junior award not found" });
    return;
  }
  const b = body.data;
  if ((b.title !== undefined && !b.title.trim()) || (b.key !== undefined && !b.key.trim())) {
    res.status(400).json({ error: "The award's title and key can't be blank." });
    return;
  }
  await assertSponsorInTenant(tenantId, b.sponsorId);
  const set: Partial<typeof juniorAwardsTable.$inferInsert> = {};
  if (b.key !== undefined) set.key = b.key.trim();
  if (b.title !== undefined) set.title = b.title.trim();
  if (b.description !== undefined) set.description = b.description;
  if (b.ageGroup !== undefined) set.ageGroup = b.ageGroup?.trim() || null;
  if (b.category !== undefined) set.category = b.category?.trim() || null;
  if (b.sponsorId !== undefined) set.sponsorId = b.sponsorId;
  if (b.presenterName !== undefined) set.presenterName = b.presenterName?.trim() || null;
  if (b.displayOrder !== undefined) set.displayOrder = b.displayOrder;
  if (b.published !== undefined) set.published = b.published;
  try {
    if (Object.keys(set).length) {
      await db
        .update(juniorAwardsTable)
        .set(set)
        .where(
          and(eq(juniorAwardsTable.id, params.data.id), eq(juniorAwardsTable.tenantId, tenantId)),
        );
    }
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    res.status(409).json({ error: "Another junior award already uses that key." });
    return;
  }
  res.json(await presentOne(tenantId, params.data.id));
});

router.delete("/juniors/awards/:id", ...write, async (req, res): Promise<void> => {
  const params = DeleteJuniorAwardParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .delete(juniorAwardsTable)
    .where(
      and(
        eq(juniorAwardsTable.id, params.data.id),
        eq(juniorAwardsTable.tenantId, getTenantId(req)),
      ),
    )
    .returning({ id: juniorAwardsTable.id });
  if (!row) {
    res.status(404).json({ error: "Junior award not found" });
    return;
  }
  res.sendStatus(204);
});

// ---------------------------------------------------------------------------
// Winners
// ---------------------------------------------------------------------------
function needsName(participantIds: string[], name: string | undefined): boolean {
  return participantIds.length === 0 && !name?.trim();
}

router.post("/juniors/awards/:id/winners", ...write, async (req, res): Promise<void> => {
  const params = CreateJuniorAwardWinnerParams.safeParse(req.params);
  const body = CreateJuniorAwardWinnerBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: (params.error ?? body.error)?.message });
    return;
  }
  const tenantId = getTenantId(req);
  if (!(await ownAward(tenantId, params.data.id))) {
    res.status(404).json({ error: "Junior award not found" });
    return;
  }
  const b = body.data;
  const participantIds = await assertJuniorParticipants(tenantId, b.participantIds ?? []);
  if (needsName(participantIds, b.name)) {
    res.status(400).json({ error: "Pick a junior player or type the winner's name." });
    return;
  }
  const choice = {
    participantIds,
    photoId: b.photoId ?? null,
    stockPhotoId: b.stockPhotoId ?? null,
  };
  await assertJuniorAwardPhotos(tenantId, choice);
  const [row] = await db
    .insert(juniorAwardWinnersTable)
    .values({
      tenantId,
      awardId: params.data.id,
      season: b.season,
      ...choice,
      name: b.name?.trim() ?? "",
      citation: b.citation ?? "",
      statLineOverride: b.statLineOverride?.trim() || null,
      displayOrder: b.displayOrder ?? 0,
      published: b.published ?? false,
      firstPublishedAt: b.published ? new Date() : null,
    })
    .returning();
  res.status(201).json((await presentJuniorWinners(tenantId, [row]))[0]);
});

async function ownWinner(tenantId: number, id: number) {
  const [row] = await db
    .select()
    .from(juniorAwardWinnersTable)
    .where(and(eq(juniorAwardWinnersTable.id, id), eq(juniorAwardWinnersTable.tenantId, tenantId)));
  return row ?? null;
}

router.patch("/juniors/award-winners/:id", ...write, async (req, res): Promise<void> => {
  const params = UpdateJuniorAwardWinnerParams.safeParse(req.params);
  const body = UpdateJuniorAwardWinnerBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: (params.error ?? body.error)?.message });
    return;
  }
  const tenantId = getTenantId(req);
  const current = await ownWinner(tenantId, params.data.id);
  if (!current) {
    res.status(404).json({ error: "Junior award winner not found" });
    return;
  }
  const b = body.data;
  const participantIds =
    b.participantIds !== undefined
      ? await assertJuniorParticipants(tenantId, b.participantIds)
      : current.participantIds;
  const name = b.name !== undefined ? b.name.trim() : current.name;
  if (needsName(participantIds, name)) {
    res.status(400).json({ error: "Pick a junior player or type the winner's name." });
    return;
  }
  const choice = {
    participantIds,
    photoId: b.photoId !== undefined ? b.photoId : current.photoId,
    stockPhotoId: b.stockPhotoId !== undefined ? b.stockPhotoId : current.stockPhotoId,
  };
  // A newly chosen photo (or a photo kept for a newly linked set of players) must be
  // allowed now. A kept photo that has since become disallowed is not an error: it
  // simply isn't shown (photoAllowed false), so the admin can still edit the rest.
  const sameIds =
    participantIds.length === current.participantIds.length &&
    participantIds.every((id) =>
      current.participantIds.some((c) => c.toLowerCase() === id.toLowerCase()),
    );
  await assertJuniorAwardPhotos(tenantId, {
    participantIds,
    photoId: choice.photoId !== current.photoId || !sameIds ? choice.photoId : null,
    stockPhotoId: choice.stockPhotoId !== current.stockPhotoId ? choice.stockPhotoId : null,
  });
  const [row] = await db
    .update(juniorAwardWinnersTable)
    .set({
      ...choice,
      name,
      ...(b.season !== undefined ? { season: b.season } : {}),
      ...(b.citation !== undefined ? { citation: b.citation } : {}),
      ...(b.statLineOverride !== undefined
        ? { statLineOverride: b.statLineOverride?.trim() || null }
        : {}),
      ...(b.displayOrder !== undefined ? { displayOrder: b.displayOrder } : {}),
      ...(b.published !== undefined ? { published: b.published } : {}),
      // Remember the first time it went public (never cleared).
      ...(b.published && current.firstPublishedAt == null ? { firstPublishedAt: new Date() } : {}),
    })
    .where(
      and(
        eq(juniorAwardWinnersTable.id, params.data.id),
        eq(juniorAwardWinnersTable.tenantId, tenantId),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: "Junior award winner not found" });
    return;
  }
  res.json((await presentJuniorWinners(tenantId, [row]))[0]);
});

router.delete("/juniors/award-winners/:id", ...write, async (req, res): Promise<void> => {
  const params = DeleteJuniorAwardWinnerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .delete(juniorAwardWinnersTable)
    .where(
      and(
        eq(juniorAwardWinnersTable.id, params.data.id),
        eq(juniorAwardWinnersTable.tenantId, getTenantId(req)),
      ),
    )
    .returning({ id: juniorAwardWinnersTable.id });
  if (!row) {
    res.status(404).json({ error: "Junior award winner not found" });
    return;
  }
  res.sendStatus(204);
});

// ---------------------------------------------------------------------------
// Runners-up
// ---------------------------------------------------------------------------
async function nomineeParticipant(tenantId: number, id: string | null | undefined) {
  if (id == null || id === "") return null;
  return (await assertJuniorParticipants(tenantId, [id]))[0];
}

router.post("/juniors/awards/:id/nominees", ...write, async (req, res): Promise<void> => {
  const params = CreateJuniorAwardNomineeParams.safeParse(req.params);
  const body = CreateJuniorAwardNomineeBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: (params.error ?? body.error)?.message });
    return;
  }
  const tenantId = getTenantId(req);
  if (!(await ownAward(tenantId, params.data.id))) {
    res.status(404).json({ error: "Junior award not found" });
    return;
  }
  const b = body.data;
  const participantId = await nomineeParticipant(tenantId, b.participantId);
  if (!participantId && !b.name?.trim()) {
    res.status(400).json({ error: "Pick a junior player or type the runner-up's name." });
    return;
  }
  const [row] = await db
    .insert(juniorAwardNomineesTable)
    .values({
      tenantId,
      awardId: params.data.id,
      season: b.season,
      placing: b.placing,
      participantId,
      name: b.name?.trim() ?? "",
      scoreLabel: b.scoreLabel?.trim() || null,
    })
    .returning();
  res.status(201).json((await presentJuniorNominees(tenantId, [row]))[0]);
});

router.patch("/juniors/award-nominees/:id", ...write, async (req, res): Promise<void> => {
  const params = UpdateJuniorAwardNomineeParams.safeParse(req.params);
  const body = UpdateJuniorAwardNomineeBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: (params.error ?? body.error)?.message });
    return;
  }
  const tenantId = getTenantId(req);
  const [current] = await db
    .select()
    .from(juniorAwardNomineesTable)
    .where(
      and(
        eq(juniorAwardNomineesTable.id, params.data.id),
        eq(juniorAwardNomineesTable.tenantId, tenantId),
      ),
    );
  if (!current) {
    res.status(404).json({ error: "Junior award runner-up not found" });
    return;
  }
  const b = body.data;
  const participantId =
    b.participantId !== undefined
      ? await nomineeParticipant(tenantId, b.participantId)
      : current.participantId;
  const name = b.name !== undefined ? b.name.trim() : current.name;
  if (!participantId && !name) {
    res.status(400).json({ error: "Pick a junior player or type the runner-up's name." });
    return;
  }
  const [row] = await db
    .update(juniorAwardNomineesTable)
    .set({
      participantId,
      name,
      ...(b.season !== undefined ? { season: b.season } : {}),
      ...(b.placing !== undefined ? { placing: b.placing } : {}),
      ...(b.scoreLabel !== undefined ? { scoreLabel: b.scoreLabel?.trim() || null } : {}),
    })
    .where(
      and(
        eq(juniorAwardNomineesTable.id, params.data.id),
        eq(juniorAwardNomineesTable.tenantId, tenantId),
      ),
    )
    .returning();
  if (!row) {
    res.status(404).json({ error: "Junior award runner-up not found" });
    return;
  }
  res.json((await presentJuniorNominees(tenantId, [row]))[0]);
});

router.delete("/juniors/award-nominees/:id", ...write, async (req, res): Promise<void> => {
  const params = DeleteJuniorAwardNomineeParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .delete(juniorAwardNomineesTable)
    .where(
      and(
        eq(juniorAwardNomineesTable.id, params.data.id),
        eq(juniorAwardNomineesTable.tenantId, getTenantId(req)),
      ),
    )
    .returning({ id: juniorAwardNomineesTable.id });
  if (!row) {
    res.status(404).json({ error: "Junior award runner-up not found" });
    return;
  }
  res.sendStatus(204);
});

export default router;
