/**
 * A player card made in Studio → Create opens with a photo (Ash, 23 Dec 2026:
 * Create → Milestone → Prefill for a 200-game player filled the card but
 * opened it with no photo at all).
 *
 * The cause: Create's draft links no page (`appPath` is empty), and the pick
 * read the card's player only from `/players/:id`, so the player the card is
 * about (`subjectPlayerId`) never reached it. A milestone card has no grade
 * either, so the grade step found nothing, and nothing came after it.
 *
 * A Create player card (milestone, century, fiveFor, debut, player,
 * newSigning, bigMoment) now picks, in order:
 *   1. the club's photo rule for the grade and kind (the card's grade, else
 *      the player's latest);
 *   2. the player's tagged library photo, the kind's preferred types first;
 *   3. the player's headshot;
 *   4. a photo of the card's grade, else of the player's latest grade (their
 *      newest team list);
 *   5. any club library photo of no player.
 * An admin's photo (on the card, or picked later) is never replaced, and a
 * junior card never gets a club library photo.
 *
 * Each body here is the one the Create wizard sends: the prefilled card
 * input, the picked library template, the card's player and the size.
 *
 * Real-DB integration test (needs DATABASE_URL).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import {
  db,
  tenantsTable,
  adminsTable,
  playersTable,
  socialDraftsTable,
  socialSettingsTable,
  cardTemplatesTable,
  captionTemplatesTable,
  clubPhotosTable,
  clubPhotoPlayersTable,
  playerImagesTable,
  cardPhotoRulesTable,
  fixturesTable,
  teamListsTable,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
} from "@workspace/db";
import { TEMPLATE_BUNDLES } from "@workspace/template-bundles";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  draftPickOptions,
  fillMissingDraftPhotos,
  pickDraftPhoto,
  playerRecentGrade,
  repickTypedDraftPhotos,
} from "../lib/draft-enrich";
import { documentCoverage } from "../lib/template-library/coverage";

const STAMP = Date.now();
let tenantId: number;
let adminId: number;
let cookie: string;
let libraryTemplateId: number;
const playerIds: Record<string, number> = {};
const photoIds: Record<string, number> = {};
const fixtureIds: number[] = [];

const urlOf = (key: string) => `/api/storage/objects/library/${key}-${STAMP}`;
const HEADSHOT = (key: string) => `/api/storage/objects/headshots/${key}-${STAMP}.jpg`;

async function libraryPhoto(
  key: string,
  p: { grade?: string | null; takenAt: string; photoTypes?: string[]; tagged?: string[] },
): Promise<void> {
  const [row] = await db
    .insert(clubPhotosTable)
    .values({
      tenantId,
      objectPath: `/objects/library/${key}-${STAMP}`,
      thumbPath: `/objects/library/${key}-${STAMP}-thumb`,
      width: 1000,
      height: 1200,
      grade: p.grade ?? null,
      takenAt: new Date(p.takenAt),
      photoTypes: p.photoTypes ?? [],
    })
    .returning();
  photoIds[key] = row.id;
  for (const player of p.tagged ?? []) {
    await db
      .insert(clubPhotoPlayersTable)
      .values({ tenantId, photoId: row.id, playerId: playerIds[player] });
  }
}

/** A team list naming `player`, for a fixture of `grade` starting at `startAt`. */
async function teamList(player: string, grade: string, startAt: string): Promise<void> {
  const [fixture] = await db
    .insert(fixturesTable)
    .values({ tenantId, grade, opponentName: "Rivals", startAt: new Date(startAt) })
    .returning();
  fixtureIds.push(fixture.id);
  await db.insert(teamListsTable).values({
    tenantId,
    fixtureId: fixture.id,
    players: [{ order: 1, playerId: playerIds[player], displayName: player }],
  });
}

const PLAYERS = [
  "tagged",
  "headshot",
  "listed",
  "nothing",
  "ruled",
  "century",
  "fiveFor",
  "debut",
  "player",
  "signing",
  "moment",
  "debutant",
] as const;

