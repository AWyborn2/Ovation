# Premiership team photo band: before and after

Every look's premiership design at Portrait and Story, drawn by the web app's
render harness (`/__card-render`, the path the server renders posts and
downloads through) with `sample-team-photo-3x2.jpg`: a synthetic 3:2 squad of
15 numbered blocks in two rows with a magenta border, so any crop shows (and
`sample-team-photo-4x3.jpg`, the same at 4:3). Neither is a real club photo. Club name, crest and sponsor are placeholders.

- `before/`: `main` at 9353c9c. The photo is cropped into a tall right-hand
  panel (or a short top strip, or a faint background), so most of the squad is
  lost.
- `after/`: the band as it is now (Fill band, the default since the band
  fill follow-up). The team photo fills a band across the card (1080 x 600
  px at both sizes, about 1.8:1; Gold Foil's sits inside its frame),
  cropped to fill (`photoFit: "cover"`), with its edges faded into the page
  (`photoFade`: Soft, 12% each side; 20% at the bottom on the dark looks).
  A photo nobody moved centres on its focus box when it has one; with none
  it sits a little above the middle (`photoAnchor`, 40% down), so a crop
  loses 40% of what it cuts off the top and 60% off the bottom, and faces
  stay in. A focus box too tall for the band is cut the same way. PREMIERS,
  season and grade, competition, result and Player of the final sit above
  and below the band. At Story the extra height goes to bigger type and
  spacing.
- `after/*-fit-whole.png`: the same with Edit → Photo set to "Fit whole
  photo": the whole photo over a blurred, darkened copy of itself (#708's
  look, still offered).
- `after/*-4x3.png`: `sample-team-photo-4x3.jpg`, a synthetic 4:3 squad with
  the back row's heads high in the frame (20% down). The band crops a 4:3
  photo top and bottom; the heads stay clear of the top fade.
  `after/*-4x3-centred.png` draws the same band without its anchor (a
  centred crop), for comparison: the back row's headbands go under the
  fade.
- `after/*-no-photo.png`: no team photo. The club crest, ghosted, sits where
  the band would be.
- `after/measure*.json`: measured in the browser for each card: the photo's
  fit and frame, whether a blurred backfill is drawn, for a filled band the
  share of the photo cropped off the top and bottom (3:2: 6.7% and 10%; 4:3:
  10.4% and 15.6%, or 13% and 13% centred), and any text box that crosses
  the middle 80% of the band (none).

| Look              | Portrait                         | Story                         |
| ----------------- | -------------------------------- | ----------------------------- |
| Bold Type         | `bold-type-portrait.png`         | `bold-type-story.png`         |
| Broadcast Dark    | `broadcast-dark-portrait.png`    | `broadcast-dark-story.png`    |
| Club Kit          | `club-kit-portrait.png`          | `club-kit-story.png`          |
| Gold Foil         | `gold-foil-portrait.png`         | `gold-foil-story.png`         |
| Neon Night        | `neon-night-portrait.png`        | `neon-night-story.png`        |
| Sunset            | `sunset-portrait.png`            | `sunset-story.png`            |
| Clubhouse         | `clubhouse-portrait.png`         | `clubhouse-story.png`         |
| Broadcast Classic | `broadcast-classic-portrait.png` | `broadcast-classic-story.png` |
| Club Kit Classic  | `club-kit-classic-portrait.png`  | `club-kit-classic-story.png`  |

The same names are in `before/` and `after/`; `after/` also has each with
`-fit-whole`, `-4x3`, `-4x3-centred` and `-no-photo`. Screenshots are scaled
to 432 px wide and reduced to 256 colours.

To draw them again (Chrome from `CHROME_PATH`):

```sh
BASE_PATH=/ pnpm --filter @workspace/scripts exec tsx ./src/premiership-band-shots.ts \
  --out=../docs/testing/premiership-landscape-shots/after [--skip-build] [--no-photo] \
  [--photo=4x3] [--centred] [--fit=contain]
```
