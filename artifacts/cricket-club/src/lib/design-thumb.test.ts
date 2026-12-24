/**
 * Design tiles draw the design as last saved: a draft at the size its editor
 * opens at, a template at its editor's size, and keys that change when the
 * draft or template does (Continue designing showed starter and older looks).
 */
import { describe, expect, it } from "vitest";
import type { SocialDraft } from "@workspace/api-client-react";
import {
  clubTemplateDocumentKey,
  draftThumbKey,
  draftThumbSize,
  templateThumbSize,
} from "./design-thumb";

/** A templated milestone draft whose design draws Square, Portrait and Story. */
const drawsEvery = {
  formatVersion: 2,
  pages: {
    card: {
      layers: [
        {
          id: "name",
          type: "text",
          geometry: {
            square: { x: 0, y: 0, w: 10, h: 10 },
            portrait: { x: 0, y: 0, w: 10, h: 10 },
            story: { x: 0, y: 0, w: 10, h: 10 },
          },
        },
      ],
    },
  },
};

const draft = (over: Partial<SocialDraft> = {}): SocialDraft =>
  ({
    id: 5,
    engine: "adhoc",
    status: "awaiting_review",
    cardInput: { kind: "milestone", playerName: "Jo Bloggs" },
    appPath: "/",
    sourceMatchIsJunior: false,
    createdAt: "2026-12-01T00:00:00Z",
    editedAt: null,
    designEditedAt: null,
    templateVersion: 3,
    adjustments: drawsEvery,
    designSize: null,
    olderSizes: [],
    photoUrl: null,
    ...over,
  }) as SocialDraft;

describe("draftThumbSize", () => {
  it("draws a draft at the size it was last designed at, not always Square", () => {
    expect(draftThumbSize(draft({ designSize: "story" }))).toBe("story");
    expect(draftThumbSize(draft({ designSize: "portrait" }))).toBe("portrait");
  });

  it("draws a new draft with no saved size at Portrait, and an older Square one at Square", () => {
    expect(draftThumbSize(draft())).toBe("portrait");
    expect(draftThumbSize(draft({ olderSizes: ["square"] }))).toBe("square");
  });

  it("draws a pack draft (every size) at its saved size too", () => {
    expect(draftThumbSize(draft({ templateVersion: null, designSize: "landscape" }))).toBe(
      "landscape",
    );
  });
});

describe("templateThumbSize", () => {
  it("draws a template at Portrait when it has it, else the first size it covers", () => {
    expect(templateThumbSize({ coverage: { sizes: ["square", "portrait", "story"] } })).toBe(
      "portrait",
    );
    expect(templateThumbSize({ coverage: { sizes: ["square", "story"] } })).toBe("story");
    expect(templateThumbSize({ coverage: { sizes: ["square"] } })).toBe("square");
  });
});

describe("clubTemplateDocumentKey", () => {
  it("changes with the template's version and last save, under the template's own key", () => {
    const before = clubTemplateDocumentKey({
      id: 7,
      version: 2,
      updatedAt: "2026-12-20T00:00:00Z",
    });
    const taken = clubTemplateDocumentKey({ id: 7, version: 3, updatedAt: "2026-12-24T00:00:00Z" });
    expect(before[0]).toBe("/api/club-templates/7");
    expect(taken[0]).toBe("/api/club-templates/7");
    expect(JSON.stringify(taken)).not.toBe(JSON.stringify(before));
    expect(taken[1]).toEqual({ version: 3, updatedAt: "2026-12-24T00:00:00Z" });
  });
});

describe("draftThumbKey", () => {
  it("changes when the draft is saved, redrawn from a new template version or resized", () => {
    const base = draftThumbKey(draft());
    expect(draftThumbKey(draft({ editedAt: "2026-12-24T01:00:00Z" }))).not.toBe(base);
    expect(draftThumbKey(draft({ templateVersion: 4 }))).not.toBe(base);
    expect(draftThumbKey(draft({ designSize: "story" }))).not.toBe(base);
    expect(draftThumbKey(draft({ photoUrl: "https://example.test/p.jpg" }))).not.toBe(base);
    expect(draftThumbKey(draft())).toBe(base);
  });
});
