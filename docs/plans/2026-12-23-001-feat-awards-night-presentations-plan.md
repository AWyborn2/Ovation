---
title: Awards Night Presentations (club-branded award slide shows) - Plan
type: feat
date: 2026-12-23
topic: awards-night-presentations
artifact_readiness: ready-for-review
execution: code
---

# Awards Night Presentations - Plan

## In plain words

At the end of the season a club admin opens **Admin → Awards → Awards Night**, picks the season,
and the app builds a full slide show from the awards the club already keeps: a title slide, a
slide for each award (nominees, then a "reveal" of the winner with their photo and season stats),
sponsor slides and a thank-you slide. Everything is in the club's own colours, logo and fonts,
using the same designs (packs) as Social Studio.

On the night, the presenter opens the show full screen on the venue screen and clicks through it
with a keyboard or a presentation clicker. A second "presenter view" on their laptop shows the
next slide, notes (what to say) and a timer. The show can also be downloaded as a **PDF**, a
**PowerPoint (PPTX)** or a folder of images, for clubs that want to run it on someone else's
laptop.

Winners stay **secret until the night**. After the night, one click publishes the winners to the
public honour roll and drops a ready-to-post social card for each winner into the Social Studio
queue.

```
 Awards admin (existing)            Season stats (central, existing)
 awards + winners + voting/points   top scorers, wickets, stat lines
            │                                   │
            └───────────────┬───────────────────┘
                            ▼
              Awards Night builder (NEW)
      award_presentations: one per club per season/event
      ordered slides: title · section · nominees · reveal · sponsor · thanks
                            │
             Social Studio renderer (existing, + 16:9 size, + award kind)
                            │
        ┌───────────────────┼────────────────────────┐
        ▼                   ▼                        ▼
  Present live (NEW)   Download (NEW formats)   After the night (NEW)
  full screen +        PDF · PPTX · PNG zip     publish winners to honour roll
  presenter view       (MP4 later)              + social card per winner
  (/present/:token)                             into the Social Studio queue
```

## Goal Capsule

- **Objective:** a club can run its whole end-of-season awards night from Ovation: on-brand slides
  built from data it already has, a reliable presenter mode, downloadable files, and social posts
  afterwards, with no designer and no PowerPoint fiddling.
- **Why now:** most PCA clubs hold presentation nights in March and April 2027, straight after the
  Grand Finals. Ship the core (Phases 0 to 4) by mid-March 2027.
- **SaaS angle:** this is a showcase feature. It is the night the whole club, its sponsors and its
  committee look at the product on a big screen. It sells the platform to the next club in the
  room and gives sponsors a reason to pay (sponsor slides per award).
- **Pattern to copy:**
  - Data: the curated awards tables (`lib/db/src/schema/awards.ts`) stay the source of truth.
  - Rendering: Social Studio packs and the server harness (`/__card-render`,
    `artifacts/api-server/src/lib/card-video-renderer.ts`), so a slide looks identical in preview,
    on screen and in every download.
  - Deck shape: card set templates' fixed and repeating pages (`lib/scorecard/src/kind-templates/set-document.ts`).
  - Playback look: honours kiosk transitions and theming (`components/honours-display/player/transitions.ts`, `theme.ts`).
  - Token-gated full-screen route: the kiosk's `/tv/:token` (`routes/honour-display.ts`).
- **Stop conditions:** stop and ask Ash if the work would show a winner publicly before the admin
  publishes results, write to `central.*`, blend junior and senior data, add a paid external
  service, or need a new secret.
- **Tail ownership:** Ash runs each new migration's SQL in the Production SQL runner **before**
  republishing. Assistant sessions cannot reach production.

## What exists today (research, 23/12/2026)

