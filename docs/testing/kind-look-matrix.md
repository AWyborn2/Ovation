# Card kind × look matrix (Portrait and Story)

Audit of 23/12/2026, on `main` after #717 to #720, and its follow-up (`cards/audit-followups`,
which fixed the first four items the audit left: see "Fixed in the follow-up"). Enforced by
`artifacts/cricket-club/src/lib/pack-render/kind-look-matrix.test.ts` (2,373 cases), with the
resolver rules in `lib/scorecard/src/card-sponsors.test.ts`. The test reads the looks and kinds
from the bundle index (`lib/template-bundles/index.ts`), so a new look or kind is checked as
soon as it ships. Anything listed here as a gap has a line in the test that fails once the gap
is closed, so this page and the test stay in step.

## Looks and kinds

18 looks and 202 kind templates (the fit check's 242 adds the looks' set templates): 397 look
× kind × size cells at Portrait and Story.

| Look                                                                                                 | Kinds                                                                                                                                                                                       | Sizes                                                       |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Bold Type, Broadcast Dark, Gold Foil, Neon Night, Sunset (strip looks)                               | bigMoment, century, clubLeaderboard, countdown, debut, fiveFor, gradeLeader, ladder, matchDay, matchSummary, milestone, newSigning, player, premiership, record, teamList, weekendWrap (17) | all four                                                    |
| Club Kit (strip look)                                                                                | the 17 above plus announcement, juniorHighlights, resultsSummary, roundFixtures, sponsor, teamOfWeek, tradingCard (24)                                                                      | all four                                                    |
| Clubhouse, Broadcast Classic, Club Kit Classic (classic looks)                                       | Club Kit's 24 plus teamListRound (25)                                                                                                                                                       | all four                                                    |
| Duotone                                                                                              | matchDay, matchSummary, teamList                                                                                                                                                            | all four                                                    |
| Sponsored Player                                                                                     | announcement, century, debut, fiveFor, milestone, newSigning, player, sponsor                                                                                                               | all four                                                    |
| Ovation Match Graphics: Broadcast, Classic, Clean, Ground Scoreboard, Panel, Digital Scoreboard, T20 | matchSummary                                                                                                                                                                                | Portrait only (not designed at Story, so not offered there) |

## Check 1: Create prefill

The kind's Create prefill (`card-forms/prefill.ts`, applied as the panel applies it:
`{ ...sample card, ...patch }`) is fed realistic data. Every live field the design draws at the
size must come from the prefill or the club, never from the template's sample or the kind's
sample card.

| Kind                                                                                               | Prefill source                                               | Result                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| milestone, premiership, clubLeaderboard, weekendWrap, roundFixtures, teamListRound, resultsSummary | milestone feed, premierships, stats, fixtures, round results | Pass in every look                                                                                                                                                                                                                                                                          |
| bigMoment                                                                                          | recent century / five-for                                    | **Fixed here.** The moment has no boundary count, live score or chase, and the pack samples ("12 FOURS · 4 SIXES", a made-up chase) printed. Now blank.                                                                                                                                     |
| countdown                                                                                          | fixture                                                      | Pass. The two hype lines keep the kind's editorial default ("THE WAIT IS ALMOST OVER") for the admin to reword.                                                                                                                                                                             |
| teamOfWeek                                                                                         | round results                                                | Pass. The title keeps its editorial default ("SENIOR TEAM OF THE WEEK").                                                                                                                                                                                                                    |
| matchDay                                                                                           | fixture                                                      | **Fixed in the follow-up.** The fixture's grade is set (the form has a Grade field) and the note starts blank, so no look prints the sample's grade or note. A Create Match Day card draws the fixture page only; the title, day and sponsors pages are a carousel's, built from the round. |
| ladder                                                                                             | ladder, and the grade's latest completed round               | **Fixed in the follow-up.** "AFTER ROUND n" is the grade's latest completed round that season (`GET /social-prefill/ladder-round`). With no round known the line is blank and hidden.                                                                                                       |
| player, debut                                                                                      | match context only                                           | Player linking is handled in `create/link-player-match-prefill`. Not driven here.                                                                                                                                                                                                           |
| record, gradeLeader                                                                                | match context (grade) only                                   | By design: the record or leader is typed, so nothing false is asserted.                                                                                                                                                                                                                     |
| matchSummary, teamList, century, fiveFor                                                           | server-built card                                            | The panel clears the sample before applying the server's card. Not driven client-side.                                                                                                                                                                                                      |
| newSigning, tradingCard, juniorHighlights, announcement, sponsor                                   | none (form only)                                             | No data source.                                                                                                                                                                                                                                                                             |

