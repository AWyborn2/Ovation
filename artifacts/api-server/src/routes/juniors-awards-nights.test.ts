import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app, { logUrl } from "../app";
import {
  db,
  adminsTable,
  tenantsTable,
  awardPresentationsTable,
  awardsTable,
  juniorParticipantsTable,
  juniorPhotosTable,
  clubPhotosTable,
  juniorPhotoParticipantsTable,
  juniorMatchDisplaySettingsTable,
  juniorAwardsTable,
  juniorAwardWinnersTable,
  juniorAwardNomineesTable,
  juniorAwardPresentationsTable,
} from "@workspace/db";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import { invalidateTenantConfigCache } from "../lib/tenant";

/**
 * Junior awards night decks (plan 2026-12-23-001, Phase 7c): built from junior
 * awards only, shown through their own secret link (never a senior one), with
 * the night's names and consented photos, and published to the junior honour
 * board with no posts. Real-DB integration test.
 */

const STAMP = Date.now();
const SAM = `test-jan-sam-${STAMP}`;
const PRIV = `test-jan-priv-${STAMP}`;
const SEASON = 2094;

type Show = {
  slides: { type: string; awardId?: number | null }[];
  awards: {
    id: number;
    title: string;
    category: string | null;
    winners: { name: string; photoUrl: string | null }[];
    nominees: { name: string; placing: number }[];
  }[];
};

