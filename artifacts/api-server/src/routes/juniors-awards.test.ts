import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import {
  db,
  adminsTable,
  tenantsTable,
  sponsorsTable,
  clubPhotosTable,
  clubPhotoPlayersTable,
  juniorParticipantsTable,
  juniorPhotosTable,
  juniorPhotoParticipantsTable,
  juniorMatchDisplaySettingsTable,
  juniorAwardsTable,
} from "@workspace/db";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import { invalidateTenantConfigCache } from "../lib/tenant";

/**
 * Junior awards (plan 2026-12-23-001, Phase 7): CRUD, the child-privacy rules
 * for names and photos, and tenant isolation. Real-DB integration test.
 */

const STAMP = Date.now();
const SAM = `test-jaw-sam-${STAMP}`;
const PRIV = `test-jaw-priv-${STAMP}`;
const KAI = `test-jaw-kai-${STAMP}`;
const OTHER = `test-jaw-other-${STAMP}`;
const SEASON = 2093;

type Winner = {
  id: number;
  roomName: string;
  publicName: string;
  photoUrl: string | null;
  photoAllowed: boolean;
  published: boolean;
  people: { participantId: string; name: string; isPrivate: boolean }[];
};

describe("junior awards (integration)", () => {
  let tenantA = 0;
  let tenantB = 0;
  let cookieA = "";
  let cookieB = "";
  const adminIds: number[] = [];
  let samPhoto = 0;
  let kaiPhoto = 0;
  let stockPhoto = 0;
  let taggedLibraryPhoto = 0;
  let sponsorB = 0;
  let awardId = 0;

  const asA = (r: request.Test) => r.set("x-tenant-id", String(tenantA)).set("Cookie", cookieA);
  const asB = (r: request.Test) => r.set("x-tenant-id", String(tenantB)).set("Cookie", cookieB);
  const publicA = (r: request.Test) => r.set("x-tenant-id", String(tenantA));

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-junior-awards";
    const make = async (key: string, clubId: number) => {
      const [t] = await db
        .insert(tenantsTable)
        .values({
          slug: `jaw-${key}-${STAMP}`,
          centralClubId: clubId,
          readsFromCentral: true,
          name: `JAW ${key}`,
          plan: "pilot",
        })
        .returning();
      invalidateTenantConfigCache(t.id);
      return t.id;
    };
    tenantA = await make("a", 95_000 + (STAMP % 1000));
    tenantB = await make("b", 96_000 + (STAMP % 1000));
    const admin = async (tenantId: number, key: string) => {
      const [a] = await db
        .insert(adminsTable)
        .values({
          tenantId,
          username: `test_admin_jaw_${key}_${STAMP}`,
          displayName: key,
          passwordHash: "x",
        })
        .returning();
      adminIds.push(a.id);
      return `${SESSION_COOKIE}=${encodeSession({ adminId: a.id, issuedAt: Date.now() })}`;
    };
    cookieA = await admin(tenantA, "a");
    cookieB = await admin(tenantB, "b");

    await db.insert(juniorParticipantsTable).values([
      { tenantId: tenantA, participantId: SAM, displayName: "Sam Wilson" },
      { tenantId: tenantA, participantId: PRIV, displayName: "Hidden Child", isPrivate: true },
      { tenantId: tenantA, participantId: KAI, displayName: "Kai Brown" },
      { tenantId: tenantB, participantId: OTHER, displayName: "Other Club Kid" },
    ]);
    await db.insert(juniorMatchDisplaySettingsTable).values({
      tenantId: tenantA,
      nameStyle: "first_initial",
    });

    const photo = async (pid: string) => {
      const [p] = await db
        .insert(juniorPhotosTable)
        .values({ tenantId: tenantA, participantId: pid, objectPath: `/objects/jaw/${pid}.jpg` })
        .returning();
      await db
        .insert(juniorPhotoParticipantsTable)
        .values({ tenantId: tenantA, photoId: p.id, participantId: pid });
      return p.id;
    };
    samPhoto = await photo(SAM);
    kaiPhoto = await photo(KAI);

    const clubPhoto = async (juniorStock: boolean) => {
      const [p] = await db
        .insert(clubPhotosTable)
        .values({
          tenantId: tenantA,
          objectPath: `/objects/jaw/stock-${juniorStock}-${STAMP}.jpg`,
          thumbPath: `/objects/jaw/stock-${juniorStock}-${STAMP}-t.jpg`,
          width: 1600,
          height: 1000,
          juniorStock,
        })
        .returning();
      return p.id;
    };
    stockPhoto = await clubPhoto(true);
    taggedLibraryPhoto = await clubPhoto(false);

    const [s] = await db
      .insert(sponsorsTable)
      .values({ tenantId: tenantB, name: "B Sponsor", logoUrl: "/x.png" })
      .returning();
    sponsorB = s.id;
  });

  afterAll(async () => {
    const tenants = [tenantA, tenantB].filter(Boolean);
    await db.delete(juniorAwardsTable).where(inArray(juniorAwardsTable.tenantId, tenants));
    await db
      .delete(juniorPhotoParticipantsTable)
      .where(inArray(juniorPhotoParticipantsTable.tenantId, tenants));
    await db.delete(juniorPhotosTable).where(inArray(juniorPhotosTable.tenantId, tenants));
    await db.delete(clubPhotosTable).where(inArray(clubPhotosTable.tenantId, tenants));
    await db.delete(sponsorsTable).where(inArray(sponsorsTable.tenantId, tenants));
    await db
      .delete(juniorMatchDisplaySettingsTable)
      .where(inArray(juniorMatchDisplaySettingsTable.tenantId, tenants));
    await db
      .delete(juniorParticipantsTable)
      .where(inArray(juniorParticipantsTable.tenantId, tenants));
    await db.delete(adminsTable).where(inArray(adminsTable.id, adminIds));
    await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenants));
  });

  it("refuses writes and the admin list without an admin session", async () => {
    await publicA(request(app).post("/api/juniors/awards")).send({ title: "Nope" }).expect(401);
    await publicA(request(app).get("/api/juniors/awards/all")).expect(401);
  });

  it("creates an award with a key made from its title, and refuses a duplicate key", async () => {
    const res = await asA(request(app).post("/api/juniors/awards"))
      .send({ title: "Most Improved", ageGroup: "Year 6", category: "Year 6 awards" })
      .expect(201);
    awardId = res.body.id;
    expect(res.body.key).toBe("most-improved-year-6");
    expect(res.body.published).toBe(false);
    expect(res.body.winners).toEqual([]);
    await asA(request(app).post("/api/juniors/awards"))
      .send({ title: "Again", key: "most-improved-year-6" })
      .expect(409);
    // The same title for another age group, or again for the same one, just works.
    const y5 = await asA(request(app).post("/api/juniors/awards"))
      .send({ title: "Most Improved", ageGroup: "Year 5" })
      .expect(201);
    expect(y5.body.key).toBe("most-improved-year-5");
    const again = await asA(request(app).post("/api/juniors/awards"))
      .send({ title: "Most Improved", ageGroup: "Year 6" })
      .expect(201);
    expect(again.body.key).toBe("most-improved-year-6-2");
    for (const id of [y5.body.id, again.body.id]) {
      await asA(request(app).delete(`/api/juniors/awards/${id}`)).expect(204);
    }
  });

  it("refuses another club's sponsor", async () => {
    await asA(request(app).patch(`/api/juniors/awards/${awardId}`))
      .send({ sponsorId: sponsorB })
      .expect(422);
  });

  it("saves a winner unpublished, with the full name on the night and the club style in public", async () => {
    const res = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [SAM.toUpperCase()], citation: "Huge season" })
      .expect(201);
    const w = res.body as Winner;
    expect(w.published).toBe(false);
    expect(w.roomName).toBe("Sam Wilson");
    expect(w.publicName).toBe("Sam W");
    // Stored as the participant row's own id, whatever case was sent.
    expect(w.people).toEqual([
      expect.objectContaining({ participantId: SAM, name: "Sam Wilson", isPrivate: false }),
    ]);

    // Neither the award nor the winner is public yet.
    const before = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(before.body).toEqual([]);

    // Publishing the award alone still hides the unpublished winner.
    await asA(request(app).patch(`/api/juniors/awards/${awardId}`))
      .send({ published: true })
      .expect(200);
    const mid = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(mid.body[0].winners).toEqual([]);

    await asA(request(app).patch(`/api/juniors/award-winners/${w.id}`))
      .send({ published: true })
      .expect(200);
    const after = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(after.body[0].winners).toEqual([
      { id: w.id, season: SEASON, name: "Sam W", displayOrder: 0 },
    ]);
    // Only these fields go out publicly.
    expect(Object.keys(after.body[0]).sort()).toEqual(
      ["ageGroup", "category", "description", "displayOrder", "id", "title", "winners"].sort(),
    );
    // The public list never carries participant ids or the full name.
    expect(JSON.stringify(after.body)).not.toContain(SAM);
    expect(JSON.stringify(after.body)).not.toContain("Wilson");
  });

  it("names a private child 'Private Player' on the night and in public", async () => {
    const res = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [PRIV], published: true })
      .expect(201);
    const w = res.body as Winner;
    expect(w.roomName).toBe("Private Player");
    expect(w.publicName).toBe("Private Player");
    // The admin still sees who it is.
    expect(w.people[0]).toMatchObject({ name: "Hidden Child", isPrivate: true });
    const pub = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(JSON.stringify(pub.body)).not.toContain("Hidden");
    expect(JSON.stringify(pub.body)).toContain("Private Player");
  });

  it("shows a typed (unlinked) name on the night but never in public", async () => {
    const res = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON - 1, name: "Jordan Lee", published: true })
      .expect(201);
    expect(res.body).toMatchObject({ roomName: "Jordan Lee", publicName: "Private Player" });
    const pub = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(JSON.stringify(pub.body)).not.toContain("Jordan");
    await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON })
      .expect(400);
  });

  it("refuses a player who isn't one of the club's juniors", async () => {
    await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [OTHER] })
      .expect(422);
    await asA(request(app).post(`/api/juniors/awards/${awardId}/nominees`))
      .send({ season: SEASON, placing: 2, participantId: OTHER })
      .expect(422);
  });

  it("accepts only the winner's own consented photo or approved junior stock", async () => {
    // Another child's photo, a senior library photo and a non-stock photo are refused.
    await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [SAM], photoId: kaiPhoto })
      .expect(422);
    await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [SAM], stockPhotoId: taggedLibraryPhoto })
      .expect(422);

    const res = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [SAM], photoId: samPhoto, stockPhotoId: stockPhoto })
      .expect(201);
    const w = res.body as Winner;
    expect(w.photoUrl).toBe(`/api/juniors/photos/${samPhoto}`);
    expect(w.photoAllowed).toBe(true);

    // Once Sam's photo is withheld, the slide falls back to the stock photo.
    await db
      .update(juniorParticipantsTable)
      .set({ photoWithheld: true })
      .where(eq(juniorParticipantsTable.participantId, SAM));
    const all = await asA(request(app).get("/api/juniors/awards/all")).expect(200);
    const again = (all.body[0].winners as Winner[]).find((x) => x.id === w.id)!;
    expect(again.photoUrl).not.toBe(`/api/juniors/photos/${samPhoto}`);
    expect(again.photoUrl).toContain("stock-true");

    // Saving the whole form again (same player, same photos) still works.
    await asA(request(app).patch(`/api/juniors/award-winners/${w.id}`))
      .send({
        participantIds: [SAM],
        photoId: samPhoto,
        stockPhotoId: stockPhoto,
        citation: "Edited",
      })
      .expect(200);

    // Without a stock photo the slide shows none, and the admin is told.
    const cleared = await asA(request(app).patch(`/api/juniors/award-winners/${w.id}`))
      .send({ stockPhotoId: null })
      .expect(200);
    expect(cleared.body).toMatchObject({ photoUrl: null, photoAllowed: false });

    // A withheld child's photo can't be newly chosen.
    await asA(request(app).patch(`/api/juniors/award-winners/${w.id}`))
      .send({ photoId: null })
      .expect(200);
    await asA(request(app).patch(`/api/juniors/award-winners/${w.id}`))
      .send({ photoId: samPhoto })
      .expect(422);
    await db
      .update(juniorParticipantsTable)
      .set({ photoWithheld: false })
      .where(eq(juniorParticipantsTable.participantId, SAM));
  });

  it("keeps runners-up apart from winners and masks a private runner-up", async () => {
    const res = await asA(request(app).post(`/api/juniors/awards/${awardId}/nominees`))
      .send({ season: SEASON, placing: 2, participantId: PRIV, scoreLabel: "2nd" })
      .expect(201);
    expect(res.body).toMatchObject({ placing: 2, roomName: "Private Player" });
    await asA(request(app).post(`/api/juniors/awards/${awardId}/nominees`))
      .send({ season: SEASON, placing: 3, participantId: KAI })
      .expect(201);
    await asA(request(app).post(`/api/juniors/awards/${awardId}/nominees`))
      .send({ season: SEASON, placing: 1, name: "Nope" })
      .expect(400);
    const pub = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    // Runners-up never reach the public honour board.
    expect(JSON.stringify(pub.body)).not.toContain("Kai");
    expect(JSON.stringify(pub.body)).not.toContain("2nd");
  });

  it("names joint winners per child, collapsing private children to one 'Private Player'", async () => {
    const one = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON - 2, participantIds: [PRIV, KAI] })
      .expect(201);
    expect(one.body).toMatchObject({
      roomName: "Private Player & Kai Brown",
      publicName: "Private Player & Kai B",
    });
    const [ghost] = await db
      .insert(juniorParticipantsTable)
      .values({
        tenantId: tenantA,
        participantId: `${PRIV}-2`,
        displayName: "Second Hidden",
        isPrivate: true,
      })
      .returning();
    const two = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON - 3, participantIds: [PRIV, ghost.participantId] })
      .expect(201);
    expect(two.body).toMatchObject({ roomName: "Private Player", publicName: "Private Player" });
  });

  it("names a private child publicly only while an admin override is on", async () => {
    await db
      .update(juniorParticipantsTable)
      .set({ privacyOverride: true })
      .where(eq(juniorParticipantsTable.participantId, PRIV));
    const all = await asA(request(app).get("/api/juniors/awards/all")).expect(200);
    const w = (all.body[0].winners as Winner[]).find((x) => x.people[0]?.participantId === PRIV)!;
    expect(w.roomName).toBe("Hidden Child");
    expect(w.publicName).toBe("Hidden C");
    await db
      .update(juniorParticipantsTable)
      .set({ privacyOverride: false })
      .where(eq(juniorParticipantsTable.participantId, PRIV));
  });

  it("fails closed when a linked child's record is gone", async () => {
    const gone = `test-jaw-gone-${STAMP}`;
    await db
      .insert(juniorParticipantsTable)
      .values({ tenantId: tenantA, participantId: gone, displayName: "Gone Kid" });
    const res = await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON - 4, participantIds: [gone], published: true })
      .expect(201);
    await db.delete(juniorParticipantsTable).where(eq(juniorParticipantsTable.participantId, gone));
    const all = await asA(request(app).get("/api/juniors/awards/all")).expect(200);
    const w = (all.body[0].winners as Winner[]).find((x) => x.id === res.body.id)!;
    expect(w).toMatchObject({ roomName: "Private Player", publicName: "Private Player" });
    expect(w.people[0]).toMatchObject({ known: false, isPrivate: true });
    const pub = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(JSON.stringify(pub.body)).not.toContain("Gone");
  });

  it("refuses a stock photo with a player tagged on it", async () => {
    await db
      .insert(clubPhotoPlayersTable)
      .values({ tenantId: tenantA, photoId: stockPhoto, playerId: 424242 });
    await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, participantIds: [KAI], stockPhotoId: stockPhoto })
      .expect(422);
    await db.delete(clubPhotoPlayersTable).where(eq(clubPhotoPlayersTable.photoId, stockPhoto));
  });

  it("refuses a blank title or key", async () => {
    await asA(request(app).post("/api/juniors/awards")).send({ title: "   " }).expect(400);
    await asA(request(app).patch(`/api/juniors/awards/${awardId}`))
      .send({ key: "  " })
      .expect(400);
  });

  it("never lets another club see or change these awards", async () => {
    const list = await asB(request(app).get("/api/juniors/awards/all")).expect(200);
    expect(list.body).toEqual([]);
    const pub = await request(app)
      .get("/api/juniors/awards")
      .set("x-tenant-id", String(tenantB))
      .expect(200);
    expect(pub.body).toEqual([]);
    await asB(request(app).patch(`/api/juniors/awards/${awardId}`))
      .send({ title: "Hijack" })
      .expect(404);
    await asB(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, name: "Hijack" })
      .expect(404);
    const all = await asA(request(app).get("/api/juniors/awards/all")).expect(200);
    const winnerId = all.body[0].winners[0].id;
    const nomineeId = all.body[0].nominees[0].id;
    await asB(request(app).patch(`/api/juniors/award-winners/${winnerId}`))
      .send({ name: "Hijack" })
      .expect(404);
    await asB(request(app).delete(`/api/juniors/award-winners/${winnerId}`)).expect(404);
    await asB(request(app).patch(`/api/juniors/award-nominees/${nomineeId}`))
      .send({ name: "Hijack" })
      .expect(404);
    await asB(request(app).delete(`/api/juniors/award-nominees/${nomineeId}`)).expect(404);
    await asB(request(app).delete(`/api/juniors/awards/${awardId}`)).expect(404);
  });

  it("deletes an award with its winners and runners-up", async () => {
    await asA(request(app).delete(`/api/juniors/awards/${awardId}`)).expect(204);
    const all = await asA(request(app).get("/api/juniors/awards/all")).expect(200);
    expect(all.body).toEqual([]);
  });
});
