/**
 * A card's layout, apart from its card data (Studio "Update the template's
 * layout for future cards", Dec 2026).
 *
 * A draft holds its own copy of its kind's template (ADR-002). When an admin
 * changes a card's layout, the club can carry that layout forward into the
 * kind's template, so new cards start from it. Only the layout goes: layers,
 * their order, positions and sizes, styles, fades, fit defaults, conditions,
 * motion and the page colours, at every size the design holds. The card's own
 * data stays behind:
 *
 * - the wording typed into text, sticker and medal layers (and their layer
 *   name, which the editor sets from the wording), and an element's typed
 *   values (`element.props`, which can hold a card's bound values);
 * - a photo layer's per-card Photo position (`photoPosition`): where the
 *   admin moved this card's photo, not a design default (`photoFit`,
 *   `photoFade` and `photoAnchor` are the design's and are kept);
 * - the card's sponsor settings (`sponsorShow`, `sponsorLock`).
 *
 * Everything else a card carries (its chosen photo, sourced layer photos,
 * player order, a set's `ownPhotos` and `photoFor`) lives outside a single
 * card's design and is never read here. Bound layers (`bind`) stay bound.
 *
 * Shared by the web (to tell whether a save changed the layout) and the
 * server (to write the layout into the club's template), so both agree.
 */
import { centuryCardFeat } from "../milestone-heading";
import { isSetDocument } from "./set-document";

/** Document-level settings that belong to one card. */
const CARD_DOCUMENT_KEYS = ["sponsorShow", "sponsorLock"] as const;

/** Layer kinds whose `content` is the card's wording. */
const WORDING_KINDS = new Set(["text", "sticker", "medal"]);

/** A wording layer's fields that follow its wording (the editor names a layer after its text). */
const WORDING_KEYS = ["content", "sub", "name"] as const;

type Layer = Record<string, unknown> & { id?: unknown; kind?: unknown };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isLayer = (v: unknown): v is Layer =>
  isObject(v) && typeof v.id === "string" && typeof v.kind === "string";

/** Every layer list in a document (v1's root `layers`, v2's pages), nested groups included. */
function eachLayer(doc: Record<string, unknown>, fn: (layer: Layer) => void): void {
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!isLayer(item)) continue;
      fn(item);
      walk(item.children);
    }
  };
  walk(doc.layers);
  if (isObject(doc.pages))
    for (const page of Object.values(doc.pages)) if (isObject(page)) walk(page.layers);
}

/** Whether a stored design is one a single card's layout can come from. */
export function isSingleCardLayout(doc: unknown): doc is Record<string, unknown> {
  if (!isObject(doc) || isSetDocument(doc)) return false;
  return Array.isArray(doc.layers) || isObject(doc.pages);
}

/** The card-data fields of one layer, removed in place. */
function dropCardData(layer: Layer): void {
  delete layer.photoPosition;
  // When a box was last edited is bookkeeping, not layout.
  delete layer.editedAt;
  if (WORDING_KINDS.has(layer.kind as string)) for (const key of WORDING_KEYS) delete layer[key];
  if (layer.kind === "element" && isObject(layer.element)) {
    const { props: _props, ...element } = layer.element;
    layer.element = element;
  }
}

/**
 * A design's layout alone: a copy without the card's data (see the module
 * note). Null for anything that isn't a single card's design (a set, a pack
 * draft's adjustments, nothing). Two saves changed the layout exactly when
 * their projections differ (`sameLayout`).
 */
export function layoutProjection(doc: unknown): Record<string, unknown> | null {
  if (!isSingleCardLayout(doc)) return null;
  const copy = structuredClone(doc);
  for (const key of CARD_DOCUMENT_KEYS) delete copy[key];
  eachLayer(copy, dropCardData);
  return copy;
}

/** A value as JSON with its keys sorted, so key order never counts as a change. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    isObject(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}

/** Whether two designs have the same layout (their card data aside). */
export function sameLayout(a: unknown, b: unknown): boolean {
  return stableJson(layoutProjection(a)) === stableJson(layoutProjection(b));
}

/**
 * A century design opened on a fifty prints "FIFTY" where the design says
 * "CENTURY" (`centuryCardText`). A layer the card added keeps its wording, so
 * that wording goes back to the design's word before it reaches the template.
 */
function centuryWording(text: string): string {
  return text.replace(/\bfifty\b/gi, (w) =>
    w === w.toUpperCase() ? "CENTURY" : w[0] === "F" ? "Century" : "century",
  );
}

/**
 * The document a club's template takes from a card's design: the card's
 * layout (`layoutProjection`), with the template's own card-level settings
 * and, for every layer the template already has, its own wording, element
 * values and Photo position. A layer the card added keeps its wording (it
 * would be an empty box otherwise). Null when the card's design isn't a
 * single card's layout.
 */
export function layoutForTemplate(
  cardDesign: unknown,
  templateDocument: unknown,
  opts: { kind: string; cardInput?: unknown } = { kind: "" },
): Record<string, unknown> | null {
  const projected = layoutProjection(cardDesign);
  if (!projected) return null;
  const card = cardDesign as Record<string, unknown>;
  const template = isObject(templateDocument) ? templateDocument : {};
  for (const key of CARD_DOCUMENT_KEYS) {
    if (template[key] !== undefined) projected[key] = structuredClone(template[key]);
  }
  const templateLayers = new Map<string, Layer>();
  eachLayer(template, (l) => templateLayers.set(l.id as string, l));
  const cardLayers = new Map<string, Layer>();
  eachLayer(card, (l) => cardLayers.set(l.id as string, l));
  const runs = isObject(opts.cardInput) ? opts.cardInput.runs : undefined;
  const fifty = opts.kind === "century" && centuryCardFeat(runs).word === "Fifty";
  eachLayer(projected, (layer) => {
    const id = layer.id as string;
    // The edit stamps travel with the layout (only the comparison ignores them).
    const stamps = cardLayers.get(id)?.editedAt;
    if (stamps !== undefined) layer.editedAt = structuredClone(stamps);
    const own = templateLayers.get(id);
    if (own) {
      if (own.photoPosition !== undefined) layer.photoPosition = structuredClone(own.photoPosition);
      if (own.kind === layer.kind && WORDING_KINDS.has(layer.kind as string)) {
        for (const key of WORDING_KEYS) if (own[key] !== undefined) layer[key] = own[key];
      }
      if (own.kind === "element" && layer.kind === "element" && isObject(own.element)) {
        const props = own.element.props;
        if (props !== undefined && isObject(layer.element))
          layer.element = { ...layer.element, props: structuredClone(props) };
      }
      return;
    }
    // A layer this card added: its wording and values come with it.
    const added = cardLayers.get(id);
    if (!added) return;
    if (WORDING_KINDS.has(layer.kind as string)) {
      for (const key of WORDING_KEYS) {
        const v = added[key];
        if (typeof v === "string") layer[key] = fifty ? centuryWording(v) : v;
      }
    }
    if (layer.kind === "element" && isObject(added.element) && isObject(layer.element)) {
      const props = added.element.props;
      if (props !== undefined) layer.element = { ...layer.element, props: structuredClone(props) };
    }
  });
  return projected;
}
