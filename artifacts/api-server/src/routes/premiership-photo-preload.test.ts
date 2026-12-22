/**
 * A new premiership card opens with the club's premiership photo for its grade
 * (Ash, 22 Dec 2026: a Colts team photo tagged Premiership was not preloaded
 * on a Colts premiership card made in Studio → Create).
 *
 *   - Create picks the card's photo, as an automatic draft's is: the club's
 *     rule for (grade, premiership), then the grade's Premiership photo, then
 *     its Team or Celebrating photo, then the rest of the grade.
 *   - The photo is ranked by the premiership band (a landscape frame, about
 *     1.8) at the draft's own size, never the club's first posting size, so a
 *     landscape team photo is neither left out nor ranked below a portrait one.
 *   - The grade is matched as `gradeMatchKey` does ("colts" is "Colts").
 *   - An admin's photo (picked later, or on the card itself) is never replaced.
 *   - Junior cards never get a club library photo.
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
  socialDraftsTable,
  socialSettingsTable,
  cardTemplatesTable,
  captionTemplatesTable,
  clubPhotosTable,
  cardPhotoRulesTable,
} from "@workspace/db";
import { preferredPhotoTypes } from "@workspace/scorecard";
import { encodeSession, SESSION_COOKIE } from "../lib/auth";
import {
  draftPickOptions,
  enrichDraft,
  pickDraftPhoto,
  repickTypedDraftPhotos,
} from "../lib/draft-enrich";
import { draftFrameAspect } from "../lib/photo-frame-aspect";

const STAMP = Date.now();
let tenantId: number;
let adminId: number;
let cookie: string;

type Photo = {
  path: string;
  grade: string;
  width: number;
  height: number;
  takenAt: string;
  photoTypes?: string[];
  focusBox?: { x: number; y: number; w: number; h: number };
  offShapes?: string[];
};

const ids: Record<string, number> = {};
const urlOf = (key: string) => `/api/storage/objects/library/${key}-${STAMP}`;

async function libraryPhoto(key: string, p: Omit<Photo, "path">): Promise<void> {
  const [row] = await db
    .insert(clubPhotosTable)
    .values({
      tenantId,
      objectPath: `/objects/library/${key}-${STAMP}`,
      thumbPath: `/objects/library/${key}-${STAMP}-thumb`,
      width: p.width,
      height: p.height,
      grade: p.grade,
      takenAt: new Date(p.takenAt),
      photoTypes: p.photoTypes ?? [],
      focusBox: p.focusBox ?? null,
      offShapes: p.offShapes ?? [],
    })
    .returning();
  ids[key] = row.id;
}

/** The whole squad across a landscape team photo. */
const SQUAD = { x: 0.02, y: 0.1, w: 0.96, h: 0.8 };

beforeAll(async () => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-premiership-photo";
  const [t] = await db
    .insert(tenantsTable)
    .values({ slug: `prem-photo-${STAMP}`, centralClubId: 9958, name: "Prem Photo", plan: "pro" })
    .returning();
  tenantId = t.id;
  const [admin] = await db
    .insert(adminsTable)
    .values({ tenantId, username: `premphoto_${STAMP}`, displayName: "A", passwordHash: "x" })
    .returning();
  adminId = admin.id;
  cookie = `${SESSION_COOKIE}=${encodeSession({ adminId, issuedAt: Date.now() })}`;
  // Square first among the club's sizes: the premiership photo must still be
  // ranked by the draft's own (Portrait) band, not the Square layout's frame.
  await db.insert(socialSettingsTable).values({ tenantId, sizeSquare: true });

  // Colts: the premiership team photo (landscape, switched off for tall
  // frames), a newer untagged landscape and a newer still portrait.
  await libraryPhoto("colts-prem", {
    grade: "Colts",
    width: 1500,
    height: 1000,
    takenAt: "2026-03-01",
    photoTypes: ["premiership"],
    focusBox: SQUAD,
    offShapes: ["tall"],
  });
  await libraryPhoto("colts-untagged", {
    grade: "Colts",
    width: 1500,
    height: 1000,
    takenAt: "2026-12-01",
  });
  await libraryPhoto("colts-portrait", {
    grade: "Colts",
    width: 800,
    height: 1200,
    takenAt: "2026-12-10",
    focusBox: { x: 0.2, y: 0.05, w: 0.6, h: 0.9 },
  });
  // A square photo a rule names.
  await libraryPhoto("colts-ruled", {
    grade: "Colts",
    width: 1000,
    height: 1000,
    takenAt: "2025-01-01",
  });

  // Seconds: no premiership photo; a team photo, a celebrating one, a newer untagged one.
  await libraryPhoto("seconds-celebrating", {
    grade: "Seconds",
    width: 1500,
    height: 1000,
    takenAt: "2026-02-01",
    photoTypes: ["celebrating"],
  });
  await libraryPhoto("seconds-team", {
    grade: "Seconds",
    width: 1500,
    height: 1000,
    takenAt: "2026-01-01",
    photoTypes: ["team"],
  });
  await libraryPhoto("seconds-untagged", {
    grade: "Seconds",
    width: 1500,
    height: 1000,
    takenAt: "2026-12-01",
  });

  // Thirds: only a celebrating photo and a newer untagged one.
  await libraryPhoto("thirds-celebrating", {
    grade: "Thirds",
    width: 1500,
    height: 1000,
    takenAt: "2026-01-01",
    photoTypes: ["celebrating"],
  });
  await libraryPhoto("thirds-untagged", {
    grade: "Thirds",
    width: 1500,
    height: 1000,
    takenAt: "2026-12-01",
  });

  // Fourths: untagged only, an older landscape squad and a newer portrait.
  await libraryPhoto("fourths-landscape", {
    grade: "Fourths",
    width: 1500,
    height: 1000,
    takenAt: "2026-01-01",
    focusBox: SQUAD,
  });
  await libraryPhoto("fourths-portrait", {
    grade: "Fourths",
    width: 800,
    height: 1200,
    takenAt: "2026-12-01",
    focusBox: { x: 0.2, y: 0.05, w: 0.6, h: 0.9 },
  });
});

