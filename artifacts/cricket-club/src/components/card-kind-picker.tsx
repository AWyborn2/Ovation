import type { SocialCardKind as CardKind } from "@/lib/share-card";

/**
 * The card catalogue — every kind a tenant can create, and the source of
 * `ALL_CARD_KINDS` (lib/social-studio.ts).
 *
 * `newCap` ("New Cap") was retired in favour of `debut` ("A Grade Debut"): the
 * same moment (a player's first-grade debut IS when they receive their cap),
 * and Debut's fields are a superset of New Cap's.
 */
export const CARD_KIND_OPTIONS: { value: CardKind; label: string }[] = [
  { value: "milestone", label: "Milestone" },
  { value: "player", label: "Player" },
  { value: "record", label: "Record" },
  // gradeLeader, countdown and tradingCard are retired (plan 2026-10-15-001 R5): no new
  // cards of those kinds; posted ones still render.
  { value: "premiership", label: "Premiership" },
  { value: "debut", label: "Debut" },
  { value: "century", label: "Century" },
  { value: "fiveFor", label: "Five-for" },
  { value: "matchSummary", label: "Match Summary" },
  { value: "matchDay", label: "Match Day" },
  { value: "teamList", label: "Team List" },
  { value: "weekendWrap", label: "Weekend Wrap" },
  { value: "ladder", label: "Ladder" },
  { value: "bigMoment", label: "Big Moment" },
  { value: "newSigning", label: "New Signing" },
  { value: "clubLeaderboard", label: "Club Leaderboard" },
  { value: "roundFixtures", label: "Game Day" },
  { value: "juniorHighlights", label: "Junior Highlights" },
  { value: "teamListRound", label: "Round Team Lists" },
  { value: "announcement", label: "Announcement" },
  { value: "sponsor", label: "Sponsor" },
  { value: "resultsSummary", label: "Results" },
  { value: "teamOfWeek", label: "Team of the Week" },
  { value: "awardWinner", label: "Award Winner" },
];

// Chip picker for the card types a sponsor or template applies to.
// An empty selection means "all card types", unless the caller names what it
// means instead (`emptyLabel`): a player sponsor with none picked shows only
// on its players' cards.
export function CardKindPicker({
  value,
  onChange,
  emptyLabel = "All cards",
}: {
  value: string[] | null | undefined;
  onChange: (next: CardKind[]) => void;
  emptyLabel?: string;
}) {
  const selected = value ?? [];
  const isAll = selected.length === 0;
  const toggle = (kind: CardKind) => {
    const next = selected.includes(kind) ? selected.filter((k) => k !== kind) : [...selected, kind];
    onChange(next as CardKind[]);
  };
  const chip = (active: boolean) =>
    `text-xs px-2 py-0.5 rounded-full border transition-colors ${
      active
        ? "bg-primary text-primary-foreground border-primary"
        : "bg-transparent text-muted-foreground border-border hover:border-primary/50"
    }`;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" className={chip(isAll)} onClick={() => onChange([])}>
        {emptyLabel}
      </button>
      {CARD_KIND_OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          className={chip(!isAll && selected.includes(o.value))}
          onClick={() => toggle(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
