/**
 * See update and Take update (Dec 2026, after #725). The dialog draws what the
 * server says Take update saves (`/club-templates/:id/update-preview`), for an
 * origin-less ("flagged") default whose origin is only suggested, an edited
 * library copy and an unedited one alike: the look's name in the text, a
 * preview with its layers drawn, Take update sending the POST, the waiting
 * cards step after it and a visible error when it fails.
 *
 * Since the 2211 fix: an unedited flagged default takes the library's version
 * as it is ("After update", or "(your additions kept)" with a layer of its
 * own); both sides draw at Portrait (the library's games milestone changes
 * are Portrait and Story only) with a games milestone's career values; and a
 * copy on its origin's current version with its own changes offers "Reset to
 * library layout".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ClubTemplateSummary } from "@workspace/api-client-react";
import { placeholderDocument } from "@workspace/scorecard/kind-templates";
import type { PackCardData } from "@/lib/pack-render";
import { renderAt } from "../../test/render";
import { installApiMock } from "../../test/mock-api";

/** Every layer id in a drawn document, so the preview's layers show in the DOM. */
function layerIds(doc: unknown, out: string[] = []): string[] {
  if (Array.isArray(doc)) for (const d of doc) layerIds(d, out);
  else if (doc && typeof doc === "object") {
    const o = doc as Record<string, unknown>;
    if (Array.isArray(o.layers)) {
      for (const l of o.layers) {
        const id = (l as { id?: unknown })?.id;
        if (typeof id === "string") out.push(id);
      }
    }
    for (const [k, v] of Object.entries(o)) if (k !== "layers") layerIds(v, out);
  }
  return out;
}

vi.mock("@/components/pack-card", () => ({
  PackCard: (props: {
    adjustments: unknown;
    size: string;
    input: { milestoneLabel?: string; careerRuns?: number };
  }) => (
    <div
      data-testid="pack-card"
      data-size={props.size}
      data-milestone={props.input.milestoneLabel ?? ""}
      data-career-runs={props.input.careerRuns ?? ""}
    >
      {layerIds(props.adjustments).map((id) => (
        <span key={id} data-layer={id} />
      ))}
    </div>
  ),
}));

const { YourTemplates } = await import("./your-templates");

const YOURS = placeholderDocument("milestone");
const withLayer = (id: string) => ({
  layers: [...YOURS.layers, { ...YOURS.layers[0]!, id }],
});
/** What Take update saves when it merges: the club's design with the library's new layer. */
const AFTER = withLayer("card-stats-row");
/** The library's new version as it is. */
const LIBRARY = withLayer("library-only");
/** The library's new version with the club's own layer kept. */
const LIBRARY_WITH_CLUB = {
  layers: [...LIBRARY.layers, { ...YOURS.layers[0]!, id: "club-own-badge" }],
};

const PREVIEW = { dataFor: () => ({}) as PackCardData, clubName: "Demo" };

const summary = (over: Partial<ClubTemplateSummary>): ClubTemplateSummary => ({
  id: 2211,
  kind: "milestone",
  name: "Milestone template",
  version: 6,
  isDefault: true,
  basedOn: null,
  edited: false,
  updateAvailable: null,
  fitStatus: "pass",
  fitReport: null,
  coverage: { pages: ["card"], sizes: ["square"] },
  updatedAt: null,
  waitingDrafts: 3,
  ...over,
});

const FLAGGED = summary({
  updateAvailable: {
    version: 10,
    templateId: 55,
    lookName: "Broadcast Classic",
    suggested: true,
  },
});
/** An unedited flagged default: the library's version as it is, the club's own layer kept. */
const FLAGGED_PLAN = {
  templateId: 55,
  version: 10,
  fromVersion: 5,
  name: "Broadcast Classic Milestone",
  lookName: "Broadcast Classic",
  suggested: true,
  mode: "update",
  merges: false,
  keptLayers: ["club-own-badge"],
  document: LIBRARY_WITH_CLUB,
  libraryDocument: LIBRARY,
  error: null,
};

const EDITED = summary({
  id: 300,
  kind: "milestone",
  name: "Bold Type Player",
  version: 2,
  isDefault: false,
  edited: true,
  waitingDrafts: 0,
  basedOn: {
    templateId: 9,
    version: 3,
    name: "Bold Type Milestone",
    authorName: "Ovation",
    look: { id: 4, slug: "bold-type", name: "Bold Type" },
  },
  updateAvailable: { version: 4, templateId: 9, lookName: "Bold Type", suggested: false },
});
const EDITED_PLAN = {
  ...FLAGGED_PLAN,
  templateId: 9,
  version: 4,
  fromVersion: 3,
  name: "Bold Type Milestone",
  lookName: "Bold Type",
  suggested: false,
  merges: true,
  keptLayers: [],
  document: AFTER,
};

