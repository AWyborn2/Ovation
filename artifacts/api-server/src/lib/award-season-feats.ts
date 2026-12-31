import type { CentralSeasonFeat } from "@workspace/db/central-queries";
import { FILL_IN_ID_FLOOR, loadClubIdentity } from "./club-overlay";
import { getTenantCentralClubId } from "./tenant";
import { defaultPlayerPhotos } from "./award-record";

/**
 * The season's centuries, five wicket hauls and hat-tricks as the awards night
 * builder lists them (part 2). Read from the shared scorecards for the
 * tenant's own club only; names are the club's curated ones, private players
 * and fill-ins are left out, and a photo is the player's own default image.
 */
export interface AchievementView {
  key: string;
  kind: "century" | "fiveFor" | "hatTrick";
  playerName: string;
  photoUrl: string | null;
  grade: string;
  matchLabel: string;
  headline: string;
  detail: string | null;
  overs: string[] | null;
}

const count = (n: number | null | undefined, one: string, many: string) =>
  n == null || n <= 0 ? null : `${n} ${n === 1 ? one : many}`;

/** A feat's words for the slide. Pure. */
export function achievementWords(
  f: CentralSeasonFeat,
): Pick<AchievementView, "matchLabel" | "headline" | "detail"> {
  const round = f.stage ?? (f.round != null ? `Round ${f.round}` : (f.roundName ?? ""));
  const matchLabel = [round, f.opponent ? `v ${f.opponent}` : ""].filter(Boolean).join(" ");
  if (f.kind === "century") {
    const balls = f.ballsFaced != null && f.ballsFaced > 0 ? ` off ${f.ballsFaced} balls` : "";
    return {
      matchLabel,
      headline: `${f.runs ?? 0}${f.notOut ? "*" : ""}${balls}`,
      detail:
        [count(f.fours, "four", "fours"), count(f.sixes, "six", "sixes")]
          .filter(Boolean)
          .join(", ") || null,
    };
  }
  const figures =
    f.runsConceded == null ? `${f.wickets ?? 0} wickets` : `${f.wickets ?? 0}/${f.runsConceded}`;
  const overs = f.oversBowled != null && f.oversBowled > 0 ? ` off ${f.oversBowled} overs` : "";
  return {
    matchLabel,
    headline: `${figures}${overs}`,
    detail: f.kind === "hatTrick" ? "Three wickets in three balls" : null,
  };
}

const ORDER = { century: 0, fiveFor: 1, hatTrick: 2 } as const;

export async function seasonAchievements(
  tenantId: number,
  season: number,
): Promise<AchievementView[]> {
  let clubId: number;
  try {
    clubId = await getTenantCentralClubId(tenantId);
  } catch {
    return []; // a club with no shared scorecards has nothing to list
  }
  const central = await import("@workspace/db/central-queries");
  // Identity only (who is who): the list is the season's scorecards as played.
  const [feats, identity] = await Promise.all([
    central.centralSeasonFeats(clubId, season),
    loadClubIdentity(tenantId),
  ]);
  if (feats.length === 0) return [];
  const keeperOf = (f: CentralSeasonFeat) => identity.canonicalOf(f.participantId);
  const keepers = [...new Set(feats.map(keeperOf))];
  const names = await central.centralPlayerNames(keepers, identity.merges);
  const shown = feats.filter((f) => {
    const keeper = keeperOf(f);
    if ((identity.intByGuid.get(keeper) ?? 0) >= FILL_IN_ID_FLOOR) return false;
    return !names.get(keeper)?.isPrivate;
  });
  const photos = await defaultPlayerPhotos(
    tenantId,
    shown.flatMap((f) => {
      const id = identity.intByGuid.get(keeperOf(f));
      return id == null ? [] : [id];
    }),
  );
  return shown
    .map((f, i) => {
      const keeper = keeperOf(f);
      const playerId = identity.intByGuid.get(keeper);
      return {
        key: `${f.kind}-${f.matchId}-${i}`,
        kind: f.kind,
        playerName:
          identity.nameFor(keeper, names.get(keeper)?.displayName ?? null) ?? "Unknown player",
        photoUrl: playerId == null ? null : (photos.get(playerId) ?? null),
        grade: f.grade,
        ...achievementWords(f),
        overs: f.overs,
      };
    })
    .sort(
      (a, b) =>
        ORDER[a.kind] - ORDER[b.kind] ||
        a.grade.localeCompare(b.grade) ||
        a.playerName.localeCompare(b.playerName),
    );
}
