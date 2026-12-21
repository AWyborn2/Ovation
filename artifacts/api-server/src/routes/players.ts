import { Router, type IRouter } from "express";
import { eq, ilike, or, and, desc, asc, count, sql, inArray } from "drizzle-orm";
import { onePerPremiership } from "../lib/player-premierships";
import {
  db,
  playersTable,
  playerImagesTable,
  playerGradeStatsTable,
  playerGradeSeasonStatsTable,
  premiershipsTable,
  premiershipPlayersTable,
  matchesTable,
  matchPlayerLinesTable,
  awardsTable,
  awardWinnersTable,
  juniorParticipantsTable,
  shirtNumbersTable,
} from "@workspace/db";
import { getShirtNumberSettings } from "@workspace/db/shirt-numbers";
import { seasonStartYearFor } from "@workspace/db/seasons";
import {
  CreatePlayerBody,
  UpdatePlayerBody,
  UpdatePlayerParams,
  DeletePlayerParams,
  GetPlayerParams,
  ListPlayersQueryParams,
  MergePlayerBody,
  MergePlayerParams,
  ListPlayerImagesParams,
  AddPlayerImageParams,
  AddPlayerImageBody,
  DeletePlayerImageParams,
  SetDefaultPlayerImageParams,
  GetPlayersVsClubQueryParams,
} from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/require-admin";
import { requireNativeStatsTenant } from "../middlewares/require-native-stats-tenant";
import { assertPlayerInTenantSpace } from "../lib/curated-player-space";
import {
  detachDeletedNativePlayers,
  reassignMergedNativePlayer,
} from "../lib/curated-player-detach";
import { recomputeAggregates } from "../lib/recompute";
import { assertNativeStatsWriteTenant, dataSource, NATIVE_STATS_TENANT_ID } from "../lib/tenant";
import { renameCentralPlayer } from "../lib/central-player-rename";
import { getTenantId } from "../middlewares/tenant-context";
import { taggedPlayerPhotoUrl, withLibraryPhotos } from "../lib/club-photo-library";
import { splitCentralName, getPlayerOrderCol, centralPlayerGroupFor } from "../lib/player-helpers";
import {
  buildClubStats,
  clubCareers,
  clubPlayerDetail,
  clubPlayerSeasons,
  FILL_IN_ID_FLOOR,
  loadClubOverlay,
  overlayKeyForPlayerId,
  resolveClubCorrections,
} from "../lib/club-overlay";
import { overlayMatchLog, type OverlayMatchLogRow } from "../lib/club-overlay-surfaces";
import { classifyDismissal } from "../lib/dismissal-parse";
import { oversToBalls } from "@workspace/scorecard";
import { resolveOpponentClub } from "../lib/opponent-club";
import { DEFAULT_VS_CLUB_MIN_INNINGS, loadVsClub } from "../lib/vs-club";
import {
  profileCategoryBySeason,
  shapePlayerShirtNumbers,
  type GradeSeasonGames,
  type PlayerShirtNumbers,
} from "../lib/player-shirt-numbers";
import { winnerMatchesPlayers } from "../lib/award-recipients";

const router: IRouter = Router();

function dedupeAwards<T extends { key: string; season: number }>(rows: T[]): T[] {
  return [...new Map(rows.map((r) => [`${r.key}:${r.season}`, r])).values()];
}

/**
 * Every write below touches the native `players` register, its merges or its
 * photo gallery — tables that hold only Halls Head's native history. Admin
 * auth first (so anonymous is still a 401), then the native-stats fence.
 */
const nativeAdmin = [requireAdmin, requireNativeStatsTenant] as const;

