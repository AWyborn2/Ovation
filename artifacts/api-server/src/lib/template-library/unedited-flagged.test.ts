/**
 * Unedited flagged copies take the library's layout (Dec 2026, after #726).
 *
 * Halls Head's milestone default (template 2211) is an older Broadcast Classic
 * milestone stored as a version 1 document (flat `layers`), with no recorded
 * origin and never edited, whose layers match no library version exactly. See
 * update merged it against its suggested version, so every layer that differed
 * read as the club's change and kept the old tier label, tribute line and
 * sponsor text: nothing of #724's layout came through. Here, on a fixture of
 * that shape and the real Broadcast Classic milestone:
 *
 * - an unedited flagged copy previews and takes the library's version as it
 *   is, keeping only a layer of its own (an id no library version has), and
 *   follows the library afterwards when it kept none;
 * - an edited copy merges from the version it was most likely made from, so
 *   the library's changes since come through and its real edits stay; one
 *   with a recorded origin merges from that version;
 * - a copy already taken the old way (origin recorded at the current version,
 *   `edited_at` set, the old design) is offered "Reset to library layout",
 *   which gives it the library's layout;
 * - an unedited library copy takes its update exactly as before.
 *
 * Real-DB test (needs DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../../app";
import {
  db,
  adminsTable,
  cardTemplatesTable,
  libraryTemplatesTable,
  libraryTemplateVersionsTable,
  templateLooksTable,
  tenantsTable,
} from "@workspace/db";
import { TEMPLATE_BUNDLES } from "@workspace/template-bundles";
import { encodeSession, SESSION_COOKIE } from "../auth";
import { documentCoverage } from "./coverage";
import { followLibraryUpdates } from "./follow";
import { asVersion2, threeWayMerge } from "./merge";

const STAMP = Date.now();
const KIND = "milestone";

type Layer = Record<string, unknown> & { id: string };
type Doc = { pages: Record<string, { layers: Layer[] }> } & Record<string, unknown>;
type Box = { x: number; y: number; w: number; h: number };

const layersOf = (doc: unknown) => Object.values((doc as Doc).pages).flatMap((p) => p.layers);
const layerIds = (doc: unknown) => layersOf(doc).map((l) => l.id);
const layer = (doc: unknown, id: string) => layersOf(doc).find((l) => l.id === id);
const without = (doc: Doc, drop: readonly string[]): Doc => {
  const d = structuredClone(doc);
  for (const page of Object.values(d.pages))
    page.layers = page.layers.filter((l) => !drop.includes(l.id));
  return d;
};

/** Broadcast Classic's milestone today: #724's layout (version 10 in the bundles). */
const CURRENT = TEMPLATE_BUNDLES.find((b) => b.slug === "broadcast-classic")!.templates.find(
  (t) => t.kind === KIND,
)!.file.document as Doc;

/** The layers versions 6 to 10 added. */
const SINCE_OLD = [
  "photo-nophoto-panel",
  "photo-nophoto-crest",
  "card-sponsor-text-ps",
  "card-sponsor-label",
  "card-sponsor-plate",
  "card-sponsor-logo",
  "tier-1-ps",
  "headline-1-ps",
  "card-stats-row",
  "card-premierships",
  "card-tribute-sub",
];
/** The layers #724 (version 10) added. */
const NEW_IN_724 = [
  "tier-1-ps",
  "headline-1-ps",
  "card-stats-row",
  "card-premierships",
  "card-tribute-sub",
];

/** One layer drawn at more sizes: `from`'s geometry for them, no condition. */
const atSizes = (l: Layer, from: Layer | Record<string, Box>, sizes: string[]): Layer => {
  const { showWhen: _gate, ...rest } = l;
  const extra = ("geometry" in from ? from.geometry : from) as Record<string, Box>;
  return { ...rest, sizes, geometry: { ...(l.geometry as object), ...extra } };
};

