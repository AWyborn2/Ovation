# Social Studio: what we debugged (21–24 Dec 2026) and handoff prompt

## Part 1. Everything debugged and shipped (PRs #708–#728)

| PR   | What it fixed or added                                                                                   | Cause found                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| #708 | Premiership card: whole landscape team photo at Portrait/Story, photo fit (Fit/Fill), edge fade          | Photo band cropped the team                                                 |
| #709 | Photo controls in Edit: Replace photo → Photo → Fade edges → More settings                               | Photo position and fade were hidden under Replace                           |
| #710 | Premiership footer shows the sponsor logo, not text                                                      | Premiership designs only had a text line                                    |
| #711 | Create picks a photo at once; premiership prefers Premiership-tagged photos                              | Create never ran the photo pick; fit ranked before type; wrong frame aspect |
| #712 | Premiership band defaults to Fill; sponsor Logo/Text switch; selected-button highlight                   | Tailwind class order hid the selected state                                 |
| #713 | Sponsor resolver: player → grade team sponsor → kind-ticked → presenting sponsor fallback                | Sponsors ticked only for team lists, so other cards got none                |
| #714 | Save asks "Update the template's layout for future cards?"                                               | Save only ever changed the one card                                         |
| #716 | Windows/Mac touchscreens download to Downloads, not the share sheet                                      | Any touch device was treated as a phone                                     |
| #717 | Milestone/century prefill keeps its data                                                                 | Stale state: setting the player overwrote the prefill                       |
| #718 | Player cards (classic looks) get a sponsor logo layer                                                    | Classic footers had text only                                               |
| #719 | Player cards made in Create get the player's photo                                                       | The photo picker ignored subjectPlayerId                                    |
| #720 | Games milestones: career stats (runs, wickets, catches/stumpings, HS, BB)                                | New feature                                                                 |
| #721 | Debut and Player prefill link the player (debutant auto-link, player picker)                             | Match prefill set no player                                                 |
| #722 | Kind × look audit matrix (397 cells, enforced test); one sponsor per player card                         | Gaps across 18 looks                                                        |
| #723 | Match Day prefill grade, real ladder "After Round N", Logo/Text switch on club kinds, sponsor shown once | Audit follow-ups                                                            |
| #724 | New standard games-milestone layout: STATS row, PREMIERSHIPS, milestone shown at most twice              | Design (Ash's mock)                                                         |
| #725 | Library changes reach club copies (adopt / flag / additive merge; Take update keeps edits)               | Club default 2211 had no library origin (legacy flat format)                |
| #726 | Update dialog preview and Take update work for flagged copies                                            | Dialog loaded a 404 library route, so the button was disabled               |
| #727 | Continue designing / Your designs thumbnails show the saved state                                        | Tiles drew Square size and used sample data                                 |
| #728 | Unedited flagged copies take the library layout wholesale; Reset to library layout                       | Three-way merge treated library history as club edits                       |

### Other findings

- Halls Head production reads stats from central (reads_from_central = true, central_club_id = 1).
- 41–50 club kind defaults across 8 clubs have no library origin (legacy). They are flagged "Update available".
- Process lesson: always update dev to the merged main before publishing. One publish missed #724/#725 because of this.
- The Replit dev workspace sleeps often; restart the workflows before testing.

### Left open or known gaps

- Sponsored Player announcement and sponsor cards show no club sponsor (left as designed).
- Ovation Match Graphics looks have no sponsor slot and are Portrait only.
- ~500 stale design `sig` values (cosmetic).
- Ladder standings come from the all-time central ladder table; only the round label is per-season.
- Premierships count is today's total, so an older milestone can include later premierships.
- /caps/debutants covers A Grade and Female A Grade only.
- "Your templates" tiles can lag up to 60 s after a follow-library redraw.

---

## Part 2. Handoff prompt (paste into a fresh session)

