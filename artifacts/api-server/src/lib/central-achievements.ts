import { createHash } from "node:crypto";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { db, capRegisterTable, socialDraftsTable } from "@workspace/db";
import type { CareerThroughTotals, CentralAchievement } from "@workspace/db/central-queries";
import { loadMatchContexts } from "./achievement-match";
import {
  careerCardFields,
  loadMilestoneCareers,
  type MilestoneCareerRequest,
} from "./milestone-career";
import { GRADE_TO_CAP_CATEGORY } from "./cap-sync";
import { draftKeys, findDraftByKey, upsertDraftByKey, type PlayerKeyRef } from "./draft-upsert";
import {
  BOARD_STAT_LABEL,
  TIER_LABELS,
  TIER_THRESHOLDS,
  type BoardKey,
} from "./milestone-detector";
import { loadCentralIdentity, type CentralIdentity } from "./roundup-central";
import { playerPath } from "./roundup";
import { familyAllows, type FamilyConfig } from "./social-families";
import { loadDraftingGates, type AchievementKind } from "./posting-plan";

/** Which achievement cards draft for a grade: the Posting Plan rows, or (tests) a family config. */
export type AchievementGate = (kind: AchievementKind, grade: string) => boolean;

/**
 * Achievement cards (centuries, five-fors, debuts, career milestones) for a
 * central-data club — the central twin of the native import's
 * `detectAndQueueMatchMilestones` + `queueCareerCrossings`.
 *
 * The cards are the native ones: same engine ("milestone"), family
 * ("achievements"), card inputs and source keys, so refresh, auto-post, photo
 * enrichment and the family / per-grade switches behave identically. The
 * detection itself is the central read `centralMatchAchievements` (senior
 * grades only, senior-only career totals, private players omitted).
 *
 * Identity follows the crosswalk: a GUID with a `player_id_map` row gets its
 * app id on the card and in the source key; an unmapped GUID keeps its card
 * without a profile link, keyed by an opaque token of the GUID (the GUID itself
 * never reaches a draft). A GUID the crosswalk maps to a fill-in id is dropped,
 * like a native fill-in.
 *
 * Fire-once, like the native `milestone_events` de-dup: a key whose draft was
 * dismissed is never drafted again; a live draft is refreshed in place.
 */

/** A source-key token for a central player with no crosswalk row. */
export function centralPlayerKey(participantId: string): string {
  return `c${createHash("sha1").update(participantId).digest("hex").slice(0, 16)}`;
}

/** "2024/25" from a season start year, as the native debut card prints it. */
const seasonLabel = (season: number) => `${season}/${String((season + 1) % 100).padStart(2, "0")}`;

/** One draft to upsert: the native card input plus its key and player link. */
export type AchievementDraft = {
  sourceKey: string;
  playerId: number | null;
  grade: string;
  /** The match's season (start year), for the player's shirt number (KTD11). */
  season: number;
  /** The central match it happened in (its result card is the card's `match`). */
  matchId: number;
  cardInput: Record<string, unknown>;
};

/**
 * Turn central achievements into the native card drafts. Pure (given the
 * identity and cap lookups), so the key / card shapes and the family, grade
 * and fill-in rules are testable without a database.
 */
