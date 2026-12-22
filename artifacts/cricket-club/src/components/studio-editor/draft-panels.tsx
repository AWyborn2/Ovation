/**
 * A draft's card and content panels in the full editor (full draft editor
 * plan, stages 1 and 2): the draft's real card data (the club's brand and
 * sponsors, and its own photo), and the draft editor's Cricket, Players,
 * Photos, Uploads, Live stats and Brand panels, for a draft's design or a
 * draft made into pages.
 */
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Image as ImageIcon,
  ListOrdered,
  Palette,
  Radio,
  Trophy,
  Upload,
  Users,
} from "lucide-react";
import {
  DEFAULT_TEAM_LIST_ORDER,
  TEAM_LIST_ORDER_LABELS,
  isTeamListOrder,
  readCardContentSettings,
  teamListHasShirtNumbers,
  teamListInputOrder,
  type TeamListOrder,
} from "@workspace/scorecard/card-content";
import { PlayerOrderControl } from "@/components/social-studio/player-order";
import {
  getGetSocialDraftQueryKey,
  getGetSocialSettingsQueryKey,
  getListCardThemesQueryKey,
  getListSocialDraftsQueryKey,
  updateSocialDraft,
  useGetSocialSettings,
  useListCardThemes,
  type CardTheme as ApiCardTheme,
  type SocialDraft,
  type SocialSettingsBundle,
} from "@workspace/api-client-react";
import {
  BrandPanel,
  CricketPanel,
  LiveStatsPanel,
  PhotosPanel,
  PlayersPanel,
  UploadsPanel,
  matchDayFixtureId,
} from "@/components/studio-editor/content-panels";
import { recolourToBrand, setSponsorLock } from "@/components/studio-editor/content";
import { draftInput, isJuniorDraft } from "@/components/social-queue/draft-meta";
import { pageForInput, pageTokens } from "@workspace/scorecard/kind-templates";
import { useBrand } from "@/lib/brand-context";
import {
  buildPackData,
  draftLayerPhotos,
  cardGrade,
  cardSponsorData,
  tenantHashtag,
  withGroundPhoto,
} from "@/lib/pack-card-data";
import { BLANK_PACK_ID, packTextFields, type PackCardData } from "@/lib/pack-render";
import type { ShareCardInput } from "@/lib/share-card";
import type { EditorDraftMode } from "@/pages/admin-template-editor";

export type DraftContent = {
  input: ShareCardInput;
  data: PackCardData;
  bundle: SocialSettingsBundle | undefined;
  theme: ApiCardTheme | null;
  /** Lists and this draft again, after a save. */
  refresh: () => void;
  panels: NonNullable<EditorDraftMode["panels"]>;
  /** Recolour to brand and the sponsor-strip lock, for the editor's Edit page panel. */
  pageSettings: NonNullable<EditorDraftMode["pageSettings"]>;
};

