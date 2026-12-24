/**
 * A captain's voting board lists only their own club's voted awards
 * (awards-night plan U0d). Voting configs carry no tenant_id, and the board
 * used to look the parent award up by id alone, so a captain at another club
 * with the same grade saw Halls Head's award and its players.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import app from "../app";
import { encodeCaptainSession, CAPTAIN_SESSION_COOKIE } from "../lib/auth";
import { db, captainsTable, captainGradePermissionsTable, tenantsTable } from "@workspace/db";
import { invalidateTenantConfigCache } from "../lib/tenant";
import { createVotingScenario, type VotingScenario } from "../lib/voting.test-helpers";

const GRADE = "A Grade";
const STAMP = Date.now();

describe("GET /captain/voting tenant isolation", () => {
  let scenario: VotingScenario;
  let otherTenantId: number;
  let otherCaptainId: number;
  let otherCookie: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-captain-isolation";
    // Halls Head (tenant 1) runs an open voted award in A Grade.
    scenario = await createVotingScenario({
      grade: GRADE,
      season: 2099,
      playerCount: 3,
      rounds: [1],
      votingEnabled: true,
      votingOpen: true,
      tallyVisible: false,
      autoHideAfterRounds: null,
    });

    const [t] = await db
      .insert(tenantsTable)
      .values({
        slug: `captain-iso-${STAMP}`,
        centralClubId: 9971,
        readsFromCentral: true,
        name: "Other Club",
        plan: "pro",
      })
      .returning();
    otherTenantId = t.id;
    invalidateTenantConfigCache(otherTenantId);
    const [c] = await db
      .insert(captainsTable)
      .values({
        tenantId: otherTenantId,
        username: `iso_captain_${STAMP}`,
        displayName: "Other Captain",
        passwordHash: "x",
      })
      .returning();
    otherCaptainId = c.id;
    await db.insert(captainGradePermissionsTable).values({ captainId: c.id, grade: GRADE });
    otherCookie = `${CAPTAIN_SESSION_COOKIE}=${encodeCaptainSession({
      captainId: c.id,
      issuedAt: Date.now(),
    })}`;
  });

  afterAll(async () => {
    await scenario.cleanup();
    await db
      .delete(captainGradePermissionsTable)
      .where(eq(captainGradePermissionsTable.captainId, otherCaptainId));
    await db.delete(captainsTable).where(eq(captainsTable.id, otherCaptainId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    invalidateTenantConfigCache(otherTenantId);
  });

  it("never shows another club's award to a captain with the same grade", async () => {
    const res = await request(app)
      .get("/api/captain/voting")
      .set("x-tenant-id", String(otherTenantId))
      .set("Cookie", otherCookie);
    expect(res.status).toBe(200);
    const configIds = (res.body as Array<{ configId: number }>).map((v) => v.configId);
    expect(configIds).not.toContain(scenario.configId);
  });

  it("still shows the award to the club's own captain", async () => {
    const ownCookie = `${CAPTAIN_SESSION_COOKIE}=${encodeCaptainSession({
      captainId: scenario.captainId,
      issuedAt: Date.now(),
    })}`;
    const res = await request(app)
      .get("/api/captain/voting")
      .set("x-tenant-id", "1")
      .set("Cookie", ownCookie);
    expect(res.status).toBe(200);
    const configIds = (res.body as Array<{ configId: number }>).map((v) => v.configId);
    expect(configIds).toContain(scenario.configId);
  });
});
