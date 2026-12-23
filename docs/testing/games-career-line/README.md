# Games milestone career line: before and after

Every look's milestone design at Portrait and Story for a GAMES milestone
("200 Career Games"), drawn by the web app's render harness
(`/__card-render`, the path the server renders posts and downloads through)
with `scripts/src/milestone-career-shots.ts`. Generic sample data only: a
made-up player ("Sample Player", a grey silhouette for a photo), club
("Sample Cricket Club", placeholder crest) and sponsor (the made-up
`premiership-landscape-shots/sponsor/sample-sponsor-logo.svg`).

The card's career figures: 4,812 runs, 187 wickets, 96 catches, high score
142\*, best bowling 6/23.

- `before/`: `main` at b6f7c8c (#718). The card has no career line; the
  figures are ignored.
- `after/<look>-<size>.png`: the career line under the tribute line,
  "4,812 runs · 187 wickets · 96 catches", in the tribute line's own type a
  size smaller. Where the design has room, a second line, "HS 142\* · BB
  6/23": Bold Type at Story, Clubhouse at Portrait and Story, Sponsored
  Player at Story. Everywhere else that line is dropped first, so nothing
  runs into the sponsor footer.
- `after/*-no-best.png`: the same card with no high score or best bowling:
  the totals line alone.
- `after/*-long.png`: the longest figures (a keeper's five-figure career,
  "12,345 runs · 1,234 wickets · 534 dismissals", "HS 287\* · BB 10/100"),
  as the template fit check's worst case draws them.
- `after/measure*.json`: every drawn career text box (card pixels) and any
  text box it crosses. The only one is Bold Type's outlined "EPIC" at
  Portrait, the decorative backdrop the tribute line and player name already
  sit on.

Two looks change one decoration, only on a games milestone that shows the
line (every other card draws exactly as before):

- Neon Night: the glowing rule above the footer steps down onto the footer's
  own top border, so the line has the room the tribute line has.
- Clubhouse: the two paint strokes in the bottom-left corner make way for the
  line (they would cross it).

Square and Landscape are unchanged: the renders of every look's milestone
design at Square and Landscape, with and without the career figures, are
byte-identical to `main` (checked in `milestone-career-line.test.ts` and
against a capture of `main`'s renders).

Regenerate:

```
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-career-line/after
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-career-line/after --skip-build --no-best
pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts --out=../docs/testing/games-career-line/after --skip-build --long
```

(`CHROME_PATH` to a Chrome or Chromium binary, `BASE_PATH=/`.)
