/**
 * Awards night slide shows (plan 2026-12-23-001, Phase 2): build from the
 * season's awards, edit, rebuild, warnings, and strict tenant isolation (a
 * real admin of another club gets 404 everywhere and never sees the deck).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  db,
  adminsTable,
  awardsTable,
  awardWinnersTable,
  awardPresentationsTable,
  tenantsTable,
} from "@workspace/db";
import { invalidateTenantConfigCache } from "../lib/tenant";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";

const STAMP = Date.now();
const SEASON = 2097;

type Slide = {
  id: string;
  type: string;
  awardId?: number | null;
  heading?: string | null;
  notes: string;
  skip: boolean;
};

describe("awards nights", () => {
  let scenario: VotingScenario;
  let adminId: number;
  let cookie: string;
  let otherTenantId: number;
  let otherAdminId: number;
  let otherCookie: string;
  let foreignAwardId: number;
  let deckId: number;
  /** Every deck this suite creates, so cleanup never touches anyone else's. */
  const created: number[] = [];

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-awards-nights";
    scenario = await createVotingScenario({ playerCount: 2, rounds: [1], season: SEASON });
    await db
      .update(awardsTable)
      .set({ category: "Grade awards", published: true })
      .where(eq(awardsTable.id, scenario.awardId));
    await db.insert(awardWinnersTable).values({
      awardId: scenario.awardId,
      season: SEASON,
      playerId: scenario.playerIds[0],
      name: "Night Winner",
      published: true,
    });
    const [admin] = await db
      .insert(adminsTable)
      .values({ username: `awards_night_${STAMP}`, displayName: "A", passwordHash: "x" })
      .returning();
    adminId = admin.id;
    cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;

    const [t] = await db
      .insert(tenantsTable)
      .values({ slug: `awards-night-${STAMP}`, name: "Other", plan: "pro", centralClubId: 9991 })
      .returning();
    otherTenantId = t.id;
    invalidateTenantConfigCache(otherTenantId);
    const [other] = await db
      .insert(adminsTable)
      .values({
        tenantId: otherTenantId,
        username: `awards_night_other_${STAMP}`,
        displayName: "B",
        passwordHash: "x",
      })
      .returning();
    otherAdminId = other.id;
    otherCookie = `${SESSION_COOKIE}=${encodeSession({ adminId: other.id, issuedAt: Date.now() })}`;
    const [foreign] = await db
      .insert(awardsTable)
      .values({
        tenantId: otherTenantId,
        key: `foreign-${STAMP}`,
        title: "Their Medal",
        published: true,
      })
      .returning();
    foreignAwardId = foreign.id;
  });

  afterAll(async () => {
    if (created.length > 0) {
      await db.delete(awardPresentationsTable).where(inArray(awardPresentationsTable.id, created));
    }
    await scenario.cleanup();
    await db.delete(awardsTable).where(eq(awardsTable.id, foreignAwardId));
    await db.delete(adminsTable).where(eq(adminsTable.id, otherAdminId));
    await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  it("needs an admin", async () => {
    expect((await request(app).get("/api/awards-nights")).status).toBe(401);
    expect((await request(app).post("/api/awards-nights").send({ season: SEASON })).status).toBe(
      401,
    );
  });

  it("builds a deck from the season's awards, with warnings", async () => {
    const res = await request(app)
      .post("/api/awards-nights")
      .set("Cookie", cookie)
      .send({ season: SEASON });
    expect(res.status).toBe(201);
    deckId = res.body.id;
    created.push(deckId);
    expect(res.body).toMatchObject({ season: SEASON, status: "draft" });
    expect(res.body.title).toContain("2097/98 Awards Night");
    const slides = res.body.slides as Slide[];
    expect(slides[0].type).toBe("title");
    expect(slides.find((s) => s.type === "section" && s.heading === "Grade awards")).toBeTruthy();
    expect(slides.find((s) => s.type === "reveal" && s.awardId === scenario.awardId)).toBeTruthy();
    expect(slides.at(-1)?.type).toBe("thanks");
    // The winner has no photo, and is already on the public website.
    const kinds = (res.body.warnings as Array<{ kind: string; awardId: number }>)
      .filter((w) => w.awardId === scenario.awardId)
      .map((w) => w.kind);
    expect(kinds).toEqual(expect.arrayContaining(["noPhoto", "publicWinner"]));
  });

  it("saves details and edited slides, and lists the deck", async () => {
    const got = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const slides = (got.body.slides as Slide[]).map((s, i) =>
      i === 1 ? { ...s, notes: "Welcome everyone", skip: true } : s,
    );
    const res = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ eventDate: "2098-03-21", venue: " Clubrooms ", status: "ready", slides });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      eventDate: "2098-03-21",
      venue: "Clubrooms",
      status: "ready",
    });
    expect(res.body.slides[1]).toMatchObject({ notes: "Welcome everyone", skip: true });

    const list = await request(app).get("/api/awards-nights").set("Cookie", cookie);
    const mine = (list.body as Array<{ id: number; slideCount: number }>).find(
      (d) => d.id === deckId,
    );
    expect(mine?.slideCount).toBe(slides.length);
  });

  it("rejects bad slides and steps that belong to later phases", async () => {
    const got = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const slides = got.body.slides as Slide[];
    const dupe = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides: [...slides, slides[0]] });
    expect(dupe.status).toBe(400);
    const foreign = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({
        slides: [
          ...slides,
          { id: "s_foreign", type: "reveal", awardId: foreignAwardId, notes: "", skip: false },
        ],
      });
    expect(foreign.status).toBe(422);
    const presented = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ status: "presented" });
    expect(presented.status).toBe(400);
    const empty = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({});
    expect(empty.status).toBe(400);
  });

  it("keeps the date the club typed, and rejects a date-time", async () => {
    const ok = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ eventDate: "2098-03-01" });
    expect(ok.body.eventDate).toBe("2098-03-01");
    const bad = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ eventDate: "2098-03-21T00:00:00+08:00" });
    expect(bad.status).toBe(400);
  });

  it("saves a full deck with long presenter notes", async () => {
    const got = await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie);
    const base = got.body.slides as Slide[];
    const big = Array.from({ length: 120 }, (_, i) => ({
      ...base[i % base.length],
      id: `s_big_${i}`,
      notes: "n".repeat(2000),
    }));
    const res = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ slides: big });
    expect(res.status).toBe(200);
    expect(res.body.slides).toHaveLength(120);
  });

  it("still saves when a slide's award has been deleted, and warns", async () => {
    const [gone] = await db
      .insert(awardsTable)
      .values({ key: `gone-${STAMP}`, title: "Gone" })
      .returning();
    await db.delete(awardsTable).where(eq(awardsTable.id, gone.id));
    const res = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({
        slides: [{ id: "s_gone", type: "reveal", awardId: gone.id, notes: "", skip: false }],
      });
    expect(res.status).toBe(200);
    expect((res.body.warnings as Array<{ kind: string }>).map((w) => w.kind)).toContain(
      "missingAward",
    );
  });

  it("drops an award id from a slide type that doesn't show one", async () => {
    const res = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({
        slides: [{ id: "s_t", type: "text", awardId: scenario.awardId, notes: "", skip: false }],
      });
    expect(res.status).toBe(200);
    expect(res.body.slides[0].awardId).toBeNull();
  });

  it("rebuilds the slides from the awards, replacing edits", async () => {
    const res = await request(app)
      .post(`/api/awards-nights/${deckId}/rebuild`)
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect((res.body.slides as Slide[]).every((s) => s.notes === "" && !s.skip)).toBe(true);
    // Details survive a rebuild.
    expect(res.body).toMatchObject({ venue: "Clubrooms", status: "ready" });
  });

  it("is invisible to another club's admin", async () => {
    const as = (r: request.Test) =>
      r.set("x-tenant-id", String(otherTenantId)).set("Cookie", otherCookie);
    const list = await as(request(app).get("/api/awards-nights"));
    expect(list.status).toBe(200);
    expect((list.body as Array<{ id: number }>).map((d) => d.id)).not.toContain(deckId);
    expect((await as(request(app).get(`/api/awards-nights/${deckId}`))).status).toBe(404);
    expect(
      (await as(request(app).patch(`/api/awards-nights/${deckId}`).send({ title: "Hijacked" })))
        .status,
    ).toBe(404);
    expect((await as(request(app).post(`/api/awards-nights/${deckId}/rebuild`))).status).toBe(404);
    expect((await as(request(app).delete(`/api/awards-nights/${deckId}`))).status).toBe(404);
    const [still] = await db
      .select()
      .from(awardPresentationsTable)
      .where(eq(awardPresentationsTable.id, deckId));
    expect(still.title).not.toBe("Hijacked");
    // Their own deck never picks up this club's awards.
    const theirs = await as(request(app).post("/api/awards-nights").send({ season: SEASON }));
    expect(theirs.status).toBe(201);
    created.push(theirs.body.id);
    expect((theirs.body.slides as Slide[]).map((s) => s.awardId).filter(Boolean)).toEqual([
      foreignAwardId,
    ]);
  });

  it("won't move a presented night back to draft or ready", async () => {
    await db
      .update(awardPresentationsTable)
      .set({ status: "presented" })
      .where(eq(awardPresentationsTable.id, deckId));
    const res = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ status: "ready" });
    expect(res.status).toBe(409);
    // Other edits still save.
    const notes = await request(app)
      .patch(`/api/awards-nights/${deckId}`)
      .set("Cookie", cookie)
      .send({ venue: "Main hall" });
    expect(notes.status).toBe(200);
  });

  it("deletes the deck", async () => {
    expect(
      (await request(app).delete(`/api/awards-nights/${deckId}`).set("Cookie", cookie)).status,
    ).toBe(204);
    expect(
      (await request(app).get(`/api/awards-nights/${deckId}`).set("Cookie", cookie)).status,
    ).toBe(404);
  });
});
