/**
 * Junior awards (plan 2026-12-23-001, Phase 7): the child-privacy rules for a
 * junior award winner's name and photo, in one place.
 *
 * Kept apart from the senior awards helpers (juniors isolation): nothing here
 * reads a senior table, and no senior awards code reads these.
 *
 * Names are worked out on every read, never trusted from storage (Ash's
 * decision 1, 24/12/2026):
 *   - on the night (slides, rehearsal, the admin's downloads): the full name;
 *   - anywhere public (the junior awards honour board): the club's junior name
 *     style;
 *   - a private child with no admin override, or a linked id that is no longer
 *     one of the club's juniors (fails closed): "Private Player", everywhere;
 *   - a typed name with no linked player: shown on the night, but "Private
 *     Player" in public, because nothing says whether that child is private.
 *
 * Photos (decision 2): the winner's chosen junior photo only while it is
 * tagged to that winner and every child on it passes consent (ADR-007), else
 * the chosen approved junior stock photo, else none. Re-checked on every read.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  clubPhotosTable,
  juniorParticipantsTable,
  juniorPhotoParticipantsTable,
  juniorPhotosTable,
  JUNIOR_WITHHELD_NAME,
  type JuniorNameStyle,
} from "@workspace/db";
import { formatJuniorName, isJuniorWithheld } from "./junior-names";
import { juniorPhotoUrl, loadJuniorPhotoConsent } from "./junior-photos";
import { presentPhotos } from "./club-photo-library";

function unprocessable(message: string): Error {
  return Object.assign(new Error(message), { status: 422 });
}

/** What the awards code needs to know about one linked junior. */
export type JuniorAwardFacts = {
  participantId: string;
  displayName: string | null;
  isPrivate: boolean;
  privacyOverride: boolean;
  photoWithheld: boolean;
};

const lower = (id: string) => id.toLowerCase();

