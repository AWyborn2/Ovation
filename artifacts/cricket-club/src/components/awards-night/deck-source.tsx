/**
 * Which kind of awards night a builder, show or download is for: the senior
 * club awards, or the junior awards (plan 2026-12-23-001, Phase 7d).
 *
 * The two never mix (juniors isolation): a junior deck reads only the
 * `/api/juniors/awards*` endpoints and a senior deck only the senior ones. The
 * slide builder, player and downloads are shared; only these hooks differ.
 * Both endpoints answer in the same deck and show shapes.
 *
 * Every hook here calls both the senior and the junior hook (queries switched
 * off for the other kind, mutations simply unused), so the rules of hooks hold
 * whatever the kind.
 */
import { createContext, useContext, useMemo } from "react";
import {
  getGetAwardsNightQueryKey,
  getGetJuniorAwardsNightQueryKey,
  getListAdminAwardsQueryKey,
  getListAllJuniorAwardsQueryKey,
  getListAwardNomineesQueryKey,
  getListAwardsNightsQueryKey,
  getListJuniorAwardsNightsQueryKey,
  getListJuniorAwardsQueryKey,
  listAllJuniorAwards,
  listAwardNominees,
  useCreateAwardsNight,
  useCreateAwardsNightPresenterLink,
  useCreateJuniorAwardsNight,
  useCreateJuniorAwardsNightPresenterLink,
  useDeleteAwardsNight,
  useDeleteJuniorAwardsNight,
  useGetAwardsNight,
  useGetJuniorAwardsNight,
  useListAdminAwards,
  useListAllJuniorAwards,
  useListAwardNominees,
  useListAwardsNights,
  useListJuniorAwardsNights,
  usePublishAwardsNight,
  usePublishJuniorAwardsNight,
  useRebuildAwardsNight,
  useRebuildJuniorAwardsNight,
  useRevokeAwardsNightPresenterLink,
  useRevokeJuniorAwardsNightPresenterLink,
  useUpdateAwardsNight,
  useUpdateJuniorAwardsNight,
  type JuniorAdminAward,
} from "@workspace/api-client-react";
import type { QueryClient } from "@tanstack/react-query";
import type { SlideAward, SlideNominee } from "./slide-input";

export type DeckKind = "senior" | "junior";

const DeckKindContext = createContext<DeckKind>("senior");

export const DeckKindProvider = DeckKindContext.Provider;

export function useDeckKind(): DeckKind {
  return useContext(DeckKindContext);
}

/** Where a deck's screens live in the app. */
export function deckPaths(kind: DeckKind) {
  return kind === "junior"
    ? {
        rehearse: (id: number) => `/admin/junior-awards-night/${id}/rehearse`,
        present: (token: string) => `/juniors/present/${encodeURIComponent(token)}`,
        builder: "/admin/honours/junior-awards-night",
      }
    : {
        rehearse: (id: number) => `/admin/awards-night/${id}/rehearse`,
        present: (token: string) => `/present/${encodeURIComponent(token)}`,
        builder: "/admin/honours/awards-night",
      };
}

/** A junior award as the slides print it: the night's names, and the server's allowed photo. */
export function juniorSlideAward(a: JuniorAdminAward): SlideAward {
  return {
    id: a.id,
    title: a.title,
    category: a.category ?? a.ageGroup ?? null,
    sponsorId: a.sponsorId,
    winners: a.winners
      .filter((w) => w.roomName !== "")
      .map((w) => ({
        id: w.id,
        season: w.season,
        name: w.roomName,
        displayOrder: w.displayOrder,
        citation: w.citation,
        photoUrl: w.photoUrl,
        statLineOverride: w.statLineOverride,
      })),
  };
}

function juniorNominees(a: JuniorAdminAward | undefined): SlideNominee[] {
  return (a?.nominees ?? [])
    .filter((n) => n.roomName !== "")
    .map((n) => ({ season: n.season, placing: n.placing, name: n.roomName }));
}

/** The awards a deck's slides can name, with their winners, as the slides print them. */
export function useDeckAwards(kind: DeckKind): {
  awards: SlideAward[];
  /** For the "Award" picker and ordering. */
  ordered: (SlideAward & { displayOrder: number })[];
} {
  const senior = useListAdminAwards({
    query: { enabled: kind === "senior", queryKey: getListAdminAwardsQueryKey() },
  });
  const junior = useListAllJuniorAwards({
    query: { enabled: kind === "junior", queryKey: getListAllJuniorAwardsQueryKey() },
  });
  return useMemo(() => {
    const rows =
      kind === "junior"
        ? (junior.data ?? []).map((a) => ({ ...juniorSlideAward(a), displayOrder: a.displayOrder }))
        : (senior.data ?? []);
    const ordered = [...rows].sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);
    return { awards: rows, ordered };
  }, [kind, senior.data, junior.data]);
}