router.get("/players", async (req, res): Promise<void> => {
  const query = ListPlayersQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const { search, grade, sortBy = "name", sortOrder = "asc", page = 1, limit = 20 } = query.data;

  const offset = (Number(page) - 1) * Number(limit);
  const lim = Number(limit);

  // Per-tenant data source: central tenants get the directory from the central
  // PCA DB filtered to their club, with central GUIDs translated to this tenant's
  // int ids via player_id_map (so /players/:id links stay int-based) and the
  // club's confirmed merges folded into one row per player (KTD2). Native
  // tenants fall through to the unchanged tenant query below.
  const source = await dataSource(req);
  if (source.kind === "central") {
    const { centralPlayerCareers } = await import("@workspace/db/central-queries");
    const tenantId = getTenantId(req);
    // The club overlay (U10): with a boundary, club history or corrections the
    // careers come from the overlay; without, the original central read.
    const overlay = await loadClubOverlay(tenantId);
    const identity = overlay.identity;
    const stats = overlay.active ? await buildClubStats(overlay, tenantId, source.clubId) : null;
    const careers = stats
      ? clubCareers(stats)
      : await centralPlayerCareers(source.clubId, undefined, identity.merges);
    const intByGuid = stats ? stats.intByGuid : identity.intByGuid;

    let rows = careers
      // Privacy: private players are excluded from the directory. Unmapped GUIDs
      // (no minted int) are skipped so every row has a working /players/:id link.
      .filter((c) => !c.isPrivate && intByGuid.has(c.participantId))
      .map((c) => {
        // A missing central display name → a truly blank name (NOT the GUID), so
        // the directory shows "Unknown" and the blank-name sink can sink it.
        // The club's own rename (player_curation) wins over the central name.
        const shown = identity.nameFor(c.participantId, c.displayName);
        const name =
          shown && shown.trim() ? splitCentralName(shown) : { givenName: "", surname: "" };
        return {
          id: intByGuid.get(c.participantId)!,
          surname: name.surname,
          givenName: name.givenName,
          gradesPlayed: c.grades.join(","),
          totalGames: c.games,
          totalRuns: c.runs,
          totalWickets: c.wickets,
          deceased: false,
          imageUrl: null as string | null,
          cardRole: null as string | null,
          cardRating: null as number | null,
          isFillIn: false,
          isCapOnly: false,
        };
      });

    if (grade) rows = rows.filter((r) => r.gradesPlayed.split(",").includes(grade));
    if (search) {
      const s = search.toLowerCase();
      rows = rows.filter(
        (r) => r.surname.toLowerCase().includes(s) || r.givenName.toLowerCase().includes(s),
      );
    }
    const dir = sortOrder === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      // Central data has some participants with no resolved name; keep those
      // "Unknown" rows at the bottom regardless of sort field/direction so the
      // directory doesn't open on a wall of blanks. The directory is surname-
      // sorted, so "unnamed" = blank surname.
      const aBlank = a.surname.trim() === "" ? 1 : 0;
      const bBlank = b.surname.trim() === "" ? 1 : 0;
      if (aBlank !== bBlank) return aBlank - bBlank;

      if (sortBy === "games") return (a.totalGames - b.totalGames) * dir;
      if (sortBy === "runs") return (a.totalRuns - b.totalRuns) * dir;
      if (sortBy === "wickets") return (a.totalWickets - b.totalWickets) * dir;
      return a.surname.localeCompare(b.surname) * dir;
    });

    // A merged player's photos may be tagged on a merged-away id.
    const aliasesOf = (id: number) => {
      const keeper = identity.guidForPlayerId(id);
      return keeper === null ? [] : identity.intsOf(keeper).filter((x) => x !== id);
    };
    res.json({
      players: await withLibraryPhotos(tenantId, rows.slice(offset, offset + lim), aliasesOf),
      total: rows.length,
      page: Number(page),
      limit: lim,
    });
    return;
  }

  const conditions: ReturnType<typeof ilike>[] = [];
  if (search) {
    conditions.push(
      ilike(playersTable.surname, `%${search}%`),
      ilike(playersTable.givenName, `%${search}%`),
    );
  }

  if (grade) {
    const playersInGrade = await db
      .selectDistinct({ playerId: playerGradeStatsTable.playerId })
      .from(playerGradeStatsTable)
      .where(eq(playerGradeStatsTable.grade, grade));

    const playerIds = playersInGrade.map((r) => r.playerId);
    if (playerIds.length === 0) {
      res.json({ players: [], total: 0, page: Number(page), limit: lim });
      return;
    }

    const whereClause = inArray(playersTable.id, playerIds);

    const orderCol = getPlayerOrderCol(sortBy, sortOrder);
    const [players, totalResult] = await Promise.all([
      db
        .select()
        .from(playersTable)
        .where(search ? sql`(${whereClause}) AND (${or(...conditions)})` : whereClause)
        .orderBy(orderCol)
        .limit(lim)
        .offset(offset),
      db
        .select({ count: count() })
        .from(playersTable)
        .where(search ? sql`(${whereClause}) AND (${or(...conditions)})` : whereClause),
    ]);

    res.json({
      players: await withLibraryPhotos(getTenantId(req), players),
      total: Number(totalResult[0]?.count ?? 0),
      page: Number(page),
      limit: lim,
    });
    return;
  }

  const whereClause = search ? or(...conditions) : undefined;
  const orderCol = getPlayerOrderCol(sortBy, sortOrder);

  const [players, totalResult] = await Promise.all([
    db.select().from(playersTable).where(whereClause).orderBy(orderCol).limit(lim).offset(offset),
    db.select({ count: count() }).from(playersTable).where(whereClause),
  ]);

  res.json({
    players: await withLibraryPhotos(getTenantId(req), players),
    total: Number(totalResult[0]?.count ?? 0),
    page: Number(page),
    limit: lim,
  });
});

router.post("/players", ...nativeAdmin, async (req, res): Promise<void> => {
  const parsed = CreatePlayerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [player] = await db
    .insert(playersTable)
    .values({
      surname: parsed.data.surname,
      givenName: parsed.data.givenName,
      deceased: parsed.data.deceased ?? false,
      imageUrl: parsed.data.imageUrl ?? null,
    })
    .returning();
  res.status(201).json(player);
});

// Squad vs club (stats analytics KTD6). Registered BEFORE "/players/:id" so
// "vs-club" is never parsed as a player id. The opponent is mapped into the
// read path's own id space first; an unmappable one answers `resolved: false`.
router.get("/players/vs-club", async (req, res): Promise<void> => {
  const query = GetPlayersVsClubQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const { opponentClubId, opponentAppClubId, opponentOrgId, minInnings } = query.data;
  if (opponentClubId === undefined && opponentAppClubId === undefined && !opponentOrgId) {
    res.status(400).json({
      error: "Give one of opponentClubId, opponentAppClubId or opponentOrgId",
    });
    return;
  }
  const source = await dataSource(req);
  const opponent = await resolveOpponentClub(source, {
    opponentClubId,
    appClubId: opponentAppClubId,
    orgId: opponentOrgId,
  });
  res.json(await loadVsClub(source, opponent, minInnings ?? DEFAULT_VS_CLUB_MIN_INNINGS));
});

/**
 * The profile of a tenant's cap-only native player (`players.is_cap_only`): a
 * name on the cap register with no stats in any source. Only Halls Head has
 * native players; any other tenant, or any id that isn't cap-only, gets null.
 */
