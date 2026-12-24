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
import { WIDESCREEN_FRAME } from "@/lib/pack-render/tokens";
import type { SlideAward, SlideNominee } from "./slide-input";
import { AWARDS_NIGHT_PACK_ID, awardSlideRender } from "./slide-render";

export { AWARDS_NIGHT_PACK_ID };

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

  const { input, data, sponsorsOn } = useMemo(
    () =>
      awardSlideRender({
        slide,
        awards,
        season,
        revealed,
        titleSubline,
        nominees: nomineeRows ?? [],
        forAudience,
        bundle,
      }),
    [slide, awards, season, revealed, titleSubline, nomineeRows, forAudience, bundle],
  );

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