afterAll(async () => {
  await db.delete(cardPhotoRulesTable).where(eq(cardPhotoRulesTable.tenantId, tenantId));
  await db.delete(socialDraftsTable).where(eq(socialDraftsTable.tenantId, tenantId));
  await db.delete(cardTemplatesTable).where(eq(cardTemplatesTable.tenantId, tenantId));
  await db.delete(clubPhotosTable).where(eq(clubPhotosTable.tenantId, tenantId));
  await db.delete(captionTemplatesTable).where(eq(captionTemplatesTable.tenantId, tenantId));
  await db.delete(socialSettingsTable).where(eq(socialSettingsTable.tenantId, tenantId));
  await db.delete(adminsTable).where(eq(adminsTable.id, adminId));
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, [tenantId]));
});

const premiership = (grade: string, extra: Record<string, unknown> = {}) => ({
  kind: "premiership",
  grade,
  year: 2026,
  competition: `${grade} One Day`,
  result: "Prem Photo def Rivals",
  mom: "J. Citizen",
  headline: "PREMIERS",
  ...extra,
});

async function create(cardInput: Record<string, unknown>, designSize = "portrait") {
  const res = await request(app)
    .post("/api/social-drafts")
    .set("Cookie", cookie)
    .set("x-tenant-id", String(tenantId))
    .send({ cardInput, designSize });
  expect(res.status).toBe(201);
  return res.body as { id: number; photoUrl: string | null; photoSource: string | null };
}

async function stored(id: number) {
  const [row] = await db.select().from(socialDraftsTable).where(eq(socialDraftsTable.id, id));
  return row;
}