Counts: 178 cells driven, all pass. Also checked: every Match Day cell (40) prints the fixture's
grade where the design has a grade line and no sample note; every Ladder cell (36) prints "AFTER
ROUND 10" with a round and no round line at all without one.

Where the ladder's round comes from: the club's central matches in that grade and season
(`centralClubMatches`, through `@workspace/db/central-queries`; no new central read), the
highest numbered round with a finished or abandoned match. A final isn't a numbered round
(`matchRoundStage`, which reads PlayHQ's finals flag), and a match still in progress doesn't
complete its round. The round-up's automatic ladder drafts already said "AFTER ROUND n" from the
same central matches (`latestPlayedRound`, the round just played, and only once the grade's
ladder includes it), so they are unchanged.

Hiding the line: the strip looks draw `{{asOfLabel}}` on a line of its own, which now carries
`showWhen: { field: "asOfLabel" }` (Bold Type, Broadcast Dark, Gold Foil, Neon Night, Sunset, at
every size). Club Kit and the classic looks print it after the competition
("{{competitionName}} · {{asOfLabel}}"), where an empty round drops with its separator.

## Check 2: Photo

A design whose card page has a photo layer draws the photo Create picks
(`PackCardData.photoUrl`; `KIND_PHOTO_SLOT` routes it for teamList, premiership and tradingCard).
All 286 photo cells pass. A junior card (juniorHighlights) draws no photo, whatever it is handed.

Designs with no photo layer, by design: Bold Type, Broadcast Dark, Gold Foil, Neon Night and
Sunset bigMoment, clubLeaderboard, countdown, ladder, weekendWrap (and matchDay, matchSummary in
Bold Type; matchDay in Gold Foil, Neon Night and Sunset); Broadcast Classic and Clubhouse
bigMoment, clubLeaderboard, countdown, juniorHighlights, ladder, matchDay, resultsSummary,
roundFixtures, teamOfWeek, weekendWrap (and announcement, teamListRound in Clubhouse; teamList in
Broadcast Classic). Clubhouse draws the club's ground photo as the backdrop instead.

What Create picks (`draft-enrich.ts`, #719), senior single cards only, never over a photo the
admin chose:

| Kind                                                              | Create's pick                                                                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| milestone, century, fiveFor, debut, player, newSigning, bigMoment | the club's rule, the player's tagged photo, their headshot, a photo of the card's grade (or their latest), then any club photo of no player |
| premiership                                                       | the club's rule, then the grade's Premiership, Team or Celebrating photo                                                                    |
| matchDay                                                          | the grade's team photo                                                                                                                      |
| teamList                                                          | a photo of the side, rotated                                                                                                                |
| matchSummary                                                      | a photo of the game's players                                                                                                               |
| every other kind                                                  | the club's rule, then a photo of the card's grade when it names one                                                                         |
| juniorHighlights and any junior card                              | none (ADR-007)                                                                                                                              |

## Check 3: Sponsor logo

The sponsor's logo is drawn (the classic looks' footer tile, the strip looks' row), and a name
line names the sponsor only when there is no logo.

**Fixed here.** The classic looks (Clubhouse, Broadcast Classic, Club Kit Classic) had a
text-only footer on every kind but the player cards and the premiership: announcement (the known
gap), clubLeaderboard, countdown, gradeLeader, juniorHighlights, ladder, matchDay (fixture page),
matchSummary (result page), record, resultsSummary, roundFixtures, sponsor, teamList,
teamListRound, teamOfWeek, tradingCard and weekendWrap: 51 templates. Each now has the #718
footer at Portrait and Story: the name line (shown with no logo), "Proudly supported by", and the
look's light plate with the logo. Square and Landscape keep their footers.

| Look                                                                                 | Result                                                                                                                                 |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Strip looks, every kind                                                              | Logo in the strip. Pass.                                                                                                               |
| Classic looks, every kind                                                            | Logo tile, name line as the fallback. Pass.                                                                                            |
| Duotone                                                                              | Logo in the strip. Pass.                                                                                                               |
| Sponsored Player announcement, sponsor                                               | No club sponsor layer by design (the look is built round a player's own sponsor; the sponsor card is the sponsor's own art). Recorded. |
| Ovation Match Graphics                                                               | No sponsor on the result by design. Recorded.                                                                                          |
| Strip looks' matchSummary (Bold Type, Broadcast Dark, Gold Foil, Neon Night, Sunset) | **Fixed in the follow-up.** Logo in the strip; the result's "presented by {sponsor}" line shows only with no logo (or Text).           |

Counts: 385 cells. 374 draw the logo with no name beside it; 11 recorded with no club sponsor by
design (Sponsored Player announcement and sponsor, Ovation Match Graphics). With no logo, each
design with a name line names the sponsor exactly once.

## Check 4: Logo / Text switch

Offered on every single-card kind with a club sponsor (`SPONSOR_SHOW_KINDS`), in two groups
(`lib/scorecard/src/card-sponsors.ts`):

- **Every look**: premiership, milestone, century, fiveFor, debut, player, newSigning, bigMoment
  and announcement. Every look's design has the name line.
- **Per look** (`SPONSOR_SHOW_PER_LOOK_KINDS`, fixed in the follow-up): clubLeaderboard,
  countdown, gradeLeader, juniorHighlights, ladder, matchDay, matchSummary, record, sponsor,
  teamList, teamOfWeek and tradingCard. Offered where the look's design has a name line
  (`sponsorShowOffered`, a layer shown with no `sponsor1`), which the editor and the renderer
  both read. The classic looks have one (#722); the strip looks now do too (below). Duotone's
  match day, match result and team list draw a lone logo with no room for a name, so they keep
  the logo and the switch isn't offered there. Per look rather than per kind so Text never
  leaves a card with no sponsor.

The strip looks' new name lines (Portrait and Story, `*-sponsor-text-ps`): the strip's own label
followed by the sponsor, in the label's style, where the label sits, ending before the hashtags,
shown with no logo (`noField: sponsor1`, `sponsors: false`, `field: sponsorPresentedBy`):

| Look                                                     | Kinds and line                                                                                                                                                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bold Type, Broadcast Dark, Gold Foil, Neon Night, Sunset | clubLeaderboard and gradeLeader "STATS BY …", ladder "LADDER VIA …", record "RECORDS BY …", matchDay and teamList "SUPPORTED BY …", countdown "PRESENTED BY …" (its strip says "SEASON LAUNCH") |
| Club Kit                                                 | "SUPPORTED BY …" on clubLeaderboard, countdown, gradeLeader, juniorHighlights, ladder, matchDay (centred in the tile row), matchSummary, record, sponsor, teamList, teamOfWeek, tradingCard     |

The strip looks' match result needs no footer line: its "presented by {sponsor}" line is the
fallback (check 6).

With Text, each of the 328 offered cells names the sponsor once with no logo. A club kind's name
line is at Portrait and Story only, so Text applies there; at Square and Landscape the card keeps
its logo, exactly as before (checked: Text renders the same as Logo there). The every-look kinds
keep their rule: Text drops the strip logos at every size.

Not offered, and why:

- Sets (roundFixtures, resultsSummary, teamListRound, weekendWrap): the Fields panel offers the
  switch on single cards only.
- Duotone matchDay, matchSummary, teamList: no name line (above).
- The Sponsored Player look has no name line: Text leaves its player-sponsor panel as it is.

## Check 5: Single sponsor on player cards

Ash, 23/12/2026: one sponsor spot on a player card, no duplicates. The player's own sponsor when
they have one, else the club's presenting sponsor, never both. Checked in every look with player
kinds (Bold Type, Broadcast Dark, Club Kit, Gold Foil, Neon Night, Sunset, Clubhouse, Broadcast
Classic, Club Kit Classic, Sponsored Player) at Portrait and Story: 403 cases, all pass.

- **Resolver** (`resolveCardSponsors`, `lib/scorecard/src/card-sponsors.ts`): a senior player card
  (`SINGLE_SPONSOR_PLAYER_KINDS`: milestone, century, fiveFor, debut, player, newSigning,
  bigMoment) carries exactly one sponsor: the player's first own sponsor, else the presenting
  sponsor (ticked for the kind or not), else the first club sponsor ticked for the kind. Before,
  a strip look could show two or three logos on a player card (all the player's sponsors, or the
  presenting sponsor plus every sponsor ticked for the kind). A player's own sponsors and the
  presenting sponsor never shared a strip, before or now. Junior cards, announcements and every
  other kind keep their rule. The player-sponsor fields still name up to two of the player's own
  (the Sponsored Player look).
- **Classic looks**: with a player sponsor, the "Proudly sponsored by" panel shows it and the
  #718 footer tile (label, plate, logo) is hidden (`noField: "playerSponsorLogo"`). With none, the
  panel is hidden (it shows only with a player-sponsor logo) and the footer tile shows the
  presenting sponsor. Chosen for all three classic looks: the footer tile, with the panel hidden.
- **Strip looks**: the strip shows the one sponsor the resolver gives.
- **Sponsored Player look**: its panel shows the player's own sponsor; with none, a copy of the
  panel labelled "Proudly supported by" now shows the presenting sponsor (Portrait and Story).
- **Logo / Text**: Text names that one sponsor once, in the footer, with no logo. In the classic
  looks Text also hides the player panel's logo at Portrait and Story, so the player's sponsor is
  named once rather than drawn and named.

## Check 6: Sponsor shown once

Fixed in the follow-up, and enforced across every look × kind at every size it ships (748
cells): a card draws its sponsor once, as its logo when it has one, else as its name line (no
logo, or Text), never both and never twice. At Portrait and Story the sponsor always shows, one
way or the other. The only kind × look that showed both was the strip looks' match result
("presented by {sponsor}" in the result plus the strip logo): that line now carries
`noField: sponsor1` at every size, so with a logo only the logo shows, and the line stays as the
fallback with no logo or with Text.

## Square and Landscape

Rendered against `main` (6,540 renders: every look × kind × four sizes, with the presenting
sponsor's logo, with no logo, with no sponsor, Logo and Text, a player with and without a
sponsor, and a ladder with no round). Square and Landscape are byte-identical except:

- Bold Type, Broadcast Dark, Gold Foil, Neon Night and Sunset match result (`matchSummary`),
  Square and Landscape: with a sponsor logo in the strip, the "presented by {sponsor}" line is
  no longer drawn (check 6). With no logo it is drawn as before.

Every other change is at Portrait and Story: the new name lines (shown only with no logo or with
Text) and the match result line above.

## Signatures (`sig`)

A layer's `sig` is its design signature (`layerSignature`, `lib/scorecard/src/kind-templates/signature.ts`):
a hash of what it draws (kind, content, style, fit, motion), not where (id, geometry, sizes,
`showWhen`). The element library (`scripts/src/extract-elements.ts`, the pack converter's merge)
uses it to find each distinct decoration once across pages, kinds and looks. Nothing renders
from it and the API doesn't read it, so a stale `sig` only risks the element library missing or
merging a decoration.

The five named on `main` were stale: the milestone hashtag layers in Bold Type
(`card-l54-photo-dark`, `card-l55-photo-dark`), Gold Foil (`card-l56`), Neon Night (`card-l60`)
and Sunset (`card-l60`). Each kept the signature of the layer it was copied from after its own
colour, fit or shadow changed. Re-signed here (render unchanged; those four milestone bundles take
the next version). Every layer added in this pass is signed.

## Fixed in the follow-up

The audit's "Not fixed here" items 1, 2, 4 and 5 (Create prefill matchDay; ladder round; Logo /
Text switch per look; strip-look match result naming its sponsor twice): see checks 1, 4 and 6.
Each recorded gap in the test now asserts the fixed behaviour.

## Not fixed here

1. **Debut / player Create prefill player linking**: handled in `create/link-player-match-prefill`.
2. **Sponsored Player announcement and sponsor cards** draw no club sponsor, and the look has no
   name line, so Text does nothing there. By design today.
3. **Ovation Match Graphics** looks: no sponsor on the result, and Portrait only (not designed at
   Story).
4. **Duotone** match day, match result and team list have no name line, so the Logo / Text
   switch isn't offered there (check 4). Adding one is a design decision.
5. **The ladder's standings** come from the central `ladder` table, which is all-time
   cumulative per grade (no season). The round line is the season's; the standings were already
   all-time before this pass.
6. **The other stale signatures**: about 500 more layers on `main` carry a stale `sig`, mostly
   hashtags and fixture text copied between kinds and then restyled. `scripts/src/sign-bundles.ts`
   re-signs them all, but it would raise the version of about 100 bundles for no visible change,
   so it is left for a deliberate pass.
7. **Existing fit failures**: the bundle fit check fails exactly as on `main` (10 known, 9
   unlisted: Broadcast Classic, Club Kit Classic and Clubhouse teamList and set:teamLists, Club
   Kit Classic and Clubhouse countdown, Clubhouse tradingCard). None is new; the classic teamList
   overflow predates this pass.