async function capOnlyPlayerDetail(tenantId: number, playerId: number) {
  if (tenantId !== NATIVE_STATS_TENANT_ID) return null;
  const [row] = await db
    .select()
    .from(playersTable)
    .where(and(eq(playersTable.id, playerId), eq(playersTable.isCapOnly, true)));
  if (!row) return null;
  const [premRows, awardRows] = await Promise.all([
    db
      .select({
        id: premiershipsTable.id,
        year: premiershipsTable.year,
        grade: premiershipsTable.grade,
        competition: premiershipsTable.competition,
        venue: premiershipsTable.venue,
        matchDate: premiershipsTable.matchDate,
        result: premiershipsTable.result,
        mom: premiershipsTable.mom,
        isCaptain: premiershipPlayersTable.isCaptain,
      })
      .from(premiershipPlayersTable)
      .innerJoin(premiershipsTable, eq(premiershipsTable.id, premiershipPlayersTable.premiershipId))
      .where(
        and(
          eq(premiershipsTable.tenantId, tenantId),
          eq(premiershipPlayersTable.playerId, playerId),
        ),
      )
      .orderBy(desc(premiershipsTable.year), asc(premiershipsTable.grade)),
    db
      .select({
        key: awardsTable.key,
        title: awardsTable.title,
        season: awardWinnersTable.season,
      })
      .from(awardWinnersTable)
      .innerJoin(awardsTable, eq(awardsTable.id, awardWinnersTable.awardId))
      .where(
        and(
          eq(awardWinnersTable.tenantId, tenantId),
          eq(awardsTable.tenantId, tenantId),
          winnerMatchesPlayers([playerId]),
          eq(awardWinnersTable.published, true),
          eq(awardsTable.published, true),
        ),
      )
      .orderBy(asc(awardsTable.displayOrder), desc(awardWinnersTable.season)),
  ]);
  return {
    ...row,
    libraryPhotoUrl: await taggedPlayerPhotoUrl(tenantId, playerId),
    premiershipsWon: premRows.length,
    premiershipsCaptained: premRows.filter((p) => p.isCaptain).length,
    debutSeason: null,
    seasonsPlayed: null,
    stats: [],
    premierships: premRows,
    awards: dedupeAwards(awardRows),
  };
}

/**
 * Season shirt numbers for the profile (shirt-numbers plan U9, KTD13): only
 * when the tenant has the feature on, only this tenant's register, and only
 * entries linked to one of the player's ids (held entries stay hidden, R16).
 * Returns no fields at all when the feature is off (AE5). Callers only reach
 * this for a player who is public: a private central player is a 404 before.
 * Someone on both senior registers (men / female) shows the number of the category
 * they played most that season, from their grade-season `stats`.
 */
async function profileShirtNumbers(
  tenantId: number,
  playerIds: readonly number[],
  presentedId: number,
  stats: readonly GradeSeasonGames[] = [],
): Promise<PlayerShirtNumbers | Record<string, never>> {
  const settings = await getShirtNumberSettings(db, tenantId);
  if (!settings.enabled || playerIds.length === 0) return {};
  const rows = await db
    .select({
      season: shirtNumbersTable.season,
      number: shirtNumbersTable.number,
      playerId: shirtNumbersTable.playerId,
      category: shirtNumbersTable.category,
    })
    .from(shirtNumbersTable)
    .where(
      and(
        eq(shirtNumbersTable.tenantId, tenantId),
        inArray(shirtNumbersTable.playerId, [...playerIds]),
      ),
    );
  return shapePlayerShirtNumbers(rows, {
    currentSeason: seasonStartYearFor(new Date()),
    preferredPlayerId: presentedId,
    categoryBySeason: profileCategoryBySeason(stats),
  });
}

