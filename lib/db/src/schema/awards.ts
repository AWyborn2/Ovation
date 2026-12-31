import {
  pgTable,
  serial,
  integer,
  text,
  boolean,
  jsonb,
  index,
  check,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenantIdColumn } from "./_tenant";
import { sponsorsTable } from "./social_cards";

/** `awards.stat_rule` as stored; see StatAwardRule in @workspace/scorecard. */
export interface StoredStatAwardRule {
  metric: string;
  includeFinals: boolean;
  minGamesPercent: number | null;
  minGames: number | null;
  minRuns: number | null;
  minWickets: number | null;
  fallback: string;
}

export const awardsTable = pgTable(
  "awards",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    // Unique per tenant (awards_tenant_key_unique, hybrid stats plan U8, R17).
    key: text("key").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    displayOrder: integer("display_order").notNull().default(0),
    votingEnabled: boolean("voting_enabled").notNull().default(false),
    // How a season's winner is determined: 'voted' (captain 3-2-1 ballots),
    // 'points' (auto-tallied from match stats for `pointsGrade`), 'stat' (a
    // batting or bowling measure for `pointsGrade`, under `statRule`), or
    // 'manual' (admin records the winner directly).
    mechanism: text("mechanism").notNull().default("manual"),
    // Public visibility. Draft awards (published=false) are admin-only.
    published: boolean("published").notNull().default(false),
    // For 'points' awards: the single grade whose match stats are tallied.
    pointsGrade: text("points_grade"),
    // Awards night (plan 2026-12-23-001, U1a). All optional, for every
    // mechanism: the grade a manual award belongs to, a grouping label
    // ("Club awards", "Grade awards"), the club sponsor that presents it
    // (a tenant's own `sponsors` row, checked on write) and who hands it over.
    grade: text("grade"),
    category: text("category"),
    sponsorId: integer("sponsor_id").references(() => sponsorsTable.id, { onDelete: "set null" }),
    presenterName: text("presenter_name"),
    // For 'stat' awards: what decides the winner (most runs, best average…)
    // and the club's qualifying rules. The shape is `StatAwardRule` in
    // @workspace/scorecard/stat-awards, checked by the API on every write.
    // The grade it is tallied for is `pointsGrade`.
    statRule: jsonb("stat_rule").$type<StoredStatAwardRule>(),
  },
  (t) => ({
    idxTenant: index("awards_tenant_idx").on(t.tenantId),
    uqTenantKey: unique("awards_tenant_key_unique").on(t.tenantId, t.key),
    chkMechanism: check(
      "awards_mechanism_check",
      sql`"mechanism" IN ('voted', 'points', 'manual', 'stat')`,
    ),
  }),
);

export const awardWinnersTable = pgTable(
  "award_winners",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    awardId: integer("award_id")
      .notNull()
      .references(() => awardsTable.id, { onDelete: "cascade" }),
    season: integer("season").notNull(),
    // A player id in the TENANT's id space (its crosswalk ints; for Halls Head
    // also its native players.id while it reads native) — deliberately no FK to
    // the native players table (hybrid stats plan U8, KTD3). Writes are checked
    // by assertPlayerInTenantSpace (api-server/src/lib/curated-player-space.ts).
    playerId: integer("player_id"),
    // NULL uses the legacy playerId. [] explicitly means no links.
    // No native FK: these are tenant-scoped native or crosswalk identities.
    playerIds: integer("player_ids").array(),
    name: text("name").notNull(),
    displayOrder: integer("display_order").notNull().default(0),
    // Public visibility for an individual winner row. Defaults true so a
    // recorded winner shows once its award is published.
    published: boolean("published").notNull().default(true),
    // Awards night (U1a). What the MC reads out, shown on the winner's slide.
    citation: text("citation").notNull().default(""),
    // The photo for the winner's slide: one of the club's own player images
    // or photo-library objects (checked on write). NULL = the default photo.
    photoUrl: text("photo_url"),
    // Replaces the auto stat line ("612 runs @ 47.1") when set.
    statLineOverride: text("stat_line_override"),
  },
  (t) => ({
    idxAward: index("award_winners_award_idx").on(t.awardId),
    idxTenant: index("award_winners_tenant_idx").on(t.tenantId),
  }),
);

/**
 * Runners-up and nominees for an award's season (awards night, plan
 * 2026-12-23-001 U0c/U1a). Deliberately a separate table from
 * `award_winners`: every honour roll, profile credit, record and kiosk board
 * reads `award_winners` as "the winners", so a runner-up can never be shown as
 * a winner by a reader that forgot a filter. Admin-only until an awards night
 * publishes them.
 *
 * Written when a voted or points award is finalised (the next places on the
 * tally) or by hand. Placing 2 = runner-up, 3 = third, and so on.
 */
export const awardNomineesTable = pgTable(
  "award_nominees",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    awardId: integer("award_id")
      .notNull()
      .references(() => awardsTable.id, { onDelete: "cascade" }),
    season: integer("season").notNull(),
    placing: integer("placing").notNull(),
    // A player id in the tenant's id space (no FK, like award_winners);
    // NULL for a name-only nominee. Checked by assertPlayerInTenantSpace.
    playerId: integer("player_id"),
    name: text("name").notNull(),
    // The tally figure that earned the place, e.g. "21 votes" or "640 pts".
    scoreLabel: text("score_label"),
  },
  (t) => ({
    idxAwardSeason: index("award_nominees_award_season_idx").on(t.awardId, t.season),
    idxTenant: index("award_nominees_tenant_idx").on(t.tenantId),
    chkPlacing: check("award_nominees_placing_check", sql`"placing" >= 2`),
  }),
);

export type AwardRow = typeof awardsTable.$inferSelect;
export type AwardWinnerRow = typeof awardWinnersTable.$inferSelect;
export type AwardNomineeRow = typeof awardNomineesTable.$inferSelect;