const UNEDITED = summary({
  id: 400,
  name: "Club Kit milestone",
  version: 1,
  basedOn: {
    templateId: 1,
    version: 2,
    name: "Club Kit Milestone",
    authorName: "Ovation",
    look: null,
  },
  updateAvailable: { version: 3, templateId: 1, lookName: "Club Kit", suggested: false },
});
const UNEDITED_PLAN = {
  ...FLAGGED_PLAN,
  templateId: 1,
  version: 3,
  fromVersion: 2,
  name: "Club Kit Milestone",
  lookName: "Club Kit",
  suggested: false,
  merges: false,
  keptLayers: [],
  document: LIBRARY,
};

/** 2211 after a Take update that kept the old design: on the current version, edited, resettable. */
const RESETTABLE = summary({
  version: 7,
  edited: true,
  basedOn: {
    templateId: 55,
    version: 10,
    name: "Broadcast Classic Milestone",
    authorName: "Ovation",
    look: { id: 2, slug: "broadcast-classic", name: "Broadcast Classic" },
  },
  updateAvailable: null,
  resetAvailable: true,
});
const RESET_PLAN = {
  ...FLAGGED_PLAN,
  fromVersion: 10,
  suggested: false,
  mode: "reset",
  keptLayers: [],
  document: LIBRARY,
};

type Post = { url: string; body: unknown };
let gets: string[] = [];

function setup(
  copy: ClubTemplateSummary,
  plan: unknown,
  answer: (url: string) => Response = () => new Response(null, { status: 204 }),
) {
  installApiMock({
    "/template-library/preview-input": { kind: "milestone", source: "sample", input: null },
    [`/club-templates/${copy.id}/update-preview`]: plan,
    [`/club-templates/${copy.id}`]: { ...copy, document: YOURS },
    "/club-templates": { templates: [copy] },
    "/social-settings": {},
  });
  const base = globalThis.fetch as unknown as typeof fetch;
  const posts: Post[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      gets.push(String(input));
      if ((init?.method ?? "GET").toUpperCase() === "POST") {
        const url = String(input);
        posts.push({ url, body: JSON.parse(String(init?.body ?? "null")) });
        return answer(url);
      }
      // As production answers for a library template the club holds no copy
      // of and that isn't listed with a passing check: the dialog never needs it.
      if (/\/template-library\/\d+/.test(String(input))) {
        return json({ error: "That template isn't in the library." }, 404);
      }
      return base(input, init);
    }),
  );
  renderAt(<YourTemplates preview={PREVIEW} />);
  return posts;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function openUpdate() {
  fireEvent.click(await screen.findByRole("button", { name: "See update" }));
  return screen.findByRole("dialog");
}

const drawnLayers = (el: HTMLElement) =>
  [...el.querySelectorAll("[data-layer]")].map((n) => n.getAttribute("data-layer"));

beforeEach(() => {
  gets = [];
  // Thumbnails mount once scrolled into view: here, at once.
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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("See update on a flagged (origin-less) default", () => {
  it("names the suggested look and draws the library's version with the club's own layer kept", async () => {
    setup(FLAGGED, FLAGGED_PLAN);
    expect(await screen.findByText("Update available (from Broadcast Classic)")).toBeVisible();
    const dialog = await openUpdate();
    expect(
      await within(dialog).findByText(/This template is based on Broadcast Classic Milestone,/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/uses the new version as the library made it/)).toBeVisible();
    expect(within(dialog).queryByText(/The library template/)).toBeNull();
    const after = within(dialog).getByTestId("update-after");
    await waitFor(() => expect(drawnLayers(after)).toContain("club-own-badge"));
    expect(drawnLayers(after)).toContain("library-only");
    expect(within(after).getByText("After update (your additions kept)")).toBeInTheDocument();
    expect(within(dialog).getByText("Yours now")).toBeInTheDocument();
    expect(drawnLayers(within(dialog).getByTestId("update-yours")).length).toBeGreaterThan(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Show library version 10" }));
    expect(within(after).getByText("Library version 10, before your changes")).toBeInTheDocument();
    await waitFor(() => expect(drawnLayers(after)).not.toContain("club-own-badge"));
  });

  it("says just After update when nothing of the club's own is kept", async () => {
    setup(FLAGGED, { ...FLAGGED_PLAN, keptLayers: [], document: LIBRARY });
    const dialog = await openUpdate();
    const after = within(dialog).getByTestId("update-after");
    await waitFor(() => expect(drawnLayers(after)).toContain("library-only"));
    expect(within(after).getByText("After update")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Show library version/ })).toBeNull();
  });

  it("draws both sides at Portrait, as a games milestone with career values, with a size switch", async () => {
    setup(FLAGGED, FLAGGED_PLAN);
    const dialog = await openUpdate();
    const cards = () => within(dialog).getAllByTestId("pack-card");
    await waitFor(() => expect(cards()).toHaveLength(2));
    for (const card of cards()) {
      expect(card).toHaveAttribute("data-size", "portrait");
      // The plain sample is a runs milestone with no career: the preview
      // draws a games milestone with career values, so the stats row shows.
      expect(card).toHaveAttribute("data-milestone", "Career Games");
      expect(Number(card.getAttribute("data-career-runs"))).toBeGreaterThan(0);
    }
    fireEvent.click(within(dialog).getByRole("button", { name: "Square" }));
    await waitFor(() => {
      for (const card of cards()) expect(card).toHaveAttribute("data-size", "square");
    });
  });

  it("Take update sends the POST and then offers the waiting cards", async () => {
    const posts = setup(FLAGGED, FLAGGED_PLAN, (url) =>
      url.includes("/update")
        ? json({
            ...FLAGGED,
            version: 7,
            edited: true,
            updateAvailable: null,
            waitingDrafts: 3,
            document: AFTER,
          })
        : json({}),
    );
    const dialog = await openUpdate();
    const take = within(dialog).getByRole("button", { name: "Take update" });
    await waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.url).toContain("/club-templates/2211/update");
    expect(posts[0]!.body).toEqual({ baseVersion: 6 });
    expect(await screen.findByText("Update 3 waiting cards?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply to waiting cards" })).toBeInTheDocument();
  });

  it.each([
    [500, { error: "Something broke" }, /Something broke/],
    [409, { error: "Someone else changed this template since you opened it." }, /Someone else/],
  ])("shows the error when Take update fails (%i)", async (status, body, message) => {
    const posts = setup(FLAGGED, FLAGGED_PLAN, () => json(body, status));
    const dialog = await openUpdate();
    const take = within(dialog).getByRole("button", { name: "Take update" });
    await waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("says why Take update is off when the changes can't be merged", async () => {
    setup(FLAGGED, {
      ...FLAGGED_PLAN,
      document: null,
      error: "This template has your own changes and they can't be matched.",
    });
    const dialog = await openUpdate();
    expect(await within(dialog).findByTestId("take-blocked")).toHaveTextContent("can't be matched");
    expect(within(dialog).getByRole("button", { name: "Take update" })).toBeDisabled();
  });

  it("keeps Take update available, with a visible note, when the preview can't load", async () => {
    setup(FLAGGED, FLAGGED_PLAN);
    const base = globalThis.fetch as unknown as typeof fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).includes("/update-preview")
          ? json({ error: "There is no newer version to take." }, 409)
          : base(input, init),
      ),
    );
    const dialog = await openUpdate();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Couldn't load the update preview",
    );
    expect(within(dialog).getByRole("button", { name: "Take update" })).toBeEnabled();
  });
});