beforeAll(async () => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-create-player-photo";
  const [t] = await db
    .insert(tenantsTable)
    .values({ slug: `card-photo-${STAMP}`, centralClubId: 9957, name: "Card Photo", plan: "pro" })
    .returning();
  tenantId = t.id;
  const [admin] = await db
    .insert(adminsTable)
    .values({ tenantId, username: `cardphoto_${STAMP}`, displayName: "A", passwordHash: "x" })
    .returning();
  adminId = admin.id;
  cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;
  await db.insert(socialSettingsTable).values({ tenantId, sizePortrait: true });

  for (const key of PLAYERS) {
    const [p] = await db
      .insert(playersTable)
      .values({ surname: `${key}${STAMP}`, givenName: "Cameron" })
      .returning({ id: playersTable.id });
    playerIds[key] = p.id;
  }

  // "tagged": a newer plain photo of them and an older celebrating one (a games
  // milestone prefers celebrating), plus a headshot the tag outranks.
  await libraryPhoto("tagged-plain", { takenAt: "2026-12-01", tagged: ["tagged"] });
  await libraryPhoto("tagged-celebrating", {
    takenAt: "2026-01-01",
    photoTypes: ["celebrating"],
    tagged: ["tagged"],
  });
  // "headshot", "debut": only a headshot. "ruled": a tagged photo the rule outranks.
  await libraryPhoto("ruled-own", { takenAt: "2026-06-01", tagged: ["ruled"] });
  // The kinds' own tagged photos.
  await libraryPhoto("century-batting", {
    takenAt: "2026-02-01",
    photoTypes: ["batting"],
    tagged: ["century"],
  });
  await libraryPhoto("fivefor-bowling", {
    takenAt: "2026-02-01",
    photoTypes: ["bowling"],
    tagged: ["fiveFor"],
  });
  // "debutant": a tagged photo of them and a headshot the tag outranks.
  await libraryPhoto("debutant-own", { takenAt: "2026-03-01", tagged: ["debutant"] });
  await libraryPhoto("moment-celebrating", {
    takenAt: "2026-02-01",
    photoTypes: ["celebrating"],
    tagged: ["moment"],
  });
  // Grade photos: Seconds (the "listed" player's latest team list), Fourths
  // (a debut card's grade), Thirds (the ruled player's grade, the rule's photo).
  await libraryPhoto("seconds-team", {
    grade: "Seconds",
    takenAt: "2026-01-01",
    photoTypes: ["team"],
  });
  await libraryPhoto("fourths-team", {
    grade: "Fourths",
    takenAt: "2026-01-01",
    photoTypes: ["team"],
  });
  await libraryPhoto("thirds-ruled", { grade: "Thirds", takenAt: "2025-01-01" });
  // The club fallback: an older celebrating photo of no player, and a newer
  // photo of another player that a card about someone else never takes.
  await libraryPhoto("club-celebrating", {
    takenAt: "2025-06-01",
    photoTypes: ["celebrating"],
  });
  await libraryPhoto("someone-else", {
    takenAt: "2026-12-20",
    photoTypes: ["celebrating"],
    tagged: ["century"],
  });

  await db.insert(playerImagesTable).values(
    (["tagged", "headshot", "debut", "debutant"] as const).map((key) => ({
      tenantId,
      playerId: playerIds[key],
      imageUrl: HEADSHOT(key),
      isDefault: true,
    })),
  );

  // "listed": an older Fourths list, then the newest in Seconds.
  await teamList("listed", "Fourths", "2025-11-01T01:00:00Z");
  await teamList("listed", "Seconds", "2026-11-01T01:00:00Z");
  await teamList("ruled", "Thirds", "2026-11-01T01:00:00Z");
  await db.insert(cardPhotoRulesTable).values({
    tenantId,
    grade: "Thirds",
    cardKind: "milestone",
    mode: "fixed",
    photoId: photoIds["thirds-ruled"],
  });

  // The look Ash tested: Bold Type's milestone, picked from the library.
  const bold = TEMPLATE_BUNDLES.find((b) => b.slug === "bold-type")!;
  const milestone = bold.templates.find((t) => t.kind === "milestone")!;
  const [lib] = await db
    .insert(libraryTemplatesTable)
    .values({
      slug: `card-photo-${STAMP}/milestone`,
      kind: "milestone",
      name: milestone.file.name,
      origin: "bundle",
      currentVersion: 1,
      listed: true,
    })
    .returning();
  libraryTemplateId = lib.id;
  await db.insert(libraryTemplateVersionsTable).values({
    templateId: libraryTemplateId,
    version: 1,
    document: milestone.file.document,
    coverage: documentCoverage(milestone.file.document, "milestone"),
    fitStatus: "pass",
  });
});

