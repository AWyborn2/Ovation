import type { SocialDraft, SocialPublication } from "@workspace/api-client-react";
import type { StatusTone } from "@/components/admin-ui";
import type { ShareCardInput } from "@/lib/share-card";
import { readableDateRange } from "@workspace/scorecard/card-content";
import type { CarouselSetType } from "@workspace/scorecard/queued-carousel";
import { isDocumentV2 } from "@workspace/scorecard/kind-templates";
import { CARD_KIND_OPTIONS } from "@/components/card-kind-picker";
import { BLANK_PACK_ID } from "@/lib/pack-render";

export type DraftStatus = "awaiting_review" | "ready" | "posted" | "dismissed";

export const STATUS_ORDER: DraftStatus[] = ["awaiting_review", "ready", "posted", "dismissed"];

export const STATUS_LABEL: Record<DraftStatus, string> = {
  awaiting_review: "Awaiting review",
  ready: "Ready",
  posted: "Posted",
  dismissed: "Dismissed",
};

export const STATUS_TONE: Record<DraftStatus, StatusTone> = {
  awaiting_review: "attention",
  ready: "info",
  posted: "success",
  dismissed: "neutral",
};

export const FAMILIES = ["results", "achievements", "roundup", "matchday"] as const;
export type Family = (typeof FAMILIES)[number];

export const FAMILY_LABEL: Record<Family, string> = {
  results: "Match results",
  achievements: "Achievements",
  roundup: "Round wrap & leaders",
  matchday: "Match day & team lists",
};

const ENGINE_LABEL: Record<string, string> = {
  matchSummary: "Results import",
  milestone: "Achievements",
  roundup: "Round wrap",
  recap: "Season recap",
  matchday: "Fixtures",
  teamlist: "Team list",
  ondemand: "Made by hand",
  awards: "Awards night",
};

/** The engines of a draft made by hand (Create, a single card or a carousel), not by a sweep. */
const HAND_MADE = new Set(["adhoc", "ondemand"]);

/**
 * The status the editors show (New Studio, Ash, Nov 2026): a hand-made
 * design still awaiting review reads "Draft, not yet reviewed", so a design
 * just made doesn't look as if it was already sent. A label only: the status,
 * review and auto-post are unchanged.
 */
export function editorStatusLabel(
  d: Pick<SocialDraft, "status" | "engine">,
  newStudio: boolean,
): string {
  const status = draftStatus(d as SocialDraft);
  return newStudio && status === "awaiting_review" && HAND_MADE.has(d.engine)
    ? "Draft, not yet reviewed"
    : STATUS_LABEL[status];
}

export function draftStatus(d: SocialDraft): DraftStatus {
  return (d.status as DraftStatus) ?? "awaiting_review";
}

export function draftInput(d: SocialDraft): ShareCardInput | null {
  return (d.cardInput as ShareCardInput | null) ?? null;
}

export function isJuniorDraft(d: SocialDraft): boolean {
  const input = draftInput(d) as { junior?: boolean } | null;
  return d.sourceMatchIsJunior || !!input?.junior;
}

/** The card kind a carousel set of `setType` is made of (a Team List set's slides are Team Lists). */
const SET_CARD_KIND: Record<CarouselSetType, string> = {
  matchDay: "matchDay",
  teamList: "teamList",
  results: "resultsSummary",
  matchSummary: "matchSummary",
};

/**
 * The kind a draft is, for its label: a carousel's own set type (its payload
 * always says Match Day), else its card's kind.
 */
export function draftKind(d: Pick<SocialDraft, "cardInput" | "family">): string {
  const input = d.cardInput as { weekendCarousel?: { setType?: unknown } | null } | null;
  if (input?.weekendCarousel && typeof input.weekendCarousel === "object") {
    const type = input.weekendCarousel.setType;
    return Object.hasOwn(SET_CARD_KIND, String(type))
      ? SET_CARD_KIND[type as CarouselSetType]
      : "matchDay";
  }
  return String((d.cardInput as { kind?: unknown } | null)?.kind ?? d.family ?? "card");
}

const kindName = (kind: string) => CARD_KIND_OPTIONS.find((o) => o.value === kind)?.label ?? "Card";