describe("a new premiership card preloads the grade's premiership photo", () => {
  it("Create picks the grade's Premiership landscape photo over newer untagged ones", async () => {
    const draft = await create(premiership("Colts"));
    expect(draft.photoUrl).toBe(urlOf("colts-prem"));
    expect(draft.photoSource).toBe("auto:library-grade");
    const row = await stored(draft.id);
    expect(row.photoUrl).toBe(urlOf("colts-prem"));
    // Picked automatically: still the club's to re-pick, never an admin's choice.
    expect(row.photoSource).toBe("auto:library-grade");
  });

  it("matches the grade as the club's grade list spells it", async () => {
    const draft = await create(premiership(" colts "));
    expect(draft.photoUrl).toBe(urlOf("colts-prem"));
  });

  it("an end-of-season round-up premiership card picks it too", async () => {
    const e = await enrichDraft({
      tenantId,
      engine: "recap",
      cardInput: premiership("Colts"),
      appPath: "/premierships",
      seed: `recap:2026:Colts:${STAMP}`,
    });
    expect(e.photoUrl).toBe(urlOf("colts-prem"));
    expect(e.photoSource).toBe("auto:library-grade");
  });

  it("ranks by the premiership band at the draft's size, not the club's Square layout", async () => {
    const draft = await create(premiership("Colts"), "story");
    const row = await stored(draft.id);
    expect(row.templateVersion).not.toBeNull();
    for (const size of ["portrait", "story"] as const) {
      const aspect = await draftFrameAspect(tenantId, "premiership", row.adjustments, size);
      expect(aspect).not.toBeNull();
      // The band: landscape, about 1.8 (never a tall photo frame).
      expect(aspect!).toBeGreaterThan(1.6);
      expect(aspect!).toBeLessThan(2);
    }
    // A draft not made yet is designed at Portrait, whatever the club posts first.
    const fresh = await draftFrameAspect(tenantId, "premiership");
    expect(fresh!).toBeGreaterThan(1.6);
    const opts = await draftPickOptions(tenantId, row);
    const resolved = typeof opts.frameAspect === "function" ? await opts.frameAspect() : null;
    expect(resolved!).toBeGreaterThan(1.6);
    // The landscape photo switched off for tall frames is still picked.
    expect(row.photoUrl).toBe(urlOf("colts-prem"));
  });

  it("with no tagged photo, a landscape squad is not ranked below a newer portrait", async () => {
    const draft = await create(premiership("Fourths"));
    expect(draft.photoUrl).toBe(urlOf("fourths-landscape"));
  });

  it("with no Premiership photo, the grade's Team photo, then its Celebrating photo", async () => {
    expect((await create(premiership("Seconds"))).photoUrl).toBe(urlOf("seconds-team"));
    expect((await create(premiership("Thirds"))).photoUrl).toBe(urlOf("thirds-celebrating"));
  });

  it("the club's rule for (grade, premiership) wins over the tag", async () => {
    await db.insert(cardPhotoRulesTable).values({
      tenantId,
      grade: "Colts",
      cardKind: "premiership",
      mode: "fixed",
      photoId: ids["colts-ruled"],
    });
    try {
      const draft = await create(premiership("Colts"));
      expect(draft.photoUrl).toBe(urlOf("colts-ruled"));
      expect(draft.photoSource).toBe("auto:rule-fixed");
    } finally {
      await db.delete(cardPhotoRulesTable).where(eq(cardPhotoRulesTable.tenantId, tenantId));
    }
  });

  it("a random premiership rule still prefers the Premiership photo over a better fit", async () => {
    await db.insert(cardPhotoRulesTable).values({
      tenantId,
      grade: "Colts",
      cardKind: "premiership",
      mode: "random",
    });
    try {
      const pick = await pickDraftPhoto(tenantId, {
        playerId: null,
        grade: "Colts",
        junior: false,
        kind: "premiership",
        seed: `random-${STAMP}`,
        photoTypes: preferredPhotoTypes({ kind: "premiership" }),
        // A square frame its squad doesn't fit; the untagged photos (no focus box) do.
        frameAspect: 1,
      });
      expect(pick).toEqual({ url: urlOf("colts-prem"), source: "auto:rule-random" });
    } finally {
      await db.delete(cardPhotoRulesTable).where(eq(cardPhotoRulesTable.tenantId, tenantId));
    }
  });

  it("an admin's photo wins: one picked later is never re-picked, one on the card is kept", async () => {
    const draft = await create(premiership("Colts"));
    const patched = await request(app)
      .patch(`/api/social-drafts/${draft.id}`)
      .set("Cookie", cookie)
      .set("x-tenant-id", String(tenantId))
      .send({ photoUrl: urlOf("colts-untagged") });
    expect(patched.status).toBe(200);
    await repickTypedDraftPhotos(tenantId);
    const row = await stored(draft.id);
    expect(row.photoUrl).toBe(urlOf("colts-untagged"));
    expect(row.photoSource).toBe("manual");

    // The Create form's own Team photo: no library photo is put over it.
    const own = await create(
      premiership("Colts", { teamPhotoUrl: "/api/storage/objects/own.jpg" }),
    );
    expect(own.photoUrl).toBeNull();
    expect(own.photoSource).toBeNull();
  });

  it("a junior premiership card never gets a club library photo", async () => {
    const pick = await pickDraftPhoto(tenantId, {
      playerId: null,
      grade: "Colts",
      junior: true,
      kind: "premiership",
      photoTypes: preferredPhotoTypes({ kind: "premiership" }),
      frameAspect: 1.8,
    });
    expect(pick).toBeNull();
    const draft = await create(premiership("Colts", { junior: true }));
    const row = await stored(draft.id);
    expect(row.sourceMatchIsJunior).toBe(true);
    expect(row.photoUrl).toBeNull();
    expect(row.photoSource).toBeNull();
  });
});
