import { useEffect, useState } from "react";
import { useListSponsors, type JuniorAwardInput } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

/** The school-year bands junior matches use (replit.md, juniors age bands). */
export const JUNIOR_AGE_GROUP_SUGGESTIONS = [
  "Year 4",
  "Year 5",
  "Year 6",
  "Year 7",
  "Year 8",
  "Year 9",
  "Year 10-11",
  "Girls League",
];

const CATEGORY_SUGGESTIONS = ["Club awards", "Age group awards", "Encouragement awards"];

export type JuniorAwardFormValues = Required<
  Pick<JuniorAwardInput, "title" | "description" | "published">
> & {
  ageGroup: string | null;
  category: string | null;
  sponsorId: number | null;
  presenterName: string | null;
};

/** Create or edit a junior award (title, age group, awards night grouping, visibility). */
export function JuniorAwardForm({
  initial,
  pending,
  submitLabel,
  onSubmit,
  onCancel,
  onDirtyChange,
}: {
  initial: JuniorAwardFormValues;
  pending: boolean;
  submitLabel: string;
  onSubmit: (values: JuniorAwardFormValues) => void;
  onCancel: () => void;
  /** Told whenever the form gains or loses unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const sponsors = useListSponsors();
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [ageGroup, setAgeGroup] = useState(initial.ageGroup ?? "");
  const [category, setCategory] = useState(initial.category ?? "");
  const [sponsorId, setSponsorId] = useState<number | null>(initial.sponsorId);
  const [presenterName, setPresenterName] = useState(initial.presenterName ?? "");
  const [published, setPublished] = useState(initial.published);
  const dirty =
    title !== initial.title ||
    description !== initial.description ||
    ageGroup !== (initial.ageGroup ?? "") ||
    category !== (initial.category ?? "") ||
    sponsorId !== initial.sponsorId ||
    presenterName !== (initial.presenterName ?? "") ||
    published !== initial.published;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        onSubmit({
          title: title.trim(),
          description,
          ageGroup: ageGroup.trim() || null,
          category: category.trim() || null,
          sponsorId,
          presenterName: presenterName.trim() || null,
          published,
        });
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="junior-award-title">Title</Label>
          <Input
            id="junior-award-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Most Improved"
            maxLength={120}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="junior-award-age">Age group</Label>
          <Input
            id="junior-award-age"
            list="junior-award-age-options"
            value={ageGroup}
            onChange={(e) => setAgeGroup(e.target.value)}
            placeholder="All juniors"
            maxLength={60}
          />
          <datalist id="junior-award-age-options">
            {JUNIOR_AGE_GROUP_SUGGESTIONS.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="junior-award-description">Description (optional)</Label>
        <Input
          id="junior-award-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={1000}
        />
      </div>

      <fieldset className="space-y-3 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Awards night</legend>
        <p className="text-xs text-muted-foreground">
          Optional. Used to group and brand this award in the junior slide show.
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="junior-award-category">Category</Label>
            <Input
              id="junior-award-category"
              list="junior-award-category-options"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. Year 6 awards"
              maxLength={60}
            />
            <datalist id="junior-award-category-options">
              {CATEGORY_SUGGESTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="space-y-2">
            <Label htmlFor="junior-award-sponsor">Presented by (sponsor)</Label>
            <select
              id="junior-award-sponsor"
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
            <Label htmlFor="junior-award-presenter">Presented by (person)</Label>
            <Input
              id="junior-award-presenter"
              value={presenterName}
              onChange={(e) => setPresenterName(e.target.value)}
              placeholder="e.g. Junior Coordinator"
              maxLength={120}
            />
          </div>
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={published}
          onChange={(e) => setPublished(e.target.checked)}
        />
        Published (the award appears on the public junior awards honour board)
      </label>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending || !title.trim()}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