/**
 * Version 1 here: the design as the library had it at its version 5 (before
 * the no-photo panel, the sponsor logo plate and #724): the tier label, the
 * tribute line and the sponsor text drawn at every size.
 */
const OLD: Doc = (() => {
  const d = without(CURRENT, SINCE_OLD);
  const ps = (id: string) => layer(CURRENT, id)!;
  const page = d.pages.card!;
  page.layers = page.layers.map((l) =>
    l.id === "tier-1"
      ? atSizes(l, ps("tier-1-ps"), ["square", "portrait", "story"])
      : l.id === "headline-1"
        ? atSizes(l, ps("headline-1-ps"), ["square", "portrait", "story"])
        : l.id === "sponsor-1"
          ? atSizes(
              l,
              {
                portrait: { x: 6, y: 91.68, w: 51.04, h: 3.52 },
                story: { x: 6, y: 94.15, w: 51.04, h: 2.47 },
              },
              ["square", "portrait", "story"],
            )
          : l,
  );
  return d;
})();

/**
 * Version 2 here: the sponsor text moved off Portrait and Story for the logo
 * plate, the no-photo panel in; the tier label and tribute line as they were.
 */
const MID: Doc = (() => {
  const d = without(CURRENT, NEW_IN_724);
  const old = (id: string) => layer(OLD, id)!;
  const page = d.pages.card!;
  page.layers = page.layers.map((l) =>
    l.id === "tier-1" || l.id === "headline-1" ? structuredClone(old(l.id)) : l,
  );
  return d;
})();

/** The four layers 2211 never had (30 of the old design's 34 are there). */
const NOT_IN_2211 = ["photo-fade-side", "slash-2", "chip-2", "hashtag-2"];
/** A layer of the club's own: an id no version of the template has. */
const CLUB_LAYER: Layer = {
  id: "hh-anniversary-badge",
  kind: "text",
  content: "50 YEARS",
  style: { fontSize: 1.6, color: "#FBAC27", align: "left" },
  sizes: ["square", "portrait", "story"],
  geometry: {
    square: { x: 70, y: 6, w: 24, h: 4 },
    portrait: { x: 70, y: 6, w: 24, h: 3.2 },
    story: { x: 70, y: 6, w: 24, h: 2.25 },
  },
};

/**
 * Shaped like 2211: version 1 (flat layers, no signatures or names), 30 of the
 * old design's layers, every one a little off every library version (a design
 * the library never held exactly), and optionally a layer of the club's own
 * after the crest.
 */
const like2211 = (opts: { clubLayer: boolean }) => {
  const nudge = (g: Record<string, Box>) =>
    Object.fromEntries(
      Object.entries(g).map(([size, b]) => [
        size,
        { x: b.x + 0.01, y: b.y + 0.01, w: b.w, h: b.h },
      ]),
    );
  const layers: Layer[] = [];
  for (const l of OLD.pages.card!.layers) {
    if (NOT_IN_2211.includes(l.id)) continue;
    const { sig: _sig, name: _name, ...rest } = l;
    layers.push({ ...rest, geometry: nudge(l.geometry as Record<string, Box>) });
    if (opts.clubLayer && l.id === "crest") layers.push(structuredClone(CLUB_LAYER));
  }
  return { layers };
};

/** The checks a games milestone's #724 layout passes at Portrait and Story. */
function expect724Layout(doc: unknown) {
  // No tier label at Portrait or Story: tier-1 is Square only, and its
  // Portrait and Story copy hides when it only repeats the milestone.
  expect(layer(doc, "tier-1")!.sizes).toEqual(["square"]);
  expect(layer(doc, "tier-1-ps")!.showWhen).toEqual({ noField: "tierRepeats" });
  const tierAtPortrait = layersOf(doc).filter(
    (l) =>
      l.content === "{{tierLabel}}" &&
      (l.sizes as string[]).includes("portrait") &&
      !(l.showWhen as { noField?: string } | undefined)?.noField,
  );
  expect(tierAtPortrait).toEqual([]);
  // The stats row and premierships line.
  for (const id of ["card-stats-row", "card-premierships", "card-tribute-sub"])
    expect(layerIds(doc)).toContain(id);
  // The sponsor logo, not the sponsor text, at Portrait and Story.
  for (const id of ["card-sponsor-label", "card-sponsor-plate", "card-sponsor-logo"])
    expect(layerIds(doc)).toContain(id);
  expect(layer(doc, "sponsor-1")!.sizes).toEqual(["square"]);
  // The tribute line moves under the badge when the stats row shows.
  expect(layer(doc, "headline-1")!.sizes).toEqual(["square"]);
}

