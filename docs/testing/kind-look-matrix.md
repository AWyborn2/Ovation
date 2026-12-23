# Card kind × look matrix (Portrait and Story)

Audit of 23/12/2026, on `main` after #717 to #720. Enforced by
`artifacts/cricket-club/src/lib/pack-render/kind-look-matrix.test.ts` (1,407 cases), with the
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

| Kind                                                                                               | Prefill source                                               | Result                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| milestone, premiership, clubLeaderboard, weekendWrap, roundFixtures, teamListRound, resultsSummary | milestone feed, premierships, stats, fixtures, round results | Pass in every look                                                                                                                                                             |
| bigMoment                                                                                          | recent century / five-for                                    | **Fixed here.** The moment has no boundary count, live score or chase, and the pack samples ("12 FOURS · 4 SIXES", a made-up chase) printed. Now blank.                        |
| countdown                                                                                          | fixture                                                      | Pass. The two hype lines keep the kind's editorial default ("THE WAIT IS ALMOST OVER") for the admin to reword.                                                                |
| teamOfWeek                                                                                         | round results                                                | Pass. The title keeps its editorial default ("SENIOR TEAM OF THE WEEK").                                                                                                       |
| matchDay                                                                                           | fixture                                                      | **Gap, not fixed here**: the fixture's grade isn't set, so the sample card's grade prints; the sample's note ("BAR & KITCHEN OPEN") stays in the form (classic looks draw it). |
| ladder                                                                                             | ladder                                                       | **Gap, not fixed here**: the sample's "AFTER ROUND 8" stays (the ladder prefill has no round).                                                                                 |
| player, debut                                                                                      | match context only                                           | Player linking is handled in `create/link-player-match-prefill`. Not driven here.                                                                                              |
| record, gradeLeader                                                                                | match context (grade) only                                   | By design: the record or leader is typed, so nothing false is asserted.                                                                                                        |
| matchSummary, teamList, century, fiveFor                                                           | server-built card                                            | The panel clears the sample before applying the server's card. Not driven client-side.                                                                                         |
| newSigning, tradingCard, juniorHighlights, announcement, sponsor                                   | none (form only)                                             | No data source.                                                                                                                                                                |

Counts: 179 cells driven, 141 pass outright, 38 carry the recorded matchDay and ladder gaps.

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
| Strip looks' matchSummary (Bold Type, Broadcast Dark, Gold Foil, Neon Night, Sunset) | Logo in the strip, and the result's own "presented by {sponsor}" line names it too. Recorded, not fixed here.                          |

Counts: 385 cells. 374 draw the logo (364 with no name beside it, 10 strip-look match results
with the recorded "presented by" line); 11 recorded with no club sponsor by design (Sponsored
Player announcement and sponsor, Ovation Match Graphics).

## Check 4: Logo / Text switch

Offered (`SPONSOR_SHOW_KINDS`) for exactly the single-card kinds whose every look has a name line
to fall back to: premiership, milestone, century, fiveFor, debut, player, newSigning, bigMoment
and now **announcement** (fixed here: the classic looks' new footer, and Club Kit's announcement
gained the strip looks' name line). With Text, each of the 153 cells names the sponsor once with
no logo.

Square and Landscape render byte-identically to `main` in every look and kind (4,848 renders
compared: no player, a player with and without a sponsor, Logo and Text, logo and no logo). The
only difference is Club Kit's announcement set to Text, a choice that couldn't be saved before:
like the player cards, Text drops its strip logos at every size.

Not offered, and why:

- Sets (roundFixtures, resultsSummary, teamListRound, weekendWrap): the Fields panel offers the
  switch on single cards only.
- Every other kind (clubLeaderboard, countdown, gradeLeader, juniorHighlights, ladder, matchDay,
  matchSummary, record, sponsor, teamList, teamOfWeek, tradingCard): the classic looks now have a
  name line, but the strip looks have none, and the switch is per kind (see Not fixed here).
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

## Not fixed here

1. **Create prefill, matchDay**: `fixtureToMatchDayState` doesn't set the fixture's grade, and
   the sample card's note stays in the form. `card-forms/prefill.ts` is being changed on
   `create/link-player-match-prefill`; fix it there or after.
2. **Create prefill, ladder**: no round on the ladder DTO, so the sample's "AFTER ROUND 8" stays.
   Needs the round from the API (an OpenAPI change) or a blank default.
3. **Debut / player Create prefill player linking**: handled in `create/link-player-match-prefill`.
4. **Logo / Text switch per look**: the switch is per kind. For the club kinds the classic looks
   now have a name line but the strip looks don't, so it stays off. Offering it per look (the
   editor reads the document for a name line, as the renderer now does) or adding strip-look name
   lines is a design decision.
5. **Strip looks' match result names its sponsor twice** (Bold Type, Broadcast Dark, Gold Foil,
   Neon Night, Sunset): "presented by {sponsor}" in the result plus the logo in the strip.
   Hiding the line when the logo shows is a design call.
6. **Sponsored Player announcement and sponsor cards** draw no club sponsor, and the look has no
   name line, so Text does nothing there. By design today.
7. **Ovation Match Graphics** looks: no sponsor on the result, and Portrait only (not designed at
   Story).
8. **The other stale signatures**: about 500 more layers on `main` carry a stale `sig`, mostly
   hashtags and fixture text copied between kinds and then restyled. `scripts/src/sign-bundles.ts`
   re-signs them all, but it would raise the version of about 100 bundles for no visible change,
   so it is left for a deliberate pass.
9. **Existing fit failures**: the bundle fit check fails exactly as on `main` (10 known, 9
   unlisted: Broadcast Classic, Club Kit Classic and Clubhouse teamList and set:teamLists, Club
   Kit Classic and Clubhouse countdown, Clubhouse tradingCard). None is new; the classic teamList
   overflow predates this pass.
