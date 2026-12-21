# Premiership team photo band: before and after

Every look's premiership design at Portrait and Story, drawn by the web app's
render harness (`/__card-render`, the path the server renders posts and
downloads through) with `sample-team-photo-3x2.jpg`: a synthetic 3:2 squad of
15 numbered blocks in two rows with a magenta border, so any crop shows. It is
not a real club photo. Club name, crest and sponsor are placeholders.

- `before/`: `main` at 9353c9c. The photo is cropped into a tall right-hand
  panel (or a short top strip, or a faint background), so most of the squad is
  lost.
- `after/`: this branch. The photo is a band across the card (1080 x 600 px at
  both sizes), drawn whole (`photoFit: "contain"`) over a blurred, darkened copy
  of itself, with its edges faded into the page (`photoFade`: Soft, 12% each
  side; 20% at the bottom on the dark looks). PREMIERS, season and grade,
  competition, result and Player of the final sit above and below the band.
  At Story the extra height goes to bigger type and spacing.
- `after/*-no-photo.png`: no team photo. The club crest, ghosted, sits where
  the band would be.
- `after/measure.json`: measured in the browser for each card: the photo's
  fit and rect, whether its whole width is on the card, and any text box that
  crosses the middle 80% of the photo (none).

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
`-no-photo`. Screenshots are scaled to 432 px wide and reduced to 256 colours.

To draw them again (Chrome from `CHROME_PATH`):

```sh
BASE_PATH=/ pnpm --filter @workspace/scripts exec tsx ./src/premiership-band-shots.ts \
  --out=../docs/testing/premiership-landscape-shots/after [--skip-build] [--no-photo]
```
