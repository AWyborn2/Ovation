/**
 * Shared `PackCardData` builder (U1).
 *
 * Every surface that mounts a pack card — the share-card modal, the Studio
 * composer, the Studio card-type gallery, and the carousel slide filmstrip —
 * must hand `renderPackCard` the SAME shape of tenant data. Before this module
 * each call site hand-rolled its own object, and they drifted: the composer and
 * the gallery passed nothing at all (so the Broadcast-Dark sample literals
 * "HALLS HEAD" / "#HALLSHEAD" / "eSA Sport" rendered for every tenant), and the
 * carousel narrowed `brand` to `{ name, logoUrl }` (so slides silently lost the
 * tenant's accent colour and tagline).
 *
 * Funnelling construction through one function makes that class of omission
 * impossible: a new call site gets every field or none.
 *
 * This is a plain function, not a hook, so the server still-render harness and
 * the unit tests can call it without React.
 */

import type { CardNames } from "@workspace/scorecard/card-names";
import type { PackCardData, PackColourMode } from "./pack-render";
import type { CardKind, PhotoPlacement, PhotoTransform } from "./share-card";
import { cardSponsors, sponsorsForCard } from "./share-card/sponsor-limit";

/**
 * Structural brand shape accepted by the builder.
 *
 * Deliberately loose so both the resolved `ClubBrand` (from `useBrand()`) and
 * `SocialSettingsBundle["brand"]` satisfy it without a cast at the call site.
 */
export interface PackBrandSource {
  name?: string | null;
  tagline?: string | null;
  logoUrl?: string | null;
  /** Hero image slots; `cards` is the club's ground behind card designs. */
  heroImages?: { cards?: string | null } | null;
  primaryColour?: string | null;
  backgroundColour?: string | null;
  juniorsColour?: string | null;
}

/**
 * A card brand with the club's ground photo (Admin → Branding → Card
 * background) taken from `club` — the social settings bundle's brand doesn't
 * carry the hero image slots.
 */
export function withGroundPhoto<B extends PackBrandSource>(
  brand: B | null | undefined,
  club: { heroImages?: { cards?: string | null } | null } | null | undefined,
): (B & PackBrandSource) | null | undefined {
  const cards = club?.heroImages?.cards;
  if (!brand || !cards) return brand;
  return { ...brand, heroImages: { ...(brand.heroImages ?? {}), cards } };
}

export interface BuildPackDataOptions {
  /** Tenant brand → clubLogo slot, clubName/clubTagline values, default tokens. */
  brand?: PackBrandSource | null;
  /** Pre-resolved club hashtag. Absent/empty renders no hashtag — never another club's. */
  hashtag?: string | null;
  /** Kind-filtered active sponsors; the first three logos fill sponsor1..3. */
  sponsors?: Array<{ name: string; logoUrl: string }> | null;
  /** Designated presenting sponsor NAME → the "presented by <sponsor>" line. */
  presentingSponsorName?: string | null;
  /** The card's player's own sponsors → the `{{playerSponsor…}}` fields. Only sent when set. */
  playerSponsors?: Array<{ name: string; logoUrl: string }> | null;
  /** Uploaded / gallery-selected photo, overriding the input's own photoUrl. */
  photoUrl?: string | null;
  /** Focal point + zoom; only the focal point is applied in the pack path. */
  photoTransform?: PhotoTransform | null;
  /** The photo's focus box and size (a draft's `photoFocus`); frames crop to it. */
  photoFocus?: PackCardData["photoFocus"];
  /** Sourced photo layers' own photos (a draft's `layerPhotos`); only sent when set. */
  layerPhotos?: PackCardData["layerPhotos"];
  /**
   * The canvas renderer's placement vocabulary ("feature" | "headshot"), mapped
   * onto the pack's own ("fullBleed" | "contained") below. Absent → contained,
   * which is behaviourally identical to omitting the field entirely.
   */
  photoPlacement?: PhotoPlacement | null;
  /** Admin per-slot image overrides (B1). Only forwarded when non-empty. */
  imageOverrides?: Record<string, string> | null;
  /**
   * The club's per-pack colour modes (`settings.packColourModes`). Absent →
   * every pack in "Club colours". Pass it from the settings bundle on EVERY
   * surface so previews, the editor and server renders agree.
   */
  packColourModes?: Record<string, string> | null;
  /** Per-card style-panel overrides (share modal). Only forwarded when set. */
  tokenOverride?: PackCardData["tokenOverride"];
  /**
   * The club's short names and crests (`SocialSettingsBundle.cardNames`, ADR-010
   * P1). Pass it from the settings bundle on EVERY surface, like the colour
   * modes, so previews and server renders print the same names.
   */
  names?: CardNames | null;
}