const tenants: number[] = [];
const admins: number[] = [];
const cookies = new Map<number, string>();
let lookId = 0;
let templateId = 0;

async function tenant(n: number): Promise<number> {
  const [t] = await db
    .insert(tenantsTable)
    .values({
      slug: `flagged-${n}-${STAMP}`,
      centralClubId: 4_000_000 + (STAMP % 100_000) * 10 + n,
      name: `Flagged Club ${n}`,
      plan: "pro",
    })
    .returning();
  tenants.push(t!.id);
  const [a] = await db
    .insert(adminsTable)
    .values({
      tenantId: t!.id,
      username: `flagged${n}_${STAMP}`,
      displayName: `Flagged ${n}`,
      passwordHash: "x",
    })
    .returning();
  admins.push(a!.id);
  cookies.set(
    t!.id,
    `${SESSION_COOKIE}=${encodeSession({ adminId: a!.id, issuedAt: Date.now() })}`,
  );
  return t!.id;
}

async function copy(
  tenantId: number,
  adjustments: unknown,
  opts: { edited: boolean; origin: number | null; originVersion: number | null },
) {
  const [row] = await db
    .insert(cardTemplatesTable)
    .values({
      tenantId,
      name: "milestone template",
      source: "kind",
      baseKind: KIND,
      cardKinds: [KIND],
      adjustments,
      version: 6,
      isKindDefault: true,
      originTemplateId: opts.origin,
      originVersion: opts.originVersion,
      editedAt: opts.edited ? new Date() : null,
    })
    .returning();
  return row!;
}

const readCopy = async (id: number) =>
  (await db.select().from(cardTemplatesTable).where(eq(cardTemplatesTable.id, id)))[0]!;
const as = (tenantId: number) => ({
  get: (p: string) =>
    request(app)
      .get(`/api${p}`)
      .set("Cookie", cookies.get(tenantId)!)
      .set("x-tenant-id", String(tenantId)),
  post: (p: string, body: object = {}) =>
    request(app)
      .post(`/api${p}`)
      .set("Cookie", cookies.get(tenantId)!)
      .set("x-tenant-id", String(tenantId))
      .send(body),
});
const listed = async (club: number, id: number) =>
  ((await as(club).get("/club-templates")).body.templates as Array<Record<string, unknown>>).find(
    (t) => t.id === id,
  );

async function addVersion(version: number, document: Doc) {
  await db.insert(libraryTemplateVersionsTable).values({
    templateId,
    version,
    document,
    coverage: documentCoverage(document, KIND),
    fitStatus: "pass",
  });
  await db
    .update(libraryTemplatesTable)
    .set({ currentVersion: version })
    .where(eq(libraryTemplatesTable.id, templateId));
}

beforeAll(async () => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-secret-unedited-flagged";
  const [look] = await db
    .insert(templateLooksTable)
    .values({ slug: `flagged-${STAMP}`, name: "Classic Fixture", origin: "bundle" })
    .returning();
  lookId = look!.id;
  const [t] = await db
    .insert(libraryTemplatesTable)
    .values({
      slug: `flagged-${STAMP}/${KIND}`,
      lookId,
      kind: KIND,
      name: "Classic Fixture Milestone",
      origin: "bundle",
      currentVersion: 3,
      listed: true,
    })
    .returning();
  templateId = t!.id;
  await db.insert(libraryTemplateVersionsTable).values(
    [OLD, MID, CURRENT].map((document, i) => ({
      templateId,
      version: i + 1,
      document,
      coverage: documentCoverage(document, KIND),
      fitStatus: "pass" as const,
    })),
  );
});

