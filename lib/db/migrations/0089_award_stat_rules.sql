-- Stat awards (awards night part 2): an award can be decided from a grade's
-- batting or bowling figures (most runs, best average, most wickets, best
-- bowling average) under the club's own qualifying rules.
--
--   awards.stat_rule:  NEW, nullable. The rule for a 'stat' award.
--   awards.mechanism:  now also allows 'stat' (was voted, points, manual).
--
-- Additive: no existing award changes.
--
-- Each statement runs on its own: paste them into the Production SQL runner one
-- at a time, in order. Both are safe to run again. The second swaps the check in
-- one statement, so the table is never without it.
--
-- Read-only checks, after:
--   select count(*) from information_schema.columns
--   where table_name = 'awards' and column_name = 'stat_rule';      -- expect 1
--   select pg_get_constraintdef(oid) from pg_constraint
--   where conname = 'awards_mechanism_check';                        -- expect it to list 'stat'

ALTER TABLE "awards" ADD COLUMN IF NOT EXISTS "stat_rule" jsonb;
--> statement-breakpoint
ALTER TABLE "awards" DROP CONSTRAINT IF EXISTS "awards_mechanism_check", ADD CONSTRAINT "awards_mechanism_check" CHECK ("mechanism" IN ('voted', 'points', 'manual', 'stat'));