/**
 * Build the complete per-render tenant payload for `renderPackCard`.
 *
 * Field semantics are the renderer's (see `PackCardData` in `pack-render.ts`);
 * this function only assembles them from already-resolved inputs.
 */
export function buildPackData(options: BuildPackDataOptions = {}): PackCardData {
  const {
    brand,
    hashtag,
    sponsors,
    presentingSponsorName,
    playerSponsors,
    photoUrl,
    photoTransform,
    photoFocus,
    layerPhotos,
    photoPlacement,
    imageOverrides,
    packColourModes,
    tokenOverride,
    names,
  } = options;
  const modes = packModesFrom(packColourModes);
  const override = tokenOverride
    ? Object.fromEntries(Object.entries(tokenOverride).filter(([, v]) => Boolean(v)))
    : null;

  return {
    brand: brand
      ? {
          name: brand.name,
          // Club tagline (A9) → the pack header sub-line; empty when unset.
          tagline: brand.tagline,
          logoUrl: brand.logoUrl,
          // The club's ground photo, behind card designs ({{groundPhoto}});
          // absent for a club without one, so its card data is unchanged.
          ...(brand.heroImages?.cards ? { groundPhotoUrl: brand.heroImages.cards } : {}),
          // Colours seed the pack's DEFAULT token palette via
          // `brandDefaultTokens`: primary → accent always; background → panel
          // and deep stage in "Club colours", juniors → panel in "Pack's own look".
          primaryColour: brand.primaryColour,
          backgroundColour: brand.backgroundColour,
          juniorsColour: brand.juniorsColour,
        }
      : null,
    hashtag,
    sponsors,
    presentingSponsorName,
    // Only sent when the card's player has sponsors, so other renders are unchanged.
    ...(playerSponsors && playerSponsors.length ? { playerSponsors } : {}),
    photoUrl,
    photoTransform,
    // Only sent when set, so a render without one is unchanged.
    ...(photoFocus ? { photoFocus } : {}),
    ...(layerPhotos && Object.keys(layerPhotos).length ? { layerPhotos } : {}),
    // On a pack card, "feature" promotes the photo to a full-bleed action shot;
    // "headshot" (and absent) keeps it contained in the template's framed region.
    photoPlacement: photoPlacement === "feature" ? "fullBleed" : "contained",
    // Only sent when non-empty so a no-override render stays byte-identical to
    // one built before per-slot overrides existed.
    imagesOverride:
      imageOverrides && Object.keys(imageOverrides).length ? imageOverrides : undefined,
    // Only the packs a club switched to "Pack's own look" need a key; absent =
    // "Club colours" everywhere.
    ...(modes ? { packColourModes: modes } : {}),
    ...(override && Object.keys(override).length ? { tokenOverride: override } : {}),
    // Only sent when the club set a name or a crest is known; absent = automatic names.
    ...(names && Object.values(names).some((m) => m && Object.keys(m).length) ? { names } : {}),
  };
}

/**
 * Narrow a stored mode map (the API types it as plain strings) to the
 * renderer's vocabulary: only `"pack"` entries matter, since absent already
 * means `"club"`. Null when no pack is on its own look.
 */