afterAll(async () => {
  await db.delete(cardPhotoRulesTable).where(eq(cardPhotoRulesTable.tenantId, tenantId));
  await db.delete(socialDraftsTable).where(eq(socialDraftsTable.tenantId, tenantId));
  await db.delete(cardTemplatesTable).where(eq(cardTemplatesTable.tenantId, tenantId));
  await db.delete(teamListsTable).where(eq(teamListsTable.tenantId, tenantId));
  if (fixtureIds.length)
    await db.delete(fixturesTable).where(inArray(fixturesTable.id, fixtureIds));
  await db.delete(clubPhotoPlayersTable).where(eq(clubPhotoPlayersTable.tenantId, tenantId));
  await db.delete(clubPhotosTable).where(eq(clubPhotosTable.tenantId, tenantId));
  await db.delete(playerImagesTable).where(eq(playerImagesTable.tenantId, tenantId));
  await db.delete(captionTemplatesTable).where(eq(captionTemplatesTable.tenantId, tenantId));
  await db.delete(socialSettingsTable).where(eq(socialSettingsTable.tenantId, tenantId));
  await db
    .delete(libraryTemplateVersionsTable)
    .where(eq(libraryTemplateVersionsTable.templateId, libraryTemplateId));
  await db.delete(libraryTemplatesTable).where(eq(libraryTemplatesTable.id, libraryTemplateId));
  await db.delete(playersTable).where(inArray(playersTable.id, Object.values(playerIds)));
  await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
});

/** The Milestone prefill's card (`milestoneItemToState`) for a 200-game player. */
const milestone = (extra: Record<string, unknown> = {}) => ({
  kind: "milestone",
  playerName: "Cameron Hill",
  tierLabel: "200 Games",
  tierIndex: 3,
  milestoneLabel: "Career Games",
  currentValue: 200,
  threshold: 200,
  headline: "200 career games",
  ...extra,
});

type Created = { id: number; photoUrl: string | null; photoSource: string | null };

/** POST /social-drafts as Create's Look step sends it. */
async function create(
  cardInput: Record<string, unknown>,
  player: string | null,
  extra: Record<string, unknown> = {},
): Promise<Created> {
  const res = await request(app)
    .post("/api/social-drafts")
    .set("Cookie", cookie)
    .set("x-tenant-id", String(tenantId))
    .send({
      cardInput,
      ...(cardInput.kind === "milestone" ? { templateRef: { libraryTemplateId, version: 1 } } : {}),
      ...(player ? { subjectPlayerId: playerIds[player] } : {}),
      designSize: "portrait",
      ...extra,
    });
  expect(res.status).toBe(201);
  return res.body as Created;
}

async function stored(id: number) {
  const [row] = await db.select().from(socialDraftsTable).where(eq(socialDraftsTable.id, id));
  return row;
}

describe("a Create-prefilled milestone opens with a photo", () => {
  it("takes the player's tagged photo of the kind's preferred type", async () => {
    const draft = await create(milestone(), "tagged");
    expect(draft.photoUrl).toBe(urlOf("tagged-celebrating"));
    expect(draft.photoSource).toBe("auto:library-player");
    const row = await stored(draft.id);
    // The Bold Type design, as picked, and the photo picked automatically.
    expect(row.templateRef).toMatchObject({ libraryTemplateId, version: 1 });
    expect(row.subjectPlayerId).toBe(playerIds.tagged);
    expect(row.photoUrl).toBe(urlOf("tagged-celebrating"));
    expect(row.photoSource).toBe("auto:library-player");
  });

  it("with no tagged photo, takes the player's headshot", async () => {
    const draft = await create(milestone(), "headshot");
    expect(draft.photoUrl).toBe(HEADSHOT("headshot"));
    expect(draft.photoSource).toBe("auto:headshot");
  });

  it("with neither, takes a photo of the player's latest grade (their newest team list)", async () => {
    expect(await playerRecentGrade(tenantId, playerIds.listed)).toBe("Seconds");
    const draft = await create(milestone(), "listed");
    expect(draft.photoUrl).toBe(urlOf("seconds-team"));
    expect(draft.photoSource).toBe("auto:library-grade");
  });

  it("with no grade either, takes a club photo of no player", async () => {
    expect(await playerRecentGrade(tenantId, playerIds.nothing)).toBeNull();
    const draft = await create(milestone(), "nothing");
    // Never the newer photo of another player.
    expect(draft.photoUrl).toBe(urlOf("club-celebrating"));
    expect(draft.photoSource).toBe("auto:library-club");
  });

  it("the club's rule for the player's grade and the kind comes first", async () => {
    const draft = await create(milestone(), "ruled");
    expect(draft.photoUrl).toBe(urlOf("thirds-ruled"));
    expect(draft.photoSource).toBe("auto:rule-fixed");
  });

  it("the pick reads the player the card is about, not a linked page", async () => {
    const draft = await create(milestone(), "tagged");
    const opts = await draftPickOptions(tenantId, await stored(draft.id));
    expect(opts.playerId).toBe(playerIds.tagged);
    expect(opts.clubFallback).toBe(true);
    expect(opts.photoTypes).toEqual(["celebrating", "team"]);
  });
});