router.get("/players/:id", async (req, res): Promise<void> => {
  const params = GetPlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  // Per-tenant data source: central tenants resolve the int id → GUID via
  // player_id_map, then read that player's central per-grade career. A
  // merged-away id resolves to its keeper, and the career covers every GUID in
  // the confirmed merge group (KTD2). Premierships come from the tenant's own
  // board (seeded team lists carry the participant GUID); awards from its award
  // winners, linked by any of the group's ids.
  const source = await dataSource(req);
  if (source.kind === "central") {
    const { centralPlayerDetail } = await import("@workspace/db/central-queries");
    const tenantId = getTenantId(req);
    const overlay = await loadClubOverlay(tenantId);
    const identity = overlay.identity;
    // A history-only player (no crosswalk row) resolves to its overlay key.
    const keeper = overlayKeyForPlayerId(overlay, params.data.id);
    if (keeper === null) {
      // A Halls Head cap-only player (capped before the digital era, no stats
      // anywhere) keeps the stats-free profile the native read gives it, so the
      // cap register's links still open after the cut-over.
      const capOnly = await capOnlyPlayerDetail(tenantId, params.data.id);
      if (capOnly) {
        res.json({
          ...capOnly,
          ...(await profileShirtNumbers(tenantId, [params.data.id], params.data.id)),
        });
        return;
      }
      res.status(404).json({ error: "Player not found" });
      return;
    }
    const members = identity.membersOf(keeper);
    const owned = identity.intsOf(keeper);
    const groupIds = owned.length > 0 ? owned : [params.data.id];
    const playerId = identity.intByGuid.get(keeper) ?? params.data.id;
    const [detail, linkedPremRows, awardRows] = await Promise.all([
      overlay.active
        ? buildClubStats(overlay, tenantId, source.clubId).then((s) => clubPlayerDetail(s, keeper))
        : centralPlayerDetail(source.clubId, members),
      db
        .select({
          id: premiershipsTable.id,
          year: premiershipsTable.year,
          grade: premiershipsTable.grade,
          competition: premiershipsTable.competition,
          venue: premiershipsTable.venue,
          matchDate: premiershipsTable.matchDate,
          result: premiershipsTable.result,
          mom: premiershipsTable.mom,
          isCaptain: premiershipPlayersTable.isCaptain,
        })
        .from(premiershipPlayersTable)
        .innerJoin(
          premiershipsTable,
          eq(premiershipsTable.id, premiershipPlayersTable.premiershipId),
        )
        .where(
          and(
            eq(premiershipsTable.tenantId, tenantId),
            // A team-list row links its player by central GUID (seeded or
            // linked by a central-backed admin) OR by the tenant's player id
            // (hand-curated rows, e.g. Halls Head's board from before its
            // cut-over to central reads): count both.
            or(
              inArray(premiershipPlayersTable.participantId, members),
              inArray(premiershipPlayersTable.playerId, groupIds),
            ),
          ),
        )
        .orderBy(desc(premiershipsTable.year), asc(premiershipsTable.grade)),
      // Published awards (both the award and the winner row), this tenant only.
      db
        .select({
          key: awardsTable.key,
          title: awardsTable.title,
          season: awardWinnersTable.season,
        })
        .from(awardWinnersTable)
        .innerJoin(awardsTable, eq(awardsTable.id, awardWinnersTable.awardId))
        .where(
          and(
            eq(awardWinnersTable.tenantId, tenantId),
            eq(awardsTable.tenantId, tenantId),
            winnerMatchesPlayers(groupIds),
            eq(awardWinnersTable.published, true),
            eq(awardsTable.published, true),
          ),
        )
        .orderBy(asc(awardsTable.displayOrder), desc(awardWinnersTable.season)),
    ]);
    const premRows = onePerPremiership(linkedPremRows);
    if (!detail || detail.isPrivate) {
      res.status(404).json({ error: "Player not found" });
      return;
    }
    // The club's own rename (player_curation) wins over the central name.
    const shown = identity.nameFor(keeper, detail.displayName);
    const name = shown && shown.trim() ? splitCentralName(shown) : { givenName: "", surname: "" };
    res.json({
      id: playerId,
      surname: name.surname,
      givenName: name.givenName,
      gradesPlayed: detail.grades.join(","),
      totalGames: detail.games,
      totalRuns: detail.runs,
      totalWickets: detail.wickets,
      deceased: false,
      imageUrl: null,
      libraryPhotoUrl: await taggedPlayerPhotoUrl(tenantId, groupIds),
      cardRole: null,
      cardRating: null,
      isFillIn: false,
      isCapOnly: false,
      premiershipsWon: premRows.length,
      premiershipsCaptained: premRows.filter((p) => p.isCaptain).length,
      debutSeason: null,
      seasonsPlayed: null,
      stats: detail.stats.map((s) => ({
        ...s,
        playerId,
        surname: name.surname,
        givenName: name.givenName,
      })),
      premierships: premRows,
      awards: dedupeAwards(awardRows),
      ...(await profileShirtNumbers(tenantId, groupIds, playerId, detail.stats)),
    });
    return;
  }

  const [playerRow, stats, premRows, debutRow, awardRows] = await Promise.all([
    db
      .select()
      .from(playersTable)
      .where(eq(playersTable.id, params.data.id))
      .then((rows) => rows[0]),
    db
      .select()
      .from(playerGradeStatsTable)
      .where(eq(playerGradeStatsTable.playerId, params.data.id))
      .orderBy(asc(playerGradeStatsTable.grade)),
    db
      .select({
        id: premiershipsTable.id,
        year: premiershipsTable.year,
        grade: premiershipsTable.grade,
        competition: premiershipsTable.competition,
        venue: premiershipsTable.venue,
        matchDate: premiershipsTable.matchDate,
        result: premiershipsTable.result,
        mom: premiershipsTable.mom,
        isCaptain: premiershipPlayersTable.isCaptain,
      })
      .from(premiershipPlayersTable)
      .innerJoin(premiershipsTable, eq(premiershipsTable.id, premiershipPlayersTable.premiershipId))
      // Only this tenant's team lists: curated player ids are per tenant (U8),
      // so another club's row can carry the same integer for its own player.
      .where(
        and(
          eq(premiershipsTable.tenantId, source.tenantId),
          eq(premiershipPlayersTable.playerId, params.data.id),
        ),
      )
      .orderBy(desc(premiershipsTable.year), asc(premiershipsTable.grade)),
    // Debut inference from the season snapshot. A debut season is only reliable
    // for players whose entire record sits in the match-data ("scorecard") era:
    // any season=NULL baseline games mean the career predates reliable data, so
    // we leave the debut null rather than guess. firstSeason is the earliest
    // match-era season (start year); seasonsPlayed counts distinct match-era
    // seasons. Computed live so it stays in sync as matches are imported.
    db
      .select({
        baselineGames: sql<number>`COALESCE(SUM(${playerGradeSeasonStatsTable.games}) FILTER (WHERE ${playerGradeSeasonStatsTable.season} IS NULL), 0)`,
        firstSeason: sql<
          number | null
        >`MIN(${playerGradeSeasonStatsTable.season}) FILTER (WHERE ${playerGradeSeasonStatsTable.season} IS NOT NULL AND ${playerGradeSeasonStatsTable.games} > 0)`,
        seasonsPlayed: sql<number>`COUNT(DISTINCT ${playerGradeSeasonStatsTable.season}) FILTER (WHERE ${playerGradeSeasonStatsTable.season} IS NOT NULL AND ${playerGradeSeasonStatsTable.games} > 0)`,
      })
      .from(playerGradeSeasonStatsTable)
      .where(eq(playerGradeSeasonStatsTable.playerId, params.data.id))
      .then((rows) => rows[0]),
    // Published awards this player has won (one row per season won), used by the
    // trading card. Both the award and the individual winner row must be
    // published to appear publicly.
    db
      .select({
        key: awardsTable.key,
        title: awardsTable.title,
        season: awardWinnersTable.season,
      })
      .from(awardWinnersTable)
      .innerJoin(awardsTable, eq(awardsTable.id, awardWinnersTable.awardId))
      .where(
        and(
          eq(awardWinnersTable.tenantId, source.tenantId),
          eq(awardsTable.tenantId, source.tenantId),
          winnerMatchesPlayers([params.data.id]),
          eq(awardWinnersTable.published, true),
          eq(awardsTable.published, true),
        ),
      )
      .orderBy(asc(awardsTable.displayOrder), desc(awardWinnersTable.season)),
  ]);

  if (!playerRow) {
    res.status(404).json({ error: "Player not found" });
    return;
  }

  // Only date a debut when the player has zero pre-scorecard baseline games
  // (i.e. they "clearly started" in the reliable match-data era).
  const datable =
    debutRow != null && Number(debutRow.baselineGames) === 0 && debutRow.firstSeason != null;
  const debutSeason = datable ? Number(debutRow.firstSeason) : null;
  const seasonsPlayed = datable ? Number(debutRow.seasonsPlayed) : null;

  res.json({
    ...playerRow,
    // Always returned: social assets lead with it; the profile hero only
    // falls back to it when there is no headshot.
    libraryPhotoUrl: await taggedPlayerPhotoUrl(getTenantId(req), params.data.id),
    premiershipsWon: premRows.length,
    premiershipsCaptained: premRows.filter((r) => r.isCaptain).length,
    debutSeason,
    seasonsPlayed,
    stats,
    premierships: premRows,
    awards: dedupeAwards(awardRows),
    ...(await profileShirtNumbers(source.tenantId, [params.data.id], params.data.id, stats)),
  });
});