afterAll(async () => {
  await db.delete(cardTemplatesTable).where(inArray(cardTemplatesTable.tenantId, tenants));
  await db
    .delete(libraryTemplateVersionsTable)
    .where(eq(libraryTemplateVersionsTable.templateId, templateId));
  await db.delete(libraryTemplatesTable).where(eq(libraryTemplatesTable.id, templateId));
  await db.delete(templateLooksTable).where(eq(templateLooksTable.id, lookId));
  await db.delete(adminsTable).where(inArray(adminsTable.id, admins));
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenants));
});

describe("an unedited flagged legacy flat copy (2211's shape)", () => {
  it("previews and takes #724's layout, keeping only the club's own layer", async () => {
    const club = await tenant(1);
    const doc = like2211({ clubLayer: true });
    const def = await copy(club, doc, { edited: false, origin: null, originVersion: null });
    // The follow neither adopts nor changes it: it matches no version.
    await followLibraryUpdates([templateId]);
    expect(await readCopy(def.id)).toMatchObject({ originTemplateId: null, version: 6 });

    expect(await listed(club, def.id)).toMatchObject({
      edited: false,
      basedOn: null,
      resetAvailable: false,
      updateAvailable: { version: 3, templateId, suggested: true, lookName: "Classic Fixture" },
    });

    const before = await readCopy(def.id);
    const res = await as(club).get(`/club-templates/${def.id}/update-preview`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      templateId,
      version: 3,
      // Most layers identical with none, so the oldest version that has them.
      fromVersion: 1,
      suggested: true,
      mode: "update",
      merges: false,
      keptLayers: [CLUB_LAYER.id],
      error: null,
    });
    const after = res.body.document as Doc;
    expect724Layout(after);
    // Everything is the library's current version, plus the club's layer
    // where it was (after the crest).
    expect(without(after, [CLUB_LAYER.id])).toEqual(CURRENT);
    expect(layer(after, CLUB_LAYER.id)).toEqual(CLUB_LAYER);
    const ids = layerIds(after);
    expect(ids.indexOf(CLUB_LAYER.id)).toBe(ids.indexOf("crest") + 1);
    expect(await readCopy(def.id)).toEqual(before);

    const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
    expect(taken.status).toBe(200);
    expect(taken.body.document).toEqual(after);
    expect(taken.body).toMatchObject({
      version: 7,
      updateAvailable: null,
      resetAvailable: false,
      basedOn: { templateId, version: 3 },
      // It holds a layer of the club's own, so it is the club's from here.
      edited: true,
    });
    expect(await readCopy(def.id)).toMatchObject({
      originTemplateId: templateId,
      originVersion: 3,
    });
  });

  it("with no layer of its own it stays unedited, so it follows the library afterwards", async () => {
    const club = await tenant(2);
    const def = await copy(club, like2211({ clubLayer: false }), {
      edited: false,
      origin: null,
      originVersion: null,
    });
    const preview = await as(club).get(`/club-templates/${def.id}/update-preview`);
    expect(preview.body).toMatchObject({ merges: false, keptLayers: [] });
    expect(preview.body.document).toEqual(CURRENT);

    const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({ edited: false, version: 7, updateAvailable: null });
    expect724Layout(taken.body.document);
    const saved = await readCopy(def.id);
    expect(saved).toMatchObject({
      originTemplateId: templateId,
      originVersion: 3,
      editedAt: null,
      // Exactly the library's checked version: its fit result comes with it.
      fitStatus: "pass",
    });
    expect(saved.adjustments).toEqual(CURRENT);

    // A later library version reaches it by the follow, as any unedited copy.
    const next = structuredClone(CURRENT);
    next.pages.card!.layers.push({ ...structuredClone(CLUB_LAYER), id: "library-v4-layer" });
    await addVersion(4, next);
    try {
      await followLibraryUpdates([templateId]);
      const followed = await readCopy(def.id);
      expect(followed).toMatchObject({ originVersion: 4, version: 8, editedAt: null });
      expect(followed.adjustments).toEqual(next);
    } finally {
      await db
        .update(libraryTemplatesTable)
        .set({ currentVersion: 3 })
        .where(eq(libraryTemplatesTable.id, templateId));
      await db
        .delete(libraryTemplateVersionsTable)
        .where(
          and(
            eq(libraryTemplateVersionsTable.templateId, templateId),
            eq(libraryTemplateVersionsTable.version, 4),
          ),
        );
    }
  });
});

