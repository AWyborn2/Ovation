import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, awardWinnersTable, playerImagesTable } from "@workspace/db";
import { isGeneratedStatLine } from "@workspace/scorecard/stat-awards";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Each player's own photo for a winner's slide: their default image, else
 * their first. Tenant-filtered. A player with no photo is simply absent, and
 * the slide then shows the name only.
 */
export async function defaultPlayerPhotos(
  tenantId: number,
  playerIds: readonly number[],
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (playerIds.length === 0) return out;
  const images = await db
    .select({ playerId: playerImagesTable.playerId, imageUrl: playerImagesTable.imageUrl })
    .from(playerImagesTable)
    .where(
      and(
        eq(playerImagesTable.tenantId, tenantId),
        inArray(playerImagesTable.playerId, [...playerIds]),
      ),
    )
    .orderBy(
      desc(playerImagesTable.isDefault),
      asc(playerImagesTable.sortOrder),
      asc(playerImagesTable.id),
    );
  for (const i of images) if (!out.has(i.playerId)) out.set(i.playerId, i.imageUrl);
  return out;
}

/**
 * After replaceSeasonWinners: give each winner row (in the winners' order) its
 * season stat line and photo. Each row is updated by its own id, so two
 * unlinked winners who share a name keep their own line. A stat line the app
 * wrote earlier is refreshed; one in the admin's own words, and a photo the
 * admin chose, are kept.
 */
export async function stampSeasonWinners(
  tx: Tx,
  award: { id: number },
  season: number,
  winners: readonly { statLine: string | null; photoUrl: string | null }[],
): Promise<void> {
  const written = await tx
    .select()
    .from(awardWinnersTable)
    .where(and(eq(awardWinnersTable.awardId, award.id), eq(awardWinnersTable.season, season)))
    .orderBy(asc(awardWinnersTable.displayOrder), asc(awardWinnersTable.id));
  for (const [i, w] of winners.entries()) {
    const row = written[i];
    if (!row) continue;
    const line = row.statLineOverride;
    const set = {
      ...(w.statLine && (line == null || isGeneratedStatLine(line))
        ? { statLineOverride: w.statLine }
        : {}),
      ...(w.photoUrl && row.photoUrl == null ? { photoUrl: w.photoUrl } : {}),
    };
    if (Object.keys(set).length > 0) {
      await tx.update(awardWinnersTable).set(set).where(eq(awardWinnersTable.id, row.id));
    }
  }
}