router.get("/players/:id/seasons", async (req, res): Promise<void> => {
  const params = GetPlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const source = await dataSource(req);
  if (source.kind === "central") {
    const { centralPlayerSeasons } = await import("@workspace/db/central-queries");
    const tenantId = getTenantId(req);
    const overlay = await loadClubOverlay(tenantId);
    if (overlay.active) {
      // Club overlay (U10): pre-boundary seasons from club history, the
      // boundary season on from central, corrections applied.
      const key = overlayKeyForPlayerId(overlay, params.data.id);
      if (key === null) {
        res.status(404).json({ error: "Player not found" });
        return;
      }
      const stats = await buildClubStats(overlay, tenantId, source.clubId);
      res.json(clubPlayerSeasons(stats, key));
      return;
    }
    const group = await centralPlayerGroupFor(req, params.data.id);
    if (!group) {
      res.status(404).json({ error: "Player not found" });
      return;
    }
    res.json(await centralPlayerSeasons(source.clubId, group));
    return;
  }

  // One row per (grade, season) summed from the snapshot table. Averages are
  // derived from the summed totals (mirroring recompute.ts) since the snapshot
  // stores raw counts, not averages. High score / best bowling pick the best
  // value within each (grade, season). Baseline rows have season = null and
  // sort first so a grade reads as a career timeline.
  const rows = await db.execute(sql`
    SELECT
      s.grade AS grade,
      s.season AS season,
      NULLIF(COALESCE(SUM(s.games), 0), 0)::int AS games,
      NULLIF(COALESCE(SUM(s.innings), 0), 0)::int AS innings,
      NULLIF(COALESCE(SUM(s.not_outs), 0), 0)::int AS "notOuts",
      NULLIF(COALESCE(SUM(s.runs), 0), 0)::int AS runs,
      CASE
        WHEN COALESCE(SUM(s.innings), 0) - COALESCE(SUM(s.not_outs), 0) > 0
          THEN COALESCE(SUM(s.runs), 0)::real
               / (COALESCE(SUM(s.innings), 0) - COALESCE(SUM(s.not_outs), 0))
        ELSE NULL
      END AS "batAvg",
      (
        SELECT x.high_score FROM player_grade_season_stats x
        WHERE x.player_id = s.player_id AND x.grade = s.grade
          AND x.season IS NOT DISTINCT FROM s.season
          AND x.high_score IS NOT NULL AND x.high_score <> ''
        ORDER BY
          NULLIF(regexp_replace(x.high_score, '[^0-9]', '', 'g'), '')::int DESC NULLS LAST,
          (x.high_score ~ '\\*') DESC
        LIMIT 1
      ) AS "highScore",
      NULLIF(COALESCE(SUM(s.fifties), 0), 0)::int AS fifties,
      NULLIF(COALESCE(SUM(s.hundreds), 0), 0)::int AS hundreds,
      NULLIF(COALESCE(SUM(s.wickets), 0), 0)::int AS wickets,
      NULLIF(COALESCE(SUM(s.runs_conceded), 0), 0)::int AS "runsConceded",
      CASE
        WHEN COALESCE(SUM(s.wickets), 0) > 0
          THEN COALESCE(SUM(s.runs_conceded), 0)::real / SUM(s.wickets)
        ELSE NULL
      END AS "bowlAvg",
      (
        SELECT x.best_bowling FROM player_grade_season_stats x
        WHERE x.player_id = s.player_id AND x.grade = s.grade
          AND x.season IS NOT DISTINCT FROM s.season
          AND x.best_bowling IS NOT NULL AND x.best_bowling <> ''
          AND x.best_bowling ~ '^[0-9]+/[0-9]+$'
        ORDER BY
          split_part(x.best_bowling, '/', 1)::int DESC,
          split_part(x.best_bowling, '/', 2)::int ASC
        LIMIT 1
      ) AS "bestBowling",
      NULLIF(COALESCE(SUM(s.five_wickets), 0), 0)::int AS "fiveWickets",
      NULLIF(COALESCE(SUM(s.catches), 0), 0)::int AS catches,
      NULLIF(COALESCE(SUM(s.stumpings), 0), 0)::int AS stumpings,
      NULLIF(COALESCE(SUM(s.run_outs), 0), 0)::int AS "runOuts"
    FROM player_grade_season_stats s
    WHERE s.player_id = ${params.data.id}
    GROUP BY s.player_id, s.grade, s.season
    ORDER BY s.grade ASC, s.season ASC NULLS FIRST
  `);

  // Balls faced / bowled and maidens aren't in the snapshot table, so they come
  // from the per-match lines, per (grade, season). Baseline rows (season null)
  // and seasons with no scorecard lines stay null — unknown, not zero. Overs
  // are ball-notation text ("4.3"), converted per line before summing.
  const lines = await db
    .select({
      grade: matchesTable.grade,
      season: matchesTable.season,
      batted: matchPlayerLinesTable.batted,
      balls: matchPlayerLinesTable.balls,
      bowled: matchPlayerLinesTable.bowled,
      overs: matchPlayerLinesTable.overs,
      maidens: matchPlayerLinesTable.maidens,
    })
    .from(matchPlayerLinesTable)
    .innerJoin(matchesTable, eq(matchesTable.id, matchPlayerLinesTable.matchId))
    .where(eq(matchPlayerLinesTable.playerId, params.data.id));
  type Extra = { ballsFaced: number | null; ballsBowled: number | null; maidens: number | null };
  const extras = new Map<string, Extra>();
  const add = (cur: number | null, v: number | null): number | null =>
    v == null ? cur : (cur ?? 0) + v;
  for (const l of lines) {
    const key = `${l.grade}|${l.season}`;
    const e = extras.get(key) ?? { ballsFaced: null, ballsBowled: null, maidens: null };
    if (l.batted) e.ballsFaced = add(e.ballsFaced, l.balls);
    if (l.bowled) {
      e.ballsBowled = add(e.ballsBowled, oversToBalls(l.overs));
      e.maidens = add(e.maidens, l.maidens);
    }
    extras.set(key, e);
  }

  res.json(
    (rows.rows as { grade: string; season: number | null }[]).map((r) => {
      const e = r.season == null ? undefined : extras.get(`${r.grade}|${r.season}`);
      return {
        ...r,
        ballsFaced: e?.ballsFaced ?? null,
        ballsBowled: e?.ballsBowled ?? null,
        maidens: e?.maidens ?? null,
      };
    }),
  );
});