describe("edited copies merge from the version they were most likely made from", () => {
  /** The club's real edits: the player's name recoloured, the hashtag deleted. */
  const edits = (doc: { layers: Layer[] }) => {
    const out = structuredClone(doc);
    out.layers = out.layers.filter((l) => l.id !== "hashtag-1");
    const player = out.layers.find((l) => l.id === "player-1")!;
    player.style = { ...(player.style as object), color: "#123456" };
    return out;
  };
  const flat = (doc: Doc) => ({
    layers: doc.pages.card!.layers.map(({ sig: _s, name: _n, ...l }) => l as Layer),
  });

  it("an origin-less edited default: the library's changes since its base come through, its edits stay", async () => {
    const club = await tenant(3);
    // Made from version 2 (sponsor text already off Portrait), then edited.
    const mine = edits(flat(MID));
    const def = await copy(club, mine, { edited: true, origin: null, originVersion: null });
    expect(await listed(club, def.id)).toMatchObject({
      edited: true,
      updateAvailable: { version: 3, templateId, suggested: true },
    });
    const res = await as(club).get(`/club-templates/${def.id}/update-preview`);
    expect(res.status).toBe(200);
    // Version 2 has the most identical layers (version 1 lacks the sponsor
    // plate and has the old sponsor text; version 3 changed the tier label).
    expect(res.body).toMatchObject({ fromVersion: 2, merges: true, keptLayers: [], error: null });
    const merged = res.body.document as Doc;
    // #724's changes, made since version 2, come through.
    expect724Layout(merged);
    // The club's edits stay: its colour, and the hashtag it deleted stays deleted.
    expect((layer(merged, "player-1")!.style as { color: string }).color).toBe("#123456");
    expect(layerIds(merged)).not.toContain("hashtag-1");
    // Nothing else differs from the library's current version.
    const library = without(CURRENT, ["hashtag-1"]);
    for (const l of layersOf(library))
      if (l.id !== "player-1") expect(layer(merged, l.id), l.id).toEqual(l);

    const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
    expect(taken.status).toBe(200);
    expect(taken.body.document).toEqual(merged);
    expect(taken.body).toMatchObject({ edited: true, basedOn: { templateId, version: 3 } });
  });

  it("an edited copy with a recorded origin merges from that version", async () => {
    const club = await tenant(4);
    const mine = edits(flat(MID));
    const def = await copy(club, mine, { edited: true, origin: templateId, originVersion: 1 });
    const res = await as(club).get(`/club-templates/${def.id}/update-preview`);
    expect(res.body).toMatchObject({ fromVersion: 1, merges: true, suggested: false });
  });
});