| Area          | What is already there                                                                                                                                                                                                                               | What is missing for awards night                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Awards data   | `awards` (title, order, mechanism manual / voted / points, `pointsGrade`), `award_winners` (season, linked players, free-text name, published). Admin page `pages/admin-awards.tsx`. Halls Head has ~16 awards (seed `scripts/src/seed-awards.ts`). | No citation, no nominees or runners-up, no grade on manual awards, no award sponsor, no winner photo choice.                                                                  |
| 3-2-1 voting  | Ballots, live tally, finalise (`routes/award-voting.ts`, `lib/voting.ts`).                                                                                                                                                                          | Finalise saves only the winners; the ranked tally (natural nominees) is thrown away. Winner names come from the native `players` table, so central-read clubs get "#id".      |
| Points awards | Config per award and season, leaderboard, finalise (`routes/award-points.ts`).                                                                                                                                                                      | **Bug:** `computeLeaderboard` (`api-server/src/lib/points.ts:99`) reads only native `matches` / `match_player_lines`. Every club except Halls Head gets an empty leaderboard. |
| Season stats  | `centralClubTotalsBySeason`, `centralSeasonLeaders`, `centralPlayerSeasons`, `centralGradeSeasonSocial`, milestones and records (`lib/db/src/central/*`).                                                                                           | Not connected to awards at all.                                                                                                                                               |
| Social Studio | Packs, layer editor, club branding (`club-kit-vars.ts`), sponsors with "presented by", server PNG / JPG / PDF / MP4 / GIF renders, card sets with fixed and repeating pages.                                                                        | No 16:9 size (sizes are square, portrait, story, retired 1200×630). No award card kind. Sets capped at 10 slides. PDF is A4 only. No PPTX.                                    |
| Honours kiosk | Full-screen, token-gated, branded rotation with good transitions. Shows award honour rolls.                                                                                                                                                         | Timer-only loop with no next / previous / reveal; the loop should not be reused for a live show.                                                                              |
| Juniors       | Junior photos and honours (premierships, office bearers) behind `/api/juniors/*`.                                                                                                                                                                   | No junior award tables at all.                                                                                                                                                |

## Key decisions

- **KD1. New entity, not a card set.** An awards night is its own table (`award_presentations`)
  with its own ordered slide list. Card sets are tuned for social carousels (2 to 10 slides,
  platform sizes, posting) and an awards night has 30 to 60 slides. We reuse the set _shape_
  (fixed pages plus a repeating page per award) and the renderer, not the table.
- **KD2. Slides are data, the look is a pack.** Each slide stores what it shows (award id,
  winner ids, notes), never baked pixels. Changing the pack or club colours re-skins the whole
  show. Winners added late appear automatically.
- **KD3. One renderer for everything.** Live slides, PDF, PPTX and PNG all come from
  `renderPackCard` at a new **widescreen 1920×1080** size, so what the admin previews is exactly
  what appears on the night.
- **KD4. Live player is new; its parts are borrowed.** A small presenter state machine
  (slide index plus reveal step) replaces the kiosk's timer loop. It reuses the kiosk's
  transitions, skins and full-screen handling.
- **KD5. Secrecy by default.** A winner recorded for a season with a presentation in "draft" or
  "ready" status is saved **unpublished**. Public `/awards`, honour boards, the kiosk and social
  prefill never see it. The presenter link carries a token and never appears in public pages.
  "Publish results" after the night flips them all to published in one step.
- **KD6. Senior first, juniors later.** v1 covers senior awards. Junior awards need their own
  `junior_award*` tables and `/api/juniors/awards*` routes (juniors isolation), planned as Phase 7.
- **KD7. OpenAPI first.** Every new endpoint goes into `lib/api-spec/openapi.yaml` and is
  generated with `pnpm --filter @workspace/api-spec run codegen`. No hand-edited generated files.

## Phases and units

Each unit is its own PR. Phases 0 to 4 are the March 2027 target; 5 and 6 can follow.

### Phase 0: make awards data right for every club (prerequisite)

**Status (23/12/2026): U0a, U0b and U0d built; U0c moved to Phase 1.** No migration.

- **U0a. Points awards read central. BUILT.** `computeLeaderboard` (`api-server/src/lib/points.ts`)
  now takes the tenant and decides native or central through the fail-closed
  `tenantReadsFromCentral`. The central path reads `centralPointsSeasonLines`
  (`lib/db/src/central/award-points.ts`): the club's non-abandoned matches in the grade and season,
  every (participant, match) appearance including team-sheet-only players, and the per-match lines.
  The club's corrections are applied, merges folded, curated names used and private players shown
  as "Private Player". Fifties and hundreds count per innings, five-fors per spell, and finals
  (`stage` set) only with `includeFinals`. A leader with no crosswalk link is recorded at finalise
  by name only (`playerId` null) instead of being dropped. Tests: `points.test.ts` (counting
  rules) and `awards-central.int.test.ts` (a real central club in the CI database).
  - **Not done:** a native-vs-central consistency check for Halls Head. It needs Halls Head's
    real history, which the CI database doesn't have. Run the A Grade points leaderboard both ways
    in dev before Halls Head switches to central.
  - **Known difference:** the native tally counts milestones per match line; central counts them
    per innings, matching how the rest of the central stats count 50s and 5-fors.