router.get("/players/:id/matches", async (req, res): Promise<void> => {
  const params = GetPlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const source = await dataSource(req);
  if (source.kind === "central") {
    const { centralPlayerMatchLog, isPrivateGroup, isSeniorAppGrade } =
      await import("@workspace/db/central-queries");
    const tenantId = getTenantId(req);
    const overlay = await loadClubOverlay(tenantId);
    let log: OverlayMatchLogRow[];
    if (overlay.active) {
      // Club overlay: central matches from the boundary on with the club's
      // corrections applied, plus its own match-grain history before it. A
      // history-only player (no crosswalk row) resolves to its overlay key.
      const key = overlayKeyForPlayerId(overlay, params.data.id);
      if (key === null) {
        res.status(404).json({ error: "Player not found" });
        return;
      }
      const identity = overlay.identity;
      // Club-local keys (`club:<uuid>`, `player:<id>`) have no central lines.
      const guids = identity.membersOf(key).filter((g) => !/^(club|player):/.test(g));
      const presentedId = identity.intByGuid.get(key) ?? params.data.id;
      if (presentedId >= FILL_IN_ID_FLOOR || (guids.length > 0 && (await isPrivateGroup(guids)))) {
        // Fill-ins never count; a private player has no public breakdown.
        res.json([]);
        return;
      }
      const [rows, resolved] = await Promise.all([
        guids.length > 0 ? centralPlayerMatchLog(source.clubId, guids) : [],
        resolveClubCorrections(overlay, tenantId, source.clubId),
      ]);
      log = overlayMatchLog({
        rows,
        corrected: resolved.lines,
        playerKey: key,
        identity,
        boundaries: overlay.data.boundaries,
        history: overlay.data.history,
        isSeniorGrade: isSeniorAppGrade,
      });
    } else {
      const keeper = overlay.identity.guidForPlayerId(params.data.id);
      if (keeper === null) {
        res.status(404).json({ error: "Player not found" });
        return;
      }
      log = await centralPlayerMatchLog(source.clubId, overlay.identity.membersOf(keeper));
    }
    res.json(
      log.map(({ inningsLines, ...row }) => ({
        ...row,
        innings: inningsLines.map((l) => ({
          runs: l.runs,
          balls: l.balls,
          notOut: l.notOut,
          ...classifyDismissal({
            text: l.dismissal,
            notOut: l.notOut,
            centralType: l.dismissalType,
          }),
          battingPos: l.battingPos,
        })),
      })),
    );
    return;
  }

  const rows = await db
    .select({
      matchId: matchesTable.id,
      grade: matchesTable.grade,
      season: matchesTable.season,
      round: matchesTable.round,
      stage: matchesTable.stage,
      matchDate: matchesTable.matchDate,
      opponent: matchesTable.opponent,
      venue: matchesTable.venue,
      result: matchesTable.result,
      batted: matchPlayerLinesTable.batted,
      battingPos: matchPlayerLinesTable.battingPos,
      runs: matchPlayerLinesTable.runs,
      balls: matchPlayerLinesTable.balls,
      fours: matchPlayerLinesTable.fours,
      sixes: matchPlayerLinesTable.sixes,
      notOut: matchPlayerLinesTable.notOut,
      dismissal: matchPlayerLinesTable.dismissal,
      bowled: matchPlayerLinesTable.bowled,
      overs: matchPlayerLinesTable.overs,
      maidens: matchPlayerLinesTable.maidens,
      runsConceded: matchPlayerLinesTable.runsConceded,
      wickets: matchPlayerLinesTable.wickets,
      wides: matchPlayerLinesTable.wides,
      noBalls: matchPlayerLinesTable.noBalls,
      catches: matchPlayerLinesTable.catches,
      stumpings: matchPlayerLinesTable.stumpings,
      runOuts: matchPlayerLinesTable.runOuts,
      battedFirst: matchesTable.hhccBattedFirst,
      opponentClubId: matchesTable.opponentClubId,
    })
    .from(matchPlayerLinesTable)
    .innerJoin(matchesTable, eq(matchesTable.id, matchPlayerLinesTable.matchId))
    .where(eq(matchPlayerLinesTable.playerId, params.data.id))
    .orderBy(desc(matchesTable.season), desc(matchesTable.round));

  // Native keeps one line per match, so a match has at most one innings. The
  // club's own matches table has no home/away, so isHome is unknown (null);
  // batted-first is the backfilled innings order; opponentClubId is the app
  // clubs register id.
  res.json(
    rows.map((r) => ({
      ...r,
      isHome: null,
      innings: r.batted
        ? [
            {
              runs: r.runs,
              balls: r.balls,
              notOut: r.notOut,
              ...classifyDismissal({ text: r.dismissal, notOut: r.notOut }),
              battingPos: r.battingPos,
            },
          ]
        : [],
    })),
  );
});