```
You are working in the Ovation repo (AWyborn2/Ovation, pnpm monorepo). Read CLAUDE.md, AGENTS.md and
replit.md first and follow every rule in them, above all:
- OpenAPI-first: change lib/api-spec/openapi.yaml, then run codegen. Never hand-edit generated files.
- All central reads go through lib/db/src/central-queries.ts.
- Juniors isolation (junior_* tables, /api/juniors/*, never blended; no club photos or presenting
  sponsor on junior cards; consent fail-closed).
- Fill-in exclusion (playerId >= 90000); respect central.players.is_private.
- @workspace/scorecard is the single view-model.
- Never print or commit secrets. Production schema changes are applied by hand: give the owner each SQL
  statement standalone, idempotent (IF NOT EXISTS), one per paste. scripts/exports is never committed.
- No commercial use of scraped data.

Context: Social Studio (New Studio) turns club data into social cards. A card is a kind (CARD_KIND_OPTIONS:
milestone, century, fiveFor, debut, player, newSigning, bigMoment, matchSummary, matchDay, teamList,
teamListRound, premiership, ladder, clubLeaderboard, gradeLeader, record, weekendWrap, resultsSummary,
announcement, juniorHighlights, tradingCard, etc.) drawn by a look's template (lib/template-bundles,
lib/scorecard/src/kind-templates, artifacts/cricket-club/src/lib/pack-render). Its data comes from:
- Create prefill panels (artifacts/cricket-club/src/components/card-forms/prefill-panels.tsx,
  components/studio-create/create-wizard.tsx);
- the automatic sweep and achievement drafts (artifacts/api-server/src/lib/draft-enrich.ts,
  roundup.ts, the achievements engine);
- sponsor resolution (lib/scorecard/src/card-sponsors.ts resolveCardSponsors);
- photo picking (draft-enrich.ts pickDraftPhoto).
An audit matrix already exists: docs/testing/kind-look-matrix.md, enforced by
pack-render/kind-look-matrix.test.ts. Recent work is PRs #708–#728 (see the handoff doc's Part 1).

TASK A: Audit every data field linked to social cards
For EVERY card kind:
1. List every bound field/token the templates use ({{...}} keys, image slots, showWhen conditions)
   across every look and every size (Portrait, Story, Square, Landscape).
2. For each field, trace where its value comes from in each creation path: Create prefill (each prefill
   source), hand fill, the automatic sweep or achievements, the season recap, the match page Share,
   the player page Share and the honour-board Share. Mark each as: filled from real data / filled
   from sample / left empty / wrong.
3. Check the value is correct against the source of truth: central.* for central clubs (HHCC
   central_club_id = 1) and the app tables for native clubs. Cover formatting (thousands separators,
   not-out *, overs, dates, grade names), fill-ins excluded, private players hidden, juniors never
   blended.
4. Find fields a template shows that no path ever fills (sample text leaking), and fields a path fills
   that no template shows.
5. Check photo slots (KIND_PHOTO_SLOT, photo rules, player/grade/club fallbacks) and sponsor slots
   (logo vs text, the one-sponsor rule, presenting fallback) for every kind.
Fix small gaps in-PR with tests. Add every fix as an assertion in the kind-look matrix test. List
larger items for the owner.

TASK B: Inventory every stats field available to link into Social Studio
1. Enumerate every table, view and column holding stats:
   - central.* (matches, match_batting, match_bowling, match_rosters, fall_of_wickets, fielding,
     ladder, premiers, players, clubs, club_name_history, match_feats, v_player_batting/bowling/
     fielding, v_club_combined, is_finals_round/stage);
   - playhq.*;
   - the app's own public tables (records, honour boards, caps, awards / award_winners /
     award_nominees / award_presentations, team of the week, life members, player_grade_season_stats,
     milestones, etc.);
   - the junior_* tables (separately).
   Use the Drizzle schemas in lib/db/src/schema and lib/db/src/central-schema plus the SQL in
   scripts/sql. Do not query production yourself. If you need row counts or examples from production,
   write read-only SELECTs for the owner to run.
2. For each field, record: meaning, grain (match / season / career / club), which API route or
   central-queries function already exposes it, and whether any card kind uses it today.
3. Propose high-value card fields and new card ideas the data supports but the Studio doesn't use yet.
   Examples: career strike rate/average/economy, partnerships from fall_of_wickets, catches/stumpings
   splits, finals records, milestone countdowns ("50 runs to 2,000"), head-to-head vs opponent,
   season-on-season comparisons, debut anniversaries, club records broken. Rank by value and effort,
   and say which need new API fields (OpenAPI-first) vs template-only work.

DELIVERABLES
- docs/testing/social-card-field-audit.md: kind × field × path table with status, plus the fixes made.
- docs/social-studio-stats-inventory.md: every stats field, its source, its exposure and ideas.
- Small fix PR(s) with tests, merged when CI is green. Write each PR description in plain English.
- A short plain-English summary for the owner (Ash): what was broken, what you fixed, what needs his
  decision, and any production SQL (standalone statements) or publish steps. Remind him to update dev
  to main before publishing.

Work branch by branch. Don't widen scope beyond auditing and linking data. Don't redesign looks
unless a field can't be shown. Ask before any SQL or schema change.
```