describe("an admin's photo is never replaced", () => {
  it("a photo picked later stays through the sweeps", async () => {
    const draft = await create(milestone(), "tagged");
    const patched = await request(app)
      .patch(`/api/social-drafts/${draft.id}`)
      .set("Cookie", cookie)
      .set("x-tenant-id", String(tenantId))
      .send({ photoUrl: urlOf("club-celebrating") });
    expect(patched.status).toBe(200);
    await fillMissingDraftPhotos(tenantId);
    await repickTypedDraftPhotos(tenantId);
    const row = await stored(draft.id);
    expect(row.photoUrl).toBe(urlOf("club-celebrating"));
    expect(row.photoSource).toBe("manual");
  });

  it("the card's own photo gets none put over it, at Create or by the sweeps", async () => {
    const own = "/api/storage/objects/own-milestone.jpg";
    const draft = await create(milestone({ photoUrl: own }), "tagged");
    expect(draft.photoUrl).toBeNull();
    expect(draft.photoSource).toBeNull();
    await fillMissingDraftPhotos(tenantId);
    await repickTypedDraftPhotos(tenantId);
    const row = await stored(draft.id);
    expect(row.photoUrl).toBeNull();
    expect(row.photoSource).toBeNull();
    expect((row.cardInput as Record<string, unknown>).photoUrl).toBe(own);
  });

  it("an empty photo field is not the card's own photo", async () => {
    const draft = await create(milestone({ photoUrl: "" }), "headshot");
    expect(draft.photoUrl).toBe(HEADSHOT("headshot"));
  });
});

