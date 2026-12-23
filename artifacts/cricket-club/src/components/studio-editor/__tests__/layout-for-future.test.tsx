/**
 * Updating a kind's template from a card (Studio, Dec 2026). Save is the one
 * Save it always was: the card saves first. Then, only when the save changed
 * the card's layout (not its text, photo or sponsor settings), the editor
 * asks whether future cards of the kind should start from it. "Just this
 * card" is the default (focused, and Esc means it) and writes no template;
 * "Update template" writes it. Junior cards whose template senior cards share,
 * and sets, are never asked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { SocialDraft } from "@workspace/api-client-react";
import { DraftDesignEditor } from "@/pages/admin-draft-design-editor";
import { previewSample } from "@/lib/kind-templates/samples";
import type { FreeLayer } from "@/lib/pack-render";
import { renderAt } from "@/test/render";
import {
  LayoutForFutureDialog,
  layoutPromptTitle,
  layoutPromptWarning,
} from "../layout-for-future-dialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const at = (x: number, y: number, w: number, h: number) => ({
  geometry: { portrait: { x, y, w, h }, story: { x, y, w, h } },
});
const BADGE = {
  id: "badge",
  kind: "shape",
  name: "Badge",
  style: { background: "#c8a000" },
  ...at(60, 60, 20, 10),
} as unknown as FreeLayer;
const TITLE = {
  id: "title",
  kind: "text",
  name: "Title",
  content: "Big win",
  ...at(10, 10, 60, 10),
} as unknown as FreeLayer;
const CARD = { formatVersion: 2, pages: { card: { layers: [BADGE, TITLE] } } };

const OFFER = {
  eligible: true,
  kind: "player",
  kindLabel: "Player",
  lookName: "Club Kit",
  reason: null,
};

type Call = { method: string; url: string; body: unknown };

function openDraft(offer: Record<string, unknown> = OFFER, draftOver: Partial<SocialDraft> = {}) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1366 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  const calls: Call[] = [];
  const draft = {
    id: 41,
    engine: "adhoc",
    status: "awaiting_review",
    cardInput: previewSample("player", "Test CC"),
    appPath: "/",
    sourceMatchIsJunior: false,
    createdAt: new Date().toISOString(),
    packId: "blank",
    adjustments: CARD,
    templateVersion: 1,
    templateRef: { copyId: 9, version: 1 },
    designSize: "portrait",
    olderSizes: [],
    ...draftOver,
  } as unknown as SocialDraft;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (/platform\/auth\/me/.test(url)) return json({ error: "Not signed in" }, 401);
      if (/layout-for-future/.test(url))
        return method === "POST"
          ? json({ templateId: 9, kind: "player", version: 2 })
          : json(offer);
      if (/social-drafts\/41$/.test(url)) return json(draft);
      if (/social-settings/.test(url))
        return json({ settings: {}, captionTemplates: [], activeSponsors: [] });
      return json([]);
    }),
  );
  renderAt(
    <DraftDesignEditor draft={draft} onReload={async () => draft} />,
    "/admin/social/editor/41",
  );
  return calls;
}

const overlay = (id: string) => document.querySelector<HTMLElement>(`[data-testid="layer-${id}"]`);
const saves = (calls: Call[]) =>
  calls.filter((c) => c.method === "PATCH" && /social-drafts\/41$/.test(c.url));
const templateWrites = (calls: Call[]) =>
  calls.filter((c) => c.method === "POST" && /layout-for-future/.test(c.url));
const prompt = () => screen.queryByRole("dialog");

/** Drags the badge down (a layout change). */
async function moveBadge() {
  await waitFor(() => expect(overlay("badge")).toBeTruthy());
  const board = screen.getByTestId("editor-artboard");
  board.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 400, height: 500, right: 400, bottom: 500 }) as DOMRect;
  fireEvent.pointerDown(overlay("badge")!, { button: 0, clientX: 280, clientY: 325 });
  fireEvent.pointerMove(overlay("badge")!, { clientX: 280, clientY: 375 });
  fireEvent.pointerUp(overlay("badge")!, { clientX: 280, clientY: 375 });
}

/** Retypes the title's text (card data, not layout). */
async function retypeTitle() {
  await waitFor(() => expect(overlay("title")).toBeTruthy());
  fireEvent.pointerDown(overlay("title")!, { button: 0 });
  fireEvent.pointerUp(overlay("title")!, { button: 0 });
  fireEvent.pointerUp(window, { button: 0 });
  const toolbar = await screen.findByRole("toolbar", { name: "Layer tools" });
  await waitFor(() => expect(within(toolbar).queryByRole("button", { name: "Edit" })).toBeTruthy());
  fireEvent.click(within(toolbar).getByRole("button", { name: "Edit" }));
  const text = await screen.findByRole("combobox", { name: "Text" });
  fireEvent.change(text, { target: { value: "What a game" } });
}

const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

