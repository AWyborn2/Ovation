---
title: Premiership Suggestions (confirm a Grand Final win) - Plan
type: feat
date: 2026-12-21
topic: premiership-suggestions
artifact_readiness: ready-for-review
execution: code
---

# Premiership Suggestions - Plan

## In plain words

When a club wins a senior Grand Final, the app notices it during the hourly sweep and puts a
**"New premiership?"** card at the top of Admin → Premierships. The admin clicks **Add to board**
(the plaque is filled in from the Grand Final scorecard: result, venue, date, team list) or
**Not a premiership**. Nothing appears on the public board until an admin says yes.

```
PlayHQ sync ──► central.matches (Grand Final, club won)
                      │
                      ▼  hourly scheduled sweep
          detect new Grand Final wins (last 21 days)
                      │
                      ▼
      premiership_suggestions  (status: pending)
                      │
         Admin → Premierships: "New premiership?"
             │                         │
        Add to board              Not a premiership
             │                         │
   premierships row created     status: declined
   (+ team list, GF link)       (never suggested again)
             │
   public honour board / kiosk
```

## Goal Capsule

- **Objective:** A club's premiership board stays current without anyone having to remember to
  add a new title, while a person still confirms every premiership before it goes public.
- **Why now:** the 2026/27 Grand Finals are in March 2027. `central.premiers` stops at 2025/26 and
  the PlayHQ projector is deliberately blocked from writing to it
  (`scripts/sql/central-projector.sql`), so today a new title never reaches the board by itself.
  Ship by the end of February 2027.
- **Pattern to copy:** pending debut caps (`artifacts/api-server/src/lib/debut-caps.ts`,
  `routes/caps.ts`, `pages/admin-caps.tsx`): issued automatically as pending, confirmed or
  declined by an admin, declined ones never come back.
- **Stop conditions:** stop and ask Ash if the work would write to `central.*`, show an unconfirmed
  premiership publicly, blend junior and senior data, or need a new secret or cron job.
- **Tail ownership:** Ash runs the new migration SQL in the Production SQL runner **before**
  republishing. Assistant sessions cannot reach production.

## Built first: PlayHQ's finals flag (21/12/2026)

Grand Finals are no longer guessed from the round name alone. The weekly sync already fetched
each grade's round list with PlayHQ's `isFinalsRound` flag; it is now kept in `playhq.rounds`
and the projector sets `central.matches.is_finals_round` and `stage` from it (the grade's last
finals round is the Grand Final; a named semi never is). Each weekly sync re-derives the stage
for the grades it refreshed, so a Grand Final round created late is picked up. Readers use
`matchStage` (`lib/db/src/central/grades.ts`), which falls back to the name for history.

## Key decisions

1. **A separate `premiership_suggestions` table, not a `status` column on `premierships`.**
   Eight server files read `premierships` (board, kiosk, player pages, honour display, social).
   A status column would mean filtering every one of them, and missing one would leak an
   unconfirmed title. A separate table leaves every public read untouched.
2. **Suggest, never publish.** The Grand Final now comes from PlayHQ's own finals flag (see
   "Built first" below), but a one-off cup can still have a finals round of its own, and history
   without the flag still falls back to the round name. The admin is the check.
3. **Only clear wins in v1.** A Grand Final the club won outright. Washouts, ties and "premiers on
   ladder position" are left to the admin to add by hand (central's result text varies too much).
4. **Seniors only.** Grades that `appGradeFromCentral` does not map to a senior app grade are
   skipped (juniors isolation). Junior premierships keep their own admin page.
5. **Reuse the existing plaque builder.** Accepting a suggestion uses `centralDeciderDetails`
   (`lib/db/src/central/premiers.ts`) and the same result-line and privacy rules as the seed
   (`premiershipResult`, "Private Player" masking in `lib/db/src/premierships-seed.ts`).

## Defaults to confirm (Ash)

| Question                                        | Default in this plan                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Include Halls Head (hand-curated board)?        | **Yes.** Its matches reach `central` through the PlayHQ sync, and a suggestion is only a prompt. |
| Email admins when a suggestion appears?         | **No, v1 is an in-app card and nav badge only.** Resend email can follow.                        |
| Auto-draft a Premiership social card on accept? | **No.** That is the separate "Premiership engine" follow-on from the 2026-10-15 auto-queue plan. |

## Units

### U1. Table and migration

- New `lib/db/src/schema/premiership_suggestions.ts`, exported from `schema/index.ts`, with
  `tenantIdColumn()`:
  `id, tenant_id, central_match_id (not null), grade (app grade), competition (raw central label),
season, match_date, opponent, result_line, status ('pending' | 'accepted' | 'declined', default
'pending'), premiership_id (null, references premierships on delete set null), created_at,
decided_at`.
- Unique index on `(tenant_id, central_match_id)`: one suggestion per match per club, ever.
- Migration `lib/db/migrations/0085_premiership_suggestions.sql`, idempotent (`IF NOT EXISTS`).

