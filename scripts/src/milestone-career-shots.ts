/**
 * Screenshots of every look's milestone design at Portrait and Story for a
 * games milestone with its career figures (the stats row and premierships
 * line, Dec 2026; before that the career line, #720), drawn by the web app's
 * own render harness, as the server draws a card. Generic sample data only: a
 * made-up player, club and sponsor.
 *
 *   pnpm --filter @workspace/scripts exec tsx ./src/milestone-career-shots.ts \
 *     --out=../docs/testing/games-milestone-stats-row/after [--skip-build] [--no-best] \
 *     [--long] [--no-prems] [--sponsor=text] [--sizes=square,landscape]
 *
 * `--no-best` leaves out the high score and best bowling. `--long` draws the
 * longest figures (a keeper's five-figure career: 12,345 runs, 1,234
 * wickets, 456 catches, 78 stumpings, 287*, 10/100). `--no-prems` gives the
 * player no premierships. `--sponsor=text` gives the sponsor no logo, so the
 * footer names it in text. Each adds its own suffix to the file names.
 * `--sizes` draws other sizes (default Portrait and Story).
 *
 * Also measures, in the page, every text box's rectangle and reports any two
 * that overlap, and any that run into the sponsor footer.
 *
 * Chrome: `CHROME_PATH`, as the fit check finds it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "puppeteer-core";
import { REPO_ROOT, callHarness, withHarness } from "./lib/harness-browser";

const LOOKS = [
  "bold-type",
  "broadcast-dark",
  "club-kit",
  "gold-foil",
  "neon-night",
  "sunset",
  "clubhouse",
  "broadcast-classic",
  "club-kit-classic",
  "sponsored-player",
] as const;
const SIZES = ["portrait", "story"] as const;
const SIZE_HEIGHT: Record<string, number> = {
  square: 1,
  portrait: 1.25,
  story: 1920 / 1080,
  landscape: 1080 / 1920,
};
/** The width each screenshot is saved at (the card is drawn at 1080 wide). */
const SHOT_WIDTH = 432;

/** A made-up sponsor logo (not a real company), shared with the premiership shots. */
const SPONSOR_LOGO = path.join(
  REPO_ROOT,
  "docs",
  "testing",
  "premiership-landscape-shots",
  "sponsor",
  "sample-sponsor-logo.svg",
);

