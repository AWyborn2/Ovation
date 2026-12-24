import type {
  PackCardTemplate,
  PackDesignEntry,
  PackSponsorVariant,
  PackTemplateField,
  PackTemplateRepeat,
} from "../types";
import { BROADCAST_DARK_PACK } from "../broadcast-dark";
import {
  clubHeaderFields,
  logoField,
  photoField,
  repeatField,
  slot,
  sponsorsOff,
  sponsorsOn,
  textField,
} from "../shared";
import { shirtNumberBadge, shirtNumberField, treatedPhoto, withShirtNumber } from "../skeleton-kit";
import {
  ckCard,
  ckFormats,
  headerCrest,
  isTall,
  type CkFooter,
  type CkFormat,
  type FrameDepth,
} from "./card";
import {
  C,
  background,
  supportedBy,
  tricolourRule,
  CK_COND,
  CK_MONO,
  CK_SANS,
  cq,
  display,
  eyebrow,
  gfPanel,
  gradeRow,
  juniorRow,
  leaderRow,
  meta,
  premStars,
  scoreBars,
  statCell,
  tradingFrame,
  tricolourDash,
  twoLineTitle,
  xiList,
  xiRow,
  xiScaled,
} from "./parts";

/**
 * Characters a name box holds at full size, per card size, measured in the
 * browser (ADR-010 P1 name fit). Square Club Kit cards set their lists in a
 * narrow column beside the photo, so they hold far fewer.
 */
const nameFit = (f: string, square: number, other: number) => (f === "square" ? square : other);

/**
 * Club Kit designs — one per kind (plus the Runs / Wickets / Catches /
 * Dismissals leader presets), each the handoff's body for that kind (§5) on
 * the Club Kit card (§2–§4).
 *
 * Field keys come from the Broadcast Dark reference design for the same kind
 * (field-key parity, `pack-lint.test.ts`): a design declares exactly the
 * reference fields its markup uses, plus the few Club Kit extras allowlisted
 * there (`clubMonogram`, a frame `photo` on kinds whose reference has none,
 * `clubHashtag` for the hashtag block, `resultWord` for the WIN / RESULT
 * headline).
 */

const u = cq;

/** Header + footer fields every Club Kit-only design declares. */
const HEADER_FIELDS: PackTemplateField[] = [
  ...clubHeaderFields(),
  textField("clubHashtag", "Club hashtag", "#YOURCLUB"),
  textField("sponsorPresentedBy", "Presented-by sponsor", "Your Sponsor"),
];

/** Extra (non-reference) field definitions Club Kit may declare. */
const EXTRA_FIELDS: Record<string, PackTemplateField> = {
  clubMonogram: textField("clubMonogram", "Club monogram (no crest)", "YC"),
  photo: photoField("photo", "Frame photo", "Club photo"),
  grade: textField("grade", "Grade / team", ""),
  clubHashtag: textField("clubHashtag", "Club hashtag", "#YOURCLUB"),
  resultWord: textField("resultWord", "Result headline", "WIN"),
  setMarker: textField("setMarker", "Set page marker", ""),
  rowScale: textField("rowScale", "Set row size", "1"),
  // The footer's sponsor-name fallback (shown only when there are no logos).
  sponsorPresentedBy: textField("sponsorPresentedBy", "Presented-by sponsor", "Your Sponsor"),
  // Match result score bars: the logo stands in for the name (bound empty
  // when there's a logo), and the logo badge shows only when there is one.
  "club.barName": textField("club.barName", "Club name on score bar", ""),
  "opposition.barName": textField("opposition.barName", "Opposition name on score bar", ""),
  "club.logoDisplay": textField("club.logoDisplay", "Club logo shown", "flex"),
  "opposition.logoDisplay": textField("opposition.logoDisplay", "Opposition logo shown", "flex"),
  // Starting XI: the match set out in parts (the reference design runs them
  // together in `gradeRound` / `venueDateTime`).
  roundLabel: textField("roundLabel", "Round", "ROUND 3"),
  opponent: textField("opponent", "Opponent", "MARINERS"),
  venue: textField("venue", "Venue", "RUSHTON PARK"),
  date: textField("date", "Date", "SAT 8 NOV"),
  startTime: textField("startTime", "Start time", "12:30 PM"),
  // Team List: Club Kit still shows the competition line, which Broadcast
  // Dark's single-column lineup dropped for an explicit round label.
  competitionLine: textField(
    "competitionLine",
    "Competition line",
    "PREMIER T20 · ROUND 3 · vs MARINERS",
  ),
};

/**
 * Row fields Club Kit binds that the reference row may not declare: its Team
 * Lists show the bare surname where Broadcast Dark shows initial + surname.
 */
const EXTRA_ROW_FIELDS: Record<string, PackTemplateField[]> = {
  players: [textField("surname", "Surname", "MANUEL")],
};

/** A set's row unit: card cqmin scaled by the set's density (`--rs`, from `{{rowScale}}`). */
const r = (n: number) => `calc(${n}cqmin * var(--rs,1))`;

function fieldUsed(field: PackTemplateField, html: string): boolean {
  if (field.type === "text") return html.includes(`{{${field.key}}}`);
  if (field.type === "repeat") return html.includes(`data-repeat="${field.key}"`);
  return html.includes(`data-slot="${field.key}"`);
}

interface DesignSpec {
  kind: string;
  designKey: string;
  name: string;
  categoryPreset?: PackDesignEntry["categoryPreset"];
  /** Reference preset to take fields from (defaults to `categoryPreset`). */
  refPreset?: PackDesignEntry["categoryPreset"];
  build: (f: CkFormat) => string;
  /** Row fields added to a reference repeat, by repeat key. */
  rowExtras?: Record<string, PackTemplateField[]>;
  /**
   * Club Kit-only kinds (no Broadcast Dark design to take fields from): the
   * design's own field list and repeats.
   */
  own?: { fields: PackTemplateField[]; repeats?: PackTemplateRepeat[] };
  /** A balanced card set's cover for this kind. */
  role?: "cover";
}

function referenceFor(kind: string, preset?: string) {
  const ref = BROADCAST_DARK_PACK.designs.find(
    (d) => d.kind === kind && (preset ? d.categoryPreset === preset : true),
  );
  if (!ref) throw new Error(`Club Kit: no reference design for ${kind}/${preset ?? "-"}`);
  return ref.template;
}

function design(spec: DesignSpec): PackDesignEntry {
  const formats = ckFormats(spec.build);
  const html = Object.values(formats).join("\n");
  const ref = spec.own
    ? { fields: [...spec.own.fields, ...HEADER_FIELDS], repeats: spec.own.repeats }
    : referenceFor(spec.kind, spec.refPreset ?? spec.categoryPreset);
  const refKeys = new Set(ref.fields.map((f) => f.key));
  const fields: PackTemplateField[] = [
    ...ref.fields.filter((f) => fieldUsed(f, html)),
    ...Object.values(EXTRA_FIELDS).filter((f) => !refKeys.has(f.key) && fieldUsed(f, html)),
  ];
  const repeats: PackTemplateRepeat[] | undefined = ref.repeats
    ?.filter((r) => html.includes(`data-repeat="${r.key}"`))
    .map((r) => ({
      ...r,
      maxRows: Math.max(r.maxRows, 12),
      // Only the row fields this design renders (a reference-only row field
      // would otherwise be declared but unused).
      fields: [
        ...r.fields,
        ...(spec.rowExtras?.[r.key] ?? []),
        ...(EXTRA_ROW_FIELDS[r.key] ?? []).filter((f) => !r.fields.some((x) => x.key === f.key)),
      ].filter((f) => html.includes(`{{row.${f.key}}}`)),
    }));
  const sponsorVariants: PackSponsorVariant[] = [];
  if (html.includes('data-sponsors="on"')) sponsorVariants.push("on");
  if (html.includes('data-sponsors="off"')) sponsorVariants.push("off");
  const template: PackCardTemplate = {
    kind: spec.kind,
    designKey: spec.designKey,
    name: spec.name,
    formats,
    fields,
    ...(repeats && repeats.length ? { repeats } : {}),
    sponsorVariants,
  };
  return {
    designKey: spec.designKey,
    kind: spec.kind,
    ...(spec.categoryPreset ? { categoryPreset: spec.categoryPreset } : {}),
    ...(spec.role ? { role: spec.role } : {}),
    template,
  };
}

const NAME_FOOTER: CkFooter = { hashtag: "clubHashtag", sponsors: "logos" };
const LOGO_FOOTER: CkFooter = { hashtag: "hashtags", sponsors: "logos", off: true };

/** Hero number size by format (milestone-style numerals, handoff §4). */
const heroSize = (f: CkFormat, tall: number, flat: number) => (isTall(f) ? tall : flat);

