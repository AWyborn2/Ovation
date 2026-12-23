/**
 * The Fields panel's "Season sponsor" switch (a premiership draft): Logo, the
 * default, shows the sponsor's logo; Text shows the sponsor's name instead.
 * The choice is the draft's own (`sponsorShow` on its document; nothing saved
 * for Logo), and with no logo uploaded the card shows the name and the switch
 * says so.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TemplateEditorV2, type EditorTemplate } from "@/pages/admin-template-editor";
import { previewSample } from "@/lib/kind-templates/samples";
import { buildPackData } from "@/lib/pack-card-data";
import { renderAt } from "@/test/render";
import type { ShareCardInput } from "@/lib/share-card";
import { FieldsPanel, NO_SPONSOR_LOGO_NOTE, NO_SPONSOR_SET_NOTE } from "../fields-panel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LOGO = "https://example.test/sponsor-logo.png";
const NAME = "Sample Sports Physiotherapy";
const BUNDLE = path.resolve(
  __dirname,
  "../../../../../../lib/template-bundles/broadcast-dark/premiership.json",
);
const premiershipDoc = () =>
  (JSON.parse(readFileSync(BUNDLE, "utf8")) as { document: Record<string, unknown> }).document;

const radio = (name: string) =>
  within(screen.getByRole("radiogroup", { name: "Show the season sponsor as" })).getByRole(
    "radio",
    { name },
  );

describe("the Season sponsor switch", () => {
  const panel = (
    value: "logo" | "text",
    hasLogo: boolean,
    onChange = vi.fn(),
    hasSponsor?: boolean,
  ) => {
    renderAt(
      <FieldsPanel
        kind="premiership"
        size="portrait"
        values={{}}
        textSelected={false}
        onInsert={vi.fn()}
        onAdd={vi.fn()}
        sponsorShow={{ value, hasLogo, onChange, hasSponsor }}
      />,
      "/",
    );
    return onChange;
  };

  it("shows Logo picked by default, and Text switches to the name", () => {
    const onChange = panel("logo", true);
    expect(screen.getByRole("region", { name: "Season sponsor" })).toBeTruthy();
    expect(radio("Logo").getAttribute("aria-checked")).toBe("true");
    expect(radio("Logo").className).toContain("text-[var(--ed-accent)]");
    expect(radio("Text").getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(NO_SPONSOR_LOGO_NOTE)).toBeNull();
    fireEvent.click(radio("Text"));
    expect(onChange).toHaveBeenLastCalledWith("text");
    cleanup();
    const back = panel("text", true);
    expect(radio("Text").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(radio("Logo"));
    expect(back).toHaveBeenLastCalledWith("logo");
  });

  it("says the name shows when there's no logo uploaded", () => {
    panel("logo", false);
    expect(screen.getByText("No logo uploaded, showing name")).toBeTruthy();
    expect(screen.queryByText(NO_SPONSOR_SET_NOTE)).toBeNull();
  });

  it("says no sponsor is set when none resolves for the card", () => {
    panel("logo", false, vi.fn(), false);
    expect(screen.getByText("No sponsor set for this card")).toBeTruthy();
    expect(screen.queryByText(NO_SPONSOR_LOGO_NOTE)).toBeNull();
    cleanup();
    panel("text", false, vi.fn(), false);
    expect(screen.getByText(NO_SPONSOR_SET_NOTE)).toBeTruthy();
  });

  it("says nothing is missing when the resolved sponsor has a logo", () => {
    panel("logo", true, vi.fn(), true);
    expect(screen.queryByText(NO_SPONSOR_LOGO_NOTE)).toBeNull();
    expect(screen.queryByText(NO_SPONSOR_SET_NOTE)).toBeNull();
  });

  it("isn't offered without a control (a template, another kind)", () => {
    renderAt(
      <FieldsPanel
        kind="premiership"
        size="portrait"
        values={{}}
        textSelected={false}
        onInsert={vi.fn()}
        onAdd={vi.fn()}
      />,
      "/",
    );
    expect(screen.queryByRole("region", { name: "Season sponsor" })).toBeNull();
  });
});

function openDraft(
  kind: string,
  document: Record<string, unknown>,
  logoUrl: string,
  save: (doc: Record<string, unknown>) => void,
  /** The card's resolved sponsors; absent → one, with `logoUrl`. */
  sponsors?: Array<{ name: string; logoUrl: string }>,
) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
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
    id: 9,
    kind,
    name: "Card",
    version: 1,
    document,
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
        input: previewSample(kind as ShareCardInput["kind"], "Test CC") as unknown as Record<
          string,
          unknown
        >,
        data: {
          ...buildPackData(),
          sponsors: sponsors ?? [{ name: NAME, logoUrl }],
          presentingSponsorName: sponsors && !sponsors.length ? null : NAME,
        },
      }}
    />,
    "/admin/social/editor/9",
  );
}