/** The club's junior participants among `ids`, keyed by lower-cased id. */
export async function loadJuniorAwardFacts(
  tenantId: number,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, JuniorAwardFacts>> {
  const wanted = [...new Set([...ids].filter((id): id is string => !!id).map(lower))];
  const out = new Map<string, JuniorAwardFacts>();
  if (!wanted.length) return out;
  const rows = await db
    .select({
      participantId: juniorParticipantsTable.participantId,
      displayName: juniorParticipantsTable.displayName,
      isPrivate: juniorParticipantsTable.isPrivate,
      privacyOverride: juniorParticipantsTable.privacyOverride,
      photoWithheld: juniorParticipantsTable.photoWithheld,
    })
    .from(juniorParticipantsTable)
    .where(
      and(
        eq(juniorParticipantsTable.tenantId, tenantId),
        inArray(sql`lower(${juniorParticipantsTable.participantId})`, wanted),
      ),
    );
  for (const r of rows) out.set(lower(r.participantId), r);
  return out;
}

/**
 * Every id must be one of this club's own juniors (422 otherwise). Returns the
 * ids as stored on the participant rows, de-duplicated, in the given order.
 */
export async function assertJuniorParticipants(
  tenantId: number,
  ids: readonly string[],
): Promise<string[]> {
  const facts = await loadJuniorAwardFacts(tenantId, ids);
  const out: string[] = [];
  for (const id of ids) {
    const f = facts.get(lower(id));
    if (!f) throw unprocessable("That player isn't one of this club's juniors.");
    if (!out.includes(f.participantId)) out.push(f.participantId);
  }
  return out;
}

/** One linked child's name on the night: the full name, or "Private Player". */
function roomNameOf(f: JuniorAwardFacts | undefined): string {
  if (!f || isJuniorWithheld(f)) return JUNIOR_WITHHELD_NAME;
  return f.displayName?.trim() || JUNIOR_WITHHELD_NAME;
}

/** One linked child's public name: the club's style, or "Private Player". */
function publicNameOf(f: JuniorAwardFacts | undefined, style: JuniorNameStyle): string {
  if (!f || isJuniorWithheld(f)) return JUNIOR_WITHHELD_NAME;
  return formatJuniorName(f.displayName, style) || JUNIOR_WITHHELD_NAME;
}

function joinNames(names: string[]): string {
  const unique = names.filter((n, i) => names.indexOf(n) === i || n !== JUNIOR_WITHHELD_NAME);
  return unique.join(" & ");
}

/** The winner's (or runner-up's) name on the night. */
export function juniorRoomName(
  participantIds: readonly string[],
  storedName: string,
  facts: Map<string, JuniorAwardFacts>,
): string {
  if (!participantIds.length) return storedName.trim();
  return joinNames(participantIds.map((id) => roomNameOf(facts.get(lower(id)))));
}

/**
 * The winner's name on a public page. A typed name with no linked player fails
 * closed to "Private Player": the privacy flags live on the player record, so a
 * name that isn't linked to one can't be known to be safe to publish.
 */
export function juniorAwardPublicName(
  participantIds: readonly string[],
  storedName: string,
  facts: Map<string, JuniorAwardFacts>,
  style: JuniorNameStyle,
): string {
  if (!participantIds.length) return storedName.trim() ? JUNIOR_WITHHELD_NAME : "";
  return joinNames(participantIds.map((id) => publicNameOf(facts.get(lower(id)), style)));
}

/** A linked child as the admin sees them. */
export function juniorAwardPeople(
  participantIds: readonly string[],
  facts: Map<string, JuniorAwardFacts>,
) {
  return participantIds.map((id) => {
    const f = facts.get(lower(id));
    return {
      participantId: f?.participantId ?? id,
      name: f?.displayName ?? "",
      known: !!f,
      isPrivate: f ? isJuniorWithheld(f) : true,
      photoWithheld: f?.photoWithheld ?? true,
    };
  });
}

/** Junior photos among `photoIds` with the participants each is tagged with. */
async function photoTags(
  tenantId: number,
  photoIds: readonly number[],
): Promise<Map<number, Set<string>>> {
  const out = new Map<number, Set<string>>();
  if (!photoIds.length) return out;
  const rows = await db
    .select({
      photoId: juniorPhotoParticipantsTable.photoId,
      participantId: juniorPhotoParticipantsTable.participantId,
    })
    .from(juniorPhotoParticipantsTable)
    .innerJoin(
      juniorPhotosTable,
      and(
        eq(juniorPhotosTable.id, juniorPhotoParticipantsTable.photoId),
        eq(juniorPhotosTable.tenantId, tenantId),
      ),
    )
    .where(
      and(
        eq(juniorPhotoParticipantsTable.tenantId, tenantId),
        inArray(juniorPhotoParticipantsTable.photoId, [...new Set(photoIds)]),
      ),
    );
  for (const r of rows) {
    const set = out.get(r.photoId) ?? new Set<string>();
    set.add(lower(r.participantId));
    out.set(r.photoId, set);
  }
  return out;
}

/** The club's approved junior stock photos among `ids`, keyed by id, with their URL. */
async function stockPhotoUrls(tenantId: number, ids: readonly number[]) {
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const rows = await db
    .select()
    .from(clubPhotosTable)
    .where(
      and(
        eq(clubPhotosTable.tenantId, tenantId),
        eq(clubPhotosTable.juniorStock, true),
        isNull(clubPhotosTable.grade),
        inArray(clubPhotosTable.id, [...new Set(ids)]),
      ),
    );
  // Stock means no child tagged on it (the same rule as junior card pages).
  for (const p of await presentPhotos(tenantId, rows)) {
    if (!p.playerIds.length) out.set(p.id, p.url);
  }
  return out;
}

type PhotoChoice = {
  participantIds: readonly string[];
  photoId: number | null;
  stockPhotoId: number | null;
};

/** Whether a junior photo is tagged to one of the winner's linked children. */
function showsWinner(tags: Set<string> | undefined, participantIds: readonly string[]): boolean {
  return !!tags && participantIds.some((id) => tags.has(lower(id)));
}

/**
 * Write check for a winner's photo choice (422 otherwise): the junior photo
 * must be one of the club's, tagged to one of the winner's linked children and
 * allowed right now; the stock photo one of the club's approved junior stock.
 */
export async function assertJuniorAwardPhotos(tenantId: number, c: PhotoChoice): Promise<void> {
  if (c.photoId != null) {
    const [tags, consent] = await Promise.all([
      photoTags(tenantId, [c.photoId]),
      loadJuniorPhotoConsent(tenantId, [c.photoId]),
    ]);
    if (!showsWinner(tags.get(c.photoId), c.participantIds)) {
      throw unprocessable("That photo isn't one of this club's photos of the winner.");
    }
    if (consent.get(c.photoId) !== true) {
      throw unprocessable(
        "That photo can't be shown: a child on it is private or has their photo withheld.",
      );
    }
  }
  if (c.stockPhotoId != null) {
    const stock = await stockPhotoUrls(tenantId, [c.stockPhotoId]);
    if (!stock.has(c.stockPhotoId)) {
      throw unprocessable("That photo isn't one of this club's approved junior stock photos.");
    }
  }
}

/**
 * The photo each winner's slide may show right now, keyed by the item's index:
 * the chosen junior photo when it still shows the winner and passes consent,
 * else the chosen stock photo, else null. Fails closed.
 */
export async function juniorAwardPhotoUrls(
  tenantId: number,
  choices: readonly PhotoChoice[],
): Promise<(string | null)[]> {
  const photoIds = choices.map((c) => c.photoId).filter((id): id is number => id != null);
  const stockIds = choices.map((c) => c.stockPhotoId).filter((id): id is number => id != null);
  const [tags, consent, stock] = await Promise.all([
    photoTags(tenantId, photoIds),
    loadJuniorPhotoConsent(tenantId, photoIds),
    stockPhotoUrls(tenantId, stockIds),
  ]);
  return choices.map((c) => {
    if (
      c.photoId != null &&
      consent.get(c.photoId) === true &&
      showsWinner(tags.get(c.photoId), c.participantIds)
    ) {
      return juniorPhotoUrl(c.photoId);
    }
    if (c.stockPhotoId != null) return stock.get(c.stockPhotoId) ?? null;
    return null;
  });
}
