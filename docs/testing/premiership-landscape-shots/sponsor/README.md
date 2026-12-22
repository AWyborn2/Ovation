# Premiership footer sponsor: before and after

Every look's premiership design at Portrait and Story, drawn by the web app's
render harness (`/__card-render`) with the sample team photo, a club with one
sponsor, and that sponsor as its presenting sponsor.

- `*-logo.png`: the sponsor has a logo, `sample-sponsor-logo.svg`. It is made
  up (not a real company): dark ink on a clear ground, so it needs the light
  tile on a dark card.
- `*-text.png`: the same sponsor with no logo, named "Sample Sports
  Physiotherapy" to try a longer name.
- `footers-<size>-<logo|text>.png`: the bottom 14% of all nine looks stacked,
  in the order of the table below, for comparing the footers side by side.

`before/` is `main` at edfa9d3: with a logo or without, the footer names the
sponsor in text ("Season proudly supported by ..."). Only Club Kit drew the
logo, on a fixed white box.

`after/` is this branch: with a logo, the footer reads "Season supported by"
beside the logo on its tile, as the other card kinds draw a sponsor. The tile
is the look's sponsor plate (`--accent-ink`), drawn light and hugging the logo.
Without a logo the footer names the sponsor in text, as before (Club Kit now
does this too). Square and Landscape are unchanged.

| Look              | Portrait                                | Story                                |
| ----------------- | --------------------------------------- | ------------------------------------ |
| Bold Type         | `bold-type-portrait-<mode>.png`         | `bold-type-story-<mode>.png`         |
| Broadcast Dark    | `broadcast-dark-portrait-<mode>.png`    | `broadcast-dark-story-<mode>.png`    |
| Club Kit          | `club-kit-portrait-<mode>.png`          | `club-kit-story-<mode>.png`          |
| Gold Foil         | `gold-foil-portrait-<mode>.png`         | `gold-foil-story-<mode>.png`         |
| Neon Night        | `neon-night-portrait-<mode>.png`        | `neon-night-story-<mode>.png`        |
| Sunset            | `sunset-portrait-<mode>.png`            | `sunset-story-<mode>.png`            |
| Clubhouse         | `clubhouse-portrait-<mode>.png`         | `clubhouse-story-<mode>.png`         |
| Broadcast Classic | `broadcast-classic-portrait-<mode>.png` | `broadcast-classic-story-<mode>.png` |
| Club Kit Classic  | `club-kit-classic-portrait-<mode>.png`  | `club-kit-classic-story-<mode>.png`  |

`<mode>` is `logo` or `text`. Screenshots are scaled to 432 px wide and
reduced to 256 colours.

To draw them again (Chrome from `CHROME_PATH`):

```sh
BASE_PATH=/ pnpm --filter @workspace/scripts exec tsx ./src/premiership-band-shots.ts \
  --out=../docs/testing/premiership-landscape-shots/sponsor/after --sponsor=logo
BASE_PATH=/ pnpm --filter @workspace/scripts exec tsx ./src/premiership-band-shots.ts \
  --out=../docs/testing/premiership-landscape-shots/sponsor/after --sponsor=text --skip-build
```
