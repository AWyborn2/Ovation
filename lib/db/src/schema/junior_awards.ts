import {
  pgTable,
  serial,
  integer,
  text,
  boolean,
  date,
  jsonb,
  timestamp,
  index,
  check,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenantIdColumn } from "./_tenant";
import { sponsorsTable } from "./social_cards";
import type { StoredAwardsNightSlide } from "./award_presentations";

/**
 * Junior awards (plan 2026-12-23-001, Phase 7). Kept COMPLETELY SEPARATE from
 * the senior `awards` tables (juniors isolation): served only by
 * `/api/juniors/awards*`, never read by a senior route, never blended with
 * senior records.
 *
 * Manual awards only (no 3-2-1 voting or points for juniors yet). `ageGroup` is
 * an optional school-year band ("Year 6"); empty means all juniors.
 * `published` gates the public junior awards honour board.
 */
export const juniorAwardsTable = pgTable(
  "junior_awards",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    ageGroup: text("age_group"),
    category: text("category"),
    sponsorId: integer("sponsor_id").references(() => sponsorsTable.id, { onDelete: "set null" }),
    presenterName: text("presenter_name"),
    displayOrder: integer("display_order").notNull().default(0),
    published: boolean("published").notNull().default(false),
  },
  (t) => ({
    idxTenant: index("junior_awards_tenant_idx").on(t.tenantId),
    uqTenantKey: unique("junior_awards_tenant_key_unique").on(t.tenantId, t.key),
  }),
);

export type JuniorAwardRow = typeof juniorAwardsTable.$inferSelect;

/**
 * A junior award's winner for one season (start year, 2025 = "2025/26").
 *
 * `participantIds` are junior PlayHQ participant GUIDs (TEXT, no FK, like every
 * other junior cross-link), each checked to be one of the club's own junior
 * participants. A linked winner's public name is ALWAYS worked out on read from
 * the participant (name style, "Private Player"); `name` is only the fallback
 * for an unlinked winner and the admin's own label.
 *
 * `photoId` is one of the club's `junior_photos` (shown only while every tagged
 * child passes consent, ADR-007); `stockPhotoId` is one of the club's approved
 * junior stock photos (`club_photos.junior_stock`). Both are re-checked on
 * every read. `published` defaults to FALSE: a junior winner is secret until
 * the admin publishes results.
 */
export const juniorAwardWinnersTable = pgTable(
  "junior_award_winners",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    awardId: integer("award_id")
      .notNull()
      .references(() => juniorAwardsTable.id, { onDelete: "cascade" }),
    season: integer("season").notNull(),
    participantIds: text("participant_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    name: text("name").notNull().default(""),
    citation: text("citation").notNull().default(""),
    photoId: integer("photo_id"),
    stockPhotoId: integer("stock_photo_id"),
    statLineOverride: text("stat_line_override"),
    displayOrder: integer("display_order").notNull().default(0),
    published: boolean("published").notNull().default(false),
    /**
     * When the winner first went public (never cleared). "Publish results" only
     * puts out winners that have never been public, so a winner an admin hid
     * after it was public (a parent's request, say) is never put back by it.
     */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
  },
  (t) => ({
    idxAwardSeason: index("junior_award_winners_award_season_idx").on(t.awardId, t.season),
    idxTenant: index("junior_award_winners_tenant_idx").on(t.tenantId),
  }),
);

export type JuniorAwardWinnerRow = typeof juniorAwardWinnersTable.$inferSelect;

/**
 * A junior award's runners-up for a season (placing 2 and below). A separate
 * table from winners, as on the senior side, so no honour board can ever show
 * a runner-up as a winner.
 */
export const juniorAwardNomineesTable = pgTable(
  "junior_award_nominees",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    awardId: integer("award_id")
      .notNull()
      .references(() => juniorAwardsTable.id, { onDelete: "cascade" }),
    season: integer("season").notNull(),
    placing: integer("placing").notNull(),
    participantId: text("participant_id"),
    name: text("name").notNull().default(""),
    scoreLabel: text("score_label"),
  },
  (t) => ({
    idxAwardSeason: index("junior_award_nominees_award_season_idx").on(t.awardId, t.season),
    idxTenant: index("junior_award_nominees_tenant_idx").on(t.tenantId),
    chkPlacing: check("junior_award_nominees_placing_check", sql`"placing" >= 2`),
  }),
);

export type JuniorAwardNomineeRow = typeof juniorAwardNomineesTable.$inferSelect;

/**
 * A junior awards night slide show. Same shape as the senior
 * `award_presentations`, but its own table: a junior deck can only name junior
 * awards, and its presenter link can never open a senior show (or the reverse).
 */
export const juniorAwardPresentationsTable = pgTable(
  "junior_award_presentations",
  {
    id: serial("id").primaryKey(),
    tenantId: tenantIdColumn(),
    season: integer("season").notNull(),
    title: text("title").notNull(),
    eventDate: date("event_date"),
    venue: text("venue"),
    status: text("status").notNull().default("draft"),
    packId: text("pack_id"),
    slides: jsonb("slides").$type<StoredAwardsNightSlide[]>().notNull().default([]),
    presenterToken: text("presenter_token"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idxTenantSeason: index("junior_award_presentations_tenant_season_idx").on(t.tenantId, t.season),
    uqPresenterToken: unique("junior_award_presentations_presenter_token_unique").on(
      t.presenterToken,
    ),
    chkStatus: check(
      "junior_award_presentations_status_check",
      sql`"status" IN ('draft', 'ready', 'presented', 'published')`,
    ),
  }),
);

export type JuniorAwardPresentationRow = typeof juniorAwardPresentationsTable.$inferSelect;