### U2. Detection (pure planner + central read)

- Central read `centralRecentGrandFinalWins(clubId, sinceDate)` next to `centralClubPremierships`
  in `lib/db/src/central/premiers.ts`, exported through `central-queries.ts` (all central reads go
  through there). Returns the club's matches since `sinceDate` where `matchStage(m) ===
"Grand Final"` (PlayHQ's finals flag, see "Built first"), the match is finished and
  `winner_club_id = clubId`. Query on `is_finals_round = true or round ~* 'final'` so a Grand
  Final PlayHQ calls "Round 16" is found. (Check the exact finished `status` value in
  `central.matches` during the build.)
- Because the restage step can move a Grand Final after projection, re-check a pending
  suggestion's match is still a Grand Final before showing it, and drop it if not.
- Pure `planPremiershipSuggestions(wins, existingPremierships, existingSuggestions)` in
  `artifacts/api-server/src/lib/premiership-suggestions.ts`. A win becomes a suggestion only when:
  - its grade maps to a senior app grade;
  - no premiership already has `central_match_id` = this match;
  - no premiership already exists for the same grade and calendar year (the club added it by hand);
  - no suggestion exists for this match, whatever its status (declined means never again).
- Circuit breaker, like debut caps: more than 6 new suggestions in one run is held and logged
  instead of inserted. That shape means a central data reload, not a weekend of Grand Finals.

### U3. Run it in the scheduled sweep

- In `runDraftSweep` (`artifacts/api-server/src/lib/draft-sweep.ts`), `scheduled` branch, right
  after debut caps, in its own `try/catch` so a failure never stops the rest of the sweep.
- Window: the existing `CENTRAL_RECENT_MS` (21 days). Add `premiershipSuggestions` to
  `SweepSummary`.
- Only for tenants with a `centralClubId`.
- Catch-up script `scripts/src/suggest-premierships.ts --slug=x --since=YYYY-MM-DD [--commit]`,
  dry run by default, for a club onboarded mid-season or a missed window.

### U4. API (OpenAPI-first)

Add to `lib/api-spec/openapi.yaml`, then `pnpm --filter @workspace/api-spec run codegen`. All
three use `requireAdmin` + `requireEntitlement("curation")` and are scoped to the request's tenant.

| Route                                        | What it does                                                                                                                                                                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /premierships/suggestions`              | Pending suggestions for this club, newest first.                                                                                                                                                                                                             |
| `POST /premierships/suggestions/:id/accept`  | In one transaction: build the plaque from `centralDeciderDetails`, insert the `premierships` row (with `central_match_id`) and its team list, set the suggestion to `accepted` with `premiership_id`. Returns the new premiership. `409` if already decided. |
| `POST /premierships/suggestions/:id/decline` | Set to `declined`. `409` if already decided.                                                                                                                                                                                                                 |

### U5. Admin screen

- `artifacts/cricket-club/src/pages/admin-premierships.tsx`: a card above the list for each
  pending suggestion, for example: _"A Grade won the Grand Final against Pinjarra on 21/03/2027
  (7/245 def Pinjarra 180). Add it to your premiership board?"_ with **Add to board** and
  **Not a premiership**.
- After **Add to board**, open the new row's edit form so the admin can mark the captain and
  player of the match (the scorecard doesn't say who they were).
- A count badge on the Admin nav's Premierships item while suggestions are pending.

### U6. Tests

- Planner unit tests: Grand Final win suggested; Grand Final loss, semi final, no winner (washout
  or tie) and junior grade not suggested; already on board by match id; already on board by grade
  and year; declined never re-suggested; breaker holds a big batch.
- Route tests: accept builds the plaque and team list (private players masked); accept or decline
  twice returns 409; tenant A cannot see, accept or decline tenant B's suggestions (add to
  `tenant-isolation.test.ts`); the public `GET /premierships` does not show a pending suggestion.

### U7. Ops and docs

- Give Ash the `0085` SQL to run in production before republishing.
- Update the CLAUDE.md STATUS section ("Social and caps (live)") with one line on suggestions.

## Out of scope

- Writing to `central.premiers` (stays read-only for the app and the projector).
- Washout, tie and ladder-position titles (admin adds by hand).
- Junior premiership suggestions.
- Email or push alerts, and the Premiership social card engine.

## Risks

- **A finals round set up as an ordinary round in PlayHQ.** PlayHQ's flag is trusted, so it
  isn't treated as a final. Mitigation: the admin can still add the premiership by hand.
- **A semi played before the Grand Final round exists in PlayHQ.** Named semis are never the
  Grand Final; a generically named one ("Finals Week 1") can be until the Grand Final round is
  created, then the weekly sync's restage step corrects it.
- **Wrong or missing winner in central data.** No winner means no suggestion. A wrong winner is
  caught by the admin.
- **A club that already added the title by hand.** Caught by the same grade and year check, so it
  isn't suggested twice.
