-- Awards night (plan 2026-12-23-001, Phase 2): saved slide shows.
--
--   award_presentations: one row per slide show (several per season allowed),
--   tenant-scoped curated content. `slides` holds data references (award ids),
--   never baked content. `presenter_token` is for the presenter link (Phase 4).
--
-- Additive only: a new table, nothing existing changes.
--
-- Each statement runs on its own: paste them into the Production SQL runner one
-- at a time, in order (it runs only the first statement of a paste). All are
-- safe to run again.
--
-- Read-only check, after:
--   select to_regclass('public.award_presentations');   -- expect award_presentations

CREATE TABLE IF NOT EXISTS "award_presentations" (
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
	CONSTRAINT "award_presentations_presenter_token_unique" UNIQUE("presenter_token"),
	CONSTRAINT "award_presentations_status_check" CHECK ("status" IN ('draft', 'ready', 'presented', 'published'))
);
--> statement-breakpoint
ALTER TABLE "award_presentations" DROP CONSTRAINT IF EXISTS "award_presentations_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "award_presentations" ADD CONSTRAINT "award_presentations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "award_presentations_tenant_season_idx" ON "award_presentations" USING btree ("tenant_id","season");
