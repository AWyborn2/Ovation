import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListAllJuniorAwards,
  useCreateJuniorAward,
  useUpdateJuniorAward,
  useDeleteJuniorAward,
  getListAllJuniorAwardsQueryKey,
  getListJuniorAwardsQueryKey,
  type JuniorAdminAward,
} from "@workspace/api-client-react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { handleAdminMutationError } from "@/lib/admin-auth";
import { ListSkeleton, EmptyState, QueryError } from "@/components/data-states";
import { useConfirm } from "@/components/confirm-dialog";
import { DataTable, EditDrawer, StatusPill, type DataTableColumn } from "@/components/admin-ui";
import { JuniorAwardForm } from "@/components/admin-junior-awards/junior-award-form";
import {
  JuniorNomineesManager,
  JuniorWinnersManager,
} from "@/components/admin-junior-awards/junior-winners-manager";

/**
 * Junior awards (awards night plan, Phase 7). Kept completely separate from
 * the senior awards: this page only calls the `/api/juniors/awards*` endpoints.
 * Winners are linked junior players whose names the server works out (full on
 * the night, the club's name style in public, "Private Player" for a private
 * child), and stay hidden until published.
 */
export default function AdminJuniorAwards() {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const { data: awards, isLoading, isError, refetch } = useListAllJuniorAwards();
  const createAward = useCreateJuniorAward();
  const updateAward = useUpdateJuniorAward();
  const deleteAward = useDeleteJuniorAward();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  // Unsaved changes in an open form (the award's details, or a winner).
  const [dirtyForms, setDirtyForms] = useState<Record<string, boolean>>({});
  const dirty = Object.values(dirtyForms).some(Boolean);
  const markDirty = useCallback(
    (key: string) => (d: boolean) => setDirtyForms((m) => (m[key] === d ? m : { ...m, [key]: d })),
    [],
  );
  const onAwardDirty = useMemo(() => markDirty("award"), [markDirty]);
  const onWinnersDirty = useMemo(() => markDirty("winners"), [markDirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  /** Close a drawer, asking first when a form in it has unsaved changes. */
  const closeDrawer = async (close: () => void) => {
    if (
      dirty &&
      !(await confirm({
        title: "Leave without saving?",
        description: "Your changes in this drawer haven't been saved.",
        confirmText: "Leave",
        destructive: true,
      }))
    )
      return;
    setDirtyForms({});
    close();
  };

  const invalidate = (clearError = true) => {
    queryClient.invalidateQueries({ queryKey: getListAllJuniorAwardsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListJuniorAwardsQueryKey() });
    if (clearError) setError(null);
  };
  const errorBox = error ? (
    <div
      role="alert"
      className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
    >
      {error}
    </div>
  ) : null;
  const onMutationError = (e: unknown) => {
    // The server's own words (without the "HTTP 422 …" prefix), like the builder.
    const serverMessage = (e as { data?: { error?: unknown } } | null)?.data?.error;
    const msg =
      typeof serverMessage === "string" && serverMessage
        ? serverMessage
        : handleAdminMutationError(e);
    if (msg) setError(msg);
  };

  const sorted = useMemo(
    () => [...(awards ?? [])].sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id),
    [awards],
  );
  const editing = sorted.find((a) => a.id === editingId) ?? null;

  const move = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (!sorted[index] || !sorted[target]) return;
    // Renumber the whole list 0..n-1 with the two swapped, and save only the rows
    // whose number changed: equal or gapped orders can't scramble other rows.
    const next = [...sorted];
    [next[index], next[target]] = [next[target], next[index]];
    setError(null);
    try {
      for (const [i, a] of next.entries()) {
        if (a.displayOrder !== i) {
          await updateAward.mutateAsync({ id: a.id, data: { displayOrder: i } });
        }
      }
    } catch (e) {
      onMutationError(e);
    } finally {
      invalidate(false);
    }
  };

  const remove = async (award: JuniorAdminAward) => {
    if (
      !(await confirm({
        title: "Delete junior award?",
        description: `Delete "${award.title}" with all its winners and runners-up?`,
        confirmText: "Delete",
        destructive: true,
      }))
    )
      return;
    deleteAward.mutate(
      { id: award.id },
      {
        onSuccess: () => {
          setEditingId(null);
          invalidate();
        },
        onError: onMutationError,
      },
    );
  };

  const columns: DataTableColumn<JuniorAdminAward>[] = [
    {
      key: "order",
      header: "Order",
      className: "w-24",
      cell: (award) => {
        const index = sorted.indexOf(award);
        return (
          <span className="flex gap-1">
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-label={`Move ${award.title} up`}
              disabled={index === 0 || updateAward.isPending}
              onClick={(e) => {
                e.stopPropagation();
                move(index, -1);
              }}
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-label={`Move ${award.title} down`}
              disabled={index === sorted.length - 1 || updateAward.isPending}
              onClick={(e) => {
                e.stopPropagation();
                move(index, 1);
              }}
            >
              <ArrowDown className="h-4 w-4" />
            </Button>
          </span>
        );
      },
    },
    {
      key: "title",
      header: "Award",
      cell: (award) => (
        <span className="min-w-0">
          <span className="block font-semibold">{award.title}</span>
          <span className="block text-xs text-muted-foreground">
            {award.ageGroup ?? "All juniors"}
            {award.category ? ` · ${award.category}` : ""}
          </span>
        </span>
      ),
    },
    {
      key: "winners",
      header: "Winners",
      className: "w-24",
      cell: (award) => <span className="tabular-nums">{award.winners.length}</span>,
    },
    {
      key: "status",
      header: "Status",
      className: "w-32",
      cell: (award) =>
        award.published ? (
          <StatusPill tone="success">Published</StatusPill>
        ) : (
          <StatusPill>Draft</StatusPill>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <p className="max-w-[75ch] text-[15px] text-muted-foreground">
        Record junior awards and their winners for the junior presentation night. Junior awards are
        kept completely separate from the senior awards. On the night a winner shows with their full
        name; on public pages the club’s junior name style is used, and a private player is always
        “Private Player”.
      </p>

      {!showNew && editing == null && errorBox}

      {isLoading ? (
        <ListSkeleton rows={4} />
      ) : isError ? (
        <QueryError
          message="We couldn’t load junior awards. Please try again."
          onRetry={() => refetch()}
        />
      ) : (
        <DataTable
          label="Junior awards"
          rows={sorted}
          columns={columns}
          getRowId={(a) => a.id}
          searchText={(a) => `${a.title} ${a.ageGroup ?? ""} ${a.category ?? ""}`}
          searchPlaceholder="Search junior awards"
          filters={[
            { id: "published", label: "Published", predicate: (a) => a.published },
            { id: "draft", label: "Drafts", predicate: (a) => !a.published },
          ]}
          onRowClick={(a) => setEditingId(a.id)}
          toolbarAction={
            <Button onClick={() => setShowNew(true)}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden />
              New junior award
            </Button>
          }
          emptyState={
            <EmptyState
              title="No junior awards yet"
              message="Create a junior award to get started."
            />
          }
          minWidth={560}
        />
      )}

      <EditDrawer
        open={showNew}
        onOpenChange={(o) => (o ? setShowNew(true) : void closeDrawer(() => setShowNew(false)))}
        title="New junior award"
      >
        {showNew && errorBox}
        {showNew && (
          <JuniorAwardForm
            initial={{
              title: "",
              description: "",
              ageGroup: null,
              category: null,
              sponsorId: null,
              presenterName: null,
              published: false,
            }}
            pending={createAward.isPending}
            submitLabel="Create award"
            onDirtyChange={onAwardDirty}
            onCancel={() => void closeDrawer(() => setShowNew(false))}
            onSubmit={(values) =>
              createAward.mutate(
                {
                  data: {
                    ...values,
                    displayOrder: (sorted[sorted.length - 1]?.displayOrder ?? -1) + 1,
                  },
                },
                {
                  onSuccess: () => {
                    setShowNew(false);
                    invalidate();
                  },
                  onError: onMutationError,
                },
              )
            }
          />
        )}
      </EditDrawer>

      <EditDrawer
        wide
        open={editing != null}
        onOpenChange={(o) => !o && void closeDrawer(() => setEditingId(null))}
        title={editing?.title ?? ""}
        description={editing ? (editing.ageGroup ?? "All juniors") : undefined}
        footer={
          editing ? (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={deleteAward.isPending}
              onClick={() => remove(editing)}
            >
              Delete
            </Button>
          ) : undefined
        }
      >
        {editing && (
          <div className="space-y-6">
            {errorBox}
            <JuniorAwardForm
              key={`${editing.id}-${savedCount}`}
              initial={{
                title: editing.title,
                description: editing.description,
                ageGroup: editing.ageGroup,
                category: editing.category,
                sponsorId: editing.sponsorId,
                presenterName: editing.presenterName,
                published: editing.published,
              }}
              pending={updateAward.isPending}
              submitLabel="Save changes"
              onDirtyChange={onAwardDirty}
              onCancel={() => void closeDrawer(() => setEditingId(null))}
              onSubmit={(values) =>
                updateAward.mutate(
                  { id: editing.id, data: values },
                  {
                    onSuccess: () => {
                      // Start the form again from what was saved (no longer unsaved).
                      setSavedCount((n) => n + 1);
                      invalidate();
                    },
                    onError: onMutationError,
                  },
                )
              }
            />
            <JuniorWinnersManager
              onDirtyChange={onWinnersDirty}
              award={editing}
              onError={onMutationError}
              onChanged={() => invalidate()}
            />
            <JuniorNomineesManager
              award={editing}
              onError={onMutationError}
              onChanged={() => invalidate()}
            />
          </div>
        )}
      </EditDrawer>
    </div>
  );
}
