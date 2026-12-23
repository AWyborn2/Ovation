/**
 * A Create player card draws the photo its draft picked (Ash, 23 Dec 2026: a
 * prefilled milestone at Portrait in the Bold Type look opened with no photo).
 * The cause was on the server (the pick never saw the card's player); this
 * checks the other half: every look's player-card design draws the draft's
 * photo (`PackCardData.photoUrl`) in its photo layers, with no slot of its own
 * to route (`KIND_PHOTO_SLOT` names none for these kinds), and a junior card
 * draws none.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLANK_PACK_ID,
  renderPackCard,
  resolveCardTokens,
  type CardAdjustments,
  type PackCardData,
} from "@/lib/pack-render";
import type { CardSize, ShareCardInput } from "@/lib/share-card";
import { KIND_PHOTO_SLOT } from "./bind";

const BUNDLES = path.resolve(__dirname, "../../../../../lib/template-bundles");
const PICKED = "https://cdn.example.org/picked-photo.jpg";

const bundleDoc = (look: string, kind: string): CardAdjustments | null => {
  const file = path.join(BUNDLES, look, `${kind}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")).document as CardAdjustments;
};

const looks = readdirSync(BUNDLES, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== "elements" && d.name !== "node_modules")
  .map((d) => d.name);

/** The cards Create's prefills make (the Milestone prefill's card first). */
const INPUTS: Record<string, ShareCardInput> = {
  milestone: {
    kind: "milestone",
    playerName: "Cameron Hill",
    tierLabel: "200 Games",
    tierIndex: 3,
    milestoneLabel: "Career Games",
    currentValue: 200,
    threshold: 200,
    headline: "200 career games",
  } as ShareCardInput,
  century: { kind: "century", playerName: "Cameron Hill", runs: 104 } as ShareCardInput,
  fiveFor: { kind: "fiveFor", playerName: "Cameron Hill", figures: "5/24" } as ShareCardInput,
  debut: { kind: "debut", playerName: "Cameron Hill", grade: "A Grade" } as ShareCardInput,
  player: { kind: "player", playerName: "Cameron Hill" } as ShareCardInput,
  newSigning: {
    kind: "newSigning",
    playerFirstName: "Cameron",
    playerLastName: "Hill",
  } as ShareCardInput,
  bigMoment: { kind: "bigMoment", playerName: "Cameron Hill" } as ShareCardInput,
};

function draw(input: ShareCardInput, doc: CardAdjustments, size: CardSize, junior = false) {
  const data: PackCardData = {
    brand: { name: "Card Photo Cricket Club", primaryColour: "#1f6f43" },
    // Even a junior card is handed the photo here: the renderer must withhold it.
    photoUrl: PICKED,
  };
  const tokens = resolveCardTokens({ theme: null, junior, data, packId: BLANK_PACK_ID });
  return renderPackCard(input, size, true, tokens, junior, data, BLANK_PACK_ID, doc);
}

const hasPhotoLayer = (doc: CardAdjustments) => JSON.stringify(doc).includes('"kind":"photo"');

describe("a Create player card's design draws its picked photo", () => {
  it("the Bold Type and Clubhouse milestones draw it at Portrait (the look Ash tested)", () => {
    for (const look of ["bold-type", "clubhouse"]) {
      const doc = bundleDoc(look, "milestone")!;
      expect(draw(INPUTS.milestone, doc, "portrait"), look).toContain(PICKED);
    }
  });

  it("no player card names a photo slot of its own to route", () => {
    for (const kind of Object.keys(INPUTS)) expect(KIND_PHOTO_SLOT[kind]).toBeUndefined();
  });

  it("every look's player-card design with a photo layer draws it", () => {
    let checked = 0;
    for (const look of looks) {
      for (const [kind, input] of Object.entries(INPUTS)) {
        const doc = bundleDoc(look, kind);
        if (!doc || !hasPhotoLayer(doc)) continue;
        expect(draw(input, doc, "portrait"), `${look}/${kind}`).toContain(PICKED);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  it("a junior card draws no photo", () => {
    const doc = bundleDoc("bold-type", "milestone")!;
    const html = draw(
      { ...INPUTS.milestone, junior: true } as ShareCardInput,
      doc,
      "portrait",
      true,
    );
    expect(html).not.toContain(PICKED);
  });
});
