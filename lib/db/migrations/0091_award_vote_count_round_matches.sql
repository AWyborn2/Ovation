-- Vote counts: link each round of a count to the club's match for it, so a
-- round with no votes can say why (a bye, a washout, a forfeit).
--
--   award_vote_counts.round_matches:  NEW, nullable. The club's own pick of
--                                     match per round. Null means "work it out
--                                     from the round's heading".
--
-- Additive: no existing row changes. One statement, safe to run again.
--
-- Read-only check, after:
--   select column_name from information_schema.columns
--   where table_name = 'award_vote_counts' and column_name = 'round_matches';  -- expect one row

ALTER TABLE "award_vote_counts" ADD COLUMN IF NOT EXISTS "round_matches" jsonb;