/** A plain stand-in player photo: a grey silhouette, no real person. */
const SILHOUETTE = `data:image/svg+xml;base64,${Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
  <rect width="800" height="1000" fill="#8a8f98"/>
  <circle cx="400" cy="330" r="170" fill="#5d626b"/>
  <path d="M110 1000 C130 700 260 560 400 560 C540 560 670 700 690 1000 Z" fill="#5d626b"/>
</svg>`,
).toString("base64")}`;

type Args = {
  out: string;
  skipBuild: boolean;
  noBest: boolean;
  long: boolean;
  noPrems: boolean;
  sponsorText: boolean;
  sizes: string[];
};

function parseArgs(argv: readonly string[]): Args {
  const get = (name: string) =>
    argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
  const out = get("out");
  if (!out) throw new Error("--out=<dir> is required");
  const sponsor = get("sponsor");
  if (sponsor !== null && sponsor !== "text") throw new Error("--sponsor must be text");
  return {
    out: path.resolve(process.cwd(), out),
    skipBuild: argv.includes("--skip-build"),
    noBest: argv.includes("--no-best"),
    long: argv.includes("--long"),
    noPrems: argv.includes("--no-prems"),
    sponsorText: sponsor === "text",
    sizes: get("sizes")?.split(",") ?? [...SIZES],
  };
}

/**
 * Every drawn text box, and the pairs that overlap or run into the footer: a
 * career box (the stats row, its columns, the premierships line, or #720's
 * career line) against any other text box that isn't part of it.
 */
const MEASURE = `(() => {
  const root = document.querySelector("#pack-still-root");
  const card = root.getBoundingClientRect();
  const ours = (id) => /^card-(career|stat|premierships)/.test(id || "");
  const boxes = [];
  for (const el of Array.from(root.querySelectorAll("[data-layer-id]"))) {
    if (el.querySelector("img") || !(el.textContent || "").trim()) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    boxes.push({ el, id: el.getAttribute("data-layer-id"), text: (el.textContent || "").trim().slice(0, 60),
      x: r.x - card.x, y: r.y - card.y, w: r.width, h: r.height });
  }
  const crosses = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const career = boxes.filter((b) => ours(b.id));
  const overlaps = [];
  for (const c of career)
    for (const b of boxes)
      if (!ours(b.id) && !c.el.contains(b.el) && !b.el.contains(c.el) && crosses(c, b))
        overlaps.push([c.id, b.id]);
  const strip = ({ el, ...rest }) => rest;
  return { height: card.height, career: career.map(strip), overlaps };
})()`;

async function shot(page: Page, selector: string, size: string): Promise<Buffer> {
  const el = await page.$(selector);
  const png = Buffer.from(await el!.screenshot({ type: "png" })).toString("base64");
  const h = Math.round(SHOT_WIDTH * (SIZE_HEIGHT[size] ?? 1));
  const html = `<!doctype html><html><body style="margin:0"><img src="data:image/png;base64,${png}" style="display:block;width:${SHOT_WIDTH}px;height:${h}px"></body></html>`;
  await page.setContent(html, { waitUntil: "load" });
  const img = await page.$("img");
  return Buffer.from(await img!.screenshot({ type: "png" }));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.out, { recursive: true });
  const report: Record<string, unknown> = {};
  const sponsorName = args.sponsorText ? "Sample Sports Physiotherapy" : "Sample Sponsor Co";
  const sponsorLogo = args.sponsorText
    ? ""
    : `data:image/svg+xml;base64,${readFileSync(SPONSOR_LOGO).toString("base64")}`;
  const suffix = [
    args.noBest ? "-no-best" : "",
    args.long ? "-long" : "",
    args.noPrems ? "-no-prems" : "",
    args.sponsorText ? "-text" : "",
  ].join("");
  const career = args.long
    ? {
        careerRuns: 12345,
        careerWickets: 1234,
        careerCatches: 456,
        careerStumpings: 78,
        careerHighScore: "287*",
        careerBestBowling: "10/100",
        careerPremierships: 12,
        careerPremiershipList: "A Grade 2019/20 · A Grade 2018/19 · B Grade 2015/16",
      }
    : {
        careerRuns: 2454,
        careerWickets: 4,
        careerCatches: 140,
        careerStumpings: 14,
        careerHighScore: "107*",
        careerBestBowling: "3/49",
        careerPremierships: 3,
        careerPremiershipList: "A Grade 2019/20 · A Grade 2016/17 · B Grade 2012/13",
      };
  await withHarness({ skipBuild: args.skipBuild }, async (session) => {
    for (const look of LOOKS) {
      const file = path.join(REPO_ROOT, "lib", "template-bundles", look, "milestone.json");
      const { document } = JSON.parse(readFileSync(file, "utf8")) as { document: unknown };
      for (const size of args.sizes) {
        const page = await session.openPage();
        const meta = await callHarness<{ selector: string }>(page, "renderStill", {
          input: {
            kind: "milestone",
            playerName: "Sample Player",
            tierLabel: "200 Games",
            tierIndex: 3,
            milestoneLabel: "Career Games",
            currentValue: 200,
            threshold: 200,
            headline: "200 career games",
            photoUrl: SILHOUETTE,
            shirtNumber: "23",
            ...career,
            ...(args.noBest ? { careerHighScore: null, careerBestBowling: null } : {}),
            ...(args.noPrems ? { careerPremierships: null, careerPremiershipList: null } : {}),
          },
          options: {
            size,
            sponsorsOn: true,
            junior: false,
            packId: "blank",
            adjustments: document,
            data: {
              brand: {
                name: "Sample Cricket Club",
                tagline: "Est. 1984",
                logoUrl: "/placeholder-club-logo.svg",
              },
              hashtag: "#SampleCC",
              presentingSponsorName: sponsorName,
              sponsors: [{ name: sponsorName, logoUrl: sponsorLogo }],
              photoUrl: SILHOUETTE,
            },
          },
        });
        report[`${look}/${size}`] = await page.evaluate(MEASURE);
        const png = await shot(page, meta.selector, size);
        const name = `${look}-${size}${suffix}.png`;
        writeFileSync(path.join(args.out, name), png);
        process.stderr.write(`[shots] ${name} ${png.length} bytes\n`);
        await page.browserContext().close();
      }
    }
  });
  writeFileSync(
    path.join(args.out, `measure${suffix}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
