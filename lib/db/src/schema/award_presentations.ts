import {
  pgTable,
  serial,
  integer,
  text,
  date,
  jsonb,
  timestamp,
  index,
  check,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenantIdColumn } from "./_tenant";

/**
 * One slide of an awards night (plan 2026-12-23-001, Phase 2). The shape is
 * owned by the API contract (`AwardsNightSlide` in lib/api-spec) and checked
 * there on every write; it is restated here only so the column is typed.
 * Slides hold data references (an award id), never baked content.
 */
export interface StoredAwardsNightSlide {
  id: string;
  type: string;
  awardId?: number | null;
  heading?: string | null;
  body?: string | null;
  notes: string;
  skip: boolean;
  /** How the slide arrives on the big screen; missing means fade. */
  transition?: string | null;
  /** A voteRound or achievement slide's content, as it was when added. */
  data?: Record<string, unknown> | null;
}

/**
 * An end-of-season awards night slide show (Phase 2). Curated, tenant-scoped
 * content. Several per season are allowed (a seniors night and a separate
 * function, say).
 *
 * `status`: draft → ready (admin) → presented → published (later phases:
 * presenting the night, then publishing the winners). `presenter_token` is
 * the secret behind the full-screen presenter link (Phase 4); NULL until one
 * is issued.
 */
export const awardPresentationsTable = pgTable(
  "award_presentations",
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
    idxTenantSeason: index("award_presentations_tenant_season_idx").on(t.tenantId, t.season),
    uqPresenterToken: unique("award_presentations_presenter_token_unique").on(t.presenterToken),
    chkStatus: check(
      "award_presentations_status_check",
      sql`"status" IN ('draft', 'ready', 'presented', 'published')`,
    ),
  }),
);

export type AwardPresentationRow = typeof awardPresentationsTable.$inferSelect;