/** A nominees slide's runners-up (every season; the slide picks the night's). */
export function useDeckNominees(kind: DeckKind, awardId: number, enabled: boolean) {
  const senior = useListAwardNominees(awardId, {
    query: {
      enabled: enabled && kind === "senior" && awardId > 0,
      queryKey: getListAwardNomineesQueryKey(awardId),
    },
  });
  const junior = useListAllJuniorAwards({
    query: {
      enabled: enabled && kind === "junior" && awardId > 0,
      queryKey: getListAllJuniorAwardsQueryKey(),
    },
  });
  if (kind === "junior") {
    return junior.data ? juniorNominees(junior.data.find((a) => a.id === awardId)) : undefined;
  }
  return senior.data;
}

/**
 * What a download needs, read fresh: runners-up per award and, for a junior
 * night, the awards themselves (a child made private or a photo withdrawn since
 * the builder loaded must not reach the file). `awards` is undefined for a
 * senior night: the builder's list is used as before.
 */
export async function fetchDeckDownloadData(
  kind: DeckKind,
  qc: QueryClient,
  awardIds: readonly number[],
): Promise<{ awards?: SlideAward[]; nominees: Map<number, SlideNominee[]> }> {
  if (kind === "junior") {
    const all = await qc.fetchQuery({
      queryKey: getListAllJuniorAwardsQueryKey(),
      queryFn: () => listAllJuniorAwards(),
      staleTime: 0,
    });
    return {
      awards: all.map(juniorSlideAward),
      nominees: new Map(awardIds.map((id) => [id, juniorNominees(all.find((a) => a.id === id))])),
    };
  }
  return { nominees: await fetchSeniorNominees(qc, awardIds) };
}

async function fetchSeniorNominees(
  qc: QueryClient,
  awardIds: readonly number[],
): Promise<Map<number, SlideNominee[]>> {
  const lists = await Promise.all(
    awardIds.map((id) =>
      qc
        .fetchQuery({
          queryKey: getListAwardNomineesQueryKey(id),
          queryFn: () => listAwardNominees(id),
        })
        // No runners-up list for one award is better than no download (as before).
        .catch(() => [] as SlideNominee[]),
    ),
  );
  return new Map(awardIds.map((id, i) => [id, lists[i]]));
}

/** The deck list and the deck itself. */
export function useDeckQueries(kind: DeckKind, id: number | null) {
  const listS = useListAwardsNights({
    query: { enabled: kind === "senior" && id == null, queryKey: getListAwardsNightsQueryKey() },
  });
  const listJ = useListJuniorAwardsNights({
    query: {
      enabled: kind === "junior" && id == null,
      queryKey: getListJuniorAwardsNightsQueryKey(),
    },
  });
  const deckS = useGetAwardsNight(id ?? 0, {
    query: {
      enabled: kind === "senior" && id != null,
      queryKey: getGetAwardsNightQueryKey(id ?? 0),
    },
  });
  const deckJ = useGetJuniorAwardsNight(id ?? 0, {
    query: {
      enabled: kind === "junior" && id != null,
      queryKey: getGetJuniorAwardsNightQueryKey(id ?? 0),
    },
  });
  return {
    list: kind === "junior" ? listJ : listS,
    deck: kind === "junior" ? deckJ : deckS,
    listKey:
      kind === "junior" ? getListJuniorAwardsNightsQueryKey() : getListAwardsNightsQueryKey(),
    deckKey: (deckId: number) =>
      kind === "junior"
        ? getGetJuniorAwardsNightQueryKey(deckId)
        : getGetAwardsNightQueryKey(deckId),
  };
}

/** What publishing changes: the awards lists the builder and honour board read. */
export function deckAwardKeys(kind: DeckKind) {
  return kind === "junior"
    ? [getListAllJuniorAwardsQueryKey(), getListJuniorAwardsQueryKey()]
    : [getListAdminAwardsQueryKey()];
}

/** The deck mutations, for the deck's kind. */
export function useDeckMutations(kind: DeckKind) {
  const s = {
    create: useCreateAwardsNight(),
    update: useUpdateAwardsNight(),
    rebuild: useRebuildAwardsNight(),
    remove: useDeleteAwardsNight(),
  };
  const j = {
    create: useCreateJuniorAwardsNight(),
    update: useUpdateJuniorAwardsNight(),
    rebuild: useRebuildJuniorAwardsNight(),
    remove: useDeleteJuniorAwardsNight(),
  };
  return kind === "junior" ? j : s;
}

type LinkOptions = Parameters<typeof useCreateAwardsNightPresenterLink>[0];

export function usePresenterLinkMutations(kind: DeckKind, options: LinkOptions) {
  const s = {
    create: useCreateAwardsNightPresenterLink(options),
    revoke: useRevokeAwardsNightPresenterLink(options),
  };
  const j = {
    create: useCreateJuniorAwardsNightPresenterLink(options),
    revoke: useRevokeJuniorAwardsNightPresenterLink(options),
  };
  return kind === "junior" ? j : s;
}

type PublishOptions = Parameters<typeof usePublishAwardsNight>[0];

export function usePublishMutation(kind: DeckKind, options: PublishOptions) {
  const s = usePublishAwardsNight(options);
  const j = usePublishJuniorAwardsNight(options);
  return kind === "junior" ? j : s;
}