function packModesFrom(
  raw: Record<string, string> | null | undefined,
): Record<string, PackColourMode> | null {
  if (!raw) return null;
  const out: Record<string, PackColourMode> = {};
  for (const [packId, mode] of Object.entries(raw)) if (mode === "pack") out[packId] = "pack";
  return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------------------
// Bundle resolution helpers
// ---------------------------------------------------------------------------
//
// The three inputs above that are derived (rather than passed straight through)
// were each re-derived at every call site. Same drift risk as the payload
// itself, so they live here too. Structurally typed so `SocialSettingsBundle`
// satisfies them without this module depending on the generated API client.

/**
 * A club name shortened for card COPY: "Mandurah Cricket Club" → "Mandurah".
 * Sample content reads as prose ("Mandurah won by 5 wickets"), where the full
 * legal name is noise. Falls back to the input when stripping would empty it.
 */
/**
 * A draft's sourced photo layers' photos (photo layer sources) while its photo
 * is automatic; null once an admin chose or cleared the photo, which then
 * shows on every photo layer (KTD6).
 */
export function draftLayerPhotos(draft: {
  photoSource?: string | null;
  layerPhotos?: PackCardData["layerPhotos"];
}): PackCardData["layerPhotos"] {
  const auto = draft.photoSource == null || draft.photoSource.startsWith("auto:");
  return auto ? (draft.layerPhotos ?? null) : null;
}

export function shortClubName(name: string): string {
  return name.replace(/\s+Cricket Club$/i, "").trim() || name;
}

export interface PackSettingsSource {
  settings?: { clubHashtag?: string | null } | null;
  brand?: { shortName?: string | null } | null;
  activeSponsors?: Array<{
    name: string;
    logoUrl: string;
    cardKinds?: string[] | null;
    grades?: string[] | null;
    players?: Array<{ id: number }> | null;
    isPresenting?: boolean | null;
  }> | null;
}

/**
 * The tenant's club hashtag: its configured value, else one derived from its
 * short name, else empty. Never another club's — a brand-less tenant gets "".
 */
export function tenantHashtag(bundle?: PackSettingsSource | null): string {
  return (
    bundle?.settings?.clubHashtag ??
    (bundle?.brand?.shortName ? `#${bundle.brand.shortName.replace(/\s+/g, "")}` : "")
  );
}

/** Active sponsors that apply to `kind`. Empty when the sponsor strip is off. */
export function kindSponsors(
  bundle: PackSettingsSource | null | undefined,
  kind: CardKind,
  enabled: boolean,
  /** The card's grade: a team's card carries its team's own sponsor. */
  grade?: string | null,
  /** A junior card: no team-first or presenting fallback beyond what it had. */
  junior?: boolean,
): Array<{ name: string; logoUrl: string }> {
  if (!enabled || !bundle?.activeSponsors) return [];
  // The presenting (headline) sponsor's logo leads the strip.
  return sponsorsForCard(bundle.activeSponsors, { kind, grade, junior }).map((sp) => ({
    name: sp.name,
    logoUrl: sp.logoUrl,
  }));
}

/**
 * A card's sponsor strip and "presented by" name, as the server's post render
 * works them out (`cardSponsors`): a team's own sponsor, on a card about one
 * player that player's sponsors (player sponsors), else the club strip or the
 * presenting sponsor. Empty strip and no name when the sponsor strip is off.
 * `input.junior` (or a Junior Highlights card) keeps a junior card's rule.
 */
export function cardSponsorData(
  bundle: PackSettingsSource | null | undefined,
  input: { kind: string; grade?: unknown; junior?: unknown },
  enabled: boolean,
  /** The one player the card is about (a draft's `subjectPlayerId`). */
  playerId?: number | null,
): {
  sponsors: Array<{ name: string; logoUrl: string }>;
  presentingSponsorName: string | null;
  playerSponsors: Array<{ name: string; logoUrl: string }>;
} {
  if (!enabled || !bundle?.activeSponsors)
    return { sponsors: [], presentingSponsorName: null, playerSponsors: [] };
  const strip = cardSponsors(bundle.activeSponsors, {
    kind: input.kind,
    grade: cardGrade(input),
    playerId,
    junior: cardIsJunior(input),
  });
  return {
    sponsors: strip.sponsors.map((sp) => ({ name: sp.name, logoUrl: sp.logoUrl })),
    presentingSponsorName: strip.presentingName,
    playerSponsors: strip.playerSponsors.map((sp) => ({ name: sp.name, logoUrl: sp.logoUrl })),
  };
}

/** Whether a card input is a junior card (its `junior` flag, or a Junior Highlights card). */
export function cardIsJunior(input: { kind: string; junior?: unknown }): boolean {
  return input.kind === "juniorHighlights" || input.junior === true;
}

/** The grade a card is for, when it carries one (team lists, premierships). */
export function cardGrade(input: { kind: string }): string | null {
  const g = (input as { grade?: unknown }).grade;
  return typeof g === "string" && g ? g : null;
}

/**
 * The club's designated headline sponsor NAME → the "presented by" line. Not
 * kind-filtered. Null when sponsors are off, so the line drops entirely rather
 * than leaving orphan "presented by" prose.
 */
export function presentingSponsorName(
  bundle: PackSettingsSource | null | undefined,
  enabled: boolean,
): string | null {
  if (!enabled) return null;
  return bundle?.activeSponsors?.find((sp) => sp.isPresenting)?.name ?? null;
}

/** What `draftCardData` reads from a draft: its subject player and its own photos. */
export interface DraftCardDataSource {
  subjectPlayerId?: number | null;
  photoUrl?: string | null;
  photoFocus?: PackCardData["photoFocus"] | null;
  photoSource?: string | null;
  layerPhotos?: PackCardData["layerPhotos"];
}

/** The settings bundle pieces `draftCardData` reads (`SocialSettingsBundle` fits). */
export interface DraftCardBundle extends PackSettingsSource {
  brand?: (PackBrandSource & { shortName?: string | null }) | null;
  settings?: {
    clubHashtag?: string | null;
    packColourModes?: Record<string, string> | null;
  } | null;
  cardNames?: CardNames | null;
}

/**
 * A draft's card as it posts: the club's brand (with its ground photo, from
 * `club`), the card's sponsors (a team's own sponsor, or the card's player's
 * sponsors) and the draft's own photo, focus box and sourced layer photos.
 * The editor and every tile of the draft draw with this, so they agree.
 */
export function draftCardData(
  bundle: DraftCardBundle | null | undefined,
  club: PackBrandSource,
  input: { kind: string; grade?: unknown; junior?: unknown },
  junior: boolean,
  draft: DraftCardDataSource,
): PackCardData {
  return {
    ...buildPackData({
      brand: withGroundPhoto(bundle?.brand ?? club, club),
      hashtag: tenantHashtag(bundle),
      // The club's strip, a team's own sponsor, or the card's player's sponsors.
      ...cardSponsorData(
        bundle,
        { kind: input.kind, grade: cardGrade(input), junior },
        true,
        draft.subjectPlayerId,
      ),
      packColourModes: bundle?.settings?.packColourModes,
      names: bundle?.cardNames,
    }),
    photoUrl: draft.photoUrl ?? undefined,
    // The photo's focus box: frames the design hasn't positioned crop to it.
    ...(draft.photoFocus ? { photoFocus: draft.photoFocus } : {}),
    // Sourced photo layers' own photos, while the draft's photo is automatic.
    layerPhotos: draftLayerPhotos({
      photoSource: draft.photoSource,
      layerPhotos: draft.layerPhotos,
    }),
  };
}
