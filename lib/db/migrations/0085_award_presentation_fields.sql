-- Awards night (plan 2026-12-23-001, U1a + U0c): richer award records.
--
--   awards:         grade, category, sponsor (a club's own sponsors row), presenter.
--   award_winners:  citation, photo_url (a club's own player image or library
--                   photo), stat_line_override.
--   award_nominees: NEW. Runners-up and nominees (placing 2+), kept apart from
--                   award_winners so no honour roll can ever show one as a winner.
--
-- Additive only: nothing that shows today changes.
--
-- Each statement runs on its own: paste them into the Production SQL runner one
-- at a time, in order (it runs only the first statement of a paste). All are
-- safe to run again.
--
-- Read-only checks, after:
--   select to_regclass('public.award_nominees');            -- expect award_nominees
--   select count(*) from information_schema.columns
--   where (table_name = 'awards' and column_name in ('grade','category','sponsor_id','presenter_name'))
--      or (table_name = 'award_winners' and column_name in ('citation','photo_url','stat_line_override'));
--                                                           -- expect 7

CREATE TABLE IF NOT EXISTS "award_nominees" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer DEFAULT 1 NOT NULL,
	"award_id" integer NOT NULL,
	"season" integer NOT NULL,
	"placing" integer NOT NULL,
	"player_id" integer,
	"name" text NOT NULL,
	"score_label" text,
	CONSTRAINT "award_nominees_placing_check" CHECK ("placing" >= 2)
);
--> statement-breakpoint
ALTER TABLE "award_winners" ADD COLUMN IF NOT EXISTS "citation" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "award_winners" ADD COLUMN IF NOT EXISTS "photo_url" text;--> statement-breakpoint
ALTER TABLE "award_winners" ADD COLUMN IF NOT EXISTS "stat_line_override" text;--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN IF NOT EXISTS "grade" text;--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN IF NOT EXISTS "category" text;--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN IF NOT EXISTS "sponsor_id" integer;--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN IF NOT EXISTS "presenter_name" text;--> statement-breakpoint
ALTER TABLE "award_nominees" DROP CONSTRAINT IF EXISTS "award_nominees_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "award_nominees" ADD CONSTRAINT "award_nominees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "award_nominees" DROP CONSTRAINT IF EXISTS "award_nominees_award_id_awards_id_fk";--> statement-breakpoint
ALTER TABLE "award_nominees" ADD CONSTRAINT "award_nominees_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "award_nominees_award_season_idx" ON "award_nominees" USING btree ("award_id","season");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "award_nominees_tenant_idx" ON "award_nominees" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "awards" DROP CONSTRAINT IF EXISTS "awards_sponsor_id_sponsors_id_fk";--> statement-breakpoint
ALTER TABLE "awards" ADD CONSTRAINT "awards_sponsor_id_sponsors_id_fk" FOREIGN KEY ("sponsor_id") REFERENCES "public"."sponsors"("id") ON DELETE set null ON UPDATE no action;
