/**
 * Screenshots of every look's premiership design at Portrait and Story with a
 * synthetic 3:2 team photo (plan: premiership landscape team photo band), drawn
 * by the web app's own render harness, as the server draws a card. Also checks,
 * in the browser, that the whole photo is on the card and that no text box
 * crosses the middle 80% of it.
 *
 *   pnpm --filter @workspace/scripts exec tsx ./src/premiership-band-shots.ts \
 *     --out=../docs/testing/premiership-landscape-shots/after [--skip-build] [--no-photo] \
 *     [--sponsor=logo|text]
 *
 * `--sponsor=logo` gives the card a made-up sponsor with a dark logo
 * (`sponsor/sample-sponsor-logo.svg`); `--sponsor=text` the same sponsor with
 * no logo, so the footer names it in text. Without it the sponsor is the
 * placeholder crest, as before.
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
] as const;
const SIZES = ["portrait", "story"] as const;
/** The width each screenshot is saved at (the card is drawn at 1080 wide). */
const SHOT_WIDTH = 432;

const PHOTO = path.join(
  REPO_ROOT,
  "docs",
  "testing",
  "premiership-landscape-shots",
  "sample-team-photo-3x2.jpg",
);

/** A made-up sponsor logo (not a real company): dark ink on a clear ground. */
const SPONSOR_LOGO = path.join(
  REPO_ROOT,
  "docs",
  "testing",
  "premiership-landscape-shots",
  "sponsor",
  "sample-sponsor-logo.svg",
);

type SponsorMode = "placeholder" | "logo" | "text";
type Args = { out: string; skipBuild: boolean; noPhoto: boolean; sponsor: SponsorMode };

function parseArgs(argv: readonly string[]): Args {
  const get = (name: string) =>
    argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
  const out = get("out");
  if (!out) throw new Error("--out=<dir> is required");
  const sponsor = (get("sponsor") ?? "placeholder") as SponsorMode;
  if (!["placeholder", "logo", "text"].includes(sponsor))
    throw new Error("--sponsor must be logo or text");
  return {
    sponsor,
    out: path.resolve(process.cwd(), out),
    skipBuild: argv.includes("--skip-build"),
    noPhoto: argv.includes("--no-photo"),
  };
}

/** Where the photo sits and which text boxes cross its middle 80%, measured in the page. */
const MEASURE = `(() => {
  const root = document.querySelector("#pack-still-root");
  const card = root.getBoundingClientRect();
  const imgs = Array.from(root.querySelectorAll("[data-layer-id] img"));
  const photo = imgs.find((i) => i.getAttribute("data-photo") === "fit") ||
    imgs.find((i) => !i.hasAttribute("data-photo-backfill") && i.style.objectPosition);
  if (!photo) return { photo: null, crossings: [] };
  const box = photo.getBoundingClientRect();
  const nw = photo.naturalWidth, nh = photo.naturalHeight;
  const fit = getComputedStyle(photo).objectFit;
  let r = { x: box.x, y: box.y, w: box.width, h: box.height };
  if (fit === "contain" && nw && nh) {
    const s = Math.min(box.width / nw, box.height / nh);
    const w = nw * s, h = nh * s;
    r = { x: box.x + (box.width - w) / 2, y: box.y + (box.height - h) / 2, w, h };
  }
  const shown = {
    x: Math.max(r.x, card.x), y: Math.max(r.y, card.y),
    r: Math.min(r.x + r.w, card.x + card.width), b: Math.min(r.y + r.h, card.y + card.height),
  };
  const mid = { x: r.x + r.w * 0.1, y: r.y + r.h * 0.1, r: r.x + r.w * 0.9, b: r.y + r.h * 0.9 };
  const crossings = [];
  for (const el of Array.from(root.querySelectorAll("[data-layer-id]"))) {
    if (el.querySelector("img") || !(el.textContent || "").trim()) continue;
    const t = el.getBoundingClientRect();
    if (t.right > mid.x && t.x < mid.r && t.bottom > mid.y && t.y < mid.b)
      crossings.push(el.getAttribute("data-layer-id"));
  }
  return {
    photo: { fit, image: r, wholeWidthShown: shown.x <= r.x + 1 && shown.r >= r.x + r.w - 1 },
    crossings,
  };
})()`;

async function shot(page: Page, selector: string, size: string): Promise<Buffer> {
  const el = await page.$(selector);
  const png = Buffer.from(await el!.screenshot({ type: "png" })).toString("base64");
  const h = size === "story" ? Math.round((SHOT_WIDTH * 1920) / 1080) : SHOT_WIDTH * 1.25;
  const html = `<!doctype html><html><body style="margin:0"><img src="data:image/png;base64,${png}" style="display:block;width:${SHOT_WIDTH}px;height:${h}px"></body></html>`;
  await page.setContent(html, { waitUntil: "load" });
  const img = await page.$("img");
  return Buffer.from(await img!.screenshot({ type: "png" }));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.out, { recursive: true });
  const photo = `data:image/jpeg;base64,${readFileSync(PHOTO).toString("base64")}`;
  const report: Record<string, unknown> = {};
  // A longer name without a logo, so the text footer is tested at length.
  const sponsorName = {
    placeholder: "Sample Sponsor",
    logo: "Sample Sponsor Co",
    text: "Sample Sports Physiotherapy",
  }[args.sponsor];
  const sponsorLogo =
    args.sponsor === "placeholder"
      ? "/placeholder-club-logo.svg"
      : args.sponsor === "logo"
        ? `data:image/svg+xml;base64,${readFileSync(SPONSOR_LOGO).toString("base64")}`
        : "";
  const suffix = `${args.noPhoto ? "-no-photo" : ""}${args.sponsor === "placeholder" ? "" : `-${args.sponsor}`}`;
  await withHarness({ skipBuild: args.skipBuild }, async (session) => {
    for (const look of LOOKS) {
      const file = path.join(REPO_ROOT, "lib", "template-bundles", look, "premiership.json");
      const { document } = JSON.parse(readFileSync(file, "utf8")) as { document: unknown };
      for (const size of SIZES) {
        const page = await session.openPage();
        const teamPhoto = args.noPhoto ? null : photo;
        const meta = await callHarness<{ selector: string }>(page, "renderStill", {
          input: {
            kind: "premiership",
            grade: "A Grade",
            year: 2025,
            competition: "Sample Association A Grade Two Day",
            result: "Sample CC 8/245 def Riverside 187",
            mom: "J. Citizen",
            headline: "PREMIERS",
            ...(teamPhoto ? { teamPhotoUrl: teamPhoto } : {}),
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
              photoUrl: teamPhoto,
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
  const reportName = `measure${suffix}.json`;
  writeFileSync(path.join(args.out, reportName), `${JSON.stringify(report, null, 2)}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