/** Waits for the offer to load, so a save can ask. */
const offerLoaded = (calls: Call[]) =>
  waitFor(() =>
    expect(calls.some((c) => c.method === "GET" && /layout-for-future/.test(c.url))).toBe(true),
  );

describe("Save, then the template prompt", () => {
  it("asks after a layout change, once the card is saved, with Just this card focused", async () => {
    const calls = openDraft();
    await offerLoaded(calls);
    await moveBadge();
    save();
    const dialog = await screen.findByRole("dialog");
    // The card saved first, as Save always did.
    expect(saves(calls)).toHaveLength(1);
    expect(within(dialog).getByRole("heading", { name: layoutPromptTitle("Player") })).toBeTruthy();
    const text = layoutPromptWarning("Player", "Test CC", "Club Kit");
    expect(text.undo).toBe(
      "To go back to the library design: Studio → Templates → Library → Club Kit Player → Use as default.",
    );
    expect(dialog.textContent).toContain("Cards already made won't change.");
    expect(dialog.textContent).toContain("any other change shows as 'Update available'");
    expect(dialog.textContent).toContain(text.undo);
    expect(document.activeElement).toBe(
      within(dialog).getByRole("button", { name: "Just this card" }),
    );
    expect(within(dialog).getByRole("button", { name: "Update template" })).toBeTruthy();
    expect(templateWrites(calls)).toHaveLength(0);
  });

  it("doesn't ask after a text-only edit, and the save is unchanged", async () => {
    const calls = openDraft();
    await offerLoaded(calls);
    await retypeTitle();
    save();
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    const body = saves(calls)[0]!.body as { adjustments: typeof CARD };
    expect(body.adjustments.pages.card.layers.find((l) => l.id === "title")).toMatchObject({
      content: "What a game",
    });
    // Give a prompt every chance to appear.
    await new Promise((r) => setTimeout(r, 50));
    expect(prompt()).toBeNull();
    expect(templateWrites(calls)).toHaveLength(0);
  });

  it("Just this card keeps the card as saved and writes no template", async () => {
    const calls = openDraft();
    await offerLoaded(calls);
    await moveBadge();
    save();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Just this card" }));
    await waitFor(() => expect(prompt()).toBeNull());
    expect(saves(calls)).toHaveLength(1);
    expect(templateWrites(calls)).toHaveLength(0);
  });

  it("Esc means Just this card", async () => {
    const calls = openDraft();
    await offerLoaded(calls);
    await moveBadge();
    save();
    const dialog = await screen.findByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(prompt()).toBeNull());
    expect(templateWrites(calls)).toHaveLength(0);
  });

  it("Update template writes the template", async () => {
    const calls = openDraft();
    await offerLoaded(calls);
    await moveBadge();
    save();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Update template" }));
    await waitFor(() => expect(templateWrites(calls)).toHaveLength(1));
    expect(templateWrites(calls)[0]!.url).toMatch(/social-drafts\/41\/layout-for-future$/);
    await waitFor(() => expect(prompt()).toBeNull());
  });

  it("Don't ask again for this card stops the prompt for the rest of the session", async () => {
    const calls = openDraft();
    await offerLoaded(calls);
    await moveBadge();
    save();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Don't ask again for this card" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Just this card" }));
    await waitFor(() => expect(prompt()).toBeNull());
    await moveBadge();
    save();
    await waitFor(() => expect(saves(calls)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(prompt()).toBeNull();
  });

  it("never asks for a card the server keeps to this card only (a junior card, a set)", async () => {
    const calls = openDraft(
      {
        eligible: false,
        kind: "player",
        kindLabel: "Player",
        lookName: null,
        reason: "Junior cards share this template with senior cards.",
      },
      { sourceMatchIsJunior: true },
    );
    await offerLoaded(calls);
    await moveBadge();
    save();
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(prompt()).toBeNull();
    expect(templateWrites(calls)).toHaveLength(0);
  });
});

describe("the prompt's wording", () => {
  it("names a design the club picks when its template didn't come from a look", () => {
    expect(layoutPromptWarning("Milestone", "Test CC", null).undo).toBe(
      "To go back to the library design: Studio → Templates → Library → the Milestone design you want → Use as default.",
    );
    expect(layoutPromptWarning("Milestone", "Test CC", null).warning).toBe(
      "All new Milestone cards for Test CC will start from this layout, at every size you've edited. Cards already made won't change. Your Milestone design keeps this layout: library updates will only add new elements to it by themselves, and any other change shows as 'Update available', which keeps your layout when you take it.",
    );
  });

  it("closing the dialog any way but Update template reports no update", () => {
    const onClose = vi.fn();
    renderAt(
      <LayoutForFutureDialog
        open
        draftId={1}
        kindLabel="Player"
        clubName="Test CC"
        lookName={null}
        onClose={onClose}
      />,
      "/",
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledWith({ updated: false, stopAsking: false });
  });
});
