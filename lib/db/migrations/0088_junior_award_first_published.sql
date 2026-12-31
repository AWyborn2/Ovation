-- Junior awards (plan 2026-12-23-001, Phase 7): remember when each junior award
-- winner first went public, so "Publish results" never puts back a winner an
-- admin hid after it was public (a parent's request, say).
--
-- Additive: one nullable column, then winners already public are marked as
-- public before (from now). Run AFTER 0087_junior_awards.sql.
--
-- Each statement runs on its own: paste them into the Production SQL runner one
-- at a time, in order. Both are safe to run again.
--
-- Read-only check, after:
--   select count(*) from junior_award_winners where published and first_published_at is null;  -- expect 0

ALTER TABLE "junior_award_winners" ADD COLUMN IF NOT EXISTS "first_published_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "junior_award_winners" SET "first_published_at" = now() WHERE "published" = true AND "first_published_at" IS NULL;