export function buildAchievementDrafts(
  achievements: readonly CentralAchievement[],
  identity: Pick<CentralIdentity, "playerIdFor" | "isFillIn" | "nameFor">,
  allowed: FamilyConfig | AchievementGate,
  capNumberFor: (playerId: number, grade: string) => number | null = () => null,
): AchievementDraft[] {
  const out: AchievementDraft[] = [];
  const seen = new Set<string>();
  const allows: AchievementGate =
    typeof allowed === "function"
      ? allowed
      : (_kind, grade) => familyAllows(allowed, "achievements", grade, false);
  for (const a of achievements) {
    const kind: AchievementKind = a.kind === "career" ? "milestone" : a.kind;
    if (!allows(kind, a.grade)) continue;
    if (identity.isFillIn(a.participantId)) continue;
    const playerId = identity.playerIdFor(a.participantId);
    const ref: PlayerKeyRef = playerId ?? centralPlayerKey(a.participantId);
    const playerName = identity.nameFor(a.participantId, a.displayName);
    let draft: AchievementDraft;
    switch (a.kind) {
      case "century":
        draft = {
          sourceKey: draftKeys.matchFeat("century", ref, a.grade, a.season, a.round),
          playerId,
          grade: a.grade,
          season: a.season,
          matchId: a.matchId,
          cardInput: {
            kind: "century",
            playerName,
            grade: a.grade,
            runs: a.runs,
            balls: a.balls,
            notOut: a.notOut,
            opponent: a.opponent,
            round: a.round,
            photoUrl: null,
          },
        };
        break;
      case "fiveFor":
        draft = {
          sourceKey: draftKeys.matchFeat("fiveFor", ref, a.grade, a.season, a.round),
          playerId,
          grade: a.grade,
          season: a.season,
          matchId: a.matchId,
          cardInput: {
            kind: "fiveFor",
            playerName,
            grade: a.grade,
            wickets: a.wickets,
            runsConceded: a.runsConceded,
            overs: a.overs,
            figures: `${a.wickets}/${a.runsConceded ?? "-"}`,
            opponent: a.opponent,
            round: a.round,
            photoUrl: null,
          },
        };
        break;
      case "debut":
        draft = {
          sourceKey: draftKeys.debut(ref, a.grade),
          playerId,
          grade: a.grade,
          season: a.season,
          matchId: a.matchId,
          cardInput: {
            kind: "debut",
            playerName,
            grade: a.grade,
            capNumber: playerId != null ? capNumberFor(playerId, a.grade) : null,
            season: seasonLabel(a.season),
            opponent: a.opponent,
            round: a.round,
            photoUrl: null,
          },
        };
        break;
      case "hatTrick":
        // Feats draft as the Big Moment design (KTD3); the key carries the feat kind.
        draft = {
          sourceKey: draftKeys.matchFeat("hatTrick", ref, a.grade, a.season, a.round),
          playerId,
          grade: a.grade,
          season: a.season,
          matchId: a.matchId,
          cardInput: {
            kind: "bigMoment",
            momentLabel: "HAT-TRICK",
            playerName,
            oppositionName: a.opponent,
            inningsLabel: a.innings != null ? `Innings ${a.innings}` : null,
            boundaryDetail: a.wickets
              .map((w) => (w.dismissed ? `${w.dismissed} (${w.how})` : w.how))
              .join(", "),
            photoUrl: null,
          },
        };
        break;
      case "fiveCatches":
        draft = {
          sourceKey: draftKeys.matchFeat("fiveCatches", ref, a.grade, a.season, a.round),
          playerId,
          grade: a.grade,
          season: a.season,
          matchId: a.matchId,
          cardInput: {
            kind: "bigMoment",
            momentLabel: `${a.catches} CATCHES`,
            playerName,
            oppositionName: a.opponent,
            inningsLabel: a.innings != null ? `Innings ${a.innings}` : null,
            boundaryDetail: `${a.catches} catches in one innings`,
            photoUrl: null,
          },
        };
        break;
      case "career": {
        const key = a.boardKey as BoardKey;
        draft = {
          sourceKey: draftKeys.careerMilestone(ref, key, a.tierIndex),
          playerId,
          grade: a.grade,
          season: a.season,
          matchId: a.matchId,
          cardInput: {
            kind: "milestone",
            playerName,
            tierLabel: TIER_LABELS[key]?.[a.tierIndex] ?? `${a.threshold} ${BOARD_STAT_LABEL[key]}`,
            tierIndex: a.tierIndex,
            milestoneLabel: BOARD_STAT_LABEL[key] ?? key,
            currentValue: a.value,
            threshold: a.threshold,
          },
        };
        break;
      }
    }
    if (seen.has(draft.sourceKey)) continue;
    seen.add(draft.sourceKey);
    out.push(draft);
  }
  return out;
}

export type CentralAchievementsResult = { drafted: number; skipped: number };

/**
 * Draft the achievement cards for a central-data club's `matchIds` (central
 * match ids; anything that isn't the club's senior match is ignored). Nothing is
 * read or drafted while the achievements family is off.
 */
