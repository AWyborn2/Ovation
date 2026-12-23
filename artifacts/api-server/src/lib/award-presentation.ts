import { and, eq, or } from "drizzle-orm";
import {
  db,
  awardNomineesTable,
  awardWinnersTable,
  clubPhotosTable,
  playerImagesTable,
  sponsorsTable,
} from "@workspace/db";

/**
 * Write-side checks for the awards-night fields (plan 2026-12-23-001, U1a).
 * Each throws a 422 the app error handler surfaces, like
 * assertPlayerInTenantSpace: a club can only point its awards at its OWN
 * sponsors and photos, never another club's (or an arbitrary URL that would
 * then show on its public pages and slides).
 */
function unprocessable(message: string): Error {
  return Object.assign(new Error(message), { status: 422 });
}

/** The sponsor must be one of this club's own sponsors. Null clears it. */
export async function assertSponsorInTenant(
  tenantId: number,
  sponsorId: number | null | undefined,
): Promise<void> {
  if (sponsorId == null) return;
  const [row] = await db
    .select({ id: sponsorsTable.id })
    .from(sponsorsTable)
    .where(and(eq(sponsorsTable.id, sponsorId), eq(sponsorsTable.tenantId, tenantId)));
  if (!row) throw unprocessable("That sponsor isn't one of this club's sponsors.");
}

/**
 * The photo must be one of this club's own player images or photo-library
 * objects. Junior photos live in their own tables behind /api/juniors and are
 * never matched here. Null clears it.
 */
export async function assertPhotoInTenant(
  tenantId: number,
  photoUrl: string | null | undefined,
): Promise<void> {
  if (photoUrl == null || photoUrl === "") return;
  const [image] = await db
    .select({ id: playerImagesTable.id })
    .from(playerImagesTable)
    .where(and(eq(playerImagesTable.tenantId, tenantId), eq(playerImagesTable.imageUrl, photoUrl)))
    .limit(1);
  if (image) return;
  const [photo] = await db
    .select({ id: clubPhotosTable.id })
    .from(clubPhotosTable)
    .where(
      and(
        eq(clubPhotosTable.tenantId, tenantId),
        or(eq(clubPhotosTable.objectPath, photoUrl), eq(clubPhotosTable.thumbPath, photoUrl)),
      ),
    )
    .limit(1);
  if (!photo) throw unprocessable("That photo isn't in this club's photos.");
}

/** A ranked tally line, as voting and points both produce it. */
export type RankedPlace = { playerId: number | null; name: string; points: number };

/**
 * The runners-up to keep at finalise (U0c): places 2..maxPlacing by
 * competition ranking (ties share a place, and the next place is skipped, so
 * two tied winners make the next player 3rd). Players on 0 never place.
 * `ranked` must already be sorted best first. Pure.
 */
export function runnersUp(
  ranked: readonly RankedPlace[],
  maxPlacing = 3,
): Array<RankedPlace & { placing: number }> {
  const out: Array<RankedPlace & { placing: number }> = [];
  for (const r of ranked) {
    if (r.points <= 0) break;
    const placing = 1 + ranked.filter((x) => x.points > r.points).length;
    if (placing > maxPlacing) break;
    if (placing >= 2) out.push({ ...r, placing });
  }
  return out;
}

/**
 * Replace an award season's nominees with the finalised tally's runners-up.
 * Finalise is the tally's word: any nominees for that season (hand-entered
 * ones included) are replaced, just as its winners are.
 */
export async function replaceSeasonNominees(
  tx: Pick<typeof db, "delete" | "insert">,
  award: { id: number; tenantId: number },
  season: number,
  places: ReadonlyArray<RankedPlace & { placing: number }>,
  scoreLabel: (points: number) => string,
): Promise<void> {
  await tx
    .delete(awardNomineesTable)
    .where(and(eq(awardNomineesTable.awardId, award.id), eq(awardNomineesTable.season, season)));
  if (places.length === 0) return;
  await tx.insert(awardNomineesTable).values(
    places.map((p) => ({
      tenantId: award.tenantId,
      awardId: award.id,
      season,
      placing: p.placing,
      playerId: p.playerId,
      name: p.name,
      scoreLabel: scoreLabel(p.points),
    })),
  );
}

/** A winner a finalised tally records. `published` defaults to the column default. */
export type TallyWinner = { playerId: number | null; name: string; published?: boolean };

type WinnerTx = Pick<typeof db, "select" | "delete" | "insert">;

/**
 * Replace an award season's winners with a finalised tally's leaders, keeping
 * the awards-night text an admin wrote. Re-finalising (a late ballot, a stats
 * correction) must never wipe a citation, slide photo or stat line on the
 * night: a leader who was already a winner keeps theirs (matched by player,
 * or by name for an unlinked winner).
 */
export async function replaceSeasonWinners(
  tx: WinnerTx,
  award: { id: number; tenantId: number },
  season: number,
  leaders: readonly TallyWinner[],
): Promise<void> {
  const where = and(eq(awardWinnersTable.awardId, award.id), eq(awardWinnersTable.season, season));
  const previous = await tx.select().from(awardWinnersTable).where(where);
  const kept = (w: TallyWinner) =>
    previous.find((p) =>
      w.playerId != null ? p.playerId === w.playerId : p.playerId == null && p.name === w.name,
    );
  await tx.delete(awardWinnersTable).where(where);
  if (leaders.length === 0) return;
  await tx.insert(awardWinnersTable).values(
    leaders.map((w, i) => {
      const before = kept(w);
      return {
        tenantId: award.tenantId,
        awardId: award.id,
        season,
        playerId: w.playerId,
        name: w.name,
        displayOrder: i,
        ...(w.published === undefined ? {} : { published: w.published }),
        citation: before?.citation ?? "",
        photoUrl: before?.photoUrl ?? null,
        statLineOverride: before?.statLineOverride ?? null,
      };
    }),
  );
}
