/**
 * Studio → Templates → Your templates (ADR-011 T5.5): the club's own copies
 * per card kind, its default first. Duplicate, delete (never the default) and
 * set as default (not while its layout check is running). A copy taken from
 * the library credits it: "Based on X by Y". A copy whose library template
 * has a newer version offers it side by side (ADR-011 T6.3); one with the
 * club's own changes ("Your design") merges it, keeping those changes. A
 * default that recorded no origin is offered the library template it is
 * closest to: "Update available (from <look>)". See update shows what Take
 * update saves (the merge, for a copy with changes; the library's version as
 * it is, with the club's own added layers, for one nobody edited), from the
 * server's plan, at Portrait (the size the library's changes are made for)
 * with a games milestone's career values. A copy with its own changes that
 * is on the library's current version offers "Reset to library layout". "New
 * design" starts a blank template for a card and opens it in the editor
 * (release 2, ADR-012 TB.1); Generate (ADR-012 R2-D) sits beside it when
 * Ovation offers it. Import from Figma makes a private template from the
 * club's own Figma (R2-E).
 */
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  createBlankClubTemplate,
  deleteClubTemplate,
  duplicateClubTemplate,
  getGetClubTemplateQueryKey,
  getGetClubTemplateUpdatePreviewQueryKey,
  getListClubTemplatesQueryKey,
  getListSocialDraftsQueryKey,
  setClubTemplateDefault,
  takeClubTemplateUpdate,
  useGetClubTemplate,
  useGetClubTemplateUpdatePreview,
  useListClubTemplates,
  type ClubTemplateSummary,
} from "@workspace/api-client-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingState, QueryError } from "@/components/data-states";
import { useConfirm } from "@/components/confirm-dialog";
import { handleAdminMutationError } from "@/lib/admin-auth";
import {
  isSetDocument,
  normaliseDocument,
  primaryPage,
  sizesWithLayers,
  TEMPLATE_CARD_KINDS,
  type TemplateSize,
} from "@workspace/scorecard/kind-templates";
import { updatePreviewInput } from "@/lib/sample-card-inputs";
import { kindLabel } from "@/lib/social-studio";
import { ApplyTemplateDialog } from "@/components/studio-editor/apply-template-dialog";
import { GenerateButton } from "./generate-dialog";
import { FigmaImportDialog } from "./figma-import-dialog";
import {
  SetPageThumb,
  templateKindLabel,
  TemplateThumb,
  usePreviewInput,
  type LibraryPreview,
} from "./previews";

type Preview = LibraryPreview;

/** "Based on Club Kit Match Day by Ovation", for a copy taken from the library. */
export function basedOnLabel(t: ClubTemplateSummary): string | null {
  return t.basedOn ? `Based on ${t.basedOn.name} by ${t.basedOn.authorName}` : null;
}

/** "Update available", with the look it is from when the template recorded no origin. */
export function updateBadgeLabel(t: ClubTemplateSummary): string {
  const u = t.updateAvailable;
  return u?.suggested && u.lookName ? `Update available (from ${u.lookName})` : "Update available";
}

/** The sizes a template document draws at (its primary page), in standard order. */
function drawnSizes(document: unknown, kind: string): TemplateSize[] {
  if (document == null) return [];
  const doc = normaliseDocument(document, kind);
  return sizesWithLayers({ layers: doc.pages[primaryPage(kind)]?.layers ?? [] });
}

const SIZE_LABELS: Record<TemplateSize, string> = {
  square: "Square",
  portrait: "Portrait",
  story: "Story",
  landscape: "Landscape",
};

/**
 * The copy as it is and what taking the update saves, side by side, and Take
 * update. Both come from the server's own plan for this copy
 * (`getClubTemplateUpdatePreview`): the library template it is from (its
 * recorded origin or, when it recorded none, the one suggested for it), and
 * the document Take update saves: merged to keep the club's changes when it
 * has them, else the library's version as it is with the club's own added
 * layers. "Library version" shows the new version as the library made it.
 * With `mode` "reset" it is "Reset to library layout": the library's current
 * version again, for a copy with its own changes.
 *
 * Both sides draw at Portrait when they can (the library's recent changes,
 * such as the games stats row, are Portrait and Story only; Square can look
 * the same before and after), with a size switch, and a milestone draws as a
 * games milestone with career values (`updatePreviewInput`).
 */