describe("a copy Take update left with the old design (2211 at version 7)", () => {
  /** What #726's Take update saved: the merge against the suggested version, keeping every difference. */
  const badTake = (clubLayer: boolean) =>
    threeWayMerge(
      asVersion2(like2211({ clubLayer }), KIND),
      asVersion2(OLD, KIND),
      asVersion2(CURRENT, KIND),
    )!.document as Doc;

  it("the old merge kept the old tier label, tribute line and sponsor text (the bug)", () => {
    const doc = badTake(false);
    expect(layer(doc, "tier-1")!.sizes).toEqual(["square", "portrait", "story"]);
    expect(layer(doc, "headline-1")!.sizes).toEqual(["square", "portrait", "story"]);
    expect(layer(doc, "sponsor-1")!.sizes).toEqual(["square", "portrait", "story"]);
  });

  it("is offered Reset to library layout, which gives it #724's layout and lets it follow again", async () => {
    const club = await tenant(5);
    const def = await copy(club, badTake(false), {
      edited: true,
      origin: templateId,
      originVersion: 3,
    });
    expect(await listed(club, def.id)).toMatchObject({
      edited: true,
      updateAvailable: null,
      resetAvailable: true,
      basedOn: { templateId, version: 3 },
    });
    const res = await as(club).get(`/club-templates/${def.id}/update-preview?mode=reset`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      templateId,
      version: 3,
      mode: "reset",
      merges: false,
      keptLayers: [],
      error: null,
    });
    expect(res.body.document).toEqual(CURRENT);
    // Without the reset mode there is no newer version to take.
    expect((await as(club).get(`/club-templates/${def.id}/update-preview`)).status).toBe(409);

    const taken = await as(club).post(`/club-templates/${def.id}/update`, {
      baseVersion: 6,
      mode: "reset",
    });
    expect(taken.status).toBe(200);
    expect724Layout(taken.body.document);
    expect(taken.body).toMatchObject({
      version: 7,
      edited: false,
      resetAvailable: false,
      updateAvailable: null,
    });
    expect(await readCopy(def.id)).toMatchObject({
      originVersion: 3,
      editedAt: null,
      fitStatus: "pass",
    });
    // Nothing left to reset.
    const again = await as(club).post(`/club-templates/${def.id}/update`, {
      baseVersion: 7,
      mode: "reset",
    });
    expect(again.status).toBe(409);
  });

  it("a reset keeps the club's own layer, and the copy stays the club's", async () => {
    const club = await tenant(6);
    const def = await copy(club, badTake(true), {
      edited: true,
      origin: templateId,
      originVersion: 3,
    });
    const taken = await as(club).post(`/club-templates/${def.id}/update`, {
      baseVersion: 6,
      mode: "reset",
    });
    expect(taken.status).toBe(200);
    const doc = taken.body.document as Doc;
    expect724Layout(doc);
    expect(without(doc, [CLUB_LAYER.id])).toEqual(CURRENT);
    expect(layer(doc, CLUB_LAYER.id)).toEqual(CLUB_LAYER);
    expect(taken.body).toMatchObject({ edited: true });
  });

  it("refuses a reset for a template that didn't come from the library", async () => {
    const club = await tenant(7);
    const def = await copy(club, like2211({ clubLayer: false }), {
      edited: false,
      origin: null,
      originVersion: null,
    });
    const res = await as(club).post(`/club-templates/${def.id}/update`, {
      baseVersion: 6,
      mode: "reset",
    });
    expect(res.status).toBe(409);
    expect(await readCopy(def.id)).toMatchObject({ version: 6, originTemplateId: null });
  });
});

describe("an unedited library copy", () => {
  it("takes its update as it is, as before", async () => {
    const club = await tenant(8);
    const def = await copy(club, MID, { edited: false, origin: templateId, originVersion: 2 });
    expect(await listed(club, def.id)).toMatchObject({
      edited: false,
      resetAvailable: false,
      updateAvailable: { version: 3, templateId, suggested: false },
    });
    const res = await as(club).get(`/club-templates/${def.id}/update-preview`);
    expect(res.body).toMatchObject({
      fromVersion: 2,
      suggested: false,
      merges: false,
      keptLayers: [],
    });
    expect(res.body.document).toEqual(CURRENT);
    const taken = await as(club).post(`/club-templates/${def.id}/update`, { baseVersion: 6 });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({ edited: false, version: 7, resetAvailable: false });
    const saved = await readCopy(def.id);
    expect(saved).toMatchObject({ originVersion: 3, editedAt: null, fitStatus: "pass" });
    expect(saved.adjustments).toEqual(CURRENT);
  });
});