function card(
  f: CkFormat,
  chip: string,
  body: string,
  footer: CkFooter,
  photo: string | undefined = "photo",
  depth: FrameDepth = "hero",
): string {
  return ckCard({ format: f, chip, photo, depth, body, footer });
}

const col = (inner: string, gap = 0) =>
  `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:${gap}cqmin;width:100%;min-width:0">${inner}</div>`;

// ---------------------------------------------------------------------------
// The eight handoff kinds
// ---------------------------------------------------------------------------

const matchResult = design({
  kind: "matchSummary",
  designKey: "match-result",
  name: "Match Result",
  build: (f) =>
    card(
      f,
      "SCORECARD",
      col(
        eyebrow(u, "{{matchTitle}}") +
          // WIN / RESULT / DRAW / NO RESULT: sized to the word so a longer
          // one shrinks rather than running off the card.
          `<div data-fit="${f === "square" ? 4 : 6}" style="font-family:${CK_COND};font-weight:900;font-size:calc(${u(f === "landscape" ? 20 : 24)} * var(--fit,1));line-height:.8;text-transform:uppercase;white-space:nowrap;overflow:hidden;color:${C.pt};margin-top:1cqmin">{{resultWord}}</div>` +
          `<div style="width:100%;margin-top:2.4cqmin">` +
          scoreBars(
            u,
            {
              name: "{{club.barName}}",
              score: "{{club.score}}",
              overs: "{{club.oversLabel}}",
              logo: "club",
            },
            {
              name: "{{opposition.barName}}",
              score: "{{opposition.score}}",
              overs: "{{opposition.oversLabel}}",
              logo: "opposition",
            },
            // Square leaves the narrowest column beside the slash: each bar
            // stacks, so the name gets the bar's full width.
            f === "square" ? 15 : f === "landscape" ? 12 : 16,
            f === "square",
          ) +
          `</div>` +
          `<div style="font-family:${CK_COND};font-weight:700;font-size:4.2cqmin;line-height:1.05;text-transform:uppercase;margin-top:2.4cqmin">{{result}}</div>` +
          `<div style="font-family:${CK_SANS};font-weight:700;font-size:2cqmin;line-height:1.35;margin-top:1cqmin;color:${C.chalk}">{{club.performers}}</div>`,
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

const milestone = design({
  kind: "milestone",
  designKey: "milestone",
  name: "Player Milestone",
  build: (f) =>
    card(
      f,
      "MILESTONE",
      col(
        eyebrow(u, "{{tierLabel}}") +
          display(
            u,
            "{{currentValue}}",
            heroSize(f, 30, 23),
            `;line-height:.82;letter-spacing:-.01em;color:${C.pt}`,
          ) +
          `<div style="display:flex;align-items:center;gap:2cqmin;margin-top:1.4cqmin">${tricolourDash(u)}${display(u, "{{milestoneLabel}}", 6, "", 800)}</div>` +
          withShirtNumber(display(u, "{{playerName}}", 9, ";line-height:.9;margin-top:2.4cqmin")) +
          meta(u, "{{headline}}", ";margin-top:1.6cqmin;max-width:100%"),
      ),
      NAME_FOOTER,
    ),
});

function leadersDesign(
  preset: "Runs" | "Wickets" | "Catches" | "Dismissals",
  refPreset: "Runs" | "Wickets",
) {
  const slug = preset.toLowerCase();
  return design({
    kind: "clubLeaderboard",
    designKey: `club-leaderboard-${slug}`,
    name: `Club Leaders — ${preset}`,
    categoryPreset: preset,
    refPreset,
    rowExtras: { leaders: [textField("barPct", "Bar length (%)", "100")] },
    build: (f) => {
      const max = f === "landscape" ? 5 : f === "story" ? 8 : 6;
      const rows =
        leaderRow(
          u,
          true,
          {
            rank: "{{row.gradeLabel}}",
            name: "{{row.playerName}}",
            value: "{{row.value}}",
            pct: "{{row.barPct}}%",
          },
          ' data-repeat-variant="top"',
        ) +
        leaderRow(u, false, {
          rank: "{{row.gradeLabel}}",
          name: "{{row.playerName}}",
          value: "{{row.value}}",
          pct: "{{row.barPct}}%",
        });
      return card(
        f,
        "{{category}}",
        col(
          eyebrow(u, "{{subtitle}} · {{season}}", C.chalk2) +
            display(u, "{{title}}", 10, `;line-height:.88;margin-top:1cqmin`) +
            `<div data-repeat="leaders" data-repeat-max="${max}" style="width:100%;margin-top:1.6cqmin">${rows}</div>`,
        ),
        { hashtag: "clubHashtag", sponsors: "logos", off: true },
        "photo",
        "list",
      );
    },
  });
}

/** A Match Day panel's optional one-line note, dropped when `key` is empty (P5). */
function ckDataLine(key: string, label: string, value: string, dot = false): string {
  return (
    `<div data-drop-if-field="${key}" data-content-line="${key}" style="display:flex;align-items:center;gap:1cqmin;margin-top:.8cqmin;min-width:0;font-family:${CK_SANS};font-size:${u(2.2)};line-height:1.3;color:${C.chalk}">` +
    (dot
      ? `<span style="flex:none;width:${u(1.2)};height:${u(1.2)};border-radius:50%;background:${C.p}"></span>`
      : `<span style="flex:none;font-family:${CK_MONO};font-weight:600;font-size:${u(1.6)};letter-spacing:.18em;color:${C.pt}">${label}</span>`) +
    `<span style="flex:1;min-width:0;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${value}</span>` +
    `</div>`
  );
}

const matchDay = design({
  kind: "matchDay",
  designKey: "match-day",
  name: "Game Day",
  build: (f) =>
    card(
      f,
      "GAME DAY",
      col(
        // An unknown or switched-off round drops with its separator (ADR-010).
        eyebrow(u, '{{date}}<span data-drop-if-field="roundLabel"> · {{roundLabel}}</span>') +
          meta(u, "GAME DAY", ";margin-top:1cqmin") +
          `<div data-match-day-heading="1">` +
          display(
            u,
            "{{grade}}",
            f === "portrait" ? 12 : 14,
            ";line-height:.95;overflow-wrap:anywhere",
          ) +
          `</div>` +
          `<div style="width:100%;margin-top:2cqmin;padding:1.5cqmin;background:${C.panel}">` +
          `<div style="display:flex;justify-content:space-between;gap:1cqmin;margin-bottom:1cqmin">` +
          meta(u, "{{homeAway}}") +
          display(u, "{{startTime}}", 3.2) +
          `</div>` +
          `<div style="display:flex;align-items:center;gap:1.5cqmin;min-width:0">` +
          display(u, "v", 3.8, ";line-height:1.05;flex:none") +
          `<div data-drop-if-empty="opposition.logo" style="width:7cqmin;height:7cqmin;flex:none">${slot("opposition.logo", "logo")}</div>` +
          // The shared name fit: shrink, then two lines, then "…" (never mid-word).
          `<div data-fit="${nameFit(f, 15, 30)}" style="flex:1;min-width:0;font-family:${CK_COND};font-weight:900;font-size:calc(${u(3.8)} * var(--fit,1));line-height:1.05;text-transform:uppercase;color:${C.chalk};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{opposition.name}}</div>` +
          `</div>` +
          meta(u, "{{venue}}", ";margin-top:.8cqmin;overflow-wrap:anywhere") +
          // Optional data (ADR-010 P5), one line each; empty lines drop out.
          ckDataLine(
            "ladder.club",
            "LADDER",
            '{{ladder.club}}<span data-drop-if-field="ladder.opposition"> v {{ladder.opposition}}</span>',
          ) +
          ckDataLine("lastMeeting", "LAST MET", "{{lastMeeting}}") +
          ckDataLine("milestoneWatch", "", "{{milestoneWatch}}", true) +
          `</div>`,
      ),
      { ...LOGO_FOOTER, largeLogos: true },
      "photo",
      "list",
    ),
});

const teamList = design({
  kind: "teamList",
  designKey: "team-list",
  name: "Team Selection",
  build: (f) =>
    card(
      f,
      "TEAM LIST{{setMarker}}",
      col(
        eyebrow(u, "{{gradeRound}} · {{competitionLine}}") +
          `<div data-team-grade="1" style="font-family:${CK_COND};font-weight:900;font-size:12cqmin;line-height:.95;text-transform:uppercase;color:${C.pt};margin-top:1cqmin;width:100%;height:12cqmin;overflow-wrap:anywhere">{{gradeHeading}}</div>` +
          meta(u, "{{venueDateTime}}", ";margin-top:.8cqmin") +
          `<div style="width:100%;margin-top:1.6cqmin">` +
          // Designed for 12 (6 a column); 13 or 14 compress (ADR-009).
          xiList(
            xiScaled(u),
            xiRow(
              xiScaled(u),
              {
                n: "{{row.number}}",
                name: "{{row.surname}}",
                tag: `({{row.role}})`,
                os: "{{row.os}}",
              },
              true,
            ),
            ' data-repeat="players" data-repeat-max="14" data-repeat-compress="12" data-xi-fit="1"',
            true,
            "var(--xi-rows,6)",
          ) +
          `</div>`,
      ),
      LOGO_FOOTER,
      "squadPhoto",
      "list",
    ),
});

/** A badge chip on a Starting XI row; `cleanupEmptyBadges` drops it when its value is empty. */
const supportedByLabel = supportedBy(u, "PROUDLY SUPPORTED BY");

const xiBadge = (text: string, bg: string, ink: string, size: number) => {
  // Scales with the list's rows (`--xi-scale`, set only above 12).
  const xu = xiScaled(u);
  return `<span data-badge="1" style="flex:none;font-family:${CK_COND};font-weight:800;font-size:${xu(size)};line-height:1;letter-spacing:.06em;padding:${xu(0.5)} ${xu(0.9)};background:${bg};color:${ink}">${text}</span>`;
};

/**
 * Starting XI: the player photo down the left with the match under it, the
 * numbered XI on a dark panel down the right, and one sponsor logo. Each team
 * of a round set is one of these, so its own sponsor (sponsor per team) is
 * the only logo on it.
 */
const startingXi = design({
  kind: "teamList",
  designKey: "starting-xi",
  name: "Starting XI",
  rowExtras: { players: [textField("debut", "Debut badge", "")] },
  build: (f) => {
    const tall = isTall(f);
    // Row height and type from the room the format gives the list, compressed
    // for a side of 13 or 14 (`--xi-scale`, set by the renderer above 12).
    const k = { square: 1, portrait: 1.12, story: 1.3, landscape: 0.92 }[f];
    const ku = (n: number) => xiScaled(u)(+(n * k).toFixed(2));
    const left = f === "landscape" ? "50%" : tall ? "44%" : "46%";
    const photo = treatedPhoto(
      "squadPhoto",
      "inset:0",
      slot("squadPhoto", "photo", "rect", undefined, "50% 18%"),
    );
    const sponsor =
      `<div data-sponsor-strip="1" style="display:flex;flex-direction:column;align-items:flex-end;gap:${u(0.8)}">` +
      supportedByLabel +
      `<div data-sponsor-tile="1" style="width:${u(16)};height:${u(7)};flex:none;overflow:hidden;background:rgba(255,255,255,.94)">${slot("sponsor1", "sponsor", "rect")}</div>` +
      `</div>` +
      `<div data-sponsor-fallback="1"><div style="display:flex;flex-direction:column;align-items:flex-end;gap:${u(0.6)}">${supportedByLabel}<span data-sponsor-name="1" style="font-family:${CK_SANS};font-weight:700;font-size:${u(2)};white-space:nowrap;color:${C.chalk}">{{sponsorPresentedBy}}</span></div></div>`;
    const row =
      `<div style="display:flex;align-items:center;gap:${ku(1.4)};min-height:${ku(5.6)};border-bottom:${u(0.15)} solid ${C.line};min-width:0">` +
      `<span style="flex:none;width:${ku(4.4)};font-family:${CK_COND};font-weight:900;font-size:${ku(4)};line-height:1;color:${C.pt}">{{row.number}}</span>` +
      `<span data-fit="13" style="flex:1;min-width:0;font-family:${CK_COND};font-weight:800;font-size:calc(${ku(4.2)} * var(--fit,1));line-height:1;text-transform:uppercase;white-space:nowrap;overflow:hidden;color:${C.chalk}">{{row.surname}}</span>` +
      xiBadge("{{row.role}}", C.p, C.onp, +(2.3 * k).toFixed(2)) +
      xiBadge("{{row.debut}}", C.chalk, C.base, +(2.3 * k).toFixed(2)) +
      // The neutral overseas mark, a chip like the others; dropped when empty.
      xiBadge("{{row.os}}", C.panel, C.chalk, +(2.3 * k).toFixed(2)).replace(
        '<span data-badge="1"',
        '<span data-badge="1" data-xi-os="1"',
      ) +
      `</div>`;
    return (
      `<div data-pack-skeleton="1" style="position:absolute;inset:0;container-type:size;overflow:hidden;font-family:${CK_SANS};color:${C.chalk}">` +
      background() +
      // The photo, fading into the panel on its right edge and the match under it.
      `<div style="position:absolute;left:0;top:0;bottom:0;width:${left};overflow:hidden">` +
      photo +
      `<div style="position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,transparent 62%,${C.base} 100%),linear-gradient(0deg,${C.base} 0%,${C.base70} 28%,transparent 55%)"></div>` +
      `</div>` +
      // Left column: crest top, the match bottom.
      `<div style="position:absolute;left:6cqmin;top:6cqmin;bottom:6cqmin;width:calc(${left} - 8cqmin);display:flex;flex-direction:column;justify-content:space-between;min-width:0">` +
      `<div style="display:flex;align-items:center;gap:2cqmin;min-width:0">${headerCrest()}</div>` +
      `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:${u(1)};min-width:0;width:100%">` +
      eyebrow(u, "{{roundLabel}}") +
      `<div data-fit="12" style="font-family:${CK_COND};font-weight:900;font-size:calc(${u(tall ? 6.4 : 5.6)} * var(--fit,1));line-height:.92;text-transform:uppercase;color:${C.chalk};width:100%">{{clubName}}</div>` +
      `<div data-fit="12" style="font-family:${CK_COND};font-weight:800;font-size:calc(${u(tall ? 4.6 : 4)} * var(--fit,1));line-height:.95;text-transform:uppercase;color:${C.pt};width:100%">vs {{opponent}}</div>` +
      tricolourRule(u, 0.6) +
      meta(u, "{{venue}}", "") +
      `<div style="font-family:${CK_MONO};font-weight:500;font-size:${u(1.8)};letter-spacing:.14em;text-transform:uppercase;color:${C.chalk2}">{{date}} · {{startTime}}</div>` +
      `</div></div>` +
      // Right panel: grade, STARTING XI, the list, the sponsor.
      `<div style="position:absolute;right:0;top:0;bottom:0;width:calc(100% - ${left});box-sizing:border-box;padding:6cqmin 6cqmin 6cqmin 4cqmin;background:${C.base};display:flex;flex-direction:column;gap:${u(1.6)};min-width:0">` +
      `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:${u(0.6)}">` +
      eyebrow(u, "{{competitionLine}}{{setMarker}}") +
      display(
        u,
        `STARTING <span style="color:${C.pt}">XI</span>`,
        tall ? 9 : 8,
        ";line-height:.85",
      ) +
      `</div>` +
      `<div data-repeat="players" data-repeat-max="14" data-repeat-compress="12" style="flex:1 1 0;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:${ku(0.3)}">${row}</div>` +
      `<div style="flex:none;display:flex;justify-content:flex-end;align-items:flex-end;min-height:${u(7)}">${sponsorsOn(sponsor)}${sponsorsOff("")}</div>` +
      `</div>` +
      `</div>`
    );
  },
});

const premiership = design({
  kind: "premiership",
  designKey: "premiership",
  name: "Premiership",
  build: (f) =>
    card(
      f,
      "PREMIERS",
      col(
        premStars(u) +
          display(
            u,
            "PREMIERS",
            heroSize(f, 19, 14.5),
            `;line-height:.8;color:${C.pt};margin-top:1.4cqmin`,
          ) +
          display(u, "{{season}} {{grade}}", 6, ";margin-top:1cqmin", 800) +
          `<div style="width:100%;margin-top:2.4cqmin">` +
          gfPanel(u, {
            venue: "{{competition}}",
            score: "{{result}}",
            potf: `Player of the final · <strong style="color:${C.chalk}">{{mom}}</strong>`,
          }) +
          `</div>`,
      ),
      { hashtag: "hashtags", sponsors: "logos", label: "SEASON SUPPORTED BY" },
      "teamPhoto",
    ),
});

// ---------------------------------------------------------------------------
// The remaining kinds, in the same look
// ---------------------------------------------------------------------------

const playerSpotlight = design({
  kind: "player",
  designKey: "player-spotlight",
  name: "Player Spotlight",
  build: (f) => {
    // The body is short, so it scales up to fill the room each format leaves
    // it: the story's copy band under the photo and the landscape's tall
    // left column carry bigger type than the square.
    const k = { square: 1, portrait: 1.15, story: 1.3, landscape: 1.45 }[f];
    const ku = (n: number) => u(+(n * k).toFixed(2));
    return card(
      f,
      "SPOTLIGHT",
      col(
        eyebrow(ku, "PLAYER SPOTLIGHT · {{season}}") +
          withShirtNumber(
            display(ku, "{{playerName}}", 9, `;line-height:.9;margin-top:${ku(1.2)}`),
          ) +
          `<div style="display:flex;gap:.8cqmin;width:100%;margin-top:${ku(2.4)}">` +
          [1, 2, 3].map((n) => statCell(ku, `{{stat${n}Value}}`, `{{stat${n}Label}}`)).join("") +
          `</div>` +
          meta(ku, "{{headline}}", `;margin-top:${ku(2)}`),
      ),
      NAME_FOOTER,
    );
  },
});

const record = design({
  kind: "record",
  designKey: "record",
  name: "Club Record",
  build: (f) =>
    card(
      f,
      "RECORD",
      col(
        eyebrow(u, "CLUB RECORD · {{grade}}") +
          display(u, "{{title}}", 6, ";margin-top:1cqmin", 800) +
          display(
            u,
            "{{value}}",
            heroSize(f, 30, 23),
            `;line-height:.82;color:${C.pt};margin-top:1cqmin`,
          ) +
          `<div style="display:flex;align-items:center;gap:2cqmin;margin-top:1.6cqmin">${tricolourDash(u)}${display(u, "{{playerName}}", 7, "", 900)}</div>`,
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

function gradeLeaderDesign(preset: "Runs" | "Wickets") {
  return design({
    kind: "gradeLeader",
    designKey: `grade-leader-${preset.toLowerCase()}`,
    name: `Grade Leader — ${preset}`,
    categoryPreset: preset,
    build: (f) =>
      card(
        f,
        "LEADER",
        col(
          eyebrow(u, "{{grade}} · {{season}}") +
            twoLineTitle(u, "{{titleTop}}", "{{titleBottom}}", 7) +
            display(
              u,
              "{{value}}",
              heroSize(f, 28, 22),
              `;line-height:.82;color:${C.pt};margin-top:1.6cqmin`,
            ) +
            `<div style="display:flex;align-items:center;gap:2cqmin;margin-top:1.4cqmin">${tricolourDash(u)}${display(u, "{{category}}", 5, "", 800)}</div>` +
            display(u, "{{playerName}}", 8, ";line-height:.9;margin-top:2cqmin"),
        ),
        { hashtag: "clubHashtag", sponsors: "logos", off: true },
      ),
  });
}

const debut = design({
  kind: "debut",
  designKey: "debut",
  name: "Debut",
  build: (f) =>
    card(
      f,
      "DEBUT",
      col(
        eyebrow(u, "FIRST GRADE DEBUT · {{grade}} · {{season}}") +
          display(u, "{{playerName}}", 10, ";line-height:.9;margin-top:1.4cqmin") +
          meta(u, "Round {{round}} · vs {{opponent}} — {{tributeLine}}", ";margin-top:1.6cqmin") +
          `<div style="font-family:${CK_COND};font-weight:900;font-size:4cqmin;line-height:1;padding:.8cqmin 1.8cqmin;margin-top:2.2cqmin;background:${C.p};color:${C.onp}">CAP {{capNumber}}</div>`,
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

const MATCH_LINE = "{{grade}} · vs {{opponent}} · RD {{round}}";

const century = design({
  kind: "century",
  designKey: "century",
  name: "Century",
  build: (f) =>
    card(
      f,
      "CENTURY",
      col(
        eyebrow(u, "RAISED THE BAT") +
          `<div style="display:flex;align-items:flex-end;gap:1.6cqmin">${display(u, "{{runs}}", heroSize(f, 30, 23), `;line-height:.82;color:${C.pt}`)}${display(u, "({{balls}})", 5, `;color:${C.chalk2};padding-bottom:1cqmin`, 700)}</div>` +
          `<div style="display:flex;align-items:center;gap:2cqmin;margin-top:1.4cqmin">${tricolourDash(u)}${display(u, "CENTURY", 6, "", 800)}</div>` +
          withShirtNumber(display(u, "{{playerName}}", 9, ";line-height:.9;margin-top:2.2cqmin")) +
          eyebrow(u, MATCH_LINE, C.chalk2, ";margin-top:1.4cqmin"),
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

const fiveFor = design({
  kind: "fiveFor",
  designKey: "five-for",
  name: "Five-for",
  build: (f) =>
    card(
      f,
      "FIVE-FOR",
      col(
        eyebrow(u, "{{wickets}} WICKETS") +
          `<div style="display:flex;align-items:flex-end;gap:1.6cqmin">${display(u, "{{figures}}", heroSize(f, 26, 20), `;line-height:.82;color:${C.pt}`)}${display(u, "({{overs}})", 5, `;color:${C.chalk2};padding-bottom:1cqmin`, 700)}</div>` +
          `<div style="display:flex;align-items:center;gap:2cqmin;margin-top:1.4cqmin">${tricolourDash(u)}${display(u, "FIVE-FOR", 6, "", 800)}</div>` +
          withShirtNumber(display(u, "{{playerName}}", 9, ";line-height:.9;margin-top:2.2cqmin")) +
          eyebrow(u, MATCH_LINE, C.chalk2, ";margin-top:1.4cqmin"),
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

function wrapRow(lost: boolean): string {
  return (
    `<div${lost ? ' data-repeat-variant="lost"' : ""} style="display:flex;align-items:center;gap:${r(1.8)};padding:${r(1)} ${r(1.6)} ${r(1)} ${r(1)};margin-top:${r(0.8)};background:${C.panel}${lost ? ";opacity:.8" : ""}">` +
    `<div style="flex:none;width:${r(6)};height:${r(6)};display:flex;flex-direction:column;align-items:center;justify-content:center;background:${lost ? C.s : C.p};color:${lost ? C.chalk : C.onp}"><div style="font-family:${CK_COND};font-weight:900;font-size:${r(3.2)};line-height:1">{{row.gradeLabel}}</div><div style="font-family:${CK_MONO};font-size:${r(0.9)};letter-spacing:.1em">{{row.gradeSub}}</div></div>` +
    `<div style="flex:1;min-width:0"><div style="font-family:${CK_COND};font-weight:800;font-size:${r(3)};line-height:1.05;text-transform:uppercase">{{row.resultLine}}</div><div style="font-family:${CK_SANS};font-size:${r(1.8)};line-height:1.3;margin-top:${r(0.4)};color:${C.chalk2}">{{row.performers}}</div></div>` +
    `<div style="flex:none;font-family:${CK_COND};font-weight:900;font-size:${r(3)};line-height:1;color:${lost ? C.chalk2 : C.pt}">{{row.outcome}}</div>` +
    `</div>`
  );
}

const weekendWrap = design({
  kind: "weekendWrap",
  designKey: "weekend-wrap",
  name: "Weekend Wrap",
  build: (f) =>
    card(
      f,
      "ROUND WRAP{{setMarker}}",
      col(
        eyebrow(u, "{{roundLabel}} · {{dateRange}}") +
          twoLineTitle(u, "WEEKEND", "WRAP", f === "portrait" ? 10 : 12) +
          `<div data-repeat="matches" data-repeat-max="${f === "landscape" ? 4 : 5}" style="--rs:{{rowScale}};width:100%;margin-top:1.6cqmin">${wrapRow(false)}${wrapRow(true)}</div>`,
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
      "photo",
      "list",
    ),
});

function ladderRowHtml(club: boolean, fit: number): string {
  const cell = `flex:none;width:5.4cqmin;text-align:center;color:${club ? C.onp : C.chalk2}`;
  return (
    `<div${club ? ' data-repeat-variant="club"' : ""} style="display:flex;align-items:center;gap:1cqmin;height:4.6cqmin;padding:0 1.6cqmin;margin-top:.6cqmin;font-family:${CK_SANS};font-weight:600;font-size:2.1cqmin;background:${club ? C.p : C.panel};color:${club ? C.onp : C.chalk}">` +
    `<span style="flex:none;width:4cqmin;font-family:${CK_COND};font-weight:900;font-size:2.8cqmin;color:${club ? C.onp : C.pt}">{{row.pos}}</span>` +
    `<span data-fit="${fit}" data-fit-row style="flex:1;min-width:0;font-size:calc(2.1cqmin * var(--fit,1));line-height:1.02;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{row.team}}</span>` +
    `<span style="${cell}">{{row.played}}</span><span style="${cell}">{{row.won}}</span><span style="${cell}">{{row.lost}}</span>` +
    `<span style="flex:none;width:6cqmin;text-align:right;font-family:${CK_COND};font-weight:900;font-size:2.8cqmin">{{row.points}}</span>` +
    `</div>`
  );
}

const ladder = design({
  kind: "ladder",
  designKey: "ladder",
  name: "Ladder",
  build: (f) =>
    card(
      f,
      "LADDER",
      col(
        eyebrow(u, "{{competitionName}} · {{asOfLabel}}") +
          display(u, "{{gradeLabel}} LADDER", 9, ";margin-top:1cqmin") +
          `<div style="width:100%;margin-top:1.4cqmin"><div style="display:flex;gap:1cqmin;padding:0 1.6cqmin;font-family:${CK_MONO};font-size:1.4cqmin;letter-spacing:.14em;color:${C.chalk2}"><span style="flex:none;width:4cqmin">#</span><span style="flex:1">TEAM</span><span style="flex:none;width:5.4cqmin;text-align:center">P</span><span style="flex:none;width:5.4cqmin;text-align:center">W</span><span style="flex:none;width:5.4cqmin;text-align:center">L</span><span style="flex:none;width:6cqmin;text-align:right">PTS</span></div>` +
          `<div data-repeat="rows" data-repeat-max="${f === "landscape" ? 5 : f === "story" ? 10 : 8}">${ladderRowHtml(true, nameFit(f, 10, 50))}${ladderRowHtml(false, nameFit(f, 10, 50))}</div></div>`,
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
      "photo",
      "list",
    ),
});

const bigMoment = design({
  kind: "bigMoment",
  designKey: "big-moment",
  name: "Big Moment",
  build: (f) =>
    card(
      f,
      "LIVE",
      col(
        eyebrow(u, "{{inningsLabel}} · vs {{oppositionName}}") +
          display(
            u,
            "{{momentLabel}}",
            heroSize(f, 16, 13),
            `;line-height:.84;color:${C.pt};margin-top:1cqmin`,
          ) +
          display(u, "{{playerName}}", 7, ";margin-top:1.4cqmin") +
          meta(u, "{{runs}} ({{balls}}) · {{boundaryDetail}}", ";margin-top:.8cqmin") +
          `<div style="display:flex;background:${C.panel};width:100%;margin-top:2cqmin"><div style="width:1.4cqmin;flex:none;background:${C.p}"></div><div style="padding:1.6cqmin 2.2cqmin">` +
          display(u, "{{liveScore}}", 7) +
          meta(u, "{{oversChaseLine}}", ";margin-top:.6cqmin") +
          `<div style="display:inline-block;font-family:${CK_COND};font-weight:800;font-size:2.6cqmin;padding:.6cqmin 1.4cqmin;margin-top:1.2cqmin;background:${C.p};color:${C.onp}">{{equation}}</div>` +
          `</div></div>`,
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

const newSigning = design({
  kind: "newSigning",
  designKey: "new-signing",
  name: "New Signing",
  build: (f) =>
    card(
      f,
      "NEW SIGNING",
      col(
        eyebrow(u, "WELCOME TO THE CLUB · {{season}}") +
          twoLineTitle(u, "{{playerFirstName}}", "{{playerLastName}}", 10) +
          `<div style="display:flex;align-items:center;gap:2cqmin;margin-top:1.8cqmin">${tricolourDash(u)}${display(u, "{{role}}", 4.4, "", 800)}</div>` +
          meta(
            u,
            `From <strong style="color:${C.chalk}">{{formerClub}}</strong>`,
            ";margin-top:1.2cqmin",
          ),
      ),
      NAME_FOOTER,
    ),
});

const countdown = design({
  kind: "countdown",
  designKey: "countdown",
  name: "Countdown",
  build: (f) =>
    card(
      f,
      "COUNTDOWN",
      col(
        eyebrow(u, "{{eventLabel}}") +
          twoLineTitle(u, "{{hypeLine1}}", "{{hypeLine2}}", 8) +
          `<div style="display:flex;align-items:flex-end;gap:2cqmin;margin-top:1.6cqmin">${display(u, "{{daysToGo}}", heroSize(f, 26, 20), `;line-height:.82;color:${C.pt}`)}${display(u, "DAYS<br>TO GO", 5, ";line-height:.95;padding-bottom:1cqmin", 800)}</div>` +
          display(u, "{{dateVenue}}", 4.2, ";margin-top:1.6cqmin", 800) +
          meta(u, "{{fixtureLine}}", ";margin-top:.6cqmin"),
      ),
      { hashtag: "clubHashtag", sponsors: "logos", off: true },
    ),
});

// ---------------------------------------------------------------------------
// Club Kit-only kinds
// ---------------------------------------------------------------------------

const roundFixtures = design({
  kind: "roundFixtures",
  designKey: "game-day",
  name: "Game Day — All Grades",
  own: {
    fields: [
      textField("date", "Date", "SATURDAY 14 FEB"),
      textField("roundLabel", "Round", "ROUND 15"),
      repeatField("fixtures", "Grades playing", "Up to 5 grades"),
    ],
    repeats: [
      {
        key: "fixtures",
        maxRows: 5,
        fields: [
          textField("grade", "Grade", "A"),
          textField("opponent", "Opponent", "Opposition"),
          textField("venue", "Venue", "Home Oval"),
          textField("startTime", "Start", "1:00"),
        ],
      },
    ],
  },
  build: (f) =>
    card(
      f,
      "{{roundLabel}}{{setMarker}}",
      col(
        eyebrow(u, "{{date}} · {{roundLabel}}") +
          twoLineTitle(u, "GAME", "DAY", f === "portrait" ? 12 : 16) +
          `<div data-repeat="fixtures" data-repeat-max="${f === "landscape" ? 4 : 5}" style="--rs:{{rowScale}};width:100%;margin-top:1.8cqmin">` +
          gradeRow(
            r,
            {
              grade: "{{row.grade}}",
              opponent: "v {{row.opponent}}",
              venue: "{{row.venue}}",
              time: "{{row.startTime}}",
            },
            "",
            nameFit(f, 15, 40),
          ) +
          `</div>`,
      ),
      NAME_FOOTER,
      "photo",
      "list",
    ),
});

const tradingCard = design({
  kind: "tradingCard",
  designKey: "trading-card",
  name: "Trading Card",
  own: {
    fields: [
      textField("playerName", "Player name", "SAMPLE PLAYER"),
      textField("role", "Role", "BATTING ALL-ROUNDER"),
      textField("capNumber", "Cap number", "242"),
      shirtNumberField(),
      textField("season", "Season", "2025/26"),
      ...[1, 2, 3, 4].flatMap((n) => [
        textField(`stat${n}Value`, `Stat ${n} value`, ["48", "1,294", "61", "29.8"][n - 1]),
        textField(`stat${n}Label`, `Stat ${n} label`, ["M", "RUNS", "WKTS", "AVG"][n - 1]),
      ]),
      photoField("cardPhoto", "Card photo", "Player photo"),
      photoField("photo", "Frame photo", "Club photo"),
    ],
  },
  build: (f) => {
    const frame = tradingFrame(u, {
      photo: slot("cardPhoto", "photo"),
      crest: `<div style="position:relative;width:100%;height:100%">${headerCrest().replace(/10cqmin/g, "7cqmin")}</div>`,
      cap: "#{{capNumber}}",
      // The season shirt number, on its own plate under the crest — never in
      // the cap slot.
      shirt: shirtNumberBadge(3.4, `;position:absolute;right:${u(2)};top:${u(12)};margin:0`),
      name: "{{playerName}}",
      role: "{{role}}",
      stats: [1, 2, 3, 4].map((n) => ({ value: `{{stat${n}Value}}`, label: `{{stat${n}Label}}` })),
    });
    const tall = isTall(f);
    return ckCard({
      format: f,
      chip: "COLLECTABLE",
      photo: "photo",
      body: `<div style="display:flex;justify-content:${tall ? "center" : "flex-start"};align-items:center;width:100%;height:100%;padding:${tall ? "0" : "0 0 0 2cqmin"}">${frame}</div>`,
      footer: NAME_FOOTER,
      wide: true,
    });
  },
});

// An award winner (plan 2026-12-23-001, Phase 6): drafted for each winner
// when the club publishes its awards night results. The winner's photo fills
// the frame; the group and the line about them drop out when empty.
const awardWinner = design({
  kind: "awardWinner",
  designKey: "award-winner-card",
  name: "Award Winner",
  own: {
    fields: [
      textField("awardTitle", "Award", "CLUB CHAMPION"),
      textField("seasonLabel", "Season", "2026/27"),
      textField("playerName", "Winner", "SAM TAYLOR"),
      textField("category", "Group", "CLUB AWARDS"),
      textField("line", "A line about them", "612 runs @ 47.1 and 18 wickets"),
      photoField("photo", "Winner photo", "Player photo"),
    ],
  },
  build: (f) =>
    card(
      f,
      "WINNER",
      col(
        eyebrow(u, `<span data-drop-if-field="category">{{category}} · </span>{{seasonLabel}}`) +
          // Long award names and long winner names shrink, then take a second
          // line, then end in "…" (the shared name-fit rule).
          `<div data-fit="${isTall(f) ? 22 : 26}" style="width:100%;font-family:${CK_COND};font-weight:800;font-size:calc(${u(isTall(f) ? 6 : 5)} * var(--fit,1));line-height:1;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${C.pt};margin-top:1cqmin">{{awardTitle}}</div>` +
          `<div data-fit="${f === "landscape" ? 14 : 11}" style="width:100%;font-family:${CK_COND};font-weight:900;font-size:calc(${u(heroSize(f, 13, 10))} * var(--fit,1));line-height:.88;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${C.chalk};margin-top:1cqmin">{{playerName}}</div>` +
          `<div style="margin-top:1.6cqmin">${tricolourDash(u)}</div>` +
          `<div data-drop-if-field="line" style="width:100%">${meta(u, "{{line}}", ";margin-top:1.2cqmin;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden")}</div>`,
      ),
      NAME_FOOTER,
    ),
});

const juniorHighlights = design({
  kind: "juniorHighlights",
  designKey: "junior-highlights",
  name: "Juniors Shine",
  own: {
    fields: [
      textField("grade", "Grade", "UNDER 13"),
      textField("roundLabel", "Round", "ROUND 9 · SATURDAY"),
      repeatField("highlights", "Highlights", "Up to 3 juniors"),
      photoField("photo", "Club photo (no identifiable child)", "Club photo"),
    ],
    repeats: [
      {
        key: "highlights",
        maxRows: 3,
        fields: [
          textField("name", "Name", "Riley T."),
          textField("note", "Note", "Top score"),
          textField("figure", "Figure", "52*"),
        ],
      },
    ],
  },
  build: (f) =>
    card(
      f,
      "JUNIORS",
      col(
        eyebrow(u, "{{grade}} · {{roundLabel}}") +
          twoLineTitle(u, "JUNIORS", "SHINE", f === "square" || f === "landscape" ? 12 : 14) +
          `<div data-repeat="highlights" data-repeat-max="3" style="width:100%;margin-top:1.8cqmin">` +
          juniorRow(u, { name: "{{row.name}}", note: "{{row.note}}", figure: "{{row.figure}}" }) +
          `</div>` +
          meta(
            u,
            "First names and initials only · photos with parent consent",
            ";margin-top:1.4cqmin;font-size:1.8cqmin",
          ),
      ),
      NAME_FOOTER,
      "photo",
      "list",
    ),
});

// ---------------------------------------------------------------------------
// Balanced card set covers (plan 2026-10-01-001)
// ---------------------------------------------------------------------------

const COVER_FIELDS: PackTemplateField[] = [
  textField("roundLabel", "Round", "ROUND 15"),
  textField("coverDate", "Date", "SATURDAY 14 FEB"),
  textField("coverCount", "Headline number", "8"),
  textField("coverLabel", "Headline label", "TEAMS IN ACTION"),
  textField("coverList", "Summary line", "A · B · C · D"),
  photoField("photo", "Cover photo", "Club photo"),
];

function coverDesign(
  kind: string,
  designKey: string,
  name: string,
  title: [string, string],
  swipe: string,
): PackDesignEntry {
  return design({
    kind,
    designKey,
    name,
    role: "cover",
    own: { fields: COVER_FIELDS },
    build: (f) =>
      card(
        f,
        "{{roundLabel}}",
        col(
          eyebrow(u, `{{coverDate}} · ${swipe}`) +
            twoLineTitle(u, title[0], title[1], f === "portrait" ? 12 : f === "story" ? 15 : 14) +
            `<div style="display:flex;align-items:flex-end;gap:2.2cqmin;margin-top:2.2cqmin">` +
            display(u, "{{coverCount}}", heroSize(f, 22, 18), `;line-height:.8;color:${C.pt}`) +
            `<div style="display:flex;flex-direction:column;gap:1cqmin;padding-bottom:1.2cqmin">${tricolourDash(u)}${display(u, "{{coverLabel}}", 4.6, ";line-height:.95", 800)}</div>` +
            `</div>` +
            meta(u, "{{coverList}}", ";margin-top:2cqmin"),
        ),
        NAME_FOOTER,
      ),
  });
}

const gameDayCover = coverDesign(
  "roundFixtures",
  "game-day-cover",
  "Game Day — Cover",
  ["GAME", "DAY"],
  "SWIPE FOR EVERY GRADE",
);
const weekendWrapCover = coverDesign(
  "weekendWrap",
  "weekend-wrap-cover",
  "Weekend Wrap — Cover",
  ["ROUND", "RESULTS"],
  "SWIPE FOR EVERY RESULT",
);
const teamListsCover = coverDesign(
  "teamListRound",
  "team-lists-cover",
  "Round Team Lists — Cover",
  ["SELECTED", "SIDES"],
  "SWIPE FOR YOUR TEAM",
);

// ---------------------------------------------------------------------------
// Clubhouse-era kinds (plan 2026-10-14-001): announcement, sponsor, results
// summary, team of the week
// ---------------------------------------------------------------------------

const announcement = design({
  kind: "announcement",
  designKey: "announcement",
  name: "Announcement",
  own: {
    fields: [
      textField("eyebrow", "Small line above", "CLUB NEWS"),
      textField("headline", "Headline", "SENIOR REGISTRATION NOW OPEN"),
      textField("subline", "Supporting line", "Register online before the first session"),
      photoField("photo", "Frame photo", "Club photo"),
    ],
  },
  build: (f) =>
    card(
      f,
      "NEWS",
      col(
        eyebrow(u, "{{eyebrow}}") +
          display(
            u,
            "{{headline}}",
            heroSize(f, 11, 8.5),
            `;line-height:.92;margin-top:1.2cqmin;overflow-wrap:anywhere;color:${C.chalk}`,
          ) +
          `<div style="margin-top:1.8cqmin">${tricolourDash(u)}</div>` +
          meta(u, "{{subline}}", ";margin-top:1.4cqmin"),
      ),
      NAME_FOOTER,
    ),
});

const sponsorCard = design({
  kind: "sponsor",
  designKey: "sponsor",
  name: "Sponsor",
  own: {
    fields: [
      textField("seasonLabel", "Season", "2026/27"),
      textField("sponsorName", "Sponsor name", "YOUR SPONSOR"),
      textField("tagline", "About them", "Supporting our community"),
      logoField("sponsorArt", "Sponsor artwork", "Sponsor logo"),
      photoField("photo", "Frame photo", "Club photo"),
    ],
  },
  build: (f) =>
    card(
      f,
      "SPONSOR",
      col(
        eyebrow(u, "{{seasonLabel}} SEASON") +
          twoLineTitle(u, "PROUDLY", "SUPPORTED BY", f === "portrait" ? 7 : 8) +
          `<div style="width:100%;height:${isTall(f) ? 20 : 16}cqmin;margin-top:2cqmin;padding:1.6cqmin;box-sizing:border-box;background:#fff">${slot("sponsorArt", "logo", "rect")}</div>` +
          display(u, "{{sponsorName}}", 5, ";margin-top:1.6cqmin", 800) +
          meta(u, "{{tagline}}", ";margin-top:.6cqmin"),
      ),
      NAME_FOOTER,
    ),
});

/** One grade on a results summary: band, both scores, and the best players. */
function resultBlock(variant: "lost" | "noResult" | null, fit: number): string {
  const attr = variant ? ` data-repeat-variant="${variant}"` : "";
  const side = (name: string, score: string, lead: boolean) =>
    `<div style="flex:1;min-width:0;text-align:center"><div data-fit="${fit}" data-fit-row style="font-family:${CK_COND};font-weight:800;font-size:calc(${r(2.4)} * var(--fit,1));line-height:1;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${C.chalk}">${name}</div>` +
    `<div style="display:inline-block;font-family:${CK_COND};font-weight:900;font-size:${r(3)};line-height:1;margin-top:${r(0.4)};padding:${r(0.3)} ${r(1)};${lead ? `background:${C.p};color:${C.onp}` : `color:${C.chalk}`}">${score}</div></div>`;
  const people = (label: string, rows: [string, string][]) =>
    `<div style="flex:1;min-width:0"><div style="font-family:${CK_MONO};font-size:${r(1.1)};letter-spacing:.14em;color:${C.pt}">${label}</div>` +
    rows
      .map(
        ([n, fig]) =>
          `<div style="display:flex;justify-content:space-between;gap:${r(1)};font-family:${CK_SANS};font-size:${r(1.5)};line-height:1.35;color:${C.chalk}"><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${n}</span><span style="flex:none;font-weight:700">${fig}</span></div>`,
      )
      .join("") +
    `</div>`;
  const scores =
    variant === "noResult"
      ? `<div style="font-family:${CK_COND};font-weight:900;font-size:${r(3.4)};line-height:1;text-align:center;padding:${r(0.8)} 0;color:${C.chalk}">{{row.note}}</div>`
      : `<div style="display:flex;align-items:center;gap:${r(1)}">${side("{{row.clubName}}", "{{row.clubScore}}", variant !== "lost")}<div style="flex:none;font-family:${CK_MONO};font-size:${r(1.2)};color:${C.chalk2}">{{row.verb}}</div>${side("{{row.oppName}}", "{{row.oppScore}}", variant === "lost")}</div>` +
        `<div style="display:flex;gap:${r(2)};margin-top:${r(0.8)}">${people("{{row.batLabel}}", [
          ["{{row.bat1}}", "{{row.bat1Figure}}"],
          ["{{row.bat2}}", "{{row.bat2Figure}}"],
        ])}${people("{{row.bowlLabel}}", [
          ["{{row.bowl1}}", "{{row.bowl1Figure}}"],
          ["{{row.bowl2}}", "{{row.bowl2Figure}}"],
        ])}</div>`;
  return (
    `<div${attr} style="width:100%;margin-top:${r(1)};background:${C.panel};border-left:${r(0.8)} solid ${C.p}">` +
    `<div style="font-family:${CK_COND};font-weight:900;font-size:${r(2.4)};line-height:1;padding:${r(0.6)} ${r(1.2)};text-transform:uppercase;background:${C.base2};color:${C.chalk}">{{row.grade}}</div>` +
    `<div style="padding:${r(0.8)} ${r(1.2)}">${scores}</div>` +
    `</div>`
  );
}

const resultsSummary = design({
  kind: "resultsSummary",
  designKey: "results-summary",
  name: "Results — All Grades",
  own: {
    fields: [
      textField("dateLabel", "Date", "SATURDAY 14 FEBRUARY"),
      textField("roundLabel", "Round", "ROUND 15"),
      repeatField("results", "Grades", "Up to 3 grades"),
      photoField("photo", "Frame photo", "Club photo"),
    ],
    repeats: [
      {
        key: "results",
        maxRows: 3,
        variants: ["lost", "noResult"],
        fields: [
          textField("grade", "Grade", "B GRADE"),
          textField("clubName", "Club", "YOUR CLUB"),
          textField("clubScore", "Club score", "3/115 (22.1)"),
          textField("verb", "Result word", "DEF"),
          textField("oppName", "Opposition", "OPPOSITION"),
          textField("oppScore", "Opposition score", "114 (40.5)"),
          textField("note", "No-result note", "WASHED OUT"),
          textField("batLabel", "Batters heading", "BEST BATTERS"),
          textField("bat1", "Batter 1", "A. Player"),
          textField("bat1Figure", "Batter 1 score", "32* (34)"),
          textField("bat2", "Batter 2", "D. Player"),
          textField("bat2Figure", "Batter 2 score", "26 (31)"),
          textField("bowlLabel", "Bowlers heading", "BEST BOWLERS"),
          textField("bowl1", "Bowler 1", "U. Player"),
          textField("bowl1Figure", "Bowler 1 figures", "3/28 (10)"),
          textField("bowl2", "Bowler 2", "K. Player"),
          textField("bowl2Figure", "Bowler 2 figures", "2/15 (4)"),
        ],
      },
    ],
  },
  build: (f) =>
    card(
      f,
      "RESULTS{{setMarker}}",
      col(
        eyebrow(u, "{{dateLabel}} · {{roundLabel}}") +
          twoLineTitle(u, "WEEKLY", "RESULTS", f === "portrait" ? 8 : 9) +
          `<div data-repeat="results" data-repeat-max="${f === "landscape" ? 2 : 3}" style="--rs:{{rowScale}};width:100%;margin-top:1cqmin">${resultBlock(null, nameFit(f, 16, 32))}${resultBlock("lost", nameFit(f, 16, 32))}${resultBlock("noResult", nameFit(f, 16, 32))}</div>`,
      ),
      NAME_FOOTER,
      "photo",
      "list",
    ),
});

const teamOfWeek = design({
  kind: "teamOfWeek",
  designKey: "team-of-the-week",
  name: "Team of the Week",
  own: {
    fields: [
      textField("title", "Title", "SENIOR TEAM OF THE WEEK"),
      textField("dateLabel", "Date", "14 FEBRUARY"),
      repeatField("players", "Players", "Up to 12 players"),
    ],
    repeats: [
      {
        key: "players",
        maxRows: 12,
        fields: [
          textField("photo", "Photo", ""),
          textField("figure", "Figure", "110*"),
          textField("name", "Name", "L. PLAYER"),
          textField("role", "Role", "(C)"),
          textField("grade", "Grade", "C GRADE"),
        ],
      },
    ],
  },
  build: (f) => {
    const cols = f === "landscape" ? 6 : isTall(f) ? 3 : 4;
    const tile =
      `<div style="min-width:0;padding:${u(0.8)} ${u(0.6)};background:${C.panel};border-top:${u(0.5)} solid ${C.p};text-align:center">` +
      // The player's photo (an empty source draws nothing; the circle stays).
      `<div style="width:${u(8)};height:${u(8)};margin:0 auto ${u(0.6)};border-radius:50%;overflow:hidden;background:${C.base2}"><img src="{{row.photo}}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" /></div>` +
      `<div style="font-family:${CK_COND};font-weight:900;font-size:${u(3.2)};line-height:1;white-space:nowrap;color:${C.pt}">{{row.figure}}</div>` +
      `<div style="font-family:${CK_COND};font-weight:800;font-size:${u(1.9)};line-height:1.05;margin-top:${u(0.5)};text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${C.chalk}">{{row.name}} {{row.role}}</div>` +
      `<div style="font-family:${CK_MONO};font-size:${u(1.05)};letter-spacing:.1em;margin-top:${u(0.3)};text-transform:uppercase;color:${C.chalk2}">{{row.grade}}</div>` +
      `</div>`;
    return card(
      f,
      "TEAM OF THE WEEK",
      col(
        eyebrow(u, "{{dateLabel}}") +
          display(u, "{{title}}", isTall(f) ? 7 : 6, ";line-height:.92;margin-top:1cqmin") +
          `<div data-repeat="players" data-repeat-max="12" style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:${u(0.8)};width:100%;margin-top:1.6cqmin">${tile}</div>`,
      ),
      NAME_FOOTER,
      undefined,
      "list",
    );
  },
});

const resultsCover = coverDesign(
  "resultsSummary",
  "results-cover",
  "Results — Cover",
  ["WEEKLY", "RESULTS"],
  "SWIPE FOR EVERY GRADE",
);

// ---------------------------------------------------------------------------
// Awards night slides (plan 2026-12-23-001, Phase 3): drawn by the awards
// night builder and presenter on a 16:9 frame from the landscape layout. The
// kind (`awardSlide`) is never offered in a Social Studio picker; each slide
// names its layout through `design`.
// ---------------------------------------------------------------------------

const AWARD_TEXT_FIELDS = [
  textField("eyebrow", "Small line above", "GRADE AWARDS · 2026/27"),
  textField("headline", "Headline", "CLUB CHAMPION"),
  textField("subline", "Supporting line", "Presented by the club president"),
  textField("body", "Paragraph", "A sentence or two read out on the night."),
];

/** Type a little larger on the wide frame, where a slide is read across a room. */
const awardScale = (f: CkFormat) => ({ square: 1, portrait: 1.1, story: 1.2, landscape: 1.25 })[f];

function awardSlide(
  designKey: string,
  name: string,
  build: (f: CkFormat, ku: (n: number) => string) => { chip: string; body: string; photo?: string },
  own: { fields: PackTemplateField[]; repeats?: PackTemplateRepeat[] } = {
    fields: AWARD_TEXT_FIELDS,
  },
): PackDesignEntry {
  return design({
    kind: "awardSlide",
    designKey,
    name,
    own,
    build: (f) => {
      const k = awardScale(f);
      const ku = (n: number) => u(+(n * k).toFixed(2));
      const { chip, body, photo } = build(f, ku);
      return ckCard({
        format: f,
        chip,
        photo,
        body,
        // The presenting sponsor's logos along the foot, as on every Club Kit card.
        footer: { hashtag: "clubHashtag", sponsors: "logos", off: true },
        centerBody: !photo,
      });
    },
  });
}

/** An optional line: dropped whole when its field is empty. */
const opt = (key: string, html: string) => `<div data-drop-if-field="${key}">${html}</div>`;

const paragraph = (ku: (n: number) => string, extra = "") =>
  opt(
    "body",
    `<div style="font-family:${CK_SANS};font-size:${ku(2.1)};line-height:1.35;max-width:60ch;color:${C.chalk2}${extra}">{{body}}</div>`,
  );

const awardTitleSlide = awardSlide("award-title", "Awards Night — Title", (f, ku) => ({
  chip: "AWARDS NIGHT",
  body: col(
    premStars(ku) +
      opt("eyebrow", eyebrow(ku, "{{eyebrow}}", C.pt, `;margin-top:${ku(1.2)}`)) +
      display(
        ku,
        "{{headline}}",
        isTall(f) ? 11 : 8,
        `;line-height:.9;margin-top:${ku(1)};overflow-wrap:anywhere`,
      ) +
      `<div style="margin-top:${ku(1.8)}">${tricolourDash(ku)}</div>` +
      opt("subline", meta(ku, "{{subline}}", `;margin-top:${ku(1.4)}`)),
  ),
}));

const awardSectionSlide = awardSlide("award-section", "Awards Night — Section", (f, ku) => ({
  chip: "AWARDS",
  body: col(
    opt("eyebrow", eyebrow(ku, "{{eyebrow}}")) +
      display(
        ku,
        "{{headline}}",
        isTall(f) ? 12 : 9.5,
        `;line-height:.9;margin-top:${ku(1)};overflow-wrap:anywhere`,
      ) +
      `<div style="margin-top:${ku(1.8)}">${tricolourDash(ku)}</div>` +
      // The reveal's build-up ("And the winner is…") or a note under a heading.
      opt(
        "subline",
        display(
          ku,
          "{{subline}}",
          isTall(f) ? 6 : 5,
          `;line-height:1;margin-top:${ku(2)};color:${C.pt}`,
          800,
        ),
      ),
  ),
}));

const awardTextSlide = awardSlide("award-text", "Awards Night — Text", (f, ku) => ({
  chip: "AWARDS NIGHT",
  body: col(
    opt("eyebrow", eyebrow(ku, "{{eyebrow}}")) +
      display(
        ku,
        "{{headline}}",
        isTall(f) ? 8 : 6.5,
        `;line-height:.92;margin-top:${ku(1)};overflow-wrap:anywhere`,
      ) +
      `<div style="margin-top:${ku(1.6)}">${tricolourDash(ku)}</div>` +
      opt("subline", meta(ku, "{{subline}}", `;margin-top:${ku(1.2)}`)) +
      paragraph(ku, `;margin-top:${ku(1.4)}`),
  ),
}));

const awardNomineesSlide = awardSlide(
  "award-nominees",
  "Awards Night — Nominees",
  (f, ku) => ({
    chip: "NOMINEES",
    body: col(
      opt("eyebrow", eyebrow(ku, "{{eyebrow}}")) +
        display(
          ku,
          "{{headline}}",
          isTall(f) ? 8 : 6.5,
          `;line-height:.92;margin-top:${ku(1)};overflow-wrap:anywhere`,
        ) +
        `<div style="margin-top:${ku(1.6)}">${tricolourDash(ku)}</div>` +
        `<div data-repeat="names" data-repeat-max="6" style="display:flex;flex-direction:column;gap:${ku(0.9)};width:100%;margin-top:${ku(2)}">` +
        `<div style="font-family:${CK_COND};font-weight:800;font-size:${ku(4.2)};line-height:1;text-transform:uppercase;color:${C.chalk};border-left:${ku(0.6)} solid ${C.p};padding-left:${ku(1.4)}">{{row.name}}</div>` +
        `</div>`,
    ),
  }),
  {
    fields: [
      ...AWARD_TEXT_FIELDS.filter((x) => x.key === "eyebrow" || x.key === "headline"),
      repeatField("names", "Nominees", "Up to 6 names"),
    ],
    repeats: [{ key: "names", maxRows: 6, fields: [textField("name", "Name", "A. PLAYER")] }],
  },
);

const awardRevealSlide = awardSlide(
  "award-reveal",
  "Awards Night — Winner",
  (f, ku) => ({
    chip: "WINNER",
    photo: "photo",
    body: col(
      opt("eyebrow", eyebrow(ku, "{{eyebrow}}")) +
        opt(
          "subline",
          meta(
            ku,
            "{{subline}}",
            `;margin-top:${ku(0.8)};text-transform:uppercase;letter-spacing:.08em`,
          ),
        ) +
        display(
          ku,
          "{{headline}}",
          isTall(f) ? 11 : 8.5,
          `;line-height:.88;margin-top:${ku(1.2)};overflow-wrap:anywhere;color:${C.pt}`,
        ) +
        `<div style="margin-top:${ku(1.6)}">${tricolourDash(ku)}</div>` +
        paragraph(ku, `;margin-top:${ku(1.4)}`),
    ),
  }),
  { fields: [...AWARD_TEXT_FIELDS, photoField("photo", "Winner photo", "Winner photo")] },
);

const awardWinnerSlide = awardSlide(
  "award-winner",
  "Awards Night — Winner (no photo)",
  (f, ku) => ({
    chip: "WINNER",
    body: col(
      opt("eyebrow", eyebrow(ku, "{{eyebrow}}")) +
        opt(
          "subline",
          meta(
            ku,
            "{{subline}}",
            `;margin-top:${ku(0.8)};text-transform:uppercase;letter-spacing:.08em`,
          ),
        ) +
        display(
          ku,
          "{{headline}}",
          isTall(f) ? 11 : 8.5,
          `;line-height:.88;margin-top:${ku(1.2)};overflow-wrap:anywhere;color:${C.pt}`,
        ) +
        `<div style="margin-top:${ku(1.6)}">${tricolourDash(ku)}</div>` +
        paragraph(ku, `;margin-top:${ku(1.4)}`),
    ),
  }),
  { fields: AWARD_TEXT_FIELDS },
);

const awardSponsorsSlide = awardSlide(
  "award-sponsors",
  "Awards Night — Sponsors",
  (f, ku) => ({
    chip: "THANK YOU",
    body: col(
      opt("eyebrow", eyebrow(ku, "{{eyebrow}}")) +
        display(
          ku,
          "{{headline}}",
          isTall(f) ? 8 : 6.5,
          `;line-height:.92;margin-top:${ku(1)};overflow-wrap:anywhere`,
        ) +
        `<div style="margin-top:${ku(1.6)}">${tricolourDash(ku)}</div>` +
        `<div data-repeat="logos" data-repeat-max="8" style="display:grid;grid-template-columns:repeat(${isTall(f) ? 2 : 4},minmax(0,1fr));gap:${ku(1.2)};width:100%;margin-top:${ku(2.2)}">` +
        `<div style="height:${ku(9)};display:flex;align-items:center;justify-content:center;padding:${ku(1)};background:rgba(255,255,255,.94)"><img src="{{row.logo}}" alt="" style="max-width:100%;max-height:100%;object-fit:contain;display:block" /></div>` +
        `</div>`,
    ),
  }),
  {
    fields: [
      ...AWARD_TEXT_FIELDS.filter((x) => x.key === "eyebrow" || x.key === "headline"),
      repeatField("logos", "Sponsor logos", "Up to 8 logos"),
    ],
    repeats: [{ key: "logos", maxRows: 8, fields: [textField("logo", "Logo", "")] }],
  },
);

/** Every Club Kit design, in registry order. */
export const CLUB_KIT_DESIGNS: PackDesignEntry[] = [
  matchResult,
  teamList,
  startingXi,
  weekendWrap,
  ladder,
  playerSpotlight,
  milestone,
  debut,
  century,
  fiveFor,
  bigMoment,
  matchDay,
  countdown,
  newSigning,
  awardWinner,
  premiership,
  record,
  gradeLeaderDesign("Runs"),
  gradeLeaderDesign("Wickets"),
  leadersDesign("Runs", "Runs"),
  leadersDesign("Wickets", "Wickets"),
  leadersDesign("Catches", "Runs"),
  leadersDesign("Dismissals", "Runs"),
  roundFixtures,
  tradingCard,
  juniorHighlights,
  gameDayCover,
  weekendWrapCover,
  teamListsCover,
  announcement,
  sponsorCard,
  resultsSummary,
  resultsCover,
  teamOfWeek,
  awardTitleSlide,
  awardSectionSlide,
  awardTextSlide,
  awardNomineesSlide,
  awardRevealSlide,
  awardWinnerSlide,
  awardSponsorsSlide,
];
