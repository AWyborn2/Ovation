/**
 * One panel slot, Position, and the Pages view (New Studio, Nov 2026, Ash's
 * feedback): every tool opens in the one panel beside the rail, the last one
 * opened replacing it; the toolbar above the canvas offers Edit and Position
 * by the layer's type (a photo's Replace is a shortcut into its Edit); a click on the empty page opens Edit
 * page; Position (Arrange and Layers) is the single way in to a page's
 * layers; and a set's pages show as Thumbnails (the strip, the default) or
 * Scroll (every slide stacked), remembered in this browser.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route } from "wouter";
import { assembleSetDocument } from "@workspace/scorecard/kind-templates";
import { TemplateEditorV2, type EditorTemplate } from "@/pages/admin-template-editor";
import AdminSetDraftEditor from "@/pages/admin-set-draft-editor";
import { previewSample } from "@/lib/kind-templates/samples";
import { buildPackData } from "@/lib/pack-card-data";
import type { FreeLayer } from "@/lib/pack-render";
import { packNativeSize } from "@/lib/pack-render/tokens";
import { renderAt } from "@/test/render";
import {
  EDITOR_PANEL,
  EDITOR_RAIL,
  TOOLBAR_STRIP,
  boardWidth,
  editorLayout,
  estimateCanvasArea,
  overlaps,
} from "../canvas-fit";
import TEAM_LIST from "../../../../../../lib/template-bundles/broadcast-dark/teamList.json";
import MATCH_DAY from "../../../../../../lib/template-bundles/broadcast-dark/matchDay.json";
import CARD_INPUT from "./fixtures/weekend-team-lists.json";

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent;
  }
  // jsdom has no DragEvent: a MouseEvent carries the pointer's position for a drop.
  if (!("DragEvent" in window)) {
    (window as unknown as { DragEvent: typeof MouseEvent }).DragEvent = MouseEvent;
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  try {
    window.localStorage.clear();
  } catch {
    // Storage blocked: nothing to clear.
  }
});

// ── A single card with a text, a photo and a shape ──────────────────────────

const at = (x: number, y: number, w: number, h: number) => ({
  geometry: { portrait: { x, y, w, h }, story: { x, y, w, h } },
});
const TITLE: FreeLayer = {
  id: "title",
  kind: "text",
  name: "Title",
  content: "Big win",
  ...at(10, 10, 60, 10),
};
const PHOTO: FreeLayer = { id: "ph", kind: "photo", name: "Photo", ...at(0, 30, 100, 40) };
const BAR: FreeLayer = {
  id: "bar",
  kind: "shape",
  name: "Bar",
  style: { background: "#112233" },
  ...at(5, 35, 40, 10),
};
const FAR: FreeLayer = {
  id: "far",
  kind: "shape",
  name: "Far",
  style: { background: "#445566" },
  ...at(80, 85, 10, 10),
};
const CARD = { formatVersion: 2, pages: { card: { layers: [PHOTO, BAR, TITLE, FAR] } } };

/** A signed-in platform (super) admin, as `/platform/auth/me` answers. */
const PLATFORM_ADMIN = { id: 1, email: "ops@example.test", name: "Ops", createdAt: "2026-01-01" };

function openCard(
  save: (doc: Record<string, unknown>) => void = () => undefined,
  photoPanel = true,
  platformAdmin = false,
) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (/platform\/auth\/me/.test(url))
        return platformAdmin
          ? new Response(JSON.stringify(PLATFORM_ADMIN), {
              status: 200,
              headers: { "content-type": "application/json" },
            })
          : new Response(JSON.stringify({ error: "Not signed in" }), {
              status: 401,
              headers: { "content-type": "application/json" },
            });
      const payload = /social-settings/.test(url)
        ? { settings: {}, captionTemplates: [], activeSponsors: [] }
        : [];
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  const template: EditorTemplate = {
    id: 7,
    kind: "player",
    name: "Player card",
    version: 1,
    document: CARD,
    fitStatus: "pass",
  };
  renderAt(
    <TemplateEditorV2
      template={template}
      viewport={{ w: 1440, h: 900 }}
      initialFormat="portrait"
      host={{
        club: true,
        backHref: "/admin/social",
        save: async (version, doc) => {
          save(doc);
          return { ...template, version: version + 1, document: doc };
        },
        reload: async () => template,
        status: () => null,
      }}
      draftMode={{
        input: previewSample("player", "Test CC") as unknown as Record<string, unknown>,
        data: { ...buildPackData(), photoUrl: "https://example.test/bowler.jpg" },
      }}
      sidePanels={() =>
        photoPanel
          ? [
              {
                id: "photo",
                title: "Change photo",
                onPage: true,
                body: <p data-testid="host-photo-panel">The host's Change photo</p>,
              },
            ]
          : []
      }
    />,
    "/admin/social/editor/7",
  );
}

const overlay = (id: string) => document.querySelector<HTMLElement>(`[data-testid="layer-${id}"]`);
async function pick(id: string, mods: { ctrlKey?: boolean } = {}) {
  await waitFor(() => expect(overlay(id)).toBeTruthy());
  fireEvent.pointerDown(overlay(id)!, mods);
  fireEvent.pointerUp(overlay(id)!, mods);
}
const toolbar = () => screen.getByRole("toolbar", { name: "Layer tools" });
const tool = (name: string) => within(toolbar()).queryByRole("button", { name });
/** The one panel beside the rail, and which tool it holds. */
const slot = () => screen.getByTestId("editor-panel");
const canvasArea = () => screen.getByTestId("canvas-area");