describe("a junior card never gets a club photo", () => {
  it("Create's junior milestone opens with no club library photo", async () => {
    const draft = await create(milestone({ junior: true, playerName: "Junior A" }), null);
    const row = await stored(draft.id);
    expect(row.sourceMatchIsJunior).toBe(true);
    expect(row.photoSource ?? "").not.toMatch(/^auto:(library|rule|headshot)/);
    expect(row.photoUrl ?? "").not.toMatch(/\/library\//);
    const opts = await draftPickOptions(tenantId, row);
    expect(opts.junior).toBe(true);
    expect(opts.clubFallback).toBe(false);
    expect(await pickDraftPhoto(tenantId, { ...opts, clubFallback: true })).toBeNull();
    // Nor do the sweeps give it one.
    await fillMissingDraftPhotos(tenantId);
    expect((await stored(draft.id)).photoUrl ?? "").not.toMatch(/\/library\//);
  });

  it("a junior card can't carry a senior player", async () => {
    const res = await request(app)
      .post("/api/social-drafts")
      .set("Cookie", cookie)
      .set("x-tenant-id", String(tenantId))
      .send({
        cardInput: milestone({ junior: true }),
        subjectPlayerId: playerIds.tagged,
        designSize: "portrait",
      });
    expect(res.status).toBe(400);
  });
});

describe("every Create player card picks a photo", () => {
  it("century (Moment prefill): the player's batting photo", async () => {
    const draft = await create(
      {
        kind: "century",
        playerName: "Cameron Hill",
        grade: "A Grade",
        runs: 104,
        balls: 98,
        notOut: true,
        opponent: "Rivals",
        round: 4,
        headline: "CENTURY",
      },
      "century",
    );
    expect(draft.photoUrl).toBe(urlOf("century-batting"));
    expect(draft.photoSource).toBe("auto:library-player");
  });

  it("fiveFor (Moment prefill): the player's bowling photo", async () => {
    const draft = await create(
      {
        kind: "fiveFor",
        playerName: "Cameron Hill",
        grade: "A Grade",
        wickets: 5,
        runsConceded: 24,
        overs: "9.2",
        figures: "5/24",
        opponent: "Rivals",
        round: 4,
        headline: "FIVE-FOR",
      },
      "fiveFor",
    );
    expect(draft.photoUrl).toBe(urlOf("fivefor-bowling"));
  });

  it("bigMoment (Moment prefill): the player's celebrating photo", async () => {
    const draft = await create(
      {
        kind: "bigMoment",
        momentLabel: "CENTURY",
        playerName: "Cameron Hill",
        runs: 104,
        balls: 98,
        oppositionName: "Rivals",
        inningsLabel: "A Grade · Round 4",
      },
      "moment",
    );
    expect(draft.photoUrl).toBe(urlOf("moment-celebrating"));
  });

  it("debut (Match prefill, no player linked): a photo of the card's grade", async () => {
    const draft = await create(
      {
        kind: "debut",
        playerName: "Sample Player",
        grade: "Fourths",
        capNumber: 123,
        season: "2026/27",
        opponent: "Rivals",
        round: 5,
        headline: "DEBUT",
      },
      null,
    );
    expect(draft.photoUrl).toBe(urlOf("fourths-team"));
    expect(draft.photoSource).toBe("auto:library-grade");
  });

  it("debut with its player: the player's headshot", async () => {
    const draft = await create(
      { kind: "debut", playerName: "Cameron Hill", grade: "Fourths", headline: "DEBUT" },
      "debut",
    );
    expect(draft.photoUrl).toBe(HEADSHOT("debut"));
  });

  // Create's Match prefill links the match's debutant (Ash, 23 Dec 2026): the
  // body it sends keeps the match's fields and names the debutant as the player.
  it("debut (Match prefill, debutant linked): the debutant's tagged photo", async () => {
    const draft = await create(
      {
        kind: "debut",
        playerName: "Cameron Hill",
        grade: "Fourths",
        capNumber: 412,
        season: "2026/27",
        opponent: "Rivals",
        round: 5,
        headline: "DEBUT",
      },
      "debutant",
    );
    expect(draft.photoUrl).toBe(urlOf("debutant-own"));
    const row = await stored(draft.id);
    expect(row.subjectPlayerId).toBe(playerIds.debutant);
    expect(row.cardInput).toMatchObject({
      kind: "debut",
      playerName: "Cameron Hill",
      grade: "Fourths",
      capNumber: 412,
      season: "2026/27",
      opponent: "Rivals",
      round: 5,
    });
  });

  it("player profile (Match prefill): a photo of its grades played", async () => {
    const draft = await create(
      {
        kind: "player",
        playerName: "Sample Player",
        gradesPlayed: "Seconds",
        stats: [{ label: "Games", value: 200 }],
        headline: "PLAYER SPOTLIGHT",
      },
      null,
    );
    expect(draft.photoUrl).toBe(urlOf("seconds-team"));
  });

  it("player profile with its player and no photo of them: their latest grade", async () => {
    await teamList("player", "Fourths", "2026-10-01T01:00:00Z");
    const draft = await create(
      { kind: "player", playerName: "Cameron Hill", headline: "PLAYER SPOTLIGHT" },
      "player",
    );
    expect(draft.photoUrl).toBe(urlOf("fourths-team"));
  });

  it("newSigning (no prefill): a club photo", async () => {
    const draft = await create(
      {
        kind: "newSigning",
        playerFirstName: "Cameron",
        playerLastName: "Hill",
        role: "All-rounder",
        formerClub: "Rivals",
        headline: "WELCOME TO THE CLUB",
      },
      "signing",
    );
    // No preferred type: the newest photo of no player.
    expect(["seconds-team", "fourths-team"].map(urlOf)).toContain(draft.photoUrl);
    expect(draft.photoSource).toBe("auto:library-club");
  });
});
