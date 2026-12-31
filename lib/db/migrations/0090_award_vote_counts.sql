-- Vote counts (awards night part 2): a club uploads its own count spreadsheet
-- (a PlayHQ award export or its own workbook) and the awards night announces
-- it round by round.
--
--   award_vote_counts:  NEW. One row per award, season and grade, holding every
--                       round's votes per player as read from the spreadsheet.
--   awards.mechanism:   now also allows 'count' (a vote count from a spreadsheet).
--
-- Additive: no existing row changes.
--
-- Each statement runs on its own: paste them into the Production SQL runner one
-- at a time, in order. All are safe to run again.
--
-- Read-only checks, after:
--   select to_regclass('public.award_vote_counts');                  -- expect the table name
--   select pg_get_constraintdef(oid) from pg_constraint
--   where conname = 'awards_mechanism_check';                        -- expect it to list 'count'

CREATE TABLE IF NOT EXISTS "award_vote_counts" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer DEFAULT 1 NOT NULL,
	"award_id" integer NOT NULL,
	"season" integer NOT NULL,
	"grade" text NOT NULL,
	"rounds" jsonb NOT NULL,
	"rows" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "award_vote_counts_award_season_grade_key" UNIQUE("award_id","season","grade")
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "award_vote_counts" ADD CONSTRAINT "award_vote_counts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "award_vote_counts" ADD CONSTRAINT "award_vote_counts_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "award_vote_counts_tenant_idx" ON "award_vote_counts" USING btree ("tenant_id");
--> statement-breakpoint
ALTER TABLE "awards" DROP CONSTRAINT IF EXISTS "awards_mechanism_check", ADD CONSTRAINT "awards_mechanism_check" CHECK ("mechanism" IN ('voted', 'points', 'manual', 'stat', 'count'));