/** Nothing docked on the right, no floating layer, and the slot isn't inside the canvas area. */
function expectNothingOverCanvas() {
  expect(screen.getAllByTestId("editor-panel")).toHaveLength(1);
  expect(canvasArea().contains(slot())).toBe(false);
  expect(screen.queryByTestId("editor-dock")).toBeNull();
  expect(document.querySelector("[data-radix-popper-content-wrapper]")).toBeNull();
  // The slot sits before the canvas area, beside the rail.
  expect(slot().compareDocumentPosition(canvasArea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

describe("the contextual toolbar, by layer type", () => {
  it("a text layer offers Edit and Position; Edit opens its text settings in the slot", async () => {
    openCard();
    await pick("title");
    expect(tool("Replace")).toBeNull();
    expect(tool("Edit")).toBeTruthy();
    expect(tool("Position")).toBeTruthy();
    fireEvent.click(tool("Edit")!);
    expect(slot().getAttribute("data-panel")).toBe("edit");
    expect(within(slot()).getByRole("heading", { name: "Edit text" })).toBeTruthy();
    // Font, size, weight, colour, alignment and spacing, and the layer's own settings.
    const style = within(slot()).getByRole("toolbar", { name: "Text style" });
    for (const name of ["Font size", "Letter spacing"])
      expect(within(style).getByRole("spinbutton", { name })).toBeTruthy();
    expect(within(slot()).getByTestId("layer-design-panel")).toBeTruthy();
    // Its text, with the live fields to insert, is here too, not above the canvas.
    expect(within(slot()).getByRole("combobox", { name: "Text" })).toBeTruthy();
    expect(within(canvasArea()).queryByRole("combobox", { name: "Text" })).toBeNull();
    expectNothingOverCanvas();
  });

  it("a photo layer's Edit is the one place: Replace photo, Photo, Fade edges, then More settings", async () => {
    openCard();
    await pick("ph");
    expect(
      within(toolbar())
        .getAllByRole("button")
        .slice(0, 3)
        .map((b) => b.textContent?.trim()),
    ).toEqual(["Replace", "Edit", "Position"]);
    fireEvent.click(tool("Edit")!);
    expect(slot().getAttribute("data-panel")).toBe("edit");
    expect(within(slot()).getByRole("heading", { name: "Edit photo" })).toBeTruthy();
    const panel = within(slot()).getByTestId("layer-design-panel");
    // Top to bottom, in the document's order.
    const order = [
      within(panel).getByRole("region", { name: "Replace photo" }),
      within(panel).getByRole("region", { name: "Photo" }),
      within(panel).getByRole("region", { name: "Fade edges" }),
      within(panel).getByTestId("more-settings"),
    ];
    for (let i = 1; i < order.length; i++)
      expect(
        order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Replace photo is the host's Change photo itself, inside Edit.
    expect(
      within(within(panel).getByRole("region", { name: "Replace photo" })).getByTestId(
        "host-photo-panel",
      ),
    ).toBeTruthy();
    // The rest of the layer's settings wait, closed, under More settings.
    const more = within(panel).getByTestId("more-settings") as HTMLDetailsElement;
    expect(more.open).toBe(false);
    for (const name of ["Photo source", "Show when", "Style", "Motion"])
      expect(more.contains(within(panel).getByRole("region", { name }))).toBe(true);
    expectNothingOverCanvas();
  });

  it("the toolbar's Replace is a shortcut: Edit, scrolled to and focused on Replace photo", async () => {
    const scrolled: Element[] = [];
    const had = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      openCard();
      await pick("ph");
      fireEvent.click(tool("Replace")!);
      // No separate Replace panel: the photo's Edit, at Replace photo.
      expect(slot().getAttribute("data-panel")).toBe("edit");
      expect(within(slot()).getByRole("heading", { name: "Edit photo" })).toBeTruthy();
      const replace = within(slot()).getByRole("region", { name: "Replace photo" });
      await waitFor(() => expect(document.activeElement).toBe(replace));
      expect(scrolled).toContain(replace);
      // Photo and Fade edges are right there under it.
      expect(within(slot()).getByRole("region", { name: "Photo" })).toBeTruthy();
      expect(within(slot()).getByRole("region", { name: "Fade edges" })).toBeTruthy();
    } finally {
      if (had) Object.defineProperty(Element.prototype, "scrollIntoView", had);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("a different layer changes the toolbar, and the open panel follows", async () => {
    openCard();
    await pick("ph");
    fireEvent.click(tool("Replace")!);
    await pick("bar");
    // A shape has no photo to replace: Replace goes, and its Edit takes the slot.
    expect(tool("Replace")).toBeNull();
    expect(tool("Edit")).toBeTruthy();
    expect(tool("Position")).toBeTruthy();
    expect(slot().getAttribute("data-panel")).toBe("edit");
    expect(within(slot()).getByRole("heading", { name: "Edit layer" })).toBeTruthy();
  });

  it("with no Change photo to offer, a photo has no Replace; its Edit still has Photo and Fade edges", async () => {
    // The host offers no Change photo (no photo panel).
    openCard(undefined, false);
    await pick("ph");
    expect(tool("Replace")).toBeNull();
    fireEvent.click(tool("Edit")!);
    expect(within(slot()).queryByTestId("host-photo-panel")).toBeNull();
    expect(within(slot()).queryByRole("region", { name: "Replace photo" })).toBeNull();
    expect(within(slot()).getByRole("region", { name: "Photo" })).toBeTruthy();
    expect(within(slot()).getByRole("region", { name: "Fade edges" })).toBeTruthy();
  });
});

describe("Edit page", () => {
  it("opens on a click on the empty page, with the page colour and the page's photo", async () => {
    openCard();
    await waitFor(() => expect(overlay("title")).toBeTruthy());
    const board = screen.getByTestId("editor-artboard");
    fireEvent.pointerDown(board, { clientX: 1, clientY: 1 });
    fireEvent.pointerUp(board, { clientX: 1, clientY: 1 });
    fireEvent.pointerUp(window, { clientX: 1, clientY: 1 });
    await waitFor(() => expect(slot().getAttribute("data-panel")).toBe("page"));
    expect(within(slot()).getByRole("heading", { name: "Edit page" })).toBeTruthy();
    expect(within(slot()).getByRole("group", { name: "Page colours" })).toBeTruthy();
    expect(
      within(within(slot()).getByRole("region", { name: "Change photo" })).getByTestId(
        "host-photo-panel",
      ),
    ).toBeTruthy();
    // The page colour and the hint no longer sit above the canvas.
    expect(within(canvasArea()).queryByRole("button", { name: "Page colour" })).toBeNull();
    expect(within(canvasArea()).queryByText(/Select a layer to edit it/)).toBeNull();
    expectNothingOverCanvas();
  });

  it("picking a layer from Edit page opens that layer's Edit; clearing it goes back", async () => {
    openCard();
    await waitFor(() => expect(overlay("title")).toBeTruthy());
    const board = screen.getByTestId("editor-artboard");
    fireEvent.pointerDown(board, { clientX: 1, clientY: 1 });
    fireEvent.pointerUp(window, { clientX: 1, clientY: 1 });
    await waitFor(() => expect(slot().getAttribute("data-panel")).toBe("page"));
    await pick("title");
    expect(slot().getAttribute("data-panel")).toBe("edit");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(slot().getAttribute("data-panel")).toBe("page"));
  });

  it("closes with an X, and a rail tool replaces whatever is open", async () => {
    openCard();
    await pick("title");
    fireEvent.click(tool("Edit")!);
    fireEvent.click(screen.getByRole("button", { name: "Elements" }));
    expect(slot().getAttribute("data-panel")).toBe("elements");
    fireEvent.click(within(slot()).getByRole("button", { name: "Close panel" }));
    expect(screen.queryByTestId("editor-panel")).toBeNull();
  });
});

describe("Position", () => {
  const savedLayers = (saved: Array<Record<string, unknown>>) =>
    (saved.at(-1) as { pages: { card: { layers: FreeLayer[] } } }).pages.card.layers;

  it("is the one way in: no Layer rail item and no Layers button", async () => {
    openCard();
    const rail = await screen.findByRole("navigation", { name: "Editor tools" });
    expect(within(rail).getByRole("button", { name: "Position" })).toBeTruthy();
    expect(within(rail).queryByRole("button", { name: "Layer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Layers" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Layers" })).toBeNull();
  });

  it("opens from the rail with nothing selected, and from the toolbar; both tabs work", async () => {
    openCard();
    const rail = await screen.findByRole("navigation", { name: "Editor tools" });
    fireEvent.click(within(rail).getByRole("button", { name: "Position" }));
    expect(slot().getAttribute("data-panel")).toBe("position");
    const tabs = within(slot()).getByRole("tablist", { name: "Position" });
    const [arrange, layers] = within(tabs).getAllByRole("tab");
    expect(arrange.textContent).toBe("Arrange");
    expect(arrange.getAttribute("aria-selected")).toBe("true");
    expect(within(slot()).getByText(/Select a layer on the canvas/)).toBeTruthy();

    fireEvent.click(layers);
    expect(layers.getAttribute("aria-selected")).toBe("true");
    const panel = within(slot()).getByRole("tabpanel", { name: "Layers" });
    // Top-most first.
    expect(
      within(panel)
        .getAllByRole("button", { pressed: false })
        .filter((b) => ["Far", "Title", "Bar", "Photo"].includes(b.textContent ?? ""))
        .map((b) => b.textContent),
    ).toEqual(["Far", "Title", "Bar", "Photo"]);
    // Click to select: the canvas selects it too, and Arrange then works on it.
    fireEvent.click(within(panel).getByRole("button", { name: "Bar" }));
    expect(screen.getByTestId("selection-box")).toBeTruthy();
    fireEvent.click(arrange);
    expect(within(slot()).getByRole("button", { name: "Bring to front" })).toBeTruthy();

    // From the toolbar too.
    fireEvent.click(screen.getByRole("button", { name: "Text" }));
    expect(slot().getAttribute("data-panel")).toBe("text");
    fireEvent.click(tool("Position")!);
    expect(slot().getAttribute("data-panel")).toBe("position");
    expectNothingOverCanvas();
  });

  it("Arrange restacks, aligns to the page and sets X, Y, W and H, and they save", async () => {
    const saved: Array<Record<string, unknown>> = [];
    openCard((d) => saved.push(d));
    await pick("bar");
    fireEvent.click(tool("Position")!);
    fireEvent.click(within(slot()).getByRole("button", { name: "Bring to front" }));
    fireEvent.click(within(slot()).getByRole("button", { name: "Align right of page" }));
    const native = packNativeSize("portrait");
    const y = within(slot()).getByRole("spinbutton", { name: "Y position" }) as HTMLInputElement;
    expect(Number(y.value)).toBe(Math.round(0.35 * native.h));
    fireEvent.change(y, { target: { value: String(native.h / 2) } });
    fireEvent.keyDown(y, { key: "Enter" });
    const w = within(slot()).getByRole("spinbutton", { name: "Width" }) as HTMLInputElement;
    fireEvent.change(w, { target: { value: String(native.w / 4) } });
    fireEvent.blur(w);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const layers = savedLayers(saved);
    expect(layers.map((l) => l.id)).toEqual(["ph", "title", "far", "bar"]);
    const bar = layers.find((l) => l.id === "bar")!.geometry!.portrait!;
    expect(bar.y).toBeCloseTo(50);
    expect(bar.w).toBeCloseTo(25);
    // Aligned right before the width changed: its left edge stays at 60%.
    expect(bar.x).toBeCloseTo(60);
    // Only Portrait moved.
    expect(layers.find((l) => l.id === "bar")!.geometry!.story).toEqual({
      x: 5,
      y: 35,
      w: 40,
      h: 10,
    });
  });

  it("dragging a row in Layers restacks the layer, and the order saves", async () => {
    const saved: Array<Record<string, unknown>> = [];
    openCard((d) => saved.push(d));
    const rail = await screen.findByRole("navigation", { name: "Editor tools" });
    fireEvent.click(within(rail).getByRole("button", { name: "Position" }));
    fireEvent.click(within(slot()).getByRole("tab", { name: "Layers" }));
    const panel = within(slot()).getByRole("tabpanel", { name: "Layers" });
    const row = (name: string) =>
      within(panel).getByRole("button", { name }).closest("li") as HTMLElement;
    const box = (el: HTMLElement) =>
      (el.getBoundingClientRect = () => ({ top: 0, height: 20 }) as DOMRect);
    // Photo (bottom-most) dragged onto the top half of Far (top-most): to the front.
    const target = row("Far");
    box(target);
    fireEvent.dragStart(row("Photo"), { dataTransfer: { setData: () => {}, effectAllowed: "" } });
    fireEvent.dragOver(target, { clientY: 2 });
    fireEvent.drop(target, { clientY: 2 });
    expect(
      within(panel)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("button[aria-pressed]")?.textContent),
    ).toEqual(["Photo", "Far", "Title", "Bar"]);
    // And Title dragged below Bar (the bottom half of Bar's row).
    const bar = row("Bar");
    box(bar);
    fireEvent.dragStart(row("Title"), { dataTransfer: { setData: () => {}, effectAllowed: "" } });
    fireEvent.dragOver(bar, { clientY: 18 });
    fireEvent.drop(bar, { clientY: 18 });
    const order = () =>
      within(panel)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("button[aria-pressed]")?.textContent);
    expect(order()).toEqual(["Photo", "Far", "Bar", "Title"]);
    // Each drag is one change: Undo puts back the order before the second.
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(order()).toEqual(["Photo", "Far", "Title", "Bar"]);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(order()).toEqual(["Photo", "Far", "Bar", "Title"]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(savedLayers(saved).map((l) => l.id)).toEqual(["title", "bar", "far", "ph"]);
  });

  it("Overlapping lists only the layers whose box meets the selected one's", async () => {
    openCard();
    await pick("bar");
    fireEvent.click(tool("Position")!);
    fireEvent.click(within(slot()).getByRole("tab", { name: "Layers" }));
    const panel = within(slot()).getByRole("tabpanel", { name: "Layers" });
    fireEvent.click(within(panel).getByRole("button", { name: "Overlapping" }));
    const names = () =>
      within(panel)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("button[aria-pressed]")?.textContent);
    // The bar sits on the photo; the title (above it) and Far (a corner) don't touch it.
    expect(names()).toEqual(["Bar", "Photo"]);
    fireEvent.click(within(panel).getByRole("button", { name: "All" }));
    expect(names()).toEqual(["Far", "Title", "Bar", "Photo"]);
  });

  it("each row's Edit selects the layer and opens its settings; eye and lock still work", async () => {
    const saved: Array<Record<string, unknown>> = [];
    openCard((d) => saved.push(d));
    const rail = await screen.findByRole("navigation", { name: "Editor tools" });
    fireEvent.click(within(rail).getByRole("button", { name: "Position" }));
    fireEvent.click(within(slot()).getByRole("tab", { name: "Layers" }));
    const panel = within(slot()).getByRole("tabpanel", { name: "Layers" });
    fireEvent.click(within(panel).getByRole("button", { name: "Hide Far" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Lock Bar" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Edit Title" }));
    expect(slot().getAttribute("data-panel")).toBe("edit");
    expect(within(slot()).getByRole("heading", { name: "Edit text" })).toBeTruthy();
    expect(screen.getByTestId("selection-box")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const layers = savedLayers(saved);
    expect(layers.find((l) => l.id === "far")!.hidden).toBe(true);
    expect(layers.find((l) => l.id === "bar")!.locked).toBe(true);
  });
});

describe("the panel and the canvas, laid out", () => {
  it("the panel beside the rail never covers the canvas at either size", () => {
    for (const viewport of [
      { w: 1366, h: 768 },
      { w: 1440, h: 900 },
      { w: 1024, h: 768 },
    ])
      for (const size of ["portrait", "story"] as const) {
        const { canvas, dock } = editorLayout({
          viewport,
          native: packNativeSize(size),
          panelOpen: true,
          dockOpen: false,
        });
        const panel = { x: EDITOR_RAIL, y: 56, w: EDITOR_PANEL, h: viewport.h - 112 };
        expect(dock).toBeNull();
        expect(overlaps(panel, canvas)).toBe(false);
        expect(canvas.x).toBeGreaterThanOrEqual(EDITOR_RAIL + EDITOR_PANEL);
      }
  });
});

// ── A set draft: the Pages view ──────────────────────────────────────────────

const docs: Record<string, unknown> = {
  teamList: TEAM_LIST.document,
  matchDay: MATCH_DAY.document,
};
const DOC = assembleSetDocument("teamLists", (kind) => docs[kind])!.document;
const DRAFT = {
  id: 956,
  engine: "ondemand",
  family: "matchday",
  status: "awaiting_review",
  appPath: "",
  sourceMatchIsJunior: false,
  caption: "Team lists",
  createdAt: "2026-11-17T06:21:56Z",
  packId: "blank",
  templateVersion: 4,
  templateRef: { libraryTemplateId: 66, version: 4 },
  cardInput: CARD_INPUT,
  adjustments: DOC,
};

function openSet(viewport = { w: 1440, h: 900 }) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: viewport.w });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: viewport.h });
  const requests: Array<{ method: string; url: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      if (method !== "GET")
        requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      let payload: unknown = [];
      if (/social-drafts\/956\/set-design$/.test(url))
        payload =
          method === "PUT"
            ? { ...DRAFT }
            : {
                draftId: 956,
                setType: "teamLists",
                layout: "carousel",
                document: DOC,
                templateRef: DRAFT.templateRef,
                size: "portrait",
                stored: false,
              };
      else if (/social-drafts\/956$/.test(url)) payload = DRAFT;
      else if (/tenant-plan/.test(url))
        payload = { plan: "club", newStudio: true, entitlements: { socialStudio: true } };
      else if (/social-settings/.test(url))
        payload = { settings: {}, captionTemplates: [], activeSponsors: [] };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  renderAt(
    <Route path="/admin/social/set/:id">
      <AdminSetDraftEditor />
    </Route>,
    "/admin/social/set/956",
  );
  return requests;
}

const pagesToggle = () => screen.getByRole("group", { name: "Pages" });

describe("the Pages view", () => {
  it("opens as Thumbnails: the canvas and the slide strip", async () => {
    openSet();
    await screen.findByRole("navigation", { name: "Slides" });
    const thumbs = within(pagesToggle()).getByRole("button", { name: "Thumbnails" });
    expect(thumbs.getAttribute("aria-pressed")).toBe("true");
    expect(
      within(pagesToggle()).getByRole("button", { name: "Scroll" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.queryByTestId("scroll-page-1")).toBeNull();
    // "N / M" sits beside it.
    expect(screen.getByText("1 / 3")).toBeTruthy();
  });

  it("Scroll hides the strip and stacks every slide, and is remembered", async () => {
    openSet();
    await screen.findByRole("navigation", { name: "Slides" });
    fireEvent.click(within(pagesToggle()).getByRole("button", { name: "Scroll" }));
    expect(screen.queryByRole("navigation", { name: "Slides" })).toBeNull();
    const list = screen.getByRole("region", { name: "Slides" });
    expect(within(list).getByText("Page 1 – Title page")).toBeTruthy();
    expect(within(list).getByText(/^Page 2 – A Grade/)).toBeTruthy();
    expect(within(list).getByText("Page 3 – Sponsors")).toBeTruthy();
    // One live canvas, the slide being edited.
    expect(screen.getAllByTestId("editor-artboard")).toHaveLength(1);
    expect(window.localStorage.getItem("ovation.studio.pagesView")).toBe("scroll");
    cleanup();

    // Opened again, it stays in Scroll until switched back.
    openSet();
    expect(await screen.findByRole("region", { name: "Slides" })).toBeTruthy();
    fireEvent.click(within(pagesToggle()).getByRole("button", { name: "Thumbnails" }));
    expect(await screen.findByRole("navigation", { name: "Slides" })).toBeTruthy();
    expect(window.localStorage.getItem("ovation.studio.pagesView")).toBe("thumbnails");
  });

  it("still opens when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      openSet();
      await screen.findByRole("navigation", { name: "Slides" });
      fireEvent.click(within(pagesToggle()).getByRole("button", { name: "Scroll" }));
      expect(screen.getByRole("region", { name: "Slides" })).toBeTruthy();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("in Scroll, a click on slide 3 makes it the one edited, and an edit changes slide 3 only", async () => {
    const requests = openSet();
    await screen.findByRole("navigation", { name: "Slides" });
    fireEvent.click(within(pagesToggle()).getByRole("button", { name: "Scroll" }));
    const list = screen.getByRole("region", { name: "Slides" });
    fireEvent.click(within(list).getByRole("button", { name: "Show page 3, Sponsors" }));
    const third = screen.getByTestId("scroll-page-3");
    expect(third.getAttribute("aria-current")).toBe("page");
    expect(within(third).getByTestId("editor-artboard")).toBeTruthy();
    expect(screen.getByText("3 / 3")).toBeTruthy();

    // Hide every layer of the Sponsors slide from Position → Layers, then save.
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Editor tools" })).getByRole("button", {
        name: "Position",
      }),
    );
    fireEvent.click(within(slot()).getByRole("tab", { name: "Layers" }));
    const panel = within(slot()).getByRole("tabpanel", { name: "Layers" });
    fireEvent.click(within(panel).getAllByRole("button", { name: /^Hide / })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requests.some((r) => r.method === "PUT")).toBe(true));
    const saved = (
      requests.find((r) => r.method === "PUT")!.body as {
        document: { pages: Array<{ slot: string; layers: FreeLayer[] }> };
      }
    ).document;
    const before = DOC as unknown as { pages: Array<{ slot: string; layers: FreeLayer[] }> };
    const hidden = (p: { layers: FreeLayer[] }) => p.layers.filter((l) => l.hidden).length;
    const sponsors = saved.pages.find((p) => p.slot === "sponsors")!;
    expect(hidden(sponsors)).toBe(hidden(before.pages.find((x) => x.slot === "sponsors")!) + 1);
    // Every other page is as it was.
    for (const p of saved.pages.filter((x) => x.slot !== "sponsors"))
      expect(p.layers).toEqual(before.pages.find((x) => x.slot === p.slot)!.layers);
  });

  it("each slide's header moves it, under the strip's own rules", async () => {
    openSet();
    await screen.findByRole("navigation", { name: "Slides" });
    fireEvent.click(within(pagesToggle()).getByRole("button", { name: "Scroll" }));
    const list = screen.getByRole("region", { name: "Slides" });
    const grade = "A Grade v Waroona Cricket Club";
    expect(within(list).getByRole("button", { name: "Move Title page up" })).toBeDisabled();
    expect(within(list).getByRole("button", { name: "Move Sponsors down" })).toBeDisabled();
    // The strip offers Duplicate only for a page the set added; none of these is
    // one, so each header shows it disabled, with why, rather than leaving it out.
    const dups = within(list).getAllByRole("button", { name: /^Duplicate / });
    expect(dups.length).toBeGreaterThan(0);
    for (const b of dups) expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(within(list).getByRole("button", { name: `Duplicate ${grade}` }).title).toBe(
      "Game slides can't be duplicated",
    );
    expect(within(list).getByRole("button", { name: "Duplicate Title page" }).title).toBe(
      "Only added or blank pages can be duplicated",
    );
    // A click does nothing.
    fireEvent.click(within(list).getByRole("button", { name: `Duplicate ${grade}` }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(dups.length);
    fireEvent.click(within(list).getByRole("button", { name: `Move ${grade} up` }));
    expect(within(list).getByText(`Page 1 – ${grade}`)).toBeTruthy();
    expect(within(list).getByText("Page 2 – Title page")).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: "Delete Sponsors" }));
    expect(within(list).queryByText(/Sponsors/)).toBeNull();
    // The strip shows the same order.
    fireEvent.click(within(pagesToggle()).getByRole("button", { name: "Thumbnails" }));
    const strip = screen.getByRole("navigation", { name: "Slides" });
    expect(
      within(strip)
        .getAllByRole("button", { name: /^\d\. / })
        .map((b) => b.getAttribute("aria-label")?.split(",")[0]),
    ).toEqual([`1. ${grade}`, "2. Title page"]);
  });

  it("a single card has one page, so it has no Pages toggle", async () => {
    openCard();
    await waitFor(() => expect(overlay("title")).toBeTruthy());
    expect(screen.queryByRole("group", { name: "Pages" })).toBeNull();
  });
});

// ── Bottom bar, strip, canvas and top bar (PR #698 polish) ──────────────────

const artboardWidth = () => parseFloat(screen.getByTestId("editor-artboard").style.width);
const zoomBar = () => screen.getByRole("group", { name: "Zoom controls" });
const fitWidth = (viewport: { w: number; h: number }, panelOpen: boolean) =>
  boardWidth(
    estimateCanvasArea({ viewport, panelOpen, dockOpen: false, stripHeight: 0 }),
    packNativeSize("portrait"),
    100,
  );

describe("zoom", () => {
  it("opens at Fit, and re-fits as the panel opens or closes and the window resizes", async () => {
    openSet({ w: 1440, h: 900 });
    await screen.findByRole("navigation", { name: "Slides" });
    const fit = within(zoomBar()).getByRole("button", { name: "Fit" });
    expect(fit.getAttribute("aria-pressed")).toBe("true");
    expect(artboardWidth()).toBe(fitWidth({ w: 1440, h: 900 }, true));
    // The readout is the fitted page's share of its real pixels.
    const native = packNativeSize("portrait");
    expect(
      within(zoomBar()).getByText(`${Math.round((artboardWidth() / native.w) * 100)}%`),
    ).toBeTruthy();

    // Closing the panel gives the canvas its room.
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(artboardWidth()).toBe(fitWidth({ w: 1440, h: 900 }, false));
    // Opening one takes it back.
    fireEvent.click(screen.getByRole("button", { name: "Text" }));
    expect(artboardWidth()).toBe(fitWidth({ w: 1440, h: 900 }, true));

    // A bigger window re-fits.
    act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 1080 });
      window.dispatchEvent(new Event("resize"));
    });
    await waitFor(() => expect(artboardWidth()).toBe(fitWidth({ w: 1920, h: 1080 }, true)));
    expect(fitWidth({ w: 1920, h: 1080 }, true)).toBeGreaterThan(
      fitWidth({ w: 1440, h: 900 }, true),
    );
  });

  it("zooms with + and −, and with the slider; Fit goes back", async () => {
    openSet({ w: 1440, h: 900 });
    await screen.findByRole("navigation", { name: "Slides" });
    const native = packNativeSize("portrait");
    const fitted = Math.round((artboardWidth() / native.w) * 100);
    fireEvent.click(within(zoomBar()).getByRole("button", { name: "Zoom in" }));
    expect(
      within(zoomBar()).getByRole("button", { name: "Fit" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(within(zoomBar()).getByText(`${fitted + 10}%`)).toBeTruthy();
    expect(artboardWidth()).toBe(Math.round((native.w * (fitted + 10)) / 100));
    fireEvent.click(within(zoomBar()).getByRole("button", { name: "Zoom out" }));
    fireEvent.click(within(zoomBar()).getByRole("button", { name: "Zoom out" }));
    expect(within(zoomBar()).getByText(`${fitted - 10}%`)).toBeTruthy();
    expect(artboardWidth()).toBe(Math.round((native.w * (fitted - 10)) / 100));
    fireEvent.change(within(zoomBar()).getByRole("slider", { name: "Zoom" }), {
      target: { value: "50" },
    });
    expect(artboardWidth()).toBe(native.w / 2);
    expect(within(zoomBar()).getByText("50%")).toBeTruthy();
    // A zoom of its own stays put as the panel closes.
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(artboardWidth()).toBe(native.w / 2);
    fireEvent.click(within(zoomBar()).getByRole("button", { name: "Fit" }));
    expect(artboardWidth()).toBe(fitWidth({ w: 1440, h: 900 }, false));
  });

  it("the bottom bar holds the zoom, the Pages toggle, the count and the grid, right-aligned", async () => {
    openSet();
    await screen.findByRole("navigation", { name: "Slides" });
    const bar = screen.getByRole("contentinfo", { name: "Page and zoom" });
    expect(bar.className).toMatch(/justify-end/);
    expect(within(bar).getByRole("group", { name: "Zoom controls" })).toBeTruthy();
    expect(within(bar).getByRole("group", { name: "Pages" })).toBeTruthy();
    expect(within(bar).getByText("1 / 3")).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "See all slides" })).toBeTruthy();
    // None of them sits beside the strip any more.
    const strip = screen.getByRole("navigation", { name: "Slides" });
    expect(within(strip).queryByText("1 / 3")).toBeNull();
    expect(within(strip).queryByRole("button", { name: "See all slides" })).toBeNull();
  });
});

