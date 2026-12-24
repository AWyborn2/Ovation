import { isFillInPlayerId } from "./fill-in";

/**
 * Which sponsors a social card carries (sponsor per team, player sponsors).
 * One rule for the Studio preview, the share card and the server's post
 * render, so what an admin previews is what gets posted.
 */

/**
 * Card kinds that carry a single sponsor logo: a match result and a
 * premiership card keep the spotlight on the result, and a team list carries
 * its team's own sponsor, so their "Supported by" strip shows one logo rather
 * than the usual row.
 */
const ONE_SPONSOR_KINDS: ReadonlySet<string> = new Set(["matchSummary", "premiership", "teamList"]);

/**
 * Cards about one player (player sponsors): the player's own sponsors replace
 * the club strip. Big Moment (a hat-trick, five catches) joined the list on
 * 28 Oct 2026. Results, team lists, records, grade leaders and the rest keep
 * the club strip. An announcement follows a player only when one is
 * picked for it by hand ("Meet our sponsored player").
 */
export const PLAYER_SPONSOR_KINDS: ReadonlySet<string> = new Set([
  "milestone",
  "century",
  "fiveFor",
  "debut",
  "player",
  "newSigning",
  "bigMoment",
  "announcement",
]);

/**
 * The cards about one player that carry exactly one sponsor (Ash, 23 Dec
 * 2026: "one sponsor spot, no duplicates"): the player's own sponsor when they
 * have one, else the club's presenting sponsor, never both. An announcement
 * keeps its strip: it follows a player only when one is picked by hand.
 * Junior cards keep their own rule (`resolveCardSponsors`).
 */
export const SINGLE_SPONSOR_PLAYER_KINDS: ReadonlySet<string> = new Set(
  [...PLAYER_SPONSOR_KINDS].filter((kind) => kind !== "announcement"),
);

/**
 * The template fields a player-sponsor card offers: the player's first and
 * second sponsor (name and logo), empty when the card's player has none.
 */
export const PLAYER_SPONSOR_FIELDS = ["playerSponsorName", "playerSponsor2Name"] as const;
export const PLAYER_SPONSOR_IMAGES = ["playerSponsorLogo", "playerSponsor2Logo"] as const;

/**
 * Card kinds whose sponsor can show as its name instead of its logo, per
 * draft (the editor's Fields panel, Logo / Text, the document's
 * `sponsorShow`), in every look: the kinds whose Portrait and Story footer
 * has a name line made for it (shown when the logo isn't) in every look. The
 * premiership footer had one first; the player cards (`PLAYER_SPONSOR_KINDS`)
 * joined it in Dec 2026, the announcement last once its footers had the logo
 * tile and name line too (kind × look matrix, `docs/testing/kind-look-matrix.md`).
 */
const SPONSOR_SHOW_EVERY_LOOK: ReadonlySet<string> = new Set([
  "premiership",
  "milestone",
  "century",
  "fiveFor",
  "debut",
  "player",
  "newSigning",
  "bigMoment",
  "announcement",
]);

/**
 * The club kinds whose switch is offered per look (`sponsorShowOffered`):
 * offered where the look's design has the name line. The classic looks
 * (Dec 2026) and the strip looks (Bold Type, Broadcast Dark, Club Kit, Gold
 * Foil, Neon Night, Sunset; the kind × look matrix follow-up) have one;
 * Duotone's match day, match result and team list draw a lone logo with no
 * room for a name, so they keep the logo. Per look rather than per kind so
 * Text never leaves a card with no sponsor at all.
 */
export const SPONSOR_SHOW_PER_LOOK_KINDS: ReadonlySet<string> = new Set([
  "clubLeaderboard",
  "countdown",
  "gradeLeader",
  "juniorHighlights",
  "ladder",
  "matchDay",
  "matchSummary",
  "record",
  "sponsor",
  "teamList",
  "teamOfWeek",
  "tradingCard",
  "awardWinner",
]);

/** Every single-card kind whose sponsor can show as Text, in some look or all. */
export const SPONSOR_SHOW_KINDS: ReadonlySet<string> = new Set([
  ...SPONSOR_SHOW_EVERY_LOOK,
  ...SPONSOR_SHOW_PER_LOOK_KINDS,
]);

/**
 * Whether a document draws the sponsor's name line: a layer shown only with
 * no `sponsor1` (`showWhen.noField`), on any page, groups' children too.
 */
export function hasSponsorNameLine(doc: unknown): boolean {
  const pages = (doc as { pages?: Record<string, { layers?: unknown[] } | undefined> } | null)
    ?.pages;
  if (!pages || typeof pages !== "object") return false;
  const named = (layers: unknown[] | undefined): boolean =>
    (Array.isArray(layers) ? layers : []).some((raw) => {
      const layer = raw as { showWhen?: { noField?: unknown }; children?: unknown[] } | null;
      return layer?.showWhen?.noField === "sponsor1" || named(layer?.children);
    });
  return Object.values(pages).some((page) => named(page?.layers));
}

