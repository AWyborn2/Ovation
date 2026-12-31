import { useState } from "react";
import type { AwardMechanism, StatAwardRule } from "@workspace/api-client-react";
import { DEFAULT_STAT_AWARD_RULE, statAwardRuleProblem } from "@workspace/scorecard/stat-awards";
import { StatRuleFields } from "./stat-rule-fields";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { slugify } from "./helpers";
import type { AwardFormValues } from "./types";
import { useGradeOptions } from "@/hooks/use-club-grades";
import { useListSponsors } from "@workspace/api-client-react";

/** Suggested groupings for the awards-night running order (free text allowed). */
const CATEGORY_SUGGESTIONS = ["Club awards", "Grade awards", "Special awards", "Junior awards"];

export function AwardForm({
  initial,
  pending,
  onSubmit,
  onCancel,
  submitLabel,
  autoKey,
}: {
  initial: AwardFormValues;
  pending: boolean;
  onSubmit: (v: AwardFormValues) => void;
  onCancel: () => void;
  submitLabel: string;
  autoKey?: boolean;
}) {
  const [key, setKey] = useState(initial.key);
  const [keyTouched, setKeyTouched] = useState(!autoKey);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [displayOrder, setDisplayOrder] = useState(initial.displayOrder);
  const [mechanism, setMechanism] = useState<AwardMechanism>(initial.mechanism);
  const [published, setPublished] = useState(initial.published);
  const { grades: gradeOptions } = useGradeOptions({ include: [initial.pointsGrade] });
  const [pickedPointsGrade, setPointsGrade] = useState<string | null>(initial.pointsGrade ?? null);
  const pointsGrade = pickedPointsGrade ?? gradeOptions[0] ?? "A Grade";
  // A points or stat award starts on its grade; "Not grade-specific" stays a real choice.
  const [grade, setGrade] = useState<string>(
    initial.grade ?? (initial.mechanism !== "manual" ? (initial.pointsGrade ?? "") : ""),
  );
  const [statRule, setStatRule] = useState<StatAwardRule>(
    initial.statRule ?? (DEFAULT_STAT_AWARD_RULE as StatAwardRule),
  );
  const usesGrade = mechanism === "points" || mechanism === "stat";
  const ruleProblem = mechanism === "stat" ? statAwardRuleProblem(statRule) : null;
  const [category, setCategory] = useState(initial.category ?? "");
  const [sponsorId, setSponsorId] = useState<number | null>(initial.sponsorId ?? null);
  const [presenterName, setPresenterName] = useState(initial.presenterName ?? "");
  const sponsors = useListSponsors();

  const effectiveKey = autoKey && !keyTouched ? slugify(title) : key;
  // 3-2-1 voting attaches only to voted awards.
  const votingEnabled = mechanism === "voted";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !effectiveKey.trim() || ruleProblem) return;
    onSubmit({
      key: effectiveKey.trim(),
      title: title.trim(),
      description: description.trim(),
      displayOrder,
      votingEnabled,
      mechanism,
      published,
      pointsGrade: usesGrade ? pointsGrade : null,
      statRule: mechanism === "stat" ? statRule : null,
      grade: grade || null,
      category: category.trim() || null,
      sponsorId,
      presenterName: presenterName.trim() || null,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-[1fr_200px]">
        <div className="space-y-2">
          <Label>Title</Label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Peter Wyllie Medal"
            required
          />
        </div>
        <div className="space-y-2">
          <Label>Slug</Label>
          <Input
            value={effectiveKey}
            onChange={(e) => {
              setKeyTouched(true);
              setKey(e.target.value);
            }}
            placeholder="peter-wyllie-medal"
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Description (optional)</Label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-sans"
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label>Display order</Label>
          <Input
            type="number"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(parseInt(e.target.value, 10) || 0)}
          />
        </div>
        <div className="space-y-2">
          <Label>How is the winner decided?</Label>
          <select
            value={mechanism}
            onChange={(e) => setMechanism(e.target.value as AwardMechanism)}
            className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="manual">Manual — admin records the winner</option>
            <option value="voted">Voted — captains vote 3-2-1</option>
            <option value="points">Points — ranked from match stats</option>
            <option value="stat">Stats — most runs, wickets or best average</option>
            <option value="count">Vote count — uploaded from a spreadsheet</option>
          </select>
        </div>
      </div>

      {usesGrade && (
        <div className="space-y-2">
          <Label>
            {mechanism === "stat" ? "Grade the stats come from" : "Grade scored for points"}
          </Label>
          <select
            value={pointsGrade}
            onChange={(e) => setPointsGrade(e.target.value)}
            className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm md:w-64"
          >
            {gradeOptions.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            {mechanism === "stat"
              ? "The winner is worked out from this grade's scorecards each season."
              : "Leaderboards are computed from this grade's match stats per season."}
          </p>
        </div>
      )}

      {mechanism === "stat" && (
        <StatRuleFields rule={statRule} onChange={setStatRule} problem={ruleProblem} />
      )}

      <fieldset className="space-y-3 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Awards night</legend>
        <p className="text-xs text-muted-foreground">
          Optional. Used to group and brand this award in the end-of-season slide show.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="award-grade">Grade</Label>
            <select
              id="award-grade"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">Not grade-specific</option>
              {[...new Set([...gradeOptions, ...(grade ? [grade] : [])])].map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="award-category">Category</Label>
            <Input
              id="award-category"
              list="award-category-options"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. Grade awards"
              maxLength={60}
            />
            <datalist id="award-category-options">
              {CATEGORY_SUGGESTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="space-y-2">
            <Label htmlFor="award-sponsor">Presented by (sponsor)</Label>
            <select
              id="award-sponsor"
              value={sponsorId ?? ""}
              onChange={(e) => setSponsorId(e.target.value ? Number(e.target.value) : null)}
              className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">No sponsor</option>
              {(sponsors.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="award-presenter">Presented by (person)</Label>
            <Input
              id="award-presenter"
              value={presenterName}
              onChange={(e) => setPresenterName(e.target.value)}
              placeholder="e.g. Club President"
              maxLength={120}
            />
          </div>
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label>Visibility</Label>
        <label className="flex items-center gap-2 text-sm pt-1">
          <input
            type="checkbox"
            checked={published}
            onChange={(e) => setPublished(e.target.checked)}
          />
          Published (visible on the website and mobile app)
        </label>
      </div>

      <div className="flex gap-3">
        <Button
          type="submit"
          disabled={pending || !title.trim() || !effectiveKey.trim() || !!ruleProblem}
        >
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