function UpdateDialog({
  template,
  document,
  preview,
  open,
  onOpenChange,
  onTaken,
  mode = "update",
}: {
  template: ClubTemplateSummary;
  document: unknown;
  preview: Preview;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTaken: (message: string, taken: { version: number; waiting: number } | null) => void;
  mode?: "update" | "reset";
}) {
  const reset = mode === "reset";
  const params = reset ? { mode } : undefined;
  const p = useGetClubTemplateUpdatePreview(template.id, params, {
    query: {
      queryKey: getGetClubTemplateUpdatePreviewQueryKey(template.id, params),
      enabled: open,
      staleTime: 0,
    },
  });
  const plan = p.data;
  const baseInput = usePreviewInput(template.kind, preview.clubName);
  const input = useMemo(() => updatePreviewInput(baseInput), [baseInput]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  const suggested = plan?.suggested ?? template.updateAvailable?.suggested === true;
  const merges = plan?.merges ?? (!reset && template.edited);
  const kept = plan?.keptLayers?.length ?? 0;
  const version = plan?.version ?? template.updateAvailable?.version ?? template.basedOn?.version;
  const from = plan?.name ?? template.basedOn?.name ?? "The library template";
  // What Take update saves (null when it can't merge), or the library's version as it is.
  const after = showLibrary ? plan?.libraryDocument : plan?.document;
  const sizes = useMemo(() => {
    const drawn = new Set([
      ...drawnSizes(document, template.kind),
      ...drawnSizes(after, template.kind),
    ]);
    return (["portrait", "story", "square", "landscape"] as const).filter((s) => drawn.has(s));
  }, [document, after, template.kind]);
  const [picked, setPicked] = useState<TemplateSize | null>(null);
  const size: TemplateSize = picked && sizes.includes(picked) ? picked : (sizes[0] ?? "portrait");
  const caption = showLibrary
    ? `Library version ${version}, before your changes`
    : merges
      ? "After update (your changes kept)"
      : reset
        ? kept > 0
          ? "Library layout (your additions kept)"
          : "Library layout"
        : suggested
          ? kept > 0
            ? "After update (your additions kept)"
            : "After update"
          : `Version ${version}`;
  const blocked = p.isLoading
    ? reset
      ? "Loading the library layout…"
      : "Loading the update…"
    : (plan?.error ?? null);
  const action = reset ? "Reset to library layout" : "Take update";
  const take = async () => {
    setBusy(true);
    setError(null);
    try {
      const taken = await takeClubTemplateUpdate(template.id, {
        baseVersion: template.version,
        ...(reset ? { mode: "reset" as const } : {}),
      });
      onTaken(
        reset
          ? `"${template.name}" now has the library's layout (version ${version}).`
          : merges
            ? `"${template.name}" now includes version ${version}, with your changes kept.`
            : `"${template.name}" now uses version ${version}.`,
        taken.isDefault && taken.waitingDrafts > 0
          ? { version: taken.version, waiting: taken.waitingDrafts }
          : null,
      );
      onOpenChange(false);
    } catch (e) {
      setError(
        handleAdminMutationError(e) ??
          (reset
            ? "Couldn't reset the template. Try again."
            : "Couldn't take the update. Try again."),
      );
    } finally {
      setBusy(false);
    }
  };
  const additions = " Elements you added yourself are kept.";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {reset ? `Reset ${template.name} to the library layout` : `Update for ${template.name}`}
          </DialogTitle>
          <DialogDescription>
            {reset ? (
              <>
                This replaces the design with {from} version {version}, as the library made it. The
                parts you changed take the library&apos;s version.{additions} Cards already made
                keep theirs.
              </>
            ) : merges ? (
              <>
                {suggested ? `This template is based on ${from}, which` : `${from}`} has a newer
                version. Taking it keeps your changes: the parts you changed stay as they are, the
                parts you haven&apos;t changed take the new version, and new elements are added.
                Elements you deleted stay deleted. Cards already made keep theirs.
              </>
            ) : suggested ? (
              <>
                This template is based on {from}, which has a newer version. Nobody has changed this
                template, so taking it uses the new version as the library made it.
                {additions} Cards already made keep theirs.
              </>
            ) : (
              <>
                {from} has a newer version. Taking it replaces this template&apos;s design; cards
                already made keep theirs.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {sizes.length > 1 && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Preview size">
            {sizes.map((s) => (
              <Button
                key={s}
                size="sm"
                variant={s === size ? "secondary" : "ghost"}
                aria-pressed={s === size}
                onClick={() => setPicked(s)}
              >
                {SIZE_LABELS[s]}
              </Button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <figure data-testid="update-yours">
            <TemplateThumb
              document={document}
              kind={template.kind}
              input={input}
              data={preview.dataFor(template.kind)}
              size={size}
            />
            <figcaption className="mt-1 text-center text-xs text-muted-foreground">
              {template.basedOn ? `Yours now (version ${template.basedOn.version})` : "Yours now"}
            </figcaption>
          </figure>
          <figure data-testid="update-after">
            {after ? (
              <TemplateThumb
                document={after}
                kind={template.kind}
                input={input}
                data={preview.dataFor(template.kind)}
                size={size}
              />
            ) : (
              <div className="flex aspect-[4/5] items-center justify-center rounded-md bg-muted p-3 text-center text-xs text-muted-foreground">
                {p.isLoading
                  ? "Loading the new version…"
                  : p.isError
                    ? "Couldn't load the new version."
                    : "Your changes can't be merged with this version."}
              </div>
            )}
            <figcaption className="mt-1 text-center text-xs text-muted-foreground">
              {caption}
            </figcaption>
          </figure>
        </div>
        {(merges || kept > 0) && plan?.document != null && (
          <Button
            size="sm"
            variant="link"
            className="self-start px-0"
            aria-pressed={showLibrary}
            onClick={() => setShowLibrary((v) => !v)}
          >
            {showLibrary
              ? reset
                ? "Show library layout"
                : "Show after update"
              : `Show library version ${version}`}
          </Button>
        )}
        {p.isError && (
          <p role="alert" className="text-sm text-destructive">
            {reset
              ? "Couldn't load the library layout. You can still reset."
              : "Couldn't load the update preview. You can still take the update."}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || blocked !== null} onClick={take}>
            {busy ? (reset ? "Resetting…" : "Taking update…") : action}
          </Button>
          {blocked && !error && (
            <span className="text-sm text-muted-foreground" data-testid="take-blocked">
              {blocked}
            </span>
          )}
          {error && (
            <span role="alert" className="text-sm text-destructive">
              {error}
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CopyRow({
  template,
  preview,
  onAction,
  busy,
  onUpdated,
}: {
  template: ClubTemplateSummary;
  preview: Preview;
  onAction: (action: "default" | "duplicate" | "delete", t: ClubTemplateSummary) => void;
  busy: boolean;
  onUpdated: (message: string) => void;
}) {
  const [updateOpen, setUpdateOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  // Outside the update dialog: the list refresh after Take update clears
  // `updateAvailable`, which takes the dialog away, and this must stay.
  const [applyFor, setApplyFor] = useState<{ version: number; waiting: number } | null>(null);
  const qc = useQueryClient();
  const q = useGetClubTemplate(template.id, {
    query: { queryKey: getGetClubTemplateQueryKey(template.id), staleTime: 60_000 },
  });
  const input = usePreviewInput(template.kind, preview.clubName);
  const pending = template.fitStatus === "pending";
  const credit = basedOnLabel(template);
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
      <div className="w-20 shrink-0">
        {q.data && isSetDocument(q.data.document) && q.data.document.pages[0] ? (
          <SetPageThumb set={q.data.document} page={q.data.document.pages[0]} preview={preview} />
        ) : q.data ? (
          <TemplateThumb
            document={q.data.document}
            kind={template.kind}
            input={input}
            data={preview.dataFor(template.kind)}
          />
        ) : (
          <div className="aspect-square rounded-md bg-muted" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span className="truncate">{template.name}</span>
          {template.isDefault && <Badge>Default</Badge>}
          {template.edited && <Badge variant="outline">Your design</Badge>}
          {pending && <Badge variant="outline">Checking layout…</Badge>}
          {template.fitStatus === "fail" && <Badge variant="destructive">Layout warnings</Badge>}
          {template.updateAvailable && (
            <Badge variant="secondary">{updateBadgeLabel(template)}</Badge>
          )}
        </p>
        {credit && <p className="truncate text-xs text-muted-foreground">{credit}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {template.updateAvailable && q.data && (
          <>
            <Button size="sm" disabled={busy} onClick={() => setUpdateOpen(true)}>
              See update
            </Button>
            <UpdateDialog
              template={template}
              document={q.data.document}
              preview={preview}
              open={updateOpen}
              onOpenChange={setUpdateOpen}
              onTaken={(message, taken) => {
                setApplyFor(taken);
                onUpdated(message);
              }}
            />
          </>
        )}
        {template.resetAvailable && !template.updateAvailable && q.data && (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setResetOpen(true)}>
              Reset to library layout
            </Button>
            <UpdateDialog
              template={template}
              document={q.data.document}
              preview={preview}
              open={resetOpen}
              onOpenChange={setResetOpen}
              mode="reset"
              onTaken={(message, taken) => {
                setApplyFor(taken);
                onUpdated(message);
              }}
            />
          </>
        )}
        <ApplyTemplateDialog
          copyId={template.id}
          label={kindLabel(template.kind)}
          version={applyFor?.version ?? template.version}
          waiting={applyFor?.waiting ?? 0}
          open={applyFor !== null}
          onClose={() => setApplyFor(null)}
          onApplied={() => {
            qc.invalidateQueries({ queryKey: getListClubTemplatesQueryKey() });
            qc.invalidateQueries({ queryKey: getListSocialDraftsQueryKey() });
          }}
        />
        <Button size="sm" variant="outline" asChild>
          <Link href={`/admin/social/template/${template.id}`} aria-label={`Edit ${template.name}`}>
            Edit
          </Link>
        </Button>
        {!template.isDefault && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || pending}
            title={pending ? "Its layout check is still running" : undefined}
            onClick={() => onAction("default", template)}
          >
            Set as default
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onAction("duplicate", template)}
        >
          Duplicate
        </Button>
        {!template.isDefault && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onAction("delete", template)}
            aria-label={`Delete ${template.name}`}
          >
            Delete
          </Button>
        )}
      </div>
    </li>
  );
}

/** Pick a card and start its template from a blank canvas, in the editor. */
export function NewDesignButton() {
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const [kind, setKind] = useState<string>(TEMPLATE_CARD_KINDS[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const t = await createBlankClubTemplate({ kind });
      await qc.invalidateQueries({ queryKey: getListClubTemplatesQueryKey() });
      navigate(`/admin/social/template/${t.id}`);
    } catch (e) {
      setError(handleAdminMutationError(e) ?? "Couldn't start a design. Try again.");
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Card
        <select
          aria-label="Card for the new design"
          className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          {TEMPLATE_CARD_KINDS.map((k) => (
            <option key={k} value={k}>
              {kindLabel(k)}
            </option>
          ))}
        </select>
      </label>
      <Button disabled={busy || !kind} onClick={start}>
        New design
      </Button>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}

export function YourTemplates({ preview }: { preview: Preview }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  // Card templates and the club's carousel set designs (part 4).
  const q = useListClubTemplates(
    { includeSets: true },
    { query: { queryKey: getListClubTemplatesQueryKey({ includeSets: true }) } },
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [figmaOpen, setFigmaOpen] = useState(false);

  const onAction = async (action: "default" | "duplicate" | "delete", t: ClubTemplateSummary) => {
    if (
      action === "delete" &&
      !(await confirm({
        title: "Delete template",
        description: `Delete "${t.name}"? Cards already made with it keep their design.`,
        confirmText: "Delete",
        destructive: true,
      }))
    )
      return;
    setBusy(true);
    setStatus(null);
    try {
      if (action === "default") {
        await setClubTemplateDefault(t.id);
        setStatus(`"${t.name}" is now your ${templateKindLabel(t.kind)} default.`);
      } else if (action === "duplicate") {
        await duplicateClubTemplate(t.id);
        setStatus(`Duplicated "${t.name}".`);
      } else {
        await deleteClubTemplate(t.id);
        setStatus(`Deleted "${t.name}".`);
      }
      await qc.invalidateQueries({ queryKey: getListClubTemplatesQueryKey() });
    } catch (e) {
      setStatus(handleAdminMutationError(e) ?? "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;
  if (q.isLoading) return <LoadingState label="Loading your templates…" />;
  const templates = q.data?.templates ?? [];
  const toolbar = (
    <div className="flex flex-wrap items-end gap-2" data-testid="your-templates-toolbar">
      <NewDesignButton />
      <GenerateButton />
      <Button size="sm" variant="outline" onClick={() => setFigmaOpen(true)}>
        Import from Figma
      </Button>
      <FigmaImportDialog open={figmaOpen} onOpenChange={setFigmaOpen} />
    </div>
  );
  if (templates.length === 0) {
    return (
      <div className="space-y-4">
        {toolbar}
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Your club has no templates yet. Start a new design, import one from Figma, use one from
          the library, or adopt a look.
        </p>
      </div>
    );
  }
  const kinds = [...new Set(templates.map((t) => t.kind))];
  return (
    <div className="space-y-5">
      {toolbar}
      {status && (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      )}
      {kinds.map((kind) => (
        <section key={kind} aria-label={templateKindLabel(kind)}>
          <h3 className="mb-2 text-sm font-semibold">{templateKindLabel(kind)}</h3>
          <ul className="space-y-2">
            {templates
              .filter((t) => t.kind === kind)
              .map((t) => (
                <CopyRow
                  key={t.id}
                  template={t}
                  preview={preview}
                  onAction={onAction}
                  busy={busy}
                  onUpdated={async (message) => {
                    setStatus(message);
                    await qc.invalidateQueries({ queryKey: getListClubTemplatesQueryKey() });
                    await qc.invalidateQueries({ queryKey: getGetClubTemplateQueryKey(t.id) });
                  }}
                />
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