- **U0b. Voting names. BUILT.** Tally, ballot and finalise names come from `tenantPlayerNames`
  (`lib/award-recipients.ts`, the tenant id space) instead of the native `players` table.
- **U0c. Keep the ranked tally.** Needs the `placing` column, so it moves into Phase 1 (with U1a).
- **U0d. Voting rounds and eligible players read central. BUILT (found during Phase 0).**
  `loadRoundsForGrade` and `countRoundsPlayed` (`lib/voting.ts`) read the native tables only, so
  captains at central clubs had no players to vote for. They now follow the same native / central
  switch. Votable rounds are regular-season rounds; players are the club's linked players in that
  match (a player with no crosswalk link can't be voted for until linked).
  - **Isolation fix:** `GET /captain/voting` looked up each voting config's award by id with no
    club filter, so a captain at another club with the same grade could see Halls Head's voted
    awards and their players. It now filters by the request's tenant
    (`captain-voting-isolation.test.ts`, which fails without the fix).

### Phase 1: richer award records

**Status (23/12/2026): BUILT (U1a, U0c, U1b, U1c).** Needs migration 0085 in production
before republishing.

- **U1a. Migration `0085_award_presentation_fields.sql`. BUILT** (additive, idempotent):
  - `awards`: `grade`, `category`, `sponsor_id` (→ `sponsors`, set null on delete),
    `presenter_name`.
  - `award_winners`: `citation` (default `''`), `photo_url`, `stat_line_override`.
  - **Changed from the first draft:** runners-up are a separate table, `award_nominees`
    (`award_id, season, placing >= 2, player_id, name, score_label`), not a `placing` column on
    `award_winners`. About 15 readers (honour boards, profile credits, records, kiosk, history
    import, identity drift, cut-over preview) treat every `award_winners` row as a winner, so a
    separate table means none of them can ever show a runner-up as a winner.
  - `photo_url` instead of `photo_id`: the slide renderer works with URLs. A write is accepted
    only for one of the club's own `player_images` or `club_photos` (`lib/award-presentation.ts`),
    and `sponsor_id` only for the club's own sponsor (422 otherwise).
  - Admin endpoints: `GET/POST /awards/{id}/nominees`, `PATCH/DELETE /award-nominees/{id}`.
- **U0c. Keep the ranked tally. BUILT.** Finalising a voted or points award keeps places 2 and 3
  (competition ranking: tied winners push the next player to 3rd) in `award_nominees`, replacing
  that season's nominees, with a score label ("18 votes", "640 pts").
- **U1b. Admin UI. BUILT.** Award form: an "Awards night" section (grade, category with
  suggestions, presenting sponsor, presenter). Winner form: citation (600 max, 250 advised), stat
  line, and a photo picker from the first linked player's photos. A "Runners-up" panel under the
  winners. New winners default to the current cricket season (July to June).
- **U1c. Stat-based suggestions. BUILT, no new endpoint.** For an award with a grade, "Add
  winner" shows that grade's top run scorer and wicket taker for the season from the existing
  public `GET /overview/top-performers` read, which already handles native and central clubs,
  the club overlay and player links. "Use" prefills the form; nothing saves until the admin does.
  Fill-ins and unlinked players are never suggested.

### Phase 2: the Awards Night builder

**Status (23/12/2026): BUILT.** Needs migration 0086 in production before republishing.
Screenshot: `docs/pr-screenshots/awards-night-builder.png`.

- **U2a. Migration `0086_award_presentations.sql`. BUILT.** `award_presentations` (`id,
tenant_id, season, title, event_date, venue, status, pack_id, slides jsonb, presenter_token,
created_at, updated_at`); several decks per season allowed. `theme_id` left out (the club's
  colours and `pack_id` cover it). Admin API: `GET/POST /awards-nights`,
  `GET/PATCH/DELETE /awards-nights/{id}`, `POST /awards-nights/{id}/rebuild`. A deck save has its
  own 1 MB body limit. Status moves only between draft and ready here; a presented or published
  night can't go back (so an old presenter link can never come back to life in Phase 4).
- **U2b. Slide types. BUILT** (`@workspace/scorecard/awards-night`, contract in the API spec):
  `title`, `welcome`, `section`, `nominees`, `reveal`, `seasonInNumbers`, `sponsors`, `thanks`,
  `text` (covers "in memoriam" and anything else). `premiership` slides wait for Phase 3 designs.
  Slides hold award ids, never content; a slide may never name another club's award, and a
  deleted award still saves (with a warning).
- **U2c. Auto-build. BUILT.** Published awards plus any with a winner or runner-up this season.
  Categories play in the order of their last award (case-insensitive), so the club's last-listed
  award is the final reveal.
- **U2d. Builder page. BUILT** (Admin → Honours & Records → Awards night). Deck list, details
  (title, date, venue, mark ready), "Before the night" warnings (no winner, no photo, long
  citation, winner already public, deleted award), slide list with up/down, add after the
  selected slide, duplicate, remove, notes, skip, a reveal before/after toggle and a club-coloured
  16:9 draft preview. Edits save together ("Save slides"). Drag-and-drop was not added (the app
  has no drag library; up/down matches the rest of the admin).

### Phase 3: widescreen size and award designs

**Status (23/12/2026): BUILT (Club Kit).** No migration. Screenshots:
`docs/pr-screenshots/awards-night-slide-*.png`.

Changed from the first draft, deliberately:

- **No new `widescreen` CardSize.** `CardSize` is used by 79 files and 27 size tables, almost all
  Social Studio. Instead `renderPackCard` / `rootStyle` / `PackCard` take an optional pixel
  `frame`, and awards night draws the **landscape layout in a 1920×1080 frame**
  (`WIDESCREEN_FRAME`). Layouts scale from the frame (`cqmin`), so it reflows cleanly. Social
  Studio is untouched.
- **New card kind `awardSlide`, hidden from Social Studio:** it is not in `CARD_KINDS`, and the
  sponsor card-type picker uses a new `SocialCardKind` (every kind but this one). A slide names its
  layout with `design`: `award-title`, `award-section`, `award-text`, `award-nominees`,
  `award-reveal`. Every field is always bound (empty when unused) so an optional line drops out
  instead of showing the design's sample text.
- **Club Kit layouts only, in the club's own colours,** whatever pack the club uses for social
  (Club Kit is the club-colours look; Gold Foil was retired). Broadcast Dark and Duotone versions
  can follow.

Built:

- **U3a.** The frame override above.
- **U3b.** `awardSlide` kind: binding in `pack-render/bind.ts`; entries in the kind maps; worst-case
  content in `kind-templates/worst-case.ts`; Club Kit coverage and the pack-lint pack-only list.
- **U3c.** Five Club Kit designs in `pack-templates/club-kit/designs.ts`, all four formats (so the
  same designs can feed portrait and story social posts in Phase 6).
- **U3d.** `components/awards-night/slide-input.ts` maps a slide to an `awardSlide` card (pure,
  unit-tested; reused by the presenter in Phase 4). `award-slide-card.tsx` draws it with the real
  renderer: the club's brand and crest, the award's presenting sponsor (else the club's sponsors)
  and the club hashtag. The builder preview now shows the real slide, including the reveal's "And
  the winner is…" step.
- **Review fixes:** the section layout shows the reveal's build-up line ("And the winner is…").
  Slides use the club's own sponsor rules (`cardSponsors`, presenting sponsor first, nothing when
  sponsors are off). There is a sponsors logo wall (`award-sponsors`, up to 8 logos), and a
  full-width `award-winner` layout when the winner has no photo. Co-winners follow the club's
  order. Award slides stay off Club Kit's tenant coverage (`CLUB_KIT_INTERNAL_KINDS`) and out of
  the template-library converter, so the server never stores rows for them.
- **Deferred:** "Season in numbers" draws the admin's heading and text only. Club stats on that
  slide need a stats read and come later. A `premiership` slide type waits too.

### Phase 4: present it live

- **U4a. Presenter route** `/present/:token`: full screen, loads the deck once and keeps it in
  memory (works if the venue Wi-Fi drops after loading). Keys: → / space / PageDown = next step,
  ← / PageUp = back, B = blank screen, Home / End. Most presentation clickers send these keys.
  Two-step reveal: the reveal slide first shows "And the winner is…", the next click shows the
  winner. Transitions from `honours-display/player/transitions.ts`.
- **U4b. Presenter view** `/present/:token/presenter`: current and next slide, notes, clock and
  elapsed timer. Stays in sync with the audience window through `BroadcastChannel` on the same
  laptop (no server round trip).
- **U4c. Token handling:** generate, rotate and revoke the presenter link like the kiosk token.
  The token works only while the deck is `ready` or `presented`.
- **U4d. Rehearsal mode** in the builder: the same player in a window, with a "REHEARSAL"
  watermark, so a committee member can practise without the live link.

**Status: BUILT (24/12/2026).** No database change (the `presenter_token` column came with 0086).

Built (where it differs from the plan above):

- **U4c.** `POST`/`DELETE /awards-nights/{id}/presenter-link` (admin) make, replace or turn off a
  192-bit random code. `GET /awards-night-show/{token}` serves the show with no sign-in, only while
  the deck is ready or presented and only to its own club; every other case is the same 404. It
  carries only what slides print (no player ids, no other awards or seasons; skipped slides and
  slides whose award is gone left out), is no-store, has its own rate limit, and the code is
  redacted from request logs.
- **U4d.** Rehearsal is `/admin/awards-night/{id}/rehearse` (admin, any status, "Rehearsal" badge),
  fed by `GET /awards-nights/{id}/show`. The builder's Present panel opens it, warns about unsaved
  slide changes, and makes, shows (hidden until asked), copies, replaces or turns off the link.
- **U4a.** `/present/{token}` draws the real Club Kit slides at 16:9, as big as the screen allows.
  Keys as planned plus `.` to blank, F for full screen, key repeat ignored. The screen moves only by
  key or from the presenter view, never by a click. It preloads only the next photo (never the
  coming winner's name), keeps the screen awake, and never prints "No winner recorded yet" to the
  room. No slide transitions yet (a hard cut).
- **U4b.** The presenter view is `?view=presenter` on the same address (not a separate path). It
  shows this slide and the next, the award and its presenter, the winner's name before the reveal,
  notes, a clock, Jump to slide, and Back / Blank / Skip / Next. Windows follow each other by slide
  id plus a fingerprint of the slides and winners; only presenter views answer a new window and the
  newest one leads, a new TV starts blank until it hears where the show is, and each window
  remembers its place across a reload.
- **Review fixes:** both chunks were reviewed independently; the findings above (log redaction,
  stale-tab and edited-slides sync, early-winner risks, key handling, retry) are fixed and tested.

### Phase 5: downloads

- **U5a. PDF 16:9:** extend `renderHtmlToPdf` with a page size option; one page per slide
  (reveal slides print the revealed state). Uses the existing Puppeteer renderer.
- **U5b. PPTX:** add `pptxgenjs` to the api-server; each slide is a full-bleed 1920×1080 PNG
  from `renderCardStill`, with the slide notes as speaker notes. Editable text in PPTX is out of
  scope for v1 (flag: clubs may ask for it).
- **U5c. PNG zip:** reuse the set editor's zip export.
- **U5d. (Later) MP4 loop** for a pre-function slideshow, using the existing ffmpeg pipeline.

**Status: BUILT (24/12/2026).** No database change and no new dependency.

Built (where it differs from the plan above):

- **Where files are made:** in the admin's browser, not the server. Each slide picture still comes
  from the server's still renderer (`POST /card-renders/still`, the same renderer as the screen),
  which gained an optional pixel `frame` (`lib/pack-render/still-frame.ts`), so award slides draw at
  1920×1080 from the landscape layout. One shared `awardSlideRender` feeds the preview, the show and
  the downloads, so a download is exactly what the room sees.
- **U5b. PowerPoint:** written by hand with JSZip (`components/awards-night/export-files.ts`), not
  `pptxgenjs`: adding it rewrote about 800 unrelated lockfile lines. One full-bleed JPEG per
  slide, a reveal kept as two slides, the notes as speaker notes, alt text. Opens in python-pptx
  and LibreOffice; a reviewer checked the parts, ids and theme against what PowerPoint needs.
- **U5a. PDF:** written by hand, one JPEG per page at PowerPoint's 13.33 × 7.5 inch page; passes
  pypdf's strict mode. `renderHtmlToPdf` is unchanged.
- **U5c. Pictures:** a zip of numbered PNGs.
- **Safety:** skipped slides and slides whose award is gone are left out; never "No winner
  recorded yet"; every picture must come back 1920×1080 or the download stops naming the slide; a
  busy renderer is waited out and one network or server fault retried; Cancel works; downloading
  with unsaved slide changes asks first.
- **Deferred:** U5d (MP4 loop). Editable text in the PowerPoint stays out of scope.

### Phase 6: after the night

- **U6a. Publish results:** one button sets the season's winners to published, sets the deck
  to `published` and drafts one social card per winner (portrait and story, same pack) into the
  Social Studio queue as `awaiting_review`. Nothing posts without an admin approving it, as
  today.
- **U6b. Before the night (optional):** "Nominees announced" carousel drafts, only for awards
  where the admin ticks "nominees are public".

**Status: U6a BUILT (24/12/2026).** No database change. U6b (nominees announced) is deferred.

Built (where it differs from the plan above):

- `POST /awards-nights/{id}/publish` (admin) from a night marked ready, on or after its date (never
  early: one click would put every winner online). The winners of every award revealed on the night
  (non-skipped reveal slides) go public, with those awards; an award still hidden becomes public
  with any past winners it holds, and the confirm says so. Skipped reveals, other seasons and awards
  with no winner stay as they were. The night is marked published, which stops the presenter link.
- **Posts:** one `announcement` draft per winner (award and season over the name, then the stat line
  or a short citation), engine `awards` ("Awards night" in the queue), keyed per winner, auto-posting
  off. A repeat run picks up new winners, never duplicates a draft and never brings back one the
  admin dismissed. Junior awards get no post (the junior name and photo rules). No player is set as
  the subject, so the club's sponsors lead. No drafts on a plan without Social Studio.
- **Winner photo card (built 24/12/2026):** a new Social Studio card type, `awardWinner` (award,
  season, group, the winner's name, a line about them, and their photo), with a Club Kit design in
  all four sizes (long names shrink, then wrap, by the shared name-fit rule; empty lines drop out).
  Publishing now drafts this card, with the award's chosen photo, else the usual automatic photo
  pick for the winner's linked player. It lives in the "achievements" family and keeps the club's
  sponsors. It is a Club Kit card type (like Team of the Week): other looks fall back to Club Kit.
  Its template-library bundle is a converted design (86 to 95% pixel match, fit check passes) with
  the polished footer and name-fit: unlisted in the Club Kit look, listed as the Club Kit classic
  starter; clubs on other looks fall back to that starter. Most layers are still unnamed, so a
  designer's pass is still worthwhile. Posts link to the winner's player page when one is linked;
  an award's chosen photo is kept as a manual choice.
- The "presented" status is never set by the app yet.

### Phase 7: junior awards

**Status (31/12/2026): BUILT (7a to 7e), review fixes done.** Needs migrations 0087 then 0088
in production before republishing. Branch `wyborn21/junior-awards-night`, based on the senior awards branch (PR #715).

**In plain words:** a club can run a junior presentation night the same way as the senior one:
junior awards with winners and runners-up, a slide show built from them, the live presenter and
the downloads. Junior data never mixes with senior data: junior awards have their own tables,
their own `/api/juniors/*` routes and their own decks. Children's names and photos follow the
junior rules that already exist (club name style, "Private Player", photo consent).

```
 Junior awards admin (NEW)               Junior photos (existing, ADR-007)
 junior_awards + winners + runners-up    consent: not withheld, not private
 keyed on junior participant GUIDs       + approved junior stock
            │                                        │
            └────────────────┬───────────────────────┘
                             ▼
             Junior awards night deck (NEW table, own token)
                             │
     shared, data-free parts (existing): slide builder, Club Kit slides,
     presenter state machine, PDF / PPTX / PNG export
                             │
        ┌────────────────────┼───────────────────────┐
        ▼                    ▼                       ▼
  Present live        Downloads (admin)       After the night
  /juniors/present/:t  same files              publish winners (decision 3)
```

**What exists to build on (research, 24/12/2026):**

- `@workspace/scorecard/awards-night` (`buildAwardsNightSlides`, `awardsNightWarnings`) is pure and
  takes awards as plain input, so juniors reuse it unchanged.
- The web slide parts (`slide-input.ts`, `slide-render.ts`, `show-steps.ts`, `use-show-sync.ts`,
  `export-deck.ts`, `export-files.ts`) are pure. The pages and panels import senior hooks
  directly, so they need a small "data source" seam (props) before juniors can use them.
- The senior route file and its helpers (`award-recipients.ts`, `award-presentation.ts`) are tied
  to senior tables (`players`, `player_images`, `club_photos`). Juniors get their own route files.
- Junior rules to follow: `juniorPublicName` (`lib/junior-names.ts`) for every public name;
  `loadJuniorPhotos` / `juniorPhotoAllowed` (`lib/junior-photos.ts`) for consented photos; the
  junior photo route already refuses a photo without consent, even through a direct link.
- Gap found in the senior work: a senior award whose grade looks junior ("Under 14") still has its
  winner published by "Publish results" (only the social post is skipped). Junior awards should
  live in the new junior tables instead; see decision 5.

**Data model: migration `0087_junior_awards.sql`** (additive, idempotent, tenant-scoped):

- `junior_awards`: `id, tenant_id, key (unique per tenant), title, description, age_group`
  (a school-year band such as "Year 6", or empty for all juniors)`, category, sponsor_id`
  (club's own sponsor)`, presenter_name, display_order, published (default false)`.
- `junior_award_winners`: `id, tenant_id, award_id (cascade), season (start year), participant_ids
text[]` (junior PlayHQ GUIDs, each checked to be the club's own junior)`, name` (free text for an
  unlinked winner)`, citation, photo_id` (a `junior_photos` id, optional)`, stat_line_override,
display_order, published (default false)`.
- `junior_award_nominees`: `id, tenant_id, award_id, season, placing (>= 2), participant_id, name,
score_label`.
- `junior_award_presentations`: the same shape as `award_presentations` (status, slides,
  `presenter_token` unique), a separate table so a junior deck can never name a senior award and a
  senior link can never open a junior show.
- Add the new tables to the junior participant-join scan (`junior-participant-joins.test.ts`) and
  the `_tenant.ts` inventory.

**Routes (OpenAPI first, all under `/api/juniors/`):**

- Admin (requireAdmin + `curation`): `GET /juniors/awards/all`, `POST /juniors/awards`,
  `PATCH/DELETE /juniors/awards/{id}`, winners and runners-up CRUD, a participant picker read.
- Decks (admin): `GET/POST /juniors/awards-nights`, `GET/PATCH/DELETE /juniors/awards-nights/{id}`,
  `rebuild`, `presenter-link`, `show` (rehearsal), `publish`.
- Show (no sign-in, token): `GET /juniors/awards-night-show/{token}`, same rules as senior (ready
  or presented only, own club only, no-store, rate limited, token kept out of logs).
- Public (if decision 3 allows): `GET /juniors/awards` lists published junior awards and winners.

**Child privacy, built in:**

- **Names are worked out when read, never trusted from storage.** A linked winner's name always
  comes from `juniorPublicName` with the club's junior name style; a private child (no admin
  override) is "Private Player" on every slide, file, public page and post. Admin screens show the
  full name so the admin knows who it is.
- **Photos:** only a photo tagged to that child that passes consent (`juniorPhotoAllowed`), or the
  club's approved junior stock. A withheld or private child gets no photo, even if one was chosen
  earlier; the check runs again every time the show is served or a file is made.
- **The show carries no participant ids**, only what the slides print, like the senior show.
- **Secret by default:** junior winners are saved unpublished; nothing appears publicly before
  "Publish results".
- **Social posts:** none for junior awards (decision 3).

**Build phases (one commit each, reviewed and tested before the next):**

- **7a. Data and admin API.** Migration 0087, schema, OpenAPI + codegen, junior awards / winners /
  runners-up routes, isolation and privacy tests.
- **7b. Admin page.** Admin → Honours & Records → Junior awards: awards list, winner form with a
  junior participant picker and a consented photo picker.
- **7c. Junior decks.** The deck table routes, auto-build with the shared builder, the builder
  page reused through a data-source seam.
- **7d. Present and download.** Rehearsal, presenter link and `/juniors/present/{token}`, downloads,
  all through the shared player and export code.
- **7e. After the night.** Publish results to the public junior awards honour board (no posts).

**Built (where it differs from the plan above):**

- **7a.** Migration `0087_junior_awards.sql` (four tables). Routes `routes/juniors-awards.ts`,
  privacy rules in one place: `lib/junior-awards.ts`. A typed name with no linked player shows
  on the night but is "Private Player" in public (nothing says that child isn't private). A
  linked id that is no longer one of the club's juniors fails closed to "Private Player". A
  participant merge moves award winners and runners-up to the keeper.
- **7b.** Admin → Honours & Records → Junior awards. Private players can be picked (they show
  as "Private Player"). The photo picker hides a private player's photos and greys out photos
  that can't be shown (the admin photo list now says `canShow`).
- **7c.** `routes/juniors-awards-nights.ts`: the junior twin of the senior decks, in
  `junior_award_presentations`, answering in the same deck and show shapes. Its own presenter
  link and rate limit; a senior code never opens a junior show, nor the reverse. Slides group
  by the award's category, else its age group.
- **7d.** Admin → Honours & Records → Junior awards night: the same builder, rehearsal,
  presenter and downloads, through `components/awards-night/deck-source.tsx` (a junior deck
  calls only junior endpoints). Junior slides are drawn as junior cards, so the junior photo
  rule applies and downloads get today's privacy from the server. Live link:
  `/juniors/present/<code>`.
- **7e.** Publish puts revealed winners on the new public page Juniors → Awards
  (`/juniors/awards`), with no posts.

**Review fixes (31/12/2026), from the PR #729 review:**

- The live link and rehearsal run every piece of typed text (a typed name, citation, stat line,
  slide words, notes) through the withheld-name redaction, read at show time; the public honour
  board does the same for award text. The winner form warns that a private child's first name
  in a citation can't be caught.
- Migration `0088_junior_award_first_published.sql`: each junior winner remembers when it first
  went public. "Publish results" (first or repeat) only puts out winners that have never been
  public, so a winner hidden after it was public (a parent's request, say) stays hidden.
- A participant merge keeps "photo withheld" (sticky, like private) and moves the duplicate's
  photos to the keeper.
- Two junior awards can share a title: the key is made from the title and age group, with a
  number added on a clash.
- The still renderer was checked: it sends no sign-in, so the junior photo route re-checks
  consent for every picture; the browser's photo marker can't unlock a refused photo.

**Out of scope for Phase 7:** voted (3-2-1) and points awards for juniors (manual winners only;
junior stat suggestions can come later), one combined senior + junior deck (a club runs two decks
on the night), junior "Season in numbers" stats, MP4, nominee announcement posts.

#### Phase 7 decisions (for Ash)

Answered by Ash on 24/12/2026:

1. **Names: full name on the slides only.** In the room (presenter, rehearsal) and in the admin's
   downloads a linked winner shows their full name. Anything public after the night (the junior
   awards honour board) uses the club's junior name style. A private child (no admin override) is
   "Private Player" everywhere, slides included.
2. **Photos: consented photo or approved stock.** The child's own junior photo only while they are
   not withheld and not private (ADR-007), else the club's approved junior stock. Checked again
   every time the show loads or a file is made.
3. **After the night: honour board, no posts.** "Publish results" puts the winners on a public
   junior awards honour board. No Social Studio drafts for junior awards.
4. **Presenter: its own secret link.** The same make / replace / turn off link as senior, in its
   own table, so a senior link can never open a junior show.
5. Not asked (kept as found): a senior award with a junior-sounding grade still publishes its
   winner; flagged as a follow-up, not changed in Phase 7.

## Risks and things to check

- **Spoilers.** The biggest real-world risk. KD5 plus tests that public `/awards`, honour
  boards, the kiosk feed, social prefill and the mobile app never return a winner of a
  `draft` / `ready` deck.
- **Venue tech.** Old projectors, 4:3 screens, no internet. Mitigations: deck loads fully before
  the night, a "letterbox" option for 4:3, and PDF / PPTX as the fallback.
- **Mid-migration stats.** Central and native reads both exist. All new stat reads go through
  `central-queries.ts` and are covered by consistency tests (U0a).
- **Fill-ins.** `player_id >= 90000` stays excluded from suggestions and stat lines.
- **Dormant entitlements and billing.** Gate behind the existing `curation` / `socialStudio`
  entitlements; do not depend on billing being live.
- **Data governance.** A club presenting its own season to its own members at its own function
  is close to the 6 Oct 2026 Meta-publishing exception, but stats still come from scraped
  scorecards. Keep it pilot / non-commercial framing until the licence work lands, and confirm
  with Ash before marketing "awards night" as a paid feature.

## Open decisions for Ash

1. **First delivery: DECIDED (23/12/2026).** Live presenter first (Phase 4), before the
   PPTX / PDF downloads (Phase 5).
2. **Secrecy rule:** hide winners automatically while a deck is in draft (KD5), or leave it to
   the admin to untick "published" per winner?
3. **Juniors in v1?** The plan says no. Phase 7 now planned (24/12/2026); its own decisions are listed in Phase 7.
4. **Placings:** how many nominees per award to show (default 3)?

## Verification

- Unit tests for slide auto-build order, reveal step logic, and widescreen fit checks.
- Isolation tests: one tenant cannot read another's decks or presenter token.
- Spoiler tests listed above.
- `pnpm` typecheck, lint and existing `*-consistency.test.ts` suites green.
- Manual: build a Halls Head 2025/26 deck in dev, present it with a clicker, export PDF and PPTX
  and open both.
