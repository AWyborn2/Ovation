-- Junior awards (plan 2026-12-23-001, Phase 7): junior awards, their winners
-- and runners-up, and junior awards night slide shows.
--
--   junior_awards / junior_award_winners / junior_award_nominees: curated,
--   tenant-scoped junior content, kept apart from the senior awards tables
--   (juniors isolation). Winners are keyed on junior participant GUIDs and are
--   unpublished (secret) by default.
--   junior_award_presentations: junior slide shows, the same shape as
--   award_presentations but a separate table with its own presenter link.
--
-- Additive only: four new tables, nothing existing changes.
--
-- Each statement runs on its own: paste them into the Production SQL runner one
-- at a time, in order (it runs only the first statement of a paste). All are
-- safe to run again.
--
-- Read-only check, after:
--   select to_regclass('public.junior_awards'), to_regclass('public.junior_award_winners'),
--          to_regclass('public.junior_award_nominees'), to_regclass('public.junior_award_presentations');
--   -- expect all four names

CREATE TABLE IF NOT EXISTS "junior_awards" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer DEFAULT 1 NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"age_group" text,
	"category" text,
	"sponsor_id" integer,
	"presenter_name" text,
	"display_order" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	CONSTRAINT "junior_awards_tenant_key_unique" UNIQUE("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "junior_award_winners" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer DEFAULT 1 NOT NULL,
	"award_id" integer NOT NULL,
	"season" integer NOT NULL,
	"participant_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"citation" text DEFAULT '' NOT NULL,
	"photo_id" integer,
	"stock_photo_id" integer,
	"stat_line_override" text,
	"display_order" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "junior_award_nominees" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer DEFAULT 1 NOT NULL,
	"award_id" integer NOT NULL,
	"season" integer NOT NULL,
	"placing" integer NOT NULL,
	"participant_id" text,
	"name" text DEFAULT '' NOT NULL,
	"score_label" text,
	CONSTRAINT "junior_award_nominees_placing_check" CHECK ("placing" >= 2)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "junior_award_presentations" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer DEFAULT 1 NOT NULL,
	"season" integer NOT NULL,
	"title" text NOT NULL,
	"event_date" date,
	"venue" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"pack_id" text,
	"slides" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"presenter_token" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "junior_award_presentations_presenter_token_unique" UNIQUE("presenter_token"),
	CONSTRAINT "junior_award_presentations_status_check" CHECK ("status" IN ('draft', 'ready', 'presented', 'published'))
);
--> statement-breakpoint
ALTER TABLE "junior_award_nominees" DROP CONSTRAINT IF EXISTS "junior_award_nominees_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "junior_award_nominees" ADD CONSTRAINT "junior_award_nominees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "junior_award_nominees" DROP CONSTRAINT IF EXISTS "junior_award_nominees_award_id_junior_awards_id_fk";--> statement-breakpoint
ALTER TABLE "junior_award_nominees" ADD CONSTRAINT "junior_award_nominees_award_id_junior_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."junior_awards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "junior_award_presentations" DROP CONSTRAINT IF EXISTS "junior_award_presentations_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "junior_award_presentations" ADD CONSTRAINT "junior_award_presentations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "junior_award_winners" DROP CONSTRAINT IF EXISTS "junior_award_winners_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "junior_award_winners" ADD CONSTRAINT "junior_award_winners_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "junior_award_winners" DROP CONSTRAINT IF EXISTS "junior_award_winners_award_id_junior_awards_id_fk";--> statement-breakpoint
ALTER TABLE "junior_award_winners" ADD CONSTRAINT "junior_award_winners_award_id_junior_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."junior_awards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "junior_awards" DROP CONSTRAINT IF EXISTS "junior_awards_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "junior_awards" ADD CONSTRAINT "junior_awards_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "junior_awards" DROP CONSTRAINT IF EXISTS "junior_awards_sponsor_id_sponsors_id_fk";--> statement-breakpoint
ALTER TABLE "junior_awards" ADD CONSTRAINT "junior_awards_sponsor_id_sponsors_id_fk" FOREIGN KEY ("sponsor_id") REFERENCES "public"."sponsors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "junior_award_nominees_award_season_idx" ON "junior_award_nominees" USING btree ("award_id","season");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "junior_award_nominees_tenant_idx" ON "junior_award_nominees" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "junior_award_presentations_tenant_season_idx" ON "junior_award_presentations" USING btree ("tenant_id","season");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "junior_award_winners_award_season_idx" ON "junior_award_winners" USING btree ("award_id","season");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "junior_award_winners_tenant_idx" ON "junior_award_winners" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "junior_awards_tenant_idx" ON "junior_awards" USING btree ("tenant_id");
