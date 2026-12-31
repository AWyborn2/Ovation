import { useEffect, useMemo, useRef, useState } from "react";
import { useListJuniorPlayers, getListJuniorPlayersQueryKey } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type SelectedJuniorPlayer = {
  participantId: string;
  displayName: string;
  /** Private with no admin override (shown as "Private Player" in public); admin pickers only. */
  isPrivate?: boolean;
};

export function JuniorPlayerTypeahead({
  value,
  onChange,
  placeholder = "Search junior players…",
  includePrivate = false,
  inputId,
}: {
  value: SelectedJuniorPlayer | null;
  onChange: (p: SelectedJuniorPlayer | null) => void;
  placeholder?: string;
  /** Admin pickers: also find private players (marked "private" in the list). */
  includePrivate?: boolean;
  /** The search box's id, for a <Label htmlFor>. */
  inputId?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const params = useMemo(
    () => (includePrivate ? { search: query, includePrivate: true } : { search: query }),
    [query, includePrivate],
  );
  const { data } = useListJuniorPlayers(params, {
    query: {
      enabled: open && query.trim().length > 0,
      queryKey: getListJuniorPlayersQueryKey(params),
    },
  });

  if (value) {
    return (
      <div className="flex items-center gap-2">
        <div className="rounded-md border bg-muted px-3 py-2 text-sm">
          <span className="font-semibold">{value.displayName}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onChange(null);
            setQuery("");
          }}
        >
          Unlink
        </Button>
      </div>
    );
  }

  const results = (data ?? []).slice(0, 10);

  return (
    <div ref={containerRef} className="relative">
      <Input
        id={inputId}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && query.trim().length > 0 && data && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
          {results.length === 0 ? (
            <div className="p-3 text-sm text-muted-foreground italic">
              No junior players matched.
            </div>
          ) : (
            results.map((p) => (
              <button
                key={p.participantId}
                type="button"
                className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => {
                  onChange({
                    participantId: p.participantId,
                    displayName: p.displayName,
                    ...(includePrivate ? { isPrivate: !!p.isPrivate && !p.privacyOverride } : {}),
                  });
                  setQuery("");
                  setOpen(false);
                }}
              >
                <span className="font-semibold">{p.displayName}</span>
                {includePrivate && p.isPrivate && !p.privacyOverride && (
                  <span className="ml-2 text-xs text-muted-foreground">private</span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