/** A draft's day, as "17 Nov" (club time). */
export function draftDay(d: Pick<SocialDraft, "createdAt">): string {
  const at = new Date(d.createdAt);
  return Number.isNaN(at.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-AU", {
        day: "numeric",
        month: "short",
        timeZone: "Australia/Perth",
      }).format(at);
}

/** A blank design started from Create or Studio home: a white page, no template, no pack. */
export function isBlankDesign(
  d: Pick<SocialDraft, "packId" | "templateRef" | "templateVersion" | "cardInput" | "adjustments">,
): boolean {
  return (
    d.packId === BLANK_PACK_ID &&
    d.templateRef == null &&
    d.templateVersion == null &&
    draftInput(d as SocialDraft)?.kind === "announcement" &&
    isDocumentV2(d.adjustments)
  );
}

/** The row title: the match-up for a result, otherwise the player or headline. */
export function draftHeading(d: SocialDraft): string {
  // Its sample headline isn't a name the admin gave it.
  if (isBlankDesign(d)) return "Blank design";
  const input = draftInput(d);
  if (input?.kind === "matchSummary") return `${input.club.name} vs ${input.opposition.name}`;
  const loose = input as { playerName?: string; headline?: string; oppositionName?: string } | null;
  return (
    loose?.playerName ??
    loose?.headline ??
    (loose?.oppositionName ? `vs ${loose.oppositionName}` : null) ??
    draftFallbackTitle(d)
  );
}

/**
 * A readable title for a draft with no player, headline or match of its own:
 * "<Card kind>: <match or day>", e.g. "Team List: A Grade v Pinjarra" or
 * "Announcement: 17 Nov". Never the engine's code name ("adhoc").
 */
export function draftFallbackTitle(d: SocialDraft): string {
  const input = (draftInput(d) ?? {}) as {
    grade?: unknown;
    gradeRound?: unknown;
    opponent?: unknown;
    opposition?: unknown;
  };
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const grade = text(input.grade) ?? text(input.gradeRound);
  const opponent = text(input.opponent) ?? text(input.opposition);
  const match = grade && opponent ? `${grade} v ${opponent}` : (grade ?? opponent);
  return `${kindName(draftKind(d))}: ${match ?? draftDay(d)}`;
}

/** The row's second line: result, tier, category or grade. */
export function draftSubline(d: SocialDraft): string {
  const input = draftInput(d);
  if (input?.kind === "matchSummary") return `${input.matchTitle} — ${input.result}`;
  const loose = input as {
    tierLabel?: string;
    category?: string;
    grade?: string;
    roundLabel?: string;
  } | null;
  const round = loose?.roundLabel != null ? readableDateRange(loose.roundLabel) : undefined;
  return loose?.tierLabel ?? loose?.category ?? loose?.grade ?? round ?? d.appPath;
}

export function draftGrade(d: SocialDraft): string | null {
  const input = draftInput(d) as { grade?: unknown } | null;
  return typeof input?.grade === "string" ? input.grade : null;
}

/** Where the draft came from, e.g. "Results import · 2 hours ago". */
export function draftSource(d: SocialDraft, now: Date = new Date()): string {
  const from = ENGINE_LABEL[d.engine] ?? d.engine;
  const at = d.sourceImportedAt ?? d.createdAt;
  const by = draftCreator(d);
  return `${from} · ${relativeTime(at, now)}${by ? ` · ${by}` : ""}`;
}

/**
 * Who made a draft, for the queue's audit trail: "by <admin>" for a card made by hand,
 * "automatic" for one the sweep made, nothing for a hand-made card from before this was
 * recorded.
 */
export function draftCreator(d: Pick<SocialDraft, "engine" | "createdBy">): string | null {
  if (d.createdBy) return `by ${d.createdBy}`;
  return d.engine === "adhoc" ? null : "automatic";
}