describe("the strip and the canvas", () => {
  it("centres the strip and keeps the page being edited in view", async () => {
    const seen: Element[] = [];
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this);
    };
    try {
      openSet();
      const strip = await screen.findByRole("navigation", { name: "Slides" });
      expect(strip.className).toContain("[justify-content:safe_center]");
      expect(strip.className).toMatch(/overflow-x-auto/);
      const third = within(strip).getByRole("button", { name: /^3\. Sponsors/ });
      fireEvent.click(third);
      await waitFor(() => expect(seen.at(-1)).toBe(third.closest("li")));
      // Every tile is as wide as the next.
      const widths = within(strip)
        .getAllByRole("listitem")
        .map((li) => (li as HTMLElement).style.width);
      expect(new Set(widths).size).toBe(1);
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });

  it("shows a tile's controls on the page being edited, and on the tile under the pointer", async () => {
    openSet();
    const strip = await screen.findByRole("navigation", { name: "Slides" });
    expect(within(strip).queryByRole("button", { name: "Delete Sponsors" })).toBeNull();
    const tile = within(strip)
      .getByRole("button", { name: /^3\. Sponsors/ })
      .closest("li")!;
    fireEvent.mouseEnter(tile);
    expect(within(strip).getByRole("button", { name: "Delete Sponsors" })).toBeTruthy();
    fireEvent.mouseLeave(tile);
    expect(within(strip).queryByRole("button", { name: "Delete Sponsors" })).toBeNull();
    expect(within(strip).getByRole("button", { name: "Delete Title page" })).toBeTruthy();
  });

  it("centres the canvas both ways, with a band under it as tall as the toolbar strip", async () => {
    openSet();
    await screen.findByRole("navigation", { name: "Slides" });
    expect(screen.getByTestId("toolbar-strip").style.minHeight).toBe(`${TOOLBAR_STRIP}px`);
    expect(screen.getByTestId("canvas-scroll").style.paddingBottom).toBe(`${TOOLBAR_STRIP}px`);
    const stage = screen.getByTestId("canvas-stage");
    expect(stage.className).toContain("grid-rows-[1fr_auto_1fr]");
    expect(stage.className).toContain("justify-items-center");
    // The canvas is the middle row; its notes take no height, so they can't push it.
    expect(stage.children[1]).toBe(screen.getByTestId("canvas-centre"));
    expect(
      screen.getByTestId("canvas-centre").contains(screen.getByTestId("editor-artboard")),
    ).toBe(true);
    expect(screen.getByTestId("canvas-notes").className).toContain("h-0");
    // Laid out, its centre is the centre of the area the panel leaves.
    for (const viewport of [
      { w: 1366, h: 768 },
      { w: 1440, h: 900 },
      { w: 1920, h: 1080 },
    ])
      for (const size of ["portrait", "story"] as const)
        for (const panelOpen of [true, false]) {
          const { area, canvas } = editorLayout({
            viewport,
            native: packNativeSize(size),
            panelOpen,
            dockOpen: false,
          });
          expect(canvas.x + canvas.w / 2).toBeCloseTo(area.x + area.w / 2, 0);
          expect(canvas.y + canvas.h / 2).toBeCloseTo(area.y + area.h / 2, 0);
          expect(canvas.x - area.x).toBeGreaterThanOrEqual(24);
        }
  });

  it("no panel intersects the canvas at any of the checked sizes", () => {
    for (const viewport of [
      { w: 1366, h: 768 },
      { w: 1440, h: 900 },
      { w: 1872, h: 1000 },
      { w: 1920, h: 1080 },
    ])
      for (const size of ["portrait", "story"] as const) {
        const { canvas } = editorLayout({
          viewport,
          native: packNativeSize(size),
          panelOpen: true,
          dockOpen: false,
        });
        const panel = { x: EDITOR_RAIL, y: 56, w: EDITOR_PANEL, h: viewport.h - 112 };
        const strip = { x: EDITOR_RAIL + EDITOR_PANEL, y: 56, w: viewport.w, h: TOOLBAR_STRIP };
        expect(overlaps(panel, canvas)).toBe(false);
        expect(overlaps(strip, canvas)).toBe(false);
      }
  });
});