describe("junior awards nights (integration)", () => {
  let tenantA = 0;
  let tenantB = 0;
  let cookieA = "";
  let cookieB = "";
  const adminIds: number[] = [];
  let awardId = 0;
  let otherClubAward = 0;
  let samPhoto = 0;
  let deckId = 0;
  let token = "";
  let seniorDeck = 0;
  const seniorToken = `senior-token-${STAMP}-abcdefghijkl`;

  const asA = (r: request.Test) => r.set("x-tenant-id", String(tenantA)).set("Cookie", cookieA);
  const asB = (r: request.Test) => r.set("x-tenant-id", String(tenantB)).set("Cookie", cookieB);
  const publicA = (r: request.Test) => r.set("x-tenant-id", String(tenantA));

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-junior-nights";
    const make = async (key: string, clubId: number) => {
      const [t] = await db
        .insert(tenantsTable)
        .values({
          slug: `jan-${key}-${STAMP}`,
          centralClubId: clubId,
          readsFromCentral: true,
          name: `JAN ${key}`,
          plan: "pilot",
        })
        .returning();
      invalidateTenantConfigCache(t.id);
      return t.id;
    };
    tenantA = await make("a", 93_000 + (STAMP % 1000));
    tenantB = await make("b", 94_000 + (STAMP % 1000));
    const admin = async (tenantId: number, key: string) => {
      const [a] = await db
        .insert(adminsTable)
        .values({
          tenantId,
          username: `test_admin_jan_${key}_${STAMP}`,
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
    ]);
    await db
      .insert(juniorMatchDisplaySettingsTable)
      .values({ tenantId: tenantA, nameStyle: "first_initial" });
    const [p] = await db
      .insert(juniorPhotosTable)
      .values({ tenantId: tenantA, participantId: SAM, objectPath: `/objects/jan/${SAM}.jpg` })
      .returning();
    samPhoto = p.id;
    await db
      .insert(juniorPhotoParticipantsTable)
      .values({ tenantId: tenantA, photoId: p.id, participantId: SAM });

    const [award] = await db
      .insert(juniorAwardsTable)
      .values({ tenantId: tenantA, key: `best-${STAMP}`, title: "Best Junior", ageGroup: "Year 6" })
      .returning();
    awardId = award.id;
    await db.insert(juniorAwardWinnersTable).values({
      tenantId: tenantA,
      awardId,
      season: SEASON,
      participantIds: [SAM],
      photoId: samPhoto,
      citation: "Great season",
    });
    await db
      .insert(juniorAwardNomineesTable)
      .values([{ tenantId: tenantA, awardId, season: SEASON, placing: 2, participantId: PRIV }]);
    const [other] = await db
      .insert(juniorAwardsTable)
      .values({ tenantId: tenantB, key: `other-${STAMP}`, title: "Other club award" })
      .returning();
    otherClubAward = other.id;

    // A senior deck of the same club with its own live link.
    const [sd] = await db
      .insert(awardPresentationsTable)
      .values({
        tenantId: tenantA,
        season: SEASON,
        title: "Senior night",
        status: "ready",
        presenterToken: seniorToken,
      })
      .returning();
    seniorDeck = sd.id;
  });

  afterAll(async () => {
    const tenants = [tenantA, tenantB].filter(Boolean);
    await db
      .delete(juniorAwardPresentationsTable)
      .where(inArray(juniorAwardPresentationsTable.tenantId, tenants));
    await db.delete(awardPresentationsTable).where(eq(awardPresentationsTable.id, seniorDeck));
    await db.delete(juniorAwardsTable).where(inArray(juniorAwardsTable.tenantId, tenants));
    await db
      .delete(juniorPhotoParticipantsTable)
      .where(inArray(juniorPhotoParticipantsTable.tenantId, tenants));
    await db.delete(juniorPhotosTable).where(inArray(juniorPhotosTable.tenantId, tenants));
    await db.delete(clubPhotosTable).where(inArray(clubPhotosTable.tenantId, tenants));
    await db
      .delete(juniorMatchDisplaySettingsTable)
      .where(inArray(juniorMatchDisplaySettingsTable.tenantId, tenants));
    await db
      .delete(juniorParticipantsTable)
      .where(inArray(juniorParticipantsTable.tenantId, tenants));
    await db.delete(adminsTable).where(inArray(adminsTable.id, adminIds));
    await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenants));
  });

  it("needs an admin for every deck route", async () => {
    await publicA(request(app).get("/api/juniors/awards-nights")).expect(401);
    await publicA(request(app).post("/api/juniors/awards-nights"))
      .send({ season: SEASON })
      .expect(401);
  });

  it("builds a deck from the club's junior awards, grouped by age group", async () => {
    const res = await asA(request(app).post("/api/juniors/awards-nights"))
      .send({ season: SEASON })
      .expect(201);
    deckId = res.body.id;
    expect(res.body.title).toContain("Junior Awards Night");
    const types = (res.body.slides as { type: string; awardId?: number; heading?: string }[]).map(
      (s) => s.type,
    );
    expect(types).toEqual([
      "title",
      "welcome",
      "section",
      "nominees",
      "reveal",
      "seasonInNumbers",
      "thanks",
    ]);
    const section = res.body.slides.find((s: { type: string }) => s.type === "section");
    expect(section.heading).toBe("Year 6");
    // The deck is not published, so the winner is not public yet: no warning about that.
    expect(res.body.status).toBe("draft");
  });

  it("refuses a slide that names another club's junior award", async () => {
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({
        slides: [{ id: "x1", type: "reveal", awardId: otherClubAward, notes: "", skip: false }],
      })
      .expect(422);
  });

  it("rehearses with full names, a private runner-up masked and the consented photo", async () => {
    const res = await asA(request(app).get(`/api/juniors/awards-nights/${deckId}/show`)).expect(
      200,
    );
    const show = res.body as Show;
    const award = show.awards.find((a) => a.id === awardId)!;
    expect(award.category).toBe("Year 6");
    expect(award.winners).toEqual([
      expect.objectContaining({ name: "Sam Wilson", photoUrl: `/api/juniors/photos/${samPhoto}` }),
    ]);
    expect(award.nominees).toEqual([{ season: SEASON, placing: 2, name: "Private Player" }]);
    const text = JSON.stringify(show);
    expect(text).not.toContain("Hidden");
    expect(text).not.toContain(SAM);
    expect(text).not.toContain(PRIV);
  });

  it("carries no ids or photo choices in the show, and names a joint winner per child", async () => {
    const [stock] = await db
      .insert(clubPhotosTable)
      .values({
        tenantId: tenantA,
        objectPath: `/objects/jan/stock-${STAMP}.jpg`,
        thumbPath: `/objects/jan/stock-${STAMP}-t.jpg`,
        width: 1600,
        height: 1000,
        juniorStock: true,
      })
      .returning();
    const [joint] = await db
      .insert(juniorAwardWinnersTable)
      .values({
        tenantId: tenantA,
        awardId,
        season: SEASON,
        participantIds: [PRIV, SAM],
        stockPhotoId: stock.id,
        displayOrder: 1,
      })
      .returning();
    const res = await asA(request(app).get(`/api/juniors/awards-nights/${deckId}/show`)).expect(
      200,
    );
    const winners = (res.body as Show).awards[0].winners;
    expect(winners[1]).toMatchObject({ name: "Private Player & Sam Wilson" });
    expect(winners[1].photoUrl).toContain(`stock-${STAMP}`);
    const keys = new Set<string>();
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object")
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
    };
    walk(res.body);
    for (const k of [
      "participantIds",
      "participantId",
      "photoId",
      "stockPhotoId",
      "presenterToken",
      "id_",
    ]) {
      expect(keys.has(k)).toBe(false);
    }
    await db.delete(juniorAwardWinnersTable).where(eq(juniorAwardWinnersTable.id, joint.id));
  });

  it("saves a long deck (well over the usual 100 KB request limit)", async () => {
    const slides = Array.from({ length: 120 }, (_, i) => ({
      id: `long-${i}`,
      type: "text",
      heading: `Slide ${i}`,
      body: null,
      notes: "n".repeat(1900),
      skip: false,
    }));
    const res = await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ slides })
      .expect(200);
    expect(res.body.slides).toHaveLength(120);
    await asA(request(app).post(`/api/juniors/awards-nights/${deckId}/rebuild`)).expect(200);
  });

  it("drops the photo from the show once the child's photo is withheld", async () => {
    await db
      .update(juniorParticipantsTable)
      .set({ photoWithheld: true })
      .where(eq(juniorParticipantsTable.participantId, SAM));
    const res = await asA(request(app).get(`/api/juniors/awards-nights/${deckId}/show`)).expect(
      200,
    );
    expect((res.body as Show).awards[0].winners[0].photoUrl).toBeNull();
    await db
      .update(juniorParticipantsTable)
      .set({ photoWithheld: false })
      .where(eq(juniorParticipantsTable.participantId, SAM));
  });

  it("serves the junior link only while ready, and never through a senior link (or the reverse)", async () => {
    const link = await asA(
      request(app).post(`/api/juniors/awards-nights/${deckId}/presenter-link`),
    ).expect(200);
    token = link.body.presenterToken;
    expect(token.length).toBeGreaterThanOrEqual(20);
    // A draft deck isn't served by its link.
    await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(404);
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ status: "ready" })
      .expect(200);
    const show = await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(
      200,
    );
    expect(show.headers["cache-control"]).toContain("no-store");
    expect((show.body as Show).awards[0].winners[0].name).toBe("Sam Wilson");

    // The junior code opens nothing on the senior route, and the senior code nothing here.
    await publicA(request(app).get(`/api/awards-night-show/${token}`)).expect(404);
    await publicA(request(app).get(`/api/juniors/awards-night-show/${seniorToken}`)).expect(404);
    // Another club never sees it.
    await request(app)
      .get(`/api/juniors/awards-night-show/${token}`)
      .set("x-tenant-id", String(tenantB))
      .expect(404);
  });

  it("stops an old link the moment it is replaced or turned off", async () => {
    const again = await asA(
      request(app).post(`/api/juniors/awards-nights/${deckId}/presenter-link`),
    ).expect(200);
    await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(404);
    token = again.body.presenterToken;
    await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(200);
    await asA(request(app).delete(`/api/juniors/awards-nights/${deckId}/presenter-link`)).expect(
      200,
    );
    await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(404);
    const last = await asA(
      request(app).post(`/api/juniors/awards-nights/${deckId}/presenter-link`),
    ).expect(200);
    token = last.body.presenterToken;
  });

  it("redacts a private child's name in typed text on the live link, read at show time", async () => {
    const [typed] = await db
      .insert(juniorAwardWinnersTable)
      .values({
        tenantId: tenantA,
        awardId,
        season: SEASON,
        name: "Hidden Child",
        citation: "Well done Hidden Child, a great season",
        statLineOverride: "Hidden Child: 40 runs",
        displayOrder: 5,
      })
      .returning();
    await db
      .insert(juniorAwardNomineesTable)
      .values({ tenantId: tenantA, awardId, season: SEASON, placing: 3, name: "Hidden Child" });
    const deck = await asA(request(app).get(`/api/juniors/awards-nights/${deckId}`)).expect(200);
    const slides = [
      ...deck.body.slides,
      {
        id: "typed-text",
        type: "text",
        heading: "For Hidden Child",
        body: "Hidden Child",
        notes: "Thank Hidden Child",
        skip: false,
      },
    ];
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ slides })
      .expect(200);

    const show = await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(
      200,
    );
    expect(JSON.stringify(show.body)).not.toContain("Hidden Child");
    const w = (show.body as Show).awards[0].winners.find((x) => x.name === "Private Player");
    expect(w).toBeDefined();

    // A child made private after the deck was built shows as "Private Player" too.
    await db
      .update(juniorParticipantsTable)
      .set({ isPrivate: true })
      .where(eq(juniorParticipantsTable.participantId, SAM));
    const later = await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(
      200,
    );
    expect(JSON.stringify(later.body)).not.toContain("Sam Wilson");
    await db
      .update(juniorParticipantsTable)
      .set({ isPrivate: false })
      .where(eq(juniorParticipantsTable.participantId, SAM));

    // Put the deck back for the tests that follow.
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ slides: deck.body.slides })
      .expect(200);
    await db.delete(juniorAwardWinnersTable).where(eq(juniorAwardWinnersTable.id, typed.id));
    await db
      .delete(juniorAwardNomineesTable)
      .where(
        and(eq(juniorAwardNomineesTable.awardId, awardId), eq(juniorAwardNomineesTable.placing, 3)),
      );
  });

  it("keeps the junior link out of the request logs", () => {
    expect(logUrl("/api/juniors/awards-night-show/abcDEF123_-xyz?x=1")).toBe(
      "/api/juniors/awards-night-show/[token]",
    );
    expect(logUrl("/juniors/present/abcDEF123_-xyz")).toBe("/juniors/present/[token]");
  });

  it("leaves out a slide naming a senior award's id", async () => {
    const [senior] = await db
      .insert(awardsTable)
      .values({ tenantId: tenantA, key: `senior-${STAMP}`, title: "Senior Club Champion" })
      .returning();
    const clash = await db
      .select()
      .from(juniorAwardsTable)
      .where(eq(juniorAwardsTable.id, senior.id));
    if (clash.length === 0) {
      const deck = await asA(request(app).get(`/api/juniors/awards-nights/${deckId}`)).expect(200);
      await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
        .send({
          slides: [
            ...deck.body.slides,
            { id: "senior-x", type: "reveal", awardId: senior.id, notes: "", skip: false },
          ],
        })
        .expect(200);
      const show = await publicA(
        request(app).get(`/api/juniors/awards-night-show/${token}`),
      ).expect(200);
      expect(JSON.stringify(show.body)).not.toContain("Senior Club Champion");
      expect((show.body as Show).slides.some((sl) => sl.awardId === senior.id)).toBe(false);
      await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
        .send({ slides: deck.body.slides })
        .expect(200);
    }
    await db.delete(awardsTable).where(eq(awardsTable.id, senior.id));
  });

  it("keeps the deck from another club's admins", async () => {
    await asB(request(app).get(`/api/juniors/awards-nights/${deckId}`)).expect(404);
    await asB(request(app).get(`/api/juniors/awards-nights/${deckId}/show`)).expect(404);
    await asB(request(app).post(`/api/juniors/awards-nights/${deckId}/publish`)).expect(404);
    await asB(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ title: "Hijack" })
      .expect(404);
    await asB(request(app).post(`/api/juniors/awards-nights/${deckId}/rebuild`)).expect(404);
    await asB(request(app).post(`/api/juniors/awards-nights/${deckId}/presenter-link`)).expect(404);
    await asB(request(app).delete(`/api/juniors/awards-nights/${deckId}/presenter-link`)).expect(
      404,
    );
    await asB(request(app).delete(`/api/juniors/awards-nights/${deckId}`)).expect(404);
    const still = await asA(request(app).get(`/api/juniors/awards-nights/${deckId}`)).expect(200);
    expect(still.body.title).not.toBe("Hijack");
    expect(still.body.presenterToken).toBe(token);
    const list = await asB(request(app).get("/api/juniors/awards-nights")).expect(200);
    expect(list.body).toEqual([]);
  });

  it("won't publish before the night's date", async () => {
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ eventDate: "2099-12-31" })
      .expect(200);
    await asA(request(app).post(`/api/juniors/awards-nights/${deckId}/publish`)).expect(409);
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ eventDate: null })
      .expect(200);
  });

  it("publishes the revealed winners to the junior honour board, with public names and no posts", async () => {
    const before = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(before.body).toEqual([]);
    const res = await asA(request(app).post(`/api/juniors/awards-nights/${deckId}/publish`)).expect(
      200,
    );
    expect(res.body).toMatchObject({
      winnersPublished: 1,
      awardsPublished: 1,
      draftsCreated: 0,
    });
    expect(res.body.night.status).toBe("published");
    const after = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    expect(after.body[0].winners).toEqual([
      expect.objectContaining({ season: SEASON, name: "Sam W" }),
    ]);
    // A published night's link stops working.
    await publicA(request(app).get(`/api/juniors/awards-night-show/${token}`)).expect(404);
  });

  it("never puts back a winner hidden after it was public, on a repeat publish", async () => {
    const all = await asA(request(app).get("/api/juniors/awards/all")).expect(200);
    const sam = (all.body[0].winners as { id: number; publicName: string }[]).find(
      (w) => w.publicName === "Sam W",
    )!;
    // A parent asks for the winner to come down.
    await asA(request(app).patch(`/api/juniors/award-winners/${sam.id}`))
      .send({ published: false })
      .expect(200);
    // A winner added since the night.
    await asA(request(app).post(`/api/juniors/awards/${awardId}/winners`))
      .send({ season: SEASON, name: "Late Addition" })
      .expect(201);
    const again = await asA(
      request(app).post(`/api/juniors/awards-nights/${deckId}/publish`),
    ).expect(200);
    expect(again.body.winnersPublished).toBe(1);
    const pub = await publicA(request(app).get("/api/juniors/awards")).expect(200);
    const names = (pub.body[0].winners as { name: string }[]).map((w) => w.name);
    expect(names).not.toContain("Sam W");
    expect(names).toContain("Private Player"); // the late typed name, in public
    // A published night's status can't be changed back.
    await asA(request(app).patch(`/api/juniors/awards-nights/${deckId}`))
      .send({ status: "ready" })
      .expect(409);
  });

  it("refuses to publish a draft night", async () => {
    const res = await asA(request(app).post("/api/juniors/awards-nights"))
      .send({ season: SEASON })
      .expect(201);
    await asA(request(app).post(`/api/juniors/awards-nights/${res.body.id}/publish`)).expect(409);
  });
});
