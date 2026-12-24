/**
 * Awards-night fields on awards and winners, and the runners-up endpoints
 * (plan 2026-12-23-001, U1a). A club can only point an award at its OWN
 * sponsor and a winner at its OWN photos; nominees never reach a public
 * honour roll.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  db,
  adminsTable,
  awardNomineesTable,
  playerImagesTable,
  sponsorsTable,
  tenantsTable,
} from "@workspace/db";
import { invalidateTenantConfigCache } from "../lib/tenant";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";

const STAMP = Date.now();

describe("awards-night fields and nominees", () => {
  let scenario: VotingScenario;
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let ownSponsorId: number;
  let otherSponsorId: number;
  let imageId: number;
  const imageUrl = `/objects/test-award-photo-${STAMP}.jpg`;

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-award-fields";
    scenario = await createVotingScenario({ playerCount: 2, rounds: [1], season: 2098 });
    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `award_fields_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;

    const [t] = await db
      .insert(tenantsTable)
      .values({ slug: `award-fields-${STAMP}`, name: "Other", plan: "pro", centralClubId: 9981 })
      .returning();
    otherTenantId = t.id;
    invalidateTenantConfigCache(otherTenantId);
    const [own] = await db
      .insert(sponsorsTable)
      .values({ name: "Own Sponsor", logoUrl: "/x.png" })
      .returning();
    const [other] = await db
      .insert(sponsorsTable)
      .values({ tenantId: otherTenantId, name: "Other Sponsor", logoUrl: "/y.png" })
      .returning();
    ownSponsorId = own.id;
    otherSponsorId = other.id;
    const [img] = await db
      .insert(playerImagesTable)
      .values({ playerId: scenario.playerIds[0], imageUrl })
      .returning();
    imageId = img.id;
  });

  afterAll(async () => {
    await scenario.cleanup();
    await db.delete(playerImagesTable).where(eq(playerImagesTable.id, imageId));
    await db.delete(sponsorsTable).where(inArray(sponsorsTable.id, [ownSponsorId, otherSponsorId]));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    invalidateTenantConfigCache(otherTenantId);
  });

  it("saves grade, category, presenter and the club's own sponsor", async () => {
    const res = await request(app)
      .patch(`/api/awards/${scenario.awardId}`)
      .set("Cookie", cookie)
      .send({
        grade: "A Grade",
        category: "Grade awards",
        presenterName: "Club President",
        sponsorId: ownSponsorId,
      });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      grade: "A Grade",
      category: "Grade awards",
      presenterName: "Club President",
      sponsorId: ownSponsorId,
    });
  });

  it("rejects another club's sponsor", async () => {
    const res = await request(app)
      .patch(`/api/awards/${scenario.awardId}`)
      .set("Cookie", cookie)
      .send({ sponsorId: otherSponsorId });
    expect(res.status).toBe(422);
  });

  it("saves a citation and the club's own photo on a winner, and rejects any other photo", async () => {
    const created = await request(app)
      .post(`/api/awards/${scenario.awardId}/winners`)
      .set("Cookie", cookie)
      .send({
        season: 2098,
        name: "Winner",
        citation: "For a season to remember.",
        photoUrl: imageUrl,
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      citation: "For a season to remember.",
      photoUrl: imageUrl,
    });

    const bad = await request(app)
      .patch(`/api/award-winners/${created.body.id}`)
      .set("Cookie", cookie)
      .send({ photoUrl: "https://example.com/not-ours.jpg" });
    expect(bad.status).toBe(422);

    const cleared = await request(app)
      .patch(`/api/award-winners/${created.body.id}`)
      .set("Cookie", cookie)
      .send({ photoUrl: null, statLineOverride: "Club champion" });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ photoUrl: null, statLineOverride: "Club champion" });
  });

  it("adds, edits and removes runners-up, which never reach the public honour roll", async () => {
    const [a] = scenario.playerIds;
    const created = await request(app)
      .post(`/api/awards/${scenario.awardId}/nominees`)
      .set("Cookie", cookie)
      .send({ season: 2098, placing: 2, playerId: a, name: "Runner Up", scoreLabel: "18 votes" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ placing: 2, playerId: a, name: "Runner Up" });

    const outside = await request(app)
      .post(`/api/awards/${scenario.awardId}/nominees`)
      .set("Cookie", cookie)
      .send({ season: 2098, placing: 3, playerId: 987_654_321, name: "Nobody" });
    expect(outside.status).toBe(422);

    const winnerPlacing = await request(app)
      .post(`/api/awards/${scenario.awardId}/nominees`)
      .set("Cookie", cookie)
      .send({ season: 2098, placing: 1, name: "Not a nominee" });
    expect(winnerPlacing.status).toBe(400);

    const edited = await request(app)
      .patch(`/api/award-nominees/${created.body.id}`)
      .set("Cookie", cookie)
      .send({ placing: 3 });
    expect(edited.status).toBe(200);
    expect(edited.body.placing).toBe(3);

    const list = await request(app)
      .get(`/api/awards/${scenario.awardId}/nominees`)
      .set("Cookie", cookie);
    expect(list.status).toBe(200);
    expect(list.body.map((n: { name: string }) => n.name)).toEqual(["Runner Up"]);

    // Admin-only, and never on the public awards list.
    expect((await request(app).get(`/api/awards/${scenario.awardId}/nominees`)).status).toBe(401);
    const pub = await request(app).get("/api/awards");
    expect(JSON.stringify(pub.body)).not.toContain("Runner Up");

    const del = await request(app)
      .delete(`/api/award-nominees/${created.body.id}`)
      .set("Cookie", cookie);
    expect(del.status).toBe(204);
  });

  it("never lets another club's admin read or change this club's nominees", async () => {
    const [mine] = await db
      .insert(awardNomineesTable)
      .values({ awardId: scenario.awardId, season: 2098, placing: 2, name: "Kept Safe" })
      .returning();
    const [otherAdmin] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `award_fields_other_${STAMP}`,
        displayName: "B",
        passwordHash: "x",
      })
      .returning();
    const otherCookie = `${SESSION_COOKIE}=${encodeSession({
      adminId: otherAdmin.id,
      issuedAt: Date.now(),
    })}`;
    const asOther = (r: request.Test) =>
      r.set("x-tenant-id", String(otherTenantId)).set("Cookie", otherCookie);
    try {
      // The other club's admin is signed in to their own club...
      const own = await asOther(request(app).get("/api/admin/awards"));
      expect(own.status).toBe(200);
      // ...but this club's award and nominee don't exist for them.
      expect(
        (await asOther(request(app).get(`/api/awards/${scenario.awardId}/nominees`))).status,
      ).toBe(404);
      expect(
        (
          await asOther(
            request(app)
              .post(`/api/awards/${scenario.awardId}/nominees`)
              .send({ season: 2098, placing: 2, name: "Intruder" }),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await asOther(
            request(app).patch(`/api/award-nominees/${mine.id}`).send({ name: "Hacked" }),
          )
        ).status,
      ).toBe(404);
      expect((await asOther(request(app).delete(`/api/award-nominees/${mine.id}`))).status).toBe(
        404,
      );
      const [still] = await db
        .select()
        .from(awardNomineesTable)
        .where(eq(awardNomineesTable.id, mine.id));
      expect(still.name).toBe("Kept Safe");
    } finally {
      await db.delete(awardNomineesTable).where(eq(awardNomineesTable.id, mine.id));
      await db.delete(adminsTable).where(eq(adminsTable.id, otherAdmin.id));
    }
  });

  it("rejects an empty nominee update instead of failing", async () => {
    const [n] = await db
      .insert(awardNomineesTable)
      .values({ awardId: scenario.awardId, season: 2098, placing: 2, name: "Empty Patch" })
      .returning();
    try {
      const res = await request(app)
        .patch(`/api/award-nominees/${n.id}`)
        .set("Cookie", cookie)
        .send({});
      expect(res.status).toBe(400);
    } finally {
      await db.delete(awardNomineesTable).where(eq(awardNomineesTable.id, n.id));
    }
  });
});
