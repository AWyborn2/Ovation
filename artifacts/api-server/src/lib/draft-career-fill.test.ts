/**
 * Games milestone cards made before cards carried a career (#720) get one when
 * opened (`GET /social-drafts/:id`), from the club's milestone board, matched
 * on the card's player and tier. A posted card, a card with any career field
 * already set (an admin's value, blank or not), a junior card and another
 * milestone are never changed. Real-DB test; the board itself is stubbed (its
 * central reads have their own suites).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  adminsTable,
  socialDraftRevisionsTable,
  socialDraftsTable,
  tenantsTable,
} from "@workspace/db";
import type * as MilestonesRoute from "../routes/milestones";

type MilestonesModule = typeof MilestonesRoute;
const board = vi.hoisted(() => ({ items: [] as Array<Record<string, unknown>> }));
vi.mock("../routes/milestones", async (importOriginal) => {
  const actual = await importOriginal<MilestonesModule>();
  return {
    ...actual,
    buildMilestonesForSource: vi.fn(async () => ({
      recencyWeeks: 4,
      windowStart: null,
      featured: false,
      items: board.items,
    })),
  };
});

const { default: app } = await import("../app");
const { encodeSession, SESSION_COOKIE } = await import("./auth");
const { needsCareerFill } = await import("./draft-career-fill");

const STAMP = Date.now();
const CAREER = {
  runs: 2454,
  wickets: 61,
  catches: 88,
  stumpings: 0,
  highScore: "112*",
  bestBowling: "5/31",
};
const FIELDS = {
  careerRuns: 2454,
  careerWickets: 61,
  careerCatches: 88,
  careerStumpings: 0,
  careerHighScore: "112*",
  careerBestBowling: "5/31",
};
let tenantId = 0;
let adminId = 0;
let cookie = "";

const milestoneInput = (extra: Record<string, unknown> = {}) => ({
  kind: "milestone",
  playerName: "Cameron Hill",
  tierLabel: "200 Games",
  milestoneLabel: "Career Games",
  currentValue: 200,
  threshold: 200,
  headline: "200 career games",
  ...extra,
});

async function draft(cardInput: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const [row] = await db
    .insert(socialDraftsTable)
    .values({
      tenantId,
      engine: "milestone",
      cardInput,
      subjectPlayerId: 501,
      ...extra,
    })
    .returning();
  return row!;
}
const open = (id: number) =>
  request(app)
    .get(`/api/social-drafts/${id}`)
    .set("Cookie", cookie)
    .set("x-tenant-id", String(tenantId));
const readInput = async (id: number) =>
  (await db.select().from(socialDraftsTable).where(eq(socialDraftsTable.id, id)))[0]!
    .cardInput as Record<string, unknown>;

beforeAll(async () => {
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `career-fill-${STAMP}`,
      centralClubId: 4_000_000 + (STAMP % 100_000),
      readsFromCentral: true,
      name: "Career Fill Club",
      plan: "pro",
    })
    .returning();
  tenantId = t!.id;
  const [a] = await db
    .insert(adminsTable)
    .values({ tenantId, username: `fill_${STAMP}`, displayName: "Fill", passwordHash: "x" })
    .returning();
  adminId = a!.id;
  cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;
});

beforeEach(() => {
  board.items = [
    {
      id: "career|games|200|guid-1",
      kind: "career",
      playerId: 501,
      playerName: "Cameron Hill",
      boardKey: "games",
      threshold: 200,
      value: 200,
      career: CAREER,
    },
    {
      id: "career|games|200|guid-2",
      kind: "career",
      playerId: 502,
      playerName: "Someone Else",
      boardKey: "games",
      threshold: 200,
      value: 200,
      career: { ...CAREER, runs: 1 },
    },
  ];
});

afterAll(async () => {
  await db
    .delete(socialDraftRevisionsTable)
    .where(eq(socialDraftRevisionsTable.tenantId, tenantId));
  await db.delete(socialDraftsTable).where(eq(socialDraftsTable.tenantId, tenantId));
  await db.delete(adminsTable).where(inArray(adminsTable.id, [adminId]));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
});

describe("career fields on open", () => {
  it("fills a waiting games milestone made before #720 from the board, with a revision", async () => {
    const d = await draft(milestoneInput());
    const res = await open(d.id);
    expect(res.status).toBe(200);
    expect(await readInput(d.id)).toMatchObject({ ...milestoneInput(), ...FIELDS });
    const revisions = await db
      .select()
      .from(socialDraftRevisionsTable)
      .where(eq(socialDraftRevisionsTable.draftId, d.id));
    expect(revisions.map((r) => r.reason)).toEqual(["refresh"]);
    expect(revisions[0]!.cardInput).toEqual(milestoneInput());
    // Opening again changes nothing more.
    await open(d.id);
    expect(
      await db
        .select()
        .from(socialDraftRevisionsTable)
        .where(eq(socialDraftRevisionsTable.draftId, d.id)),
    ).toHaveLength(1);
  });

  it("matches an automatic card (no subject player) on its name", async () => {
    const d = await draft(milestoneInput({ milestoneLabel: "Games", headline: undefined }), {
      subjectPlayerId: null,
    });
    await open(d.id);
    expect(await readInput(d.id)).toMatchObject(FIELDS);
  });

  it("leaves a posted card untouched", async () => {
    const d = await draft(milestoneInput(), { status: "posted" });
    expect((await open(d.id)).status).toBe(200);
    expect(await readInput(d.id)).toEqual(milestoneInput());
  });

  it("never overwrites a career value an admin set, or blanked", async () => {
    const typed = await draft(milestoneInput({ careerRuns: 3000 }));
    const blanked = await draft(milestoneInput({ careerHighScore: null }));
    await open(typed.id);
    await open(blanked.id);
    expect(await readInput(typed.id)).toEqual(milestoneInput({ careerRuns: 3000 }));
    expect(await readInput(blanked.id)).toEqual(milestoneInput({ careerHighScore: null }));
  });

  it("leaves other milestones, junior cards and unknown players alone", async () => {
    const runs = await draft(
      milestoneInput({ tierLabel: "5000 Runs", milestoneLabel: "Career Runs", threshold: 5000 }),
    );
    const junior = await draft(milestoneInput({ junior: true }));
    const unknown = await draft(milestoneInput(), { subjectPlayerId: 999 });
    for (const d of [runs, junior, unknown]) await open(d.id);
    expect(await readInput(runs.id)).not.toHaveProperty("careerRuns");
    expect(await readInput(junior.id)).not.toHaveProperty("careerRuns");
    expect(await readInput(unknown.id)).not.toHaveProperty("careerRuns");
  });

  it("needsCareerFill reads only waiting senior games milestones without career fields", () => {
    const row = (cardInput: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      ({ status: "awaiting_review", sourceMatchIsJunior: false, cardInput, ...extra }) as never;
    expect(needsCareerFill(row(milestoneInput()))).toBe(true);
    expect(needsCareerFill(row(milestoneInput(), { status: "ready" }))).toBe(true);
    expect(needsCareerFill(row(milestoneInput(), { status: "dismissed" }))).toBe(false);
    expect(needsCareerFill(row(milestoneInput(), { sourceMatchIsJunior: true }))).toBe(false);
    expect(needsCareerFill(row({ ...milestoneInput(), kind: "century" }))).toBe(false);
    expect(needsCareerFill(row(milestoneInput({ careerWickets: 0 })))).toBe(false);
  });
});