describe("the top bar", () => {
  it("has one button style and height, and wraps rather than running off the edge", async () => {
    openSet({ w: 1872, h: 1000 });
    const strip = await screen.findByRole("navigation", { name: "Slides" });
    // A team slide shows the most buttons ("Edit this slide" too).
    fireEvent.click(within(strip).getByRole("button", { name: /^2\. A Grade/ }));
    const bar = screen.getByTestId("editor-top-bar");
    expect(bar.className).toMatch(/flex-wrap/);
    expect(bar.className).toMatch(/min-h-14/);
    const actions = screen.getByTestId("editor-top-actions");
    expect(actions.className).toMatch(/flex-wrap/);
    expect(actions.className).toMatch(/min-w-0/);
    const title = screen.getByTestId("editor-top-title");
    expect(title.className).toMatch(/min-w-0/);
    expect(title.className).toMatch(/flex-1/);
    expect(within(title).getByText(/TEAM LISTS|Team lists/i).className).toMatch(/truncate/);
    const controls = within(actions)
      .getAllByRole("button")
      .concat(within(actions).getAllByRole("link"));
    const names = controls.map((c) => c.textContent?.trim());
    for (const name of [
      "Change look",
      "Layout",
      "Edit this slide",
      "Share",
      "Send to review",
      "Save",
    ])
      expect(names).toContain(name);
    for (const c of controls) {
      expect(c.className).toMatch(/\bh-9\b/);
      expect(c.className).toMatch(/\brounded-lg\b/);
      expect(c.className).toMatch(/\bwhitespace-nowrap\b/);
    }
  });

  it("keeps Stress test out of the top bar, and out of sight for a club admin", async () => {
    openCard();
    await waitFor(() => expect(overlay("title")).toBeTruthy());
    expect(screen.queryByRole("checkbox", { name: "Stress test" })).toBeNull();
    const board = screen.getByTestId("editor-artboard");
    fireEvent.pointerDown(board, { clientX: 1, clientY: 1 });
    fireEvent.pointerUp(window, { clientX: 1, clientY: 1 });
    await waitFor(() => expect(slot().getAttribute("data-panel")).toBe("page"));
    expect(within(slot()).queryByRole("checkbox", { name: "Stress test" })).toBeNull();
    expect(within(slot()).queryByRole("region", { name: "Platform tools" })).toBeNull();
  });

  it("offers Stress test to a platform admin, in Edit page", async () => {
    openCard(undefined, true, true);
    await waitFor(() => expect(overlay("title")).toBeTruthy());
    const board = screen.getByTestId("editor-artboard");
    fireEvent.pointerDown(board, { clientX: 1, clientY: 1 });
    fireEvent.pointerUp(window, { clientX: 1, clientY: 1 });
    await waitFor(() => expect(slot().getAttribute("data-panel")).toBe("page"));
    const tools = await within(slot()).findByRole("region", { name: "Platform tools" });
    const box = within(tools).getByRole("checkbox", { name: "Stress test" });
    expect(within(screen.getByTestId("editor-top-bar")).queryByRole("checkbox")).toBeNull();
    fireEvent.click(box);
    expect((box as HTMLInputElement).checked).toBe(true);
  });
});