export function relativeTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "never";
  const ms = now.getTime() - new Date(iso).getTime();
  const min = Math.round(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** A draft's Facebook / Instagram post states (Meta publishing U10). */
export type PublicationStatus = SocialPublication["status"];

export const PUBLICATION_LABEL: Record<PublicationStatus, string> = {
  scheduled: "Scheduled",
  held: "Waiting for reconnect",
  publishing: "Publishing",
  published: "Published",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const PUBLICATION_TONE: Record<PublicationStatus, StatusTone> = {
  scheduled: "info",
  held: "attention",
  publishing: "info",
  published: "success",
  failed: "danger",
  cancelled: "neutral",
};

const PLATFORM_LABEL = { facebook: "Facebook", instagram: "Instagram" } as const;

/** "Instagram story", "Facebook" — the platform, plus the post type when it isn't the feed. */
export function publicationLabel(p: Pick<SocialPublication, "platform" | "postType">): string {
  const platform = PLATFORM_LABEL[p.platform];
  return p.postType === "story" ? `${platform} story` : platform;
}

/** `at` as club-local "YYYY-MM-DDTHH:mm", the value a datetime-local input takes. */
export function clubTimeInputValue(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Perth",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** A publication time in club time, e.g. "Sat 11 Oct, 7:00 pm". */
export function clubTimeLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Perth",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * A templated draft's layout state for the queue (card kind templates, KTD10).
 * "check-failed": the layout check failed three times in a row and stopped
 * trying (retest 7); like "needs-look" the card stays out of automation.
 */
export type LayoutState = "clear" | "checking" | "check-failed" | "needs-look";

type LayoutFields = Pick<
  SocialDraft,
  | "templateVersion"
  | "layoutCheckPending"
  | "layoutWarnings"
  | "layoutCheckFailed"
  | "layoutCheckLastTriedAt"
>;

/** Whether a draft's layout is fine, still being checked, its check failed, or it needs a look. */
export function layoutState(d: LayoutFields): LayoutState {
  if (d.templateVersion == null) return "clear";
  const warnings = Object.values(d.layoutWarnings ?? {});
  if (warnings.some((list) => (list?.length ?? 0) > 0)) return "needs-look";
  if (!d.layoutCheckPending) return "clear";
  return d.layoutCheckFailed ? "check-failed" : "checking";
}

/** Whether the queue's "Needs a look" filter lists the draft: warnings, or a failed check. */
export function layoutNeedsAttention(d: LayoutFields): boolean {
  const state = layoutState(d);
  return state === "needs-look" || state === "check-failed";
}

/** A time in club time, numeric: "19/11/2026, 2:05 pm". */
export function clubDateTimeLabel(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Perth",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("day")}/${part("month")}/${part("year")}, ${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()}`;
}

/**
 * The queue badge for a draft's layout check, or null when there's none to
 * show: "Checking layout", with when it was last tried once the sweep has
 * tried, and "Layout check failed" once it gave up.
 */
export function layoutCheckBadge(
  d: LayoutFields,
): { label: string; tone: StatusTone; lastTried: string | null; text: string } | null {
  const state = layoutState(d);
  if (state !== "checking" && state !== "check-failed") return null;
  const lastTried = d.layoutCheckLastTriedAt
    ? `last tried ${clubDateTimeLabel(d.layoutCheckLastTriedAt)}`
    : null;
  const label = state === "check-failed" ? "Layout check failed" : "Checking layout";
  return {
    label,
    tone: state === "check-failed" ? "danger" : "neutral",
    lastTried,
    text: lastTried ? `${label} · ${lastTried}` : label,
  };
}

const SIZE_NAME: Record<string, string> = {
  square: "Square",
  portrait: "Portrait",
  story: "Story",
  landscape: "Landscape",
};

/** Plain-language reasons a draft needs a look, one per warning. */
export function layoutReasons(d: Pick<SocialDraft, "layoutWarnings">): string[] {
  const out: string[] = [];
  for (const [size, list] of Object.entries(d.layoutWarnings ?? {})) {
    for (const w of list ?? []) {
      const where = SIZE_NAME[size] ?? size;
      out.push(
        w.reason === "overflow"
          ? `${where}: some text doesn't fit its box, even shrunk.`
          : w.reason === "font"
            ? `${where}: a font didn't load${w.detail ? ` (${w.detail})` : ""}, so a fallback was used.`
            : `${where}: the list needs more than 10 slides; the rest won't post.`,
      );
    }
  }
  return out;
}
