# Games milestone stats row: before and after

Every look's milestone design at Portrait and Story for a GAMES milestone
("200 Career Games"), drawn by the web app's render harness
(`/__card-render`, the path the server renders posts and downloads through)
with `scripts/src/milestone-career-shots.ts`. Generic sample data only: a
made-up player ("Sample Player", a grey silhouette for a photo), club
("Sample Cricket Club", placeholder crest) and sponsor (the made-up
`premiership-landscape-shots/sponsor/sample-sponsor-logo.svg`).

- `before/`: `main` at b09f97c (#723). The milestone shows three times: the
  small tier label ("200 GAMES"), the big "200 CAREER GAMES" and the tribute
  line ("200 career games"), then #720's career line under the tribute.
  (Drawn with #720's sample career: 4,812 runs, 187 wickets, 96 catches,
  142\*, 6/23.)
- `after/<look>-<size>.png`: Ash's example. The tier label is gone, the big
  number and its label stay, then the player's name, then the stats row
  (RUNS 2,454 · WKTS 4 · CTS 140 · ST 14 · HS 107\* · BB 3/49: small accent
  labels over the values, spread evenly across the card) and the premierships
  line ("PREMIERSHIPS 3").
- `after/*-long.png`: the longest figures (a keeper's five-figure career,
  12,345 runs, 1,234 wickets, 456 catches, 78 stumpings, 287\*, 10/100, 12
  premierships), as the template fit check's worst case draws them. The row is
  crowded, so BB drops and the five columns left spread evenly.
- `after/*-no-best-no-prems.png`: no high score, best bowling or
  premierships: four columns spread across the row, no premierships line.
- `after/*-text.png`: the sponsor has no logo, so the footer names it in text.
- `after/measure*.json`: every drawn stats box (card pixels) and any other
  text box it crosses. The only one is Bold Type's outlined "EPIC" at
  Portrait, the decorative backdrop the player name already sits on (as in
  #720).

## The tribute line, per look

The milestone shows at most twice. The tribute line moves up to sit under the
MILESTONE badge where the badge has room under it, and is dropped elsewhere:

| Look              | Tribute line                                          |
| ----------------- | ----------------------------------------------------- |
| Broadcast Classic | Moved: under the MILESTONE badge, as a subtitle       |
| Bold Type         | Dropped (the badge sits tight in the top corner)      |
| Broadcast Dark    | Dropped (badge in the top corner)                     |
| Club Kit          | Dropped (badge in the top corner)                     |
| Club Kit Classic  | Dropped (badge in the top corner)                     |
| Clubhouse         | Dropped (the look has no MILESTONE badge)             |
| Gold Foil         | Dropped (badge in the top corner)                     |
| Neon Night        | Dropped (badge in the top corner)                     |
| Sponsored Player  | Dropped (badge over the photo, top right)             |
| Sunset            | Dropped (the "What a career" eyebrow fills that spot) |

A games milestone with no figures at all (no row, no premierships) keeps its
tribute line where it was, under the name: still twice.

## Where the premierships line sits

Under the stats row in every look except Club Kit, whose footer rule leaves
no room under the row at either size: there it sits beside the row, on the
values' line.

## Other milestones and sizes

- Runs and wickets milestones: the same triple repeat exists there ("5000
  RUNS" over "5000 CAREER RUNS" and "5000 career runs"), so at Portrait and
  Story the tier label is left out when it names the milestone's own number
  ("5000 Runs", "10K Runs"). A named tier ("Ten Thousand Club") stays. Nothing
  else changes: no stats row, the tribute line stays where it is.
- Junior cards are unchanged at every size (no stats row, tier label and
  tribute as before).
- Square and Landscape are unchanged: every look's milestone renders at Square
  and Landscape are byte-identical to `main` (games, runs, junior, with and
  without figures, with a sponsor logo and with text). Checked on the render
  HTML against `main`'s bundles and on harness screenshots.

## Decorations that make way

- Neon Night: the glowing rule above the footer steps down onto the footer's
  own border when the stats show (as #720 did for the career line).
- Clubhouse: the two paint strokes in the bottom-left corner make way when the
  stats show (as #720 did for the career line).

Regenerate:

```
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-milestone-stats-row/after
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-milestone-stats-row/after --skip-build --long
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-milestone-stats-row/after --skip-build --no-best --no-prems
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-milestone-stats-row/after --skip-build --sponsor=text
```

(`CHROME_PATH` to a Chrome or Chromium binary, `BASE_PATH=/`. `before/` was
drawn the same way from `main`.)
