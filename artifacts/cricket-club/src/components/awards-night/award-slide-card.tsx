import { useMemo } from "react";
import {
  getGetSocialSettingsQueryKey,
  getListAwardNomineesQueryKey,
  useGetSocialSettings,
  useListAwardNominees,
  type AwardsNightSlide,
  type SocialSettingsBundle,
} from "@workspace/api-client-react";
import { PackCard } from "@/components/pack-card";
import { buildPackData, presentingSponsorName, tenantHashtag } from "@/lib/pack-card-data";
import { WIDESCREEN_FRAME } from "@/lib/pack-render/tokens";
import { cardSponsors } from "@workspace/scorecard/card-sponsors";
import { slideToCardInput, type SlideAward, type SlideNominee } from "./slide-input";

/** Awards night slides use Club Kit's awards layouts, in the club's colours. */
export const AWARDS_NIGHT_PACK_ID = "club-kit-v1";

/**
 * One awards night slide drawn by the real card renderer at 16:9
 * (plan 2026-12-23-001, Phase 3): the club's brand, crest and colours, and the
 * award's presenting sponsor (else the club's sponsors) along the foot.
 */
export function AwardSlideCard({
  slide,
  awards,
  season,
  revealed = true,
  titleSubline,
  width,
  className,
  nominees: givenNominees,
  forAudience = false,
}: {
  slide: AwardsNightSlide;
  awards: readonly SlideAward[];
  season: number;
  revealed?: boolean;
  titleSubline?: string;
  width?: number;
  className?: string;
  /**
   * The nominees slide's runners-up, when the caller already has them (the
   * show). Otherwise the admin's nominee list is fetched.
   */
  nominees?: readonly SlideNominee[];
  /** Drawn for the room on the night: see SlideContext.forAudience. */
  forAudience?: boolean;
}) {
  const settingsQ = useGetSocialSettings({ query: { queryKey: getGetSocialSettingsQueryKey() } });
  const bundle = settingsQ.data as SocialSettingsBundle | undefined;
  const awardId = slide.type === "nominees" ? (slide.awardId ?? 0) : 0;
  const nominees = useListAwardNominees(awardId, {
    query: {
      enabled: awardId > 0 && givenNominees === undefined,
      queryKey: getListAwardNomineesQueryKey(awardId),
    },
  });
  const nomineeRows = givenNominees ?? nominees.data;

  // The club's own sponsor rules (cardSponsors): presenting sponsor first, and
  // never a player's or a team's own sponsor or one limited to other card
  // types. Nothing at all when the club has sponsors switched off.
  const sponsorsEnabled = !!bundle?.settings?.sponsorsEnabled;
  const clubSponsors = useMemo(
    () =>
      sponsorsEnabled
        ? cardSponsors(bundle?.activeSponsors ?? [], { kind: "awardSlide" }).sponsors
        : [],
    [bundle, sponsorsEnabled],
  );

  const input = useMemo(
    () =>
      slideToCardInput(
        slide,
        {
          awards,
          season,
          titleSubline,
          nomineesByAward: awardId > 0 ? new Map([[awardId, nomineeRows ?? []]]) : undefined,
          sponsorLogos: clubSponsors.map((s) => s.logoUrl).filter(Boolean),
          forAudience,
        },
        revealed,
      ),
    [
      slide,
      awards,
      season,
      titleSubline,
      awardId,
      nomineeRows,
      revealed,
      clubSponsors,
      forAudience,
    ],
  );

  const data = useMemo(() => {
    const award = awards.find((a) => a.id === slide.awardId);
    // An award's own presenting sponsor leads its slides; others carry the club's.
    const own =
      sponsorsEnabled && award?.sponsorId != null
        ? (bundle?.activeSponsors ?? []).filter((s) => s.id === award.sponsorId)
        : [];
    const strip = (own.length > 0 ? own : clubSponsors)
      .slice(0, 3)
      .map(({ name, logoUrl }) => ({ name, logoUrl }));
    return buildPackData({
      brand: bundle?.brand,
      hashtag: tenantHashtag(bundle),
      sponsors: strip,
      presentingSponsorName: own[0]?.name ?? presentingSponsorName(bundle, sponsorsEnabled),
      packColourModes: bundle?.settings?.packColourModes,
      names: bundle?.cardNames,
    });
  }, [bundle, awards, slide.awardId, sponsorsEnabled, clubSponsors]);

  const sponsorsOn = (data.sponsors?.length ?? 0) !== 0;
  return (
    <PackCard
      input={input}
      size="landscape"
      frame={WIDESCREEN_FRAME}
      sponsorsOn={sponsorsOn}
      junior={false}
      data={data}
      packId={AWARDS_NIGHT_PACK_ID}
      width={width}
      className={className}
    />
  );
}