router.patch("/players/:id", requireAdmin, async (req, res): Promise<void> => {
  const params = UpdatePlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = UpdatePlayerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // A club that reads central stats can still fix a player's name: it is stored
  // as the club's own rename (player_curation), never in the shared database or
  // the native tables. Every other field belongs to the native register.
  const source = await dataSource(req);
  if (source.kind === "central") {
    const result = await renameCentralPlayer(getTenantId(req), params.data.id, parsed.data);
    if (result.status === "not_found") {
      res.status(404).json({ error: "Player not found" });
      return;
    }
    if (result.status === "refused") {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result.player);
    return;
  }
  await assertNativeStatsWriteTenant(getTenantId(req));
  const [player] = await db
    .update(playersTable)
    .set(parsed.data)
    .where(eq(playersTable.id, params.data.id))
    .returning();
  if (!player) {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  // Sync denormalised name into per-grade stats rows so the UI/leaderboards reflect renames.
  if (parsed.data.surname !== undefined || parsed.data.givenName !== undefined) {
    await db
      .update(playerGradeStatsTable)
      .set({
        surname: player.surname,
        givenName: player.givenName,
      })
      .where(eq(playerGradeStatsTable.playerId, player.id));
  }
  res.json(player);
});

router.delete("/players/:id", ...nativeAdmin, async (req, res): Promise<void> => {
  const params = DeletePlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  // Cascade deletes wipe stats; recompute affected grades so summaries stay correct.
  const grades = await db
    .selectDistinct({ grade: playerGradeStatsTable.grade })
    .from(playerGradeStatsTable)
    .where(eq(playerGradeStatsTable.playerId, params.data.id));
  await db
    .transaction(async (tx) => {
      const [player] = await tx
        .delete(playersTable)
        .where(eq(playersTable.id, params.data.id))
        .returning();
      if (!player) {
        throw new Error("__NOT_FOUND__");
      }
      // Halls Head's curated links to this player, as the dropped FKs did.
      await detachDeletedNativePlayers(tx, [params.data.id]);
      // Clear the junior→senior profile cross-reference (a link-only column with
      // no FK; never carries stats) so junior profiles don't point at a ghost.
      // Native player ids are Halls Head's own: another club's junior linked to
      // the same integer means that club's crosswalk player and is left alone.
      await tx
        .update(juniorParticipantsTable)
        .set({ seniorPlayerId: null })
        .where(
          and(
            eq(juniorParticipantsTable.tenantId, NATIVE_STATS_TENANT_ID),
            eq(juniorParticipantsTable.seniorPlayerId, params.data.id),
          ),
        );
      if (grades.length > 0) {
        await recomputeAggregates(
          tx,
          grades.map((g) => g.grade),
        );
      }
    })
    .then(
      () => res.sendStatus(204),
      (err) => {
        if (err?.message === "__NOT_FOUND__") {
          res.status(404).json({ error: "Player not found" });
        } else {
          throw err;
        }
      },
    );
});

// --- Player photo gallery -------------------------------------------------
// player_images is the gallery; players.image_url mirrors whichever row is the
// default so existing single-photo readers keep working.

router.get("/players/:id/images", async (req, res): Promise<void> => {
  const params = ListPlayerImagesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const playerId = params.data.id;
  const tenantId = getTenantId(req);
  const order = [
    desc(playerImagesTable.isDefault),
    asc(playerImagesTable.sortOrder),
    asc(playerImagesTable.id),
  ] as const;
  const ownRows = and(
    eq(playerImagesTable.tenantId, tenantId),
    eq(playerImagesTable.playerId, playerId),
  );

  let images = await db
    .select()
    .from(playerImagesTable)
    .where(ownRows)
    .orderBy(...order);

  // Self-healing backfill: a player that pre-dates the gallery may have a legacy
  // photo in players.image_url but no gallery row. Surface it as the default so
  // the admin gallery and per-card pickers always include the existing photo,
  // even if the post-merge backfill hasn't run. Insert is guarded so concurrent
  // GETs can't create duplicates.
  //
  // Only for the tenant that owns the native `players` table: healing for any
  // other tenant would copy Halls Head's photo into that tenant's gallery.
  if (images.length === 0 && tenantId === NATIVE_STATS_TENANT_ID) {
    const [player] = await db
      .select({ imageUrl: playersTable.imageUrl })
      .from(playersTable)
      .where(eq(playersTable.id, playerId));
    if (player?.imageUrl) {
      await db.execute(sql`
        INSERT INTO player_images (tenant_id, player_id, image_url, sort_order, is_default)
        SELECT ${tenantId}, ${playerId}, ${player.imageUrl}, 0, true
        WHERE NOT EXISTS (
          SELECT 1 FROM player_images WHERE tenant_id = ${tenantId} AND player_id = ${playerId}
        )
      `);
      images = await db
        .select()
        .from(playerImagesTable)
        .where(ownRows)
        .orderBy(...order);
    }
  }
  res.json(images);
});

router.post("/players/:id/images", ...nativeAdmin, async (req, res): Promise<void> => {
  const params = AddPlayerImageParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = AddPlayerImageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const playerId = params.data.id;
  const { imageUrl, makeDefault } = parsed.data;
  await assertPlayerInTenantSpace(getTenantId(req), playerId);

  const created = await db
    .transaction(async (tx) => {
      const [player] = await tx
        .select({ id: playersTable.id })
        .from(playersTable)
        .where(eq(playersTable.id, playerId));
      if (!player) {
        throw new Error("__NOT_FOUND__");
      }

      const existing = await tx
        .select({ id: playerImagesTable.id, sortOrder: playerImagesTable.sortOrder })
        .from(playerImagesTable)
        .where(eq(playerImagesTable.playerId, playerId));

      const nextSort =
        existing.length === 0 ? 0 : Math.max(...existing.map((r) => r.sortOrder)) + 1;
      // First image is always the default; otherwise honour makeDefault.
      const shouldBeDefault = existing.length === 0 || makeDefault === true;

      const [row] = await tx
        .insert(playerImagesTable)
        .values({
          tenantId: getTenantId(req),
          playerId,
          imageUrl,
          sortOrder: nextSort,
          isDefault: shouldBeDefault,
        })
        .returning();

      if (shouldBeDefault) {
        await tx
          .update(playerImagesTable)
          .set({ isDefault: false })
          .where(eq(playerImagesTable.playerId, playerId));
        await tx
          .update(playerImagesTable)
          .set({ isDefault: true })
          .where(eq(playerImagesTable.id, row.id));
        await tx.update(playersTable).set({ imageUrl }).where(eq(playersTable.id, playerId));
        row.isDefault = true;
      }
      return row;
    })
    .catch((err) => {
      if (err?.message === "__NOT_FOUND__") return null;
      throw err;
    });

  if (!created) {
    res.status(404).json({ error: "Player not found" });
    return;
  }
  res.status(201).json(created);
});

router.delete("/players/:id/images/:imageId", ...nativeAdmin, async (req, res): Promise<void> => {
  const params = DeletePlayerImageParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { id: playerId, imageId } = params.data;

  await db
    .transaction(async (tx) => {
      const [deleted] = await tx
        .delete(playerImagesTable)
        .where(
          sql`${playerImagesTable.id} = ${imageId} AND ${playerImagesTable.playerId} = ${playerId}`,
        )
        .returning();
      if (!deleted) {
        throw new Error("__NOT_FOUND__");
      }
      if (deleted.isDefault) {
        // Promote the next remaining image, or clear the pointer entirely.
        const [next] = await tx
          .select()
          .from(playerImagesTable)
          .where(eq(playerImagesTable.playerId, playerId))
          .orderBy(asc(playerImagesTable.sortOrder), asc(playerImagesTable.id))
          .limit(1);
        if (next) {
          await tx
            .update(playerImagesTable)
            .set({ isDefault: true })
            .where(eq(playerImagesTable.id, next.id));
          await tx
            .update(playersTable)
            .set({ imageUrl: next.imageUrl })
            .where(eq(playersTable.id, playerId));
        } else {
          await tx
            .update(playersTable)
            .set({ imageUrl: null })
            .where(eq(playersTable.id, playerId));
        }
      }
    })
    .then(
      () => res.sendStatus(204),
      (err) => {
        if (err?.message === "__NOT_FOUND__") {
          res.status(404).json({ error: "Image not found" });
        } else {
          throw err;
        }
      },
    );
});

router.post(
  "/players/:id/images/:imageId/default",
  ...nativeAdmin,
  async (req, res): Promise<void> => {
    const params = SetDefaultPlayerImageParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const { id: playerId, imageId } = params.data;

    const updated = await db
      .transaction(async (tx) => {
        const [target] = await tx
          .select()
          .from(playerImagesTable)
          .where(
            sql`${playerImagesTable.id} = ${imageId} AND ${playerImagesTable.playerId} = ${playerId}`,
          );
        if (!target) {
          throw new Error("__NOT_FOUND__");
        }
        await tx
          .update(playerImagesTable)
          .set({ isDefault: false })
          .where(eq(playerImagesTable.playerId, playerId));
        const [row] = await tx
          .update(playerImagesTable)
          .set({ isDefault: true })
          .where(eq(playerImagesTable.id, imageId))
          .returning();
        await tx
          .update(playersTable)
          .set({ imageUrl: row.imageUrl })
          .where(eq(playersTable.id, playerId));
        return row;
      })
      .catch((err) => {
        if (err?.message === "__NOT_FOUND__") return null;
        throw err;
      });

    if (!updated) {
      res.status(404).json({ error: "Image not found" });
      return;
    }
    res.json(updated);
  },
);

router.post("/players/:id/merge", ...nativeAdmin, async (req, res): Promise<void> => {
  const params = MergePlayerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = MergePlayerBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const duplicateId = params.data.id;
  const keeperId = body.data.keeperId;
  if (duplicateId === keeperId) {
    res.status(400).json({ error: "keeperId must differ from duplicate id" });
    return;
  }

  try {
    const keeper = await db.transaction(async (tx) => {
      const [dup] = await tx.select().from(playersTable).where(eq(playersTable.id, duplicateId));
      const [kpr] = await tx.select().from(playersTable).where(eq(playersTable.id, keeperId));
      if (!dup) throw new Error("__DUP_NOT_FOUND__");
      if (!kpr) throw new Error("__KEEPER_NOT_FOUND__");

      const dupGrades = await tx
        .selectDistinct({ grade: playerGradeSeasonStatsTable.grade })
        .from(playerGradeSeasonStatsTable)
        .where(eq(playerGradeSeasonStatsTable.playerId, duplicateId));

      // Reassign every reference from duplicate → keeper.
      await tx
        .update(playerGradeSeasonStatsTable)
        .set({ playerId: keeperId })
        .where(eq(playerGradeSeasonStatsTable.playerId, duplicateId));
      // Every Halls Head (tenant 1) curated link moves to the keeper — never
      // cleared (owner decision, 30 Sep 2026). Curated player ids are per
      // tenant since migration 0020 (hybrid stats plan U8), so another club's
      // row with the same integer is that club's own crosswalk player and is
      // left alone. Links the keeper already has are de-duplicated, not failed.
      const deduped = await reassignMergedNativePlayer(tx, duplicateId, keeperId);
      if (Object.keys(deduped).length > 0) {
        req.log.info(
          { duplicateId, keeperId, deduped },
          "player merge dropped curated links the keeper already had",
        );
      }
      // Junior→senior profile cross-reference (link-only column, no FK, never
      // stats): follow the keeper so linked junior profiles stay connected —
      // Halls Head's juniors only, as with the curated links above.
      await tx
        .update(juniorParticipantsTable)
        .set({ seniorPlayerId: keeperId })
        .where(
          and(
            eq(juniorParticipantsTable.tenantId, NATIVE_STATS_TENANT_ID),
            eq(juniorParticipantsTable.seniorPlayerId, duplicateId),
          ),
        );

      // Delete duplicate (cascades aggregates rows). Its curated links have
      // all moved above, so nothing is left to detach.
      await tx.delete(playersTable).where(eq(playersTable.id, duplicateId));

      const affected = dupGrades.map((g) => g.grade);
      if (affected.length > 0) {
        await recomputeAggregates(tx, affected);
      }

      const [refreshed] = await tx.select().from(playersTable).where(eq(playersTable.id, keeperId));
      return refreshed;
    });

    res.json(keeper);
  } catch (err) {
    if ((err as Error)?.message === "__DUP_NOT_FOUND__") {
      res.status(404).json({ error: "Duplicate player not found" });
      return;
    }
    if ((err as Error)?.message === "__KEEPER_NOT_FOUND__") {
      res.status(404).json({ error: "Keeper player not found" });
      return;
    }
    throw err;
  }
});

export default router;
