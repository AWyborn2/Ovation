import { useMemo } from "react";
import {
  getGetSocialSettingsQueryKey,
  getListAwardNomineesQueryKey,
  useGetSocialSettings,
  useListAwardNominees,
  type Award,
  type AwardsNightSlide,
  type SocialSettingsBundle,
} from "@workspace/api-client-react";
import { PackCard } from "@/components/pack-card";
import { buildPackData, presentingSponsorName, tenantHashtag } from "@/lib/pack-card-data";
import { WIDESCREEN_FRAME } from "@/lib/pack-render/tokens";
import { slideToCardInput } from "./slide-input";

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
}: {
  slide: AwardsNightSlide;
  awards: readonly Award[];
  season: number;
  revealed?: boolean;
  titleSubline?: string;
  width?: number;
  className?: string;
}) {
  const settingsQ = useGetSocialSettings({ query: { queryKey: getGetSocialSettingsQueryKey() } });
  const bundle = settingsQ.data as SocialSettingsBundle | undefined;
  const awardId = slide.type === "nominees" ? (slide.awardId ?? 0) : 0;
  const nominees = useListAwardNominees(awardId, {
    query: { enabled: awardId > 0, queryKey: getListAwardNomineesQueryKey(awardId) },
  });

  const input = useMemo(
    () =>
      slideToCardInput(
        slide,
        {
          awards,
          season,
          titleSubline,
          nomineesByAward: awardId > 0 ? new Map([[awardId, nominees.data ?? []]]) : undefined,
        },
        revealed,
      ),
    [slide, awards, season, titleSubline, awardId, nominees.data, revealed],
  );

  const data = useMemo(() => {
    const all = (bundle?.activeSponsors ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      logoUrl: s.logoUrl,
    }));
    const award = awards.find((a) => a.id === slide.awardId);
    // An award's own presenting sponsor leads its slides; other slides carry
    // the club's sponsors (up to three logos).
    const own = award?.sponsorId != null ? all.filter((s) => s.id === award.sponsorId) : [];
    const sponsors = (own.length > 0 ? own : all)
      .slice(0, 3)
      .map(({ name, logoUrl }) => ({ name, logoUrl }));
    return buildPackData({
      brand: bundle?.brand,
      hashtag: tenantHashtag(bundle),
      sponsors,
      presentingSponsorName: own[0]?.name ?? presentingSponsorName(bundle, true),
      packColourModes: bundle?.settings?.packColourModes,
      names: bundle?.cardNames,
    });
  }, [bundle, awards, slide.awardId]);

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
