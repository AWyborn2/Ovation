import {
  getListAwardNomineesQueryKey,
  useListAwardNominees,
  useListSponsors,
  type Award,
  type AwardsNightSlide,
} from "@workspace/api-client-react";
import { useTenantBrand } from "@/lib/brand-context";
import { contrastRatio } from "@/lib/pack-render/tokens";
import { formatSeason } from "@/components/admin-awards/helpers";

/**
 * A plain, club-coloured 16:9 preview of one slide, so the running order can
 * be checked while building (Phase 2). The finished Social Studio designs
 * replace this in Phase 3; the content shown here is exactly what those
 * designs will be fed.
 */
export function SlidePreview({
  slide,
  awards,
  season,
  revealed = true,
}: {
  slide: AwardsNightSlide;
  awards: readonly Award[];
  season: number;
  /** Reveal slides: false shows the "And the winner is…" step. */
  revealed?: boolean;
}) {
  const brand = useTenantBrand();
  const bg = brand.backgroundColour || "#0b1f33";
  // The accent carries the winner's name: fall back to white when the club's
  // colour wouldn't be readable on its background (WCAG AA, 4.5:1).
  const brandAccent = brand.primaryColour || "#f5c518";
  const accent = contrastRatio(brandAccent, bg) >= 4.5 ? brandAccent : "#ffffff";
  const award = slide.awardId == null ? undefined : awards.find((a) => a.id === slide.awardId);

  return (
    <div
      className="relative aspect-video w-full overflow-hidden rounded-lg text-white shadow-inner"
      style={{ background: `linear-gradient(135deg, ${bg} 0%, ${bg} 60%, ${accent} 160%)` }}
      role="img"
      aria-label="Slide preview"
    >
      {brand.logoUrl && (
        <img src={brand.logoUrl} alt="" className="absolute right-[3%] top-[4%] h-[14%] w-auto" />
      )}
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-[3%] px-[8%] text-center">
        <SlideBody
          slide={slide}
          award={award}
          season={season}
          revealed={revealed}
          accent={accent}
        />
      </div>
      {slide.skip && (
        <div className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs">Skipped</div>
      )}
    </div>
  );
}

function SlideBody({
  slide,
  award,
  season,
  revealed,
  accent,
}: {
  slide: AwardsNightSlide;
  award: Award | undefined;
  season: number;
  revealed: boolean;
  accent: string;
}) {
  const heading = (text: string | null | undefined, big = false) =>
    text ? (
      <h3
        className={`font-bold leading-tight ${big ? "text-[clamp(1rem,4vw,2.5rem)]" : "text-[clamp(0.9rem,3vw,1.9rem)]"}`}
      >
        {text}
      </h3>
    ) : null;
  const body = (text: string | null | undefined) =>
    text ? <p className="max-w-[80%] text-[clamp(0.6rem,1.6vw,1rem)] opacity-90">{text}</p> : null;

  if (slide.type === "nominees" || slide.type === "reveal") {
    if (!award) return heading("Pick an award for this slide");
    const winners = award.winners.filter((w) => w.season === season);
    return (
      <>
        <p
          className="text-[clamp(0.55rem,1.4vw,0.9rem)] uppercase tracking-[0.2em]"
          style={{ color: accent }}
        >
          {award.category || "Award"} · {formatSeason(season)}
        </p>
        {heading(award.title, true)}
        {slide.type === "nominees" ? (
          <NomineeNames awardId={award.id} season={season} />
        ) : !revealed ? (
          body("And the winner is…")
        ) : winners.length === 0 ? (
          body("No winner recorded yet")
        ) : (
          winners.map((w) => (
            <div key={w.id} className="flex flex-col items-center gap-[2%]">
              {w.photoUrl && (
                <img
                  src={w.photoUrl}
                  alt=""
                  className="h-[clamp(3rem,14vw,9rem)] w-[clamp(3rem,14vw,9rem)] rounded-full object-cover"
                  style={{ boxShadow: `0 0 0 4px ${accent}` }}
                />
              )}
              <p
                className="text-[clamp(1rem,3.6vw,2.2rem)] font-extrabold"
                style={{ color: accent }}
              >
                {w.name}
              </p>
              {w.statLineOverride && body(w.statLineOverride)}
              {w.citation && body(w.citation)}
            </div>
          ))
        )}
      </>
    );
  }
  if (slide.type === "sponsors") return <SponsorsBody heading={slide.heading} />;
  return (
    <>
      {heading(slide.heading, slide.type === "title")}
      {body(slide.body)}
    </>
  );
}

function NomineeNames({ awardId, season }: { awardId: number; season: number }) {
  const { data = [] } = useListAwardNominees(awardId, {
    query: { queryKey: getListAwardNomineesQueryKey(awardId) },
  });
  const names = data.filter((n) => n.season === season);
  if (names.length === 0) {
    return <p className="text-sm opacity-80">No runners-up recorded for this season</p>;
  }
  return (
    <ul className="space-y-1 text-[clamp(0.8rem,2.4vw,1.4rem)] font-semibold">
      {names.map((n) => (
        <li key={n.id}>{n.name}</li>
      ))}
    </ul>
  );
}

function SponsorsBody({ heading }: { heading: string | null | undefined }) {
  const { data = [] } = useListSponsors();
  return (
    <>
      {heading && <h3 className="text-[clamp(0.9rem,3vw,1.9rem)] font-bold">{heading}</h3>}
      <div className="flex flex-wrap items-center justify-center gap-[4%]">
        {data.slice(0, 8).map((s) => (
          <img
            key={s.id}
            src={s.logoUrl}
            alt={s.name}
            className="h-[clamp(1.5rem,6vw,4rem)] w-auto rounded bg-white/90 p-1"
          />
        ))}
      </div>
    </>
  );
}
