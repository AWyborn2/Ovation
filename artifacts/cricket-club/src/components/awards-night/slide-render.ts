import type { AwardsNightSlide, SocialSettingsBundle } from "@workspace/api-client-react";
import { cardSponsors } from "@workspace/scorecard/card-sponsors";
import { buildPackData, presentingSponsorName, tenantHashtag } from "@/lib/pack-card-data";
import type { PackCardData } from "@/lib/pack-render";
import type { ShareCardInput } from "@/lib/share-card";
import { slideToCardInput, type SlideAward, type SlideNominee } from "./slide-input";

/** Awards night slides use Club Kit's awards layouts, in the club's colours. */
export const AWARDS_NIGHT_PACK_ID = "club-kit-v1";

export interface SlideRenderArgs {
  slide: AwardsNightSlide;
  awards: readonly SlideAward[];
  season: number;
  revealed: boolean;
  titleSubline?: string;
  /** Runners-up for a nominees slide. */
  nominees?: readonly SlideNominee[];
  /** Drawn for the room on the night: see SlideContext.forAudience. */
  forAudience?: boolean;
  /** The club's Social Studio settings (brand, sponsors, hashtag). */
  bundle: SocialSettingsBundle | undefined;
  /**
   * A junior awards night (Phase 7). The card is marked junior, so the renderer
   * applies the junior photo rule (ADR-007); the photo it carries is the one the
   * server already allowed, so it is marked allowed.
   */
  junior?: boolean;
}

/**
 * Everything the card renderer needs for one awards night slide: the card
 * input, the club's brand data and whether the sponsor strip shows. The
 * builder preview, the live show and the downloads all draw from this, so a
 * download is exactly what the screen showed.
 *
 * Sponsors follow the club's own rules (cardSponsors): presenting sponsor
 * first, never a player's or a team's own sponsor or one limited to other card
 * types, and none at all when the club has sponsors switched off. An award's
 * own presenting sponsor leads its slides.
 */
export function awardSlideRender(args: SlideRenderArgs): {
  input: ShareCardInput;
  data: PackCardData;
  sponsorsOn: boolean;
  junior: boolean;
} {
  const { slide, awards, bundle } = args;
  const sponsorsEnabled = !!bundle?.settings?.sponsorsEnabled;
  const active = bundle?.activeSponsors ?? [];
  const clubSponsors = sponsorsEnabled ? cardSponsors(active, { kind: "awardSlide" }).sponsors : [];
  const base = slideToCardInput(
    slide,
    {
      awards,
      season: args.season,
      titleSubline: args.titleSubline,
      nomineesByAward:
        slide.type === "nominees" && slide.awardId != null
          ? new Map([[slide.awardId, args.nominees ?? []]])
          : undefined,
      sponsorLogos: clubSponsors.map((s) => s.logoUrl).filter(Boolean),
      forAudience: args.forAudience,
    },
    args.revealed,
  );
  const junior = args.junior === true;
  // The only photo an award slide carries is the winner's, which for a junior
  // night the server has already checked; any other slide gets no marker.
  const hasWinnerPhoto = !!(base as { photoUrl?: string | null }).photoUrl;
  const input = junior
    ? ({
        ...base,
        junior: true,
        ...(hasWinnerPhoto ? { juniorPhotoAllowed: true } : {}),
      } as ShareCardInput)
    : base;
  const award = awards.find((a) => a.id === slide.awardId);
  const own =
    sponsorsEnabled && award?.sponsorId != null
      ? active.filter((s) => s.id === award.sponsorId)
      : [];
  const strip = (own.length > 0 ? own : clubSponsors)
    .slice(0, 3)
    .map(({ name, logoUrl }) => ({ name, logoUrl }));
  const data = buildPackData({
    brand: bundle?.brand,
    hashtag: tenantHashtag(bundle),
    sponsors: strip,
    presentingSponsorName: own[0]?.name ?? presentingSponsorName(bundle, sponsorsEnabled),
    packColourModes: bundle?.settings?.packColourModes,
    names: bundle?.cardNames,
  });
  return { input, data, sponsorsOn: (data.sponsors?.length ?? 0) !== 0, junior };
}