describe("See update on library copies (same path)", () => {
  it("an edited copy (Your design) gets the merged preview and its library name", async () => {
    setup(EDITED, EDITED_PLAN);
    const dialog = await openUpdate();
    expect(
      await within(dialog).findByText(/Bold Type Milestone has a newer version/),
    ).toBeInTheDocument();
    const after = within(dialog).getByTestId("update-after");
    await waitFor(() => expect(drawnLayers(after)).toContain("card-stats-row"));
    expect(within(after).getByText("After update (your changes kept)")).toBeInTheDocument();
    expect(within(dialog).getByText("Yours now (version 3)")).toBeInTheDocument();
  });

  it("an unedited copy shows the library's new version as it is", async () => {
    const posts = setup(UNEDITED, UNEDITED_PLAN, () =>
      json({ ...UNEDITED, version: 2, waitingDrafts: 0, document: LIBRARY }),
    );
    const dialog = await openUpdate();
    expect(
      await within(dialog).findByText(/Club Kit Milestone has a newer version/),
    ).toBeInTheDocument();
    const after = within(dialog).getByTestId("update-after");
    await waitFor(() => expect(drawnLayers(after)).toContain("library-only"));
    expect(within(after).getByText("Version 3")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Show library version/ })).toBeNull();
    const take = within(dialog).getByRole("button", { name: "Take update" });
    await waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.url).toContain("/club-templates/400/update");
  });
});

describe("Reset to library layout (a copy Take update left with the old design)", () => {
  it("previews the library's layout and resets with mode reset", async () => {
    const posts = setup(RESETTABLE, RESET_PLAN, () =>
      json({ ...RESETTABLE, version: 8, edited: false, resetAvailable: false, waitingDrafts: 0 }),
    );
    expect(screen.queryByRole("button", { name: "See update" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Reset to library layout" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("Reset Milestone template to the library layout"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Elements you added yourself are kept/)).toBeVisible();
    const after = within(dialog).getByTestId("update-after");
    await waitFor(() => expect(drawnLayers(after)).toContain("library-only"));
    expect(within(after).getByText("Library layout")).toBeInTheDocument();
    expect(gets.some((u) => u.includes("/club-templates/2211/update-preview?mode=reset"))).toBe(
      true,
    );
    const reset = within(dialog).getByRole("button", { name: "Reset to library layout" });
    await waitFor(() => expect(reset).toBeEnabled());
    fireEvent.click(reset);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.url).toContain("/club-templates/2211/update");
    expect(posts[0]!.body).toEqual({ baseVersion: 7, mode: "reset" });
  });

  it("isn't offered for a copy that already has the library's layout", async () => {
    setup(summary({ ...RESETTABLE, resetAvailable: false }), RESET_PLAN);
    expect(await screen.findByText("Milestone template")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Edit Milestone template" })).toBeVisible(),
    );
    expect(screen.queryByRole("button", { name: "Reset to library layout" })).toBeNull();
  });
});