export async function draftCentralAchievements(
  tenantId: number,
  clubId: number,
  matchIds: readonly number[],
  seenAt: Date,
): Promise<CentralAchievementsResult> {
  const result: CentralAchievementsResult = { drafted: 0, skipped: 0 };
  if (matchIds.length === 0) return result;
  const gates = await loadDraftingGates(tenantId);
  if (!gates.achievementsAny()) return result;

  const { centralMatchAchievements } = await import("@workspace/db/central-queries");
  // Confirmed merges fold into the keeper: a merged player's combined career
  // crosses each tier once, and only in these (new) matches — history is never
  // re-drafted (KTD8; the fold only reports crossings IN `matchIds`).
  const [identity, caps] = await Promise.all([loadCentralIdentity(tenantId), loadCaps(tenantId)]);
  const achievements = await centralMatchAchievements(
    clubId,
    matchIds,
    TIER_THRESHOLDS,
    identity.merges,
  );
  const drafts = buildAchievementDrafts(
    achievements,
    identity,
    gates.achievement,
    (playerId, grade) => {
      const category = GRADE_TO_CAP_CATEGORY[grade];
      return category ? (caps.get(`${category}|${playerId}`) ?? null) : null;
    },
  );

  // Each card carries its match as the result card holds it, so a template
  // can print both scores, the result, the venue and both crests (card labels).
  const matches = await loadMatchContexts(tenantId, clubId, [
    ...new Set(drafts.map((d) => d.matchId)),
  ]);
  // A games milestone carries the player's career up to and including the
  // milestone match, for its career stats line.
  const careers = await loadMilestoneCareers(
    tenantId,
    clubId,
    gamesCareerRequests(achievements, identity, drafts),
  );

  for (const d of drafts) {
    // Fire-once: a card the club dismissed is never drafted again.
    if (!(await findDraftByKey(tenantId, d.sourceKey)) && (await wasDismissed(tenantId, d))) {
      result.skipped++;
      continue;
    }
    const r = await upsertDraftByKey({
      tenantId,
      engine: "milestone",
      family: "achievements",
      sourceKey: d.sourceKey,
      cardInput: withMatch(withCareer(d, careers), matches.get(d.matchId)),
      appPath: playerPath(d.playerId),
      playerId: d.playerId,
      season: d.season,
      sourceImportedAt: seenAt,
    });
    if (r.action === "inserted" || r.action === "refreshed") result.drafted++;
    else result.skipped++;
  }
  return result;
}

/**
 * The games milestone drafts' career reads: each draft's player and match,
 * keyed by the draft's source key (the key `buildAchievementDrafts` gave it).
 */
export function gamesCareerRequests(
  achievements: readonly CentralAchievement[],
  identity: Pick<CentralIdentity, "playerIdFor">,
  drafts: readonly AchievementDraft[],
): MilestoneCareerRequest[] {
  const keys = new Set(drafts.map((d) => d.sourceKey));
  const out = new Map<string, MilestoneCareerRequest>();
  for (const a of achievements) {
    if (a.kind !== "career" || a.boardKey !== "games") continue;
    const ref: PlayerKeyRef =
      identity.playerIdFor(a.participantId) ?? centralPlayerKey(a.participantId);
    const key = draftKeys.careerMilestone(ref, a.boardKey as BoardKey, a.tierIndex);
    if (keys.has(key) && !out.has(key))
      out.set(key, { key, participantId: a.participantId, throughMatchId: a.matchId });
  }
  return [...out.values()];
}

/** A draft's card input with its career fields (games milestones with a career only). */
export function withCareer(
  d: AchievementDraft,
  careers: ReadonlyMap<string, CareerThroughTotals>,
): Record<string, unknown> {
  const career = careers.get(d.sourceKey);
  if (!career || d.cardInput.kind !== "milestone") return d.cardInput;
  return { ...d.cardInput, ...careerCardFields(career) };
}

async function wasDismissed(tenantId: number, d: AchievementDraft): Promise<boolean> {
  const [row] = await db
    .select({ id: socialDraftsTable.id })
    .from(socialDraftsTable)
    .where(
      and(
        eq(socialDraftsTable.tenantId, tenantId),
        eq(socialDraftsTable.sourceKey, d.sourceKey),
        eq(socialDraftsTable.status, "dismissed"),
      ),
    )
    .limit(1);
  return !!row;
}

/** The tenant's cap register, `${category}|${playerId}` → cap number. */
async function loadCaps(tenantId: number): Promise<Map<string, number>> {
  const rows = await db
    .select({
      playerId: capRegisterTable.playerId,
      category: capRegisterTable.category,
      capNumber: capRegisterTable.capNumber,
    })
    .from(capRegisterTable)
    .where(
      and(
        eq(capRegisterTable.tenantId, tenantId),
        isNotNull(capRegisterTable.playerId),
        ne(capRegisterTable.status, "declined"),
      ),
    );
  return new Map(rows.map((r) => [`${r.category}|${r.playerId}`, r.capNumber]));
}

/** The keys of a result card's input that belong to that card, not its match. */
const NOT_MATCH = new Set(["kind", "photoUrl", "headline", "junior", "carouselDetail"]);

/**
 * An achievement card's input with its match: the match's result card input,
 * without the result card's own photo, headline and kind. No match leaves the
 * card as it was.
 */
export function withMatch(
  cardInput: Record<string, unknown>,
  resultInput: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!resultInput) return cardInput;
  const match = Object.fromEntries(Object.entries(resultInput).filter(([k]) => !NOT_MATCH.has(k)));
  return { ...cardInput, match };
}