const logoOnCanvas = () => document.body.innerHTML.includes(`src="${LOGO}"`);

describe("the Season sponsor switch in a premiership draft", () => {
  it("Text drops the logo for the name on the card and saves on the draft; Logo clears it", async () => {
    const saved: Array<Record<string, unknown>> = [];
    openDraft("premiership", premiershipDoc(), LOGO, (d) => saved.push(d));
    await screen.findByRole("region", { name: "Season sponsor" });
    expect(radio("Logo").getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(logoOnCanvas()).toBe(true));

    fireEvent.click(radio("Text"));
    expect(radio("Text").getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(logoOnCanvas()).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.sponsorShow).toBe("text");

    fireEvent.click(radio("Logo"));
    await waitFor(() => expect(logoOnCanvas()).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect("sponsorShow" in saved[1]!).toBe(false);
  });

  it("reopens as saved", async () => {
    openDraft("premiership", { ...premiershipDoc(), sponsorShow: "text" }, LOGO, () => undefined);
    await screen.findByRole("region", { name: "Season sponsor" });
    expect(radio("Text").getAttribute("aria-checked")).toBe("true");
  });

  it("with no logo uploaded, Logo stays picked and the switch says the name shows", async () => {
    openDraft("premiership", premiershipDoc(), "", () => undefined);
    await screen.findByRole("region", { name: "Season sponsor" });
    expect(radio("Logo").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(NO_SPONSOR_LOGO_NOTE)).toBeTruthy();
  });

  it("with no sponsor resolved for the card, the switch says none is set", async () => {
    openDraft("premiership", premiershipDoc(), "", () => undefined, []);
    await screen.findByRole("region", { name: "Season sponsor" });
    expect(screen.getByText(NO_SPONSOR_SET_NOTE)).toBeTruthy();
    expect(screen.queryByText(NO_SPONSOR_LOGO_NOTE)).toBeNull();
  });

  it("isn't offered on another kind's draft", async () => {
    for (const kind of ["teamList", "ladder"]) {
      openDraft(kind, { formatVersion: 2, pages: { card: { layers: [] } } }, LOGO, () => undefined);
      await screen.findByRole("button", { name: "Save" });
      expect(screen.queryByRole("region", { name: "Season sponsor" }), kind).toBeNull();
      expect(screen.queryByRole("region", { name: "Sponsor" }), kind).toBeNull();
      cleanup();
    }
  });
});

/**
 * The player cards' footers have a name line too since Dec 2026, so their
 * drafts offer the switch, headed "Sponsor" (a player's card isn't the
 * season's), with the same notes.
 */
const playerRadio = (name: string) =>
  within(screen.getByRole("radiogroup", { name: "Show the sponsor as" })).getByRole("radio", {
    name,
  });
const PLAYER_KINDS = [
  "milestone",
  "century",
  "fiveFor",
  "debut",
  "player",
  "newSigning",
  "bigMoment",
] as const;
const playerDoc = (kind: string) =>
  (
    JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../../../../../../lib/template-bundles/clubhouse/${kind}.json`),
        "utf8",
      ),
    ) as { document: Record<string, unknown> }
  ).document;

describe("the sponsor switch in a player card draft", () => {
  it("is offered on every player card kind", async () => {
    for (const kind of PLAYER_KINDS) {
      openDraft(kind, playerDoc(kind), LOGO, () => undefined);
      await screen.findByRole("region", { name: "Sponsor" });
      expect(playerRadio("Logo").getAttribute("aria-checked"), kind).toBe("true");
      expect(screen.queryByRole("region", { name: "Season sponsor" }), kind).toBeNull();
      cleanup();
    }
  });

  it("Text drops the logo for the name on a Milestone and saves on the draft", async () => {
    const saved: Array<Record<string, unknown>> = [];
    openDraft("milestone", playerDoc("milestone"), LOGO, (d) => saved.push(d));
    await screen.findByRole("region", { name: "Sponsor" });
    await waitFor(() => expect(logoOnCanvas()).toBe(true));
    fireEvent.click(playerRadio("Text"));
    await waitFor(() => expect(logoOnCanvas()).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.sponsorShow).toBe("text");
  });

  it("says the name shows with no logo uploaded, and when no sponsor is set", async () => {
    openDraft("milestone", playerDoc("milestone"), "", () => undefined);
    await screen.findByRole("region", { name: "Sponsor" });
    expect(screen.getByText(NO_SPONSOR_LOGO_NOTE)).toBeTruthy();
    cleanup();
    openDraft("century", playerDoc("century"), "", () => undefined, []);
    await screen.findByRole("region", { name: "Sponsor" });
    expect(screen.getByText(NO_SPONSOR_SET_NOTE)).toBeTruthy();
  });
});
