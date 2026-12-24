/**
 * Continue designing and Your designs tiles (Studio home): each draws the item
 * as last saved. A draft draws its own design and card input at the size it was
 * designed at, with its own photo, not the kind's sample or the club's hero
 * photo; a saved draft draws afresh. A club template draws its current version:
 * after Take update (a new version and last save) it fetches the new document.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ClubTemplateSummary, SocialDraft } from "@workspace/api-client-react";
import type { PackCardData } from "@/lib/pack-render";
import type { RecentDesign } from "@/lib/studio-home";

type Drawn = {
  input: Record<string, unknown>;
  size: string;
  data: PackCardData;
  adjustments: unknown;
};
const drawn: Drawn[] = [];

vi.mock("@/components/pack-card", () => ({
  PackCard: (props: Drawn) => {
    drawn.push(props);
    return <p>card</p>;
  },
}));

const { DesignGrid, ClubTemplateDesign, YourDesigns } = await import("./recent-designs");
const { ConfirmProvider } = await import("@/components/confirm-dialog");

const HERO = "https://example.test/hero.jpg";
const OWN_PHOTO = "https://example.test/own-photo.jpg";
const preview = {
  dataFor: () => ({ photoUrl: HERO, sponsors: [] }) as unknown as PackCardData,
  clubName: "Test CC",
};

const doc = (text: string) => ({
  formatVersion: 2,
  pages: {
    card: {
      layers: [
        {
          id: "stats",
          type: "text",
          content: text,
          geometry: {
            portrait: { x: 0, y: 0, w: 50, h: 10 },
            story: { x: 0, y: 0, w: 50, h: 10 },
          },
        },
      ],
    },
  },
});

const draft = (over: Partial<SocialDraft> = {}): SocialDraft =>
  ({
    id: 11,
    engine: "adhoc",
    status: "awaiting_review",
    cardInput: { kind: "milestone", playerName: "Jo Bloggs", milestoneLabel: "200 Career Games" },
    appPath: "/",
    sourceMatchIsJunior: false,
    createdAt: "2026-12-01T00:00:00Z",
    editedAt: "2026-12-24T01:00:00Z",
    designEditedAt: "2026-12-24T01:00:00Z",
    templateVersion: 3,
    adjustments: doc("STATS ROW"),
    designSize: "story",
    olderSizes: [],
    packId: "blank",
    photoUrl: OWN_PHOTO,
    photoSource: "manual",
    ...over,
  }) as SocialDraft;

const asDesign = (d: SocialDraft): RecentDesign => ({
  type: "draft",
  id: d.id,
  kind: "milestone",
  size: (d.designSize as RecentDesign["size"]) ?? null,
  editedAt: d.editedAt ?? d.createdAt,
  href: `/admin/social/editor/${d.id}`,
  draft: d,
});

const template = (over: Partial<ClubTemplateSummary> = {}): ClubTemplateSummary =>
  ({
    id: 7,
    kind: "milestone",
    name: "Bold Type Milestone",
    version: 2,
    isDefault: false,
    basedOn: null,
    edited: false,
    updateAvailable: null,
    fitStatus: "pass",
    fitReport: null,
    coverage: { pages: ["card"], sizes: ["square", "portrait", "story"] },
    updatedAt: "2026-12-20T00:00:00Z",
    waitingDrafts: 0,
    ...over,
  }) as ClubTemplateSummary;

const json = (payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

/** The template's document as the server holds it now. */
let serverDocument: unknown = doc("OLD LAYOUT");
/** The queue's open drafts, as the list answers. */
let listedDrafts: SocialDraft[] = [];
const templateFetches: string[] = [];

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private cb: IntersectionObserverCallback) {}
      observe() {
        this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (req: RequestInfo | URL) => {
      const url = typeof req === "string" ? req : req.toString();
      if (/\/club-templates\/7/.test(url)) {
        templateFetches.push(url);
        return json({ ...template(), document: serverDocument, updatedByName: null });
      }
      if (/social-settings/.test(url)) return json({ brand: { name: "Test CC" }, settings: {} });
      if (/template-preview-input/.test(url)) return json({ source: "sample", input: null });
      if (/social-drafts/.test(url)) return json(listedDrafts);
      if (/club-templates/.test(url)) return json({ templates: [] });
      return json([]);
    }),
  );
});