/**
 * Whether the Logo / Text switch is offered for a card of `kind` drawn with
 * `doc`: always for `SPONSOR_SHOW_EVERY_LOOK`, and for a club kind
 * (`SPONSOR_SHOW_PER_LOOK_KINDS`) when its design has the name line.
 */
export function sponsorShowOffered(kind: string, doc: unknown): boolean {
  if (SPONSOR_SHOW_EVERY_LOOK.has(kind)) return true;
  return SPONSOR_SHOW_PER_LOOK_KINDS.has(kind) && hasSponsorNameLine(doc);
}

/**
 * Whether a card of `kind` drops its sponsor logos for the sponsor's name: the
 * draft chose Text (`sponsorShow: "text"`) and the switch is offered for its
 * design (`sponsorShowOffered`). A club kind's name line is drawn at Portrait
 * and Story, so at Square and Landscape (`size`) it keeps its logos, as
 * before the choice existed. Absent or "logo" keeps the logos, exactly as
 * before the choice existed.
 */
export function sponsorShowsName(
  kind: string,
  sponsorShow: unknown,
  doc?: unknown,
  size?: string,
): boolean {
  if (sponsorShow !== "text" || !sponsorShowOffered(kind, doc)) return false;
  const nameLineSize = size === undefined || size === "portrait" || size === "story";
  return nameLineSize || !SPONSOR_SHOW_PER_LOOK_KINDS.has(kind);
}

/** The most sponsor logos a card of `kind` shows; undefined = the renderer's own cap. */
export function maxSponsorLogos(kind: string): number | undefined {
  return ONE_SPONSOR_KINDS.has(kind) ? 1 : undefined;
}