export function useDraftContent(draft: SocialDraft): DraftContent {
  const qc = useQueryClient();
  const brand = useBrand();
  const input = (draftInput(draft) ?? { kind: "player" }) as ShareCardInput;
  const settingsQ = useGetSocialSettings({ query: { queryKey: getGetSocialSettingsQueryKey() } });
  const bundle = settingsQ.data as SocialSettingsBundle | undefined;
  const themesQ = useListCardThemes({ query: { queryKey: getListCardThemesQueryKey() } });
  const themes = (themesQ.data ?? []) as ApiCardTheme[];
  const theme = themes.find((t) => t.isDefault) ?? themes[0] ?? null;

  // The draft's card as it posts: the club's brand and sponsors, and its own photo.
  const grade = cardGrade(input);
  // A junior draft keeps a junior card's sponsor rule.
  const juniorDraft = isJuniorDraft(draft);
  const data = useMemo(
    () => ({
      ...buildPackData({
        brand: withGroundPhoto(bundle?.brand ?? brand, brand),
        hashtag: tenantHashtag(bundle),
        // The club's strip, a team's own sponsor, or the card's player's sponsors.
        ...cardSponsorData(
          bundle,
          { kind: input.kind, grade, junior: juniorDraft },
          true,
          draft.subjectPlayerId,
        ),
        packColourModes: bundle?.settings.packColourModes,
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
    }),
    [
      bundle,
      brand,
      input.kind,
      grade,
      juniorDraft,
      draft.subjectPlayerId,
      draft.photoUrl,
      draft.photoFocus,
      draft.photoSource,
      draft.layerPhotos,
    ],
  );
  const palette = [
    bundle?.brand?.primaryColour ?? brand.primaryColour,
    bundle?.brand?.backgroundColour ?? brand.backgroundColour,
  ].filter((c): c is string => !!c);

  // Every field the card's page has (stage 3), else the kind's.
  const liveFields =
    pageTokens(input.kind, pageForInput(input))?.fields ?? packTextFields(input, BLANK_PACK_ID);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getListSocialDraftsQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetSocialDraftQueryKey(draft.id) });
  };

  const panels: DraftContent["panels"] = [
    {
      id: "cricket",
      label: "Cricket",
      icon: Trophy,
      render: ({ size, add }) => (
        <CricketPanel
          size={size}
          input={input}
          fixtureId={matchDayFixtureId(input.kind, draft.sourceKey)}
          onAdd={(l) => add([l])}
        />
      ),
    },
    {
      id: "players",
      label: "Players",
      icon: Users,
      render: ({ size, add }) => <PlayersPanel size={size} onAddMany={add} />,
    },
    {
      id: "photos",
      label: "Photos",
      icon: ImageIcon,
      render: ({ size, add }) => (
        <PhotosPanel
          size={size}
          // A junior card takes approved junior stock only (ADR-007).
          rule={isJuniorDraft(draft) ? "juniorCard" : "senior"}
          onAdd={(l) => add([l])}
          // The card's own photo is the draft's: every photo layer shows it.
          onSetPhoto={async (url) => {
            await updateSocialDraft(draft.id, { photoUrl: url });
            refresh();
          }}
        />
      ),
    },
    {
      id: "uploads",
      label: "Uploads",
      icon: Upload,
      render: ({ size, add }) => (
        // A junior design places vector uploads only (round 3 retest, #8).
        <UploadsPanel size={size} onAdd={(l) => add([l])} vectorOnly={isJuniorDraft(draft)} />
      ),
    },
    {
      id: "live",
      label: "Live stats",
      icon: Radio,
      render: ({ size, add, values }) => (
        <LiveStatsPanel size={size} fields={liveFields} values={values} onAdd={(l) => add([l])} />
      ),
    },
    {
      id: "brand",
      label: "Brand",
      icon: Palette,
      render: ({ size, add, page, setPage }) => (
        <BrandPanel
          size={size}
          logoUrl={(bundle?.brand ?? brand).logoUrl ?? null}
          palette={palette}
          sponsorLock={!!page.sponsorLock}
          onAdd={(l) => add([l])}
          onRecolour={() => setPage(recolourToBrand(page, palette))}
          onSponsorLock={(on) => setPage(setSponsorLock(page, on))}
        />
      ),
    },
  ];
  // A Team List card's own player order (build decision 16): the Card panel.
  if (input.kind === "teamList")
    panels.unshift({
      id: "card",
      label: "Card",
      icon: ListOrdered,
      render: () => (
        <TeamListCardPanel
          input={input}
          clubOrder={
            readCardContentSettings(bundle?.settings.cardContent).teamList.playerOrder ??
            DEFAULT_TEAM_LIST_ORDER
          }
          onOrder={async (playerOrder) => {
            await updateSocialDraft(draft.id, { playerOrder });
            refresh();
          }}
        />
      ),
    });

  const pageSettings: DraftContent["pageSettings"] = ({ page, setPage }) => (
    <div className="space-y-2">
      <button
        type="button"
        className="w-full rounded-lg bg-[var(--ed-accent)] px-2 py-2 text-xs font-bold text-[var(--ed-on-accent)]"
        onClick={() => setPage(recolourToBrand(page, palette))}
      >
        Recolour to brand
      </button>
      <label className="flex items-center justify-between gap-3 rounded-xl bg-[var(--ed-card)] p-3 text-sm">
        <span>
          <span className="block font-semibold">Lock sponsor strip</span>
          <span className="block text-xs text-[var(--ed-ink2)]">
            Keeps every sponsor on this card.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Lock sponsor strip"
          checked={!!page.sponsorLock}
          onChange={(e) => setPage(setSponsorLock(page, e.target.checked))}
          className="h-5 w-5 accent-[var(--ed-accent)]"
        />
      </label>
    </div>
  );

  return { input, data, bundle, theme, refresh, panels, pageSettings };
}

/**
 * A single Team List card's own settings: its player order. It changes this
 * design only; the club's default (Settings → What cards show) is untouched.
 */
export function TeamListCardPanel({
  input,
  clubOrder,
  onOrder,
}: {
  input: Extract<ShareCardInput, { kind: "teamList" }>;
  clubOrder: TeamListOrder;
  onOrder: (order: TeamListOrder | null) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const own = isTeamListOrder(input.playerOrderOverride) ? input.playerOrderOverride : null;
  const value = teamListInputOrder(input);
  const save = async (order: TeamListOrder | null) => {
    setSaving(true);
    setError(null);
    try {
      await onOrder(order);
    } catch {
      setError("Couldn't change the player order. Try again.");
    } finally {
      setSaving(false);
    }
  };
  const numbered = teamListHasShirtNumbers(input.players ?? []);
  return (
    <div className="space-y-3 p-1" data-testid="team-list-card-panel">
      <PlayerOrderControl
        id="card-panel"
        compact
        value={value}
        disabled={saving}
        onChange={(order) => void save(order)}
        hint={
          <>
            {value === "shirt" && !numbered
              ? "This card shows no shirt numbers, so its rows stay in the order it was made with. "
              : null}
            {own ? (
              <>
                For this design only; your club&rsquo;s default is{" "}
                {TEAM_LIST_ORDER_LABELS[clubOrder]}.{" "}
                <button
                  type="button"
                  className="underline"
                  disabled={saving}
                  onClick={() => void save(null)}
                  data-testid="card-panel-player-order-reset"
                >
                  Use the order it was made with
                </button>
              </>
            ) : (
              <>Changing it here changes this design only, never your club&rsquo;s default.</>
            )}
          </>
        }
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