afterEach(() => {
  cleanup();
  drawn.length = 0;
  templateFetches.length = 0;
  serverDocument = doc("OLD LAYOUT");
  listedDrafts = [];
  vi.unstubAllGlobals();
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe("a draft's tile", () => {
  it("draws its own design, card input and photo at the size it was designed at", async () => {
    const d = draft();
    render(
      <QueryClientProvider client={client()}>
        <ConfirmProvider>
          <DesignGrid designs={[asDesign(d)]} preview={preview} />
        </ConfirmProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    const last = drawn.at(-1)!;
    expect(last.size).toBe("story");
    expect(last.input.playerName).toBe("Jo Bloggs");
    expect(JSON.stringify(last.adjustments)).toContain("STATS ROW");
    // The draft's own photo, never the club's hero photo the library samples use.
    expect(last.data.photoUrl).toBe(OWN_PHOTO);
  });

  it("draws afresh when the draft is saved with a new design, card input or size", async () => {
    const qc = client();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <ConfirmProvider>
          <DesignGrid designs={[asDesign(draft())]} preview={preview} />
        </ConfirmProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    const saved = draft({
      editedAt: "2026-12-24T02:00:00Z",
      adjustments: doc("NEW STATS ROW"),
      cardInput: { kind: "milestone", playerName: "Sam Smith", milestoneLabel: "250 Career Games" },
      designSize: "portrait",
    });
    drawn.length = 0;
    rerender(
      <QueryClientProvider client={qc}>
        <ConfirmProvider>
          <DesignGrid designs={[asDesign(saved)]} preview={preview} />
        </ConfirmProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    const last = drawn.at(-1)!;
    expect(last.size).toBe("portrait");
    expect(last.input.playerName).toBe("Sam Smith");
    expect(JSON.stringify(last.adjustments)).toContain("NEW STATS ROW");
  });
});

describe("a club template's tile", () => {
  it("draws its current version, fetching the new one after Take update", async () => {
    const qc = client();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <ClubTemplateDesign template={template()} preview={preview} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(drawn.some((d) => JSON.stringify(d.adjustments).includes("OLD LAYOUT"))).toBe(true),
    );
    // At the size its editor opens at, not Square.
    expect(drawn.at(-1)!.size).toBe("portrait");
    expect(templateFetches).toHaveLength(1);

    // Take update: the server holds the new version; the list now says so.
    serverDocument = doc("STATS ROW");
    drawn.length = 0;
    rerender(
      <QueryClientProvider client={qc}>
        <ClubTemplateDesign
          template={template({ version: 3, updatedAt: "2026-12-24T03:00:00Z" })}
          preview={preview}
        />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(drawn.some((d) => JSON.stringify(d.adjustments).includes("STATS ROW"))).toBe(true),
    );
    expect(templateFetches).toHaveLength(2);
    expect(JSON.stringify(drawn.at(-1)!.adjustments)).not.toContain("OLD LAYOUT");
  });

  it("doesn't fetch again while its version and last save are unchanged", async () => {
    const qc = client();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <ClubTemplateDesign template={template()} preview={preview} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(templateFetches).toHaveLength(1));
    rerender(
      <QueryClientProvider client={qc}>
        <ClubTemplateDesign template={template()} preview={preview} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    expect(templateFetches).toHaveLength(1);
  });
});

describe("Your designs", () => {
  it("draws each draft from the queue list by the same path, with its own card", async () => {
    listedDrafts = [draft()];
    render(
      <QueryClientProvider client={client()}>
        <ConfirmProvider>
          <YourDesigns preview={preview} />
        </ConfirmProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    const last = drawn.at(-1)!;
    expect(last.size).toBe("story");
    expect(last.input.playerName).toBe("Jo Bloggs");
    expect(last.data.photoUrl).toBe(OWN_PHOTO);
  });
});