/** A grade label for matching ("A Grade", "a-grade " → "agrade"). */
export function gradeMatchKey(grade: string | null | undefined): string {
  return (grade ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** A sponsor's card types allow `kind` (empty = every card). */
export function sponsorAppliesToKind(
  cardKinds: string[] | null | undefined,
  kind: string,
): boolean {
  return !cardKinds || cardKinds.length === 0 || cardKinds.includes(kind);
}

export type SponsorLike = {
  name: string;
  cardKinds?: string[] | null;
  grades?: string[] | null;
  players?: ReadonlyArray<{ id: number }> | null;
  isPresenting?: boolean | null;
};

export type CardSponsorContext = {
  kind: string;
  /** The card's grade (team lists, premierships, game day fixtures). */
  grade?: string | null;
  /** The one player the card is about (player-centred kinds). */
  playerId?: number | null;
  /**
   * A junior card. Junior cards keep the sponsor rule they had before the
   * team-first and presenting fallback steps (Dec 2026): a team list's own
   * sponsor, else the club-wide sponsors ticked for the kind, and nothing more.
   */
  junior?: boolean | null;
};

/**
 * Card kinds that are one team's card: when the card's grade has its own
 * sponsor (a sponsor tagged with that grade), that sponsor is the card's
 * sponsor, whatever card types it ticks. A team list always worked this way;
 * a premiership card and a game day fixture card joined it in Dec 2026, so a
 * Female A Grade premiership shows the Female A team's sponsor.
 */
export const TEAM_SPONSOR_KINDS: ReadonlySet<string> = new Set([
  "teamList",
  "premiership",
  "matchDay",
]);

/** Where a card's sponsors came from (see `resolveCardSponsors`). */
export type CardSponsorSource = "player" | "team" | "club" | "presenting" | "none";

const hasTeams = (sp: SponsorLike) => (sp.grades ?? []).some((g) => gradeMatchKey(g));
const hasPlayers = (sp: SponsorLike) => (sp.players ?? []).length > 0;

/**
 * Whether a sponsor shows club-wide on `kind`. A player sponsor (one tagged
 * with players) is personal: it shows on other cards only where its card
 * types are set and include the kind.
 */
function clubWide(sp: SponsorLike, kind: string): boolean {
  if (!hasPlayers(sp)) return sponsorAppliesToKind(sp.cardKinds, kind);
  return (sp.cardKinds ?? []).includes(kind);
}

const presentingFirst = <S extends SponsorLike>(list: S[]) =>
  list.sort((a, b) => Number(!!b.isPresenting) - Number(!!a.isPresenting));

/** The card's player when sponsors can follow them: a real, non-fill-in id on a player kind. */
function sponsoredPlayer(ctx: CardSponsorContext): number | null {
  const id = ctx.playerId;
  if (!PLAYER_SPONSOR_KINDS.has(ctx.kind)) return null;
  if (id == null || !Number.isInteger(id) || id <= 0 || isFillInPlayerId(id)) return null;
  return id;
}

/** The sponsors tagged with `grade` (its team sponsors), in library order. */
function teamSponsors<S extends SponsorLike>(
  sponsors: readonly S[],
  grade: string | null | undefined,
): S[] {
  const key = gradeMatchKey(grade);
  return key
    ? sponsors.filter((sp) => (sp.grades ?? []).some((g) => gradeMatchKey(g) === key))
    : [];
}

/**
 * The sponsors a card carries, in strip order, and where they came from:
 *
 *  1. a card about one player with sponsors of their own carries those only;
 *  2. a team's card (`TEAM_SPONSOR_KINDS`) whose grade has its own sponsor
 *     carries that sponsor only (a junior card: team lists only, as before);
 *  3. otherwise the club-wide sponsors ticked for the kind, the presenting
 *     sponsor first, leaving out another team's sponsor on a team list and
 *     every player sponsor on a player card;
 *  4. when that leaves nothing, the club's presenting sponsor, so its logo
 *     shows wherever its name does. Never on a junior card, and never where
 *     step 3 leaves it out (another team's sponsor on a team list, a player
 *     sponsor on a player card).
 *
 * A senior player card (`SINGLE_SPONSOR_PLAYER_KINDS`) carries one sponsor:
 * the first of the player's own, else the presenting sponsor (ticked for the
 * kind or not), else the first club sponsor of step 3. Junior cards and every
 * other kind keep the steps above.
 */
export function resolveCardSponsors<S extends SponsorLike>(
  sponsors: readonly S[],
  ctx: CardSponsorContext,
): { sponsors: S[]; source: CardSponsorSource } {
  const { sponsors: strip, source } = resolveWithOwn(sponsors, ctx);
  return { sponsors: strip, source };
}

/**
 * `resolveCardSponsors`, plus every sponsor of the card's player's own (the
 * `{{playerSponsor…}}` fields name the first two, even where the strip keeps
 * one).
 */
function resolveWithOwn<S extends SponsorLike>(
  sponsors: readonly S[],
  ctx: CardSponsorContext,
): { sponsors: S[]; source: CardSponsorSource; own: S[] } {
  const { kind } = ctx;
  const junior = ctx.junior === true;
  // A senior player card has one sponsor spot (SINGLE_SPONSOR_PLAYER_KINDS).
  const single = !junior && SINGLE_SPONSOR_PLAYER_KINDS.has(kind);
  const playerId = sponsoredPlayer(ctx);
  if (playerId !== null) {
    const own = sponsors.filter((sp) => (sp.players ?? []).some((p) => p.id === playerId));
    if (own.length > 0) return { sponsors: single ? own.slice(0, 1) : own, source: "player", own };
  }
  if (TEAM_SPONSOR_KINDS.has(kind) && (!junior || kind === "teamList")) {
    const own = teamSponsors(sponsors, ctx.grade);
    if (own.length > 0) return { sponsors: own, source: "team", own: [] };
  }
  const leaveOut =
    kind === "teamList" ? hasTeams : PLAYER_SPONSOR_KINDS.has(kind) ? hasPlayers : () => false;
  const presenting = junior ? undefined : sponsors.find((sp) => sp.isPresenting);
  const presentingShows = presenting !== undefined && !leaveOut(presenting);
  // One spot, the player's own sponsor aside: the presenting sponsor, else the
  // first club sponsor ticked for the kind.
  if (single && presentingShows) return { sponsors: [presenting], source: "presenting", own: [] };
  const club = presentingFirst(sponsors.filter((sp) => !leaveOut(sp) && clubWide(sp, kind)));
  if (club.length > 0)
    return { sponsors: single ? club.slice(0, 1) : club, source: "club", own: [] };
  if (presentingShows) return { sponsors: [presenting], source: "presenting", own: [] };
  return { sponsors: [], source: "none", own: [] };
}

/** The sponsors a card carries, in strip order (`resolveCardSponsors`). */
export function sponsorsForCard<S extends SponsorLike>(
  sponsors: readonly S[],
  ctx: CardSponsorContext,
): S[] {
  return resolveCardSponsors(sponsors, ctx).sponsors;
}

/**
 * The card's strip, its "presented by" name and the player's own sponsors.
 * On a player's card that carries their sponsors, the line names the first of
 * them and `playerSponsors` lists them (the `{{playerSponsor…}}` fields). On a
 * team's card that carries its team's sponsor, the line names that sponsor,
 * so the name and the logo agree. Otherwise the line names the club's
 * presenting sponsor (null when there is none) and `playerSponsors` is empty.
 */
export function cardSponsors<S extends SponsorLike>(
  sponsors: readonly S[],
  ctx: CardSponsorContext,
): { sponsors: S[]; presentingName: string | null; playerSponsors: S[] } {
  const { sponsors: strip, source, own } = resolveWithOwn(sponsors, ctx);
  const first = strip[0];
  const named = (source === "player" || source === "team") && first !== undefined;
  return {
    sponsors: strip,
    presentingName: named ? first.name : (sponsors.find((sp) => sp.isPresenting)?.name ?? null),
    playerSponsors: source === "player" ? own : [],
  };
}
