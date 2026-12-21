/**
 * A player's premierships, one per premiership: a player can be on one team
 * list twice when an admin linked them by GUID and an older row links them by
 * player id. Captain when any of their rows says so; first-seen order kept.
 */
export function onePerPremiership<T extends { id: number; isCaptain: boolean }>(
  rows: readonly T[],
): T[] {
  const byId = new Map<number, T>();
  for (const r of rows) {
    const seen = byId.get(r.id);
    if (!seen) byId.set(r.id, r);
    else if (r.isCaptain && !seen.isCaptain) byId.set(r.id, { ...seen, isCaptain: true });
  }
  return [...byId.values()];
}
