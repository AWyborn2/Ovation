/**
 * Strict validation of a card kind template document (security review,
 * 2026-10-08; format v2, ADR-011 §1, T1.7–T1.8). Documents are authored JSON
 * (an admin's edits, a converted look, an AI draft, a Figma import) that
 * every new draft of the kind copies and that is rendered to HTML on screen
 * and in the server's headless renderer, so only known shapes, finite
 * in-range numbers, bounded strings and the page's own fields are accepted.
 * The renderer also coerces what it prints; this keeps bad documents from
 * being stored at all.
 *
 * - A v1 document (`{ layers }`) is checked exactly as before v2.
 * - A v2 document (`formatVersion: 2`, `pages`) also checks its page keys
 *   against the kind, each page's tokens and repeats, stack groups and their
 *   depth, conditions, text fit, motion, the extended style, vector markup
 *   (`svg.ts`) and the size limits.
 *
 * Used by the API on every save, by the AI designer's retry loop (its
 * messages go back to the model, so they name the page and layer), and by the
 * starter and bundle contract tests.
 */
import { LOGO_ROW_FIELDS, TEMPLATE_SIZE_ORDER } from "./document";
import { MAX_ELEMENT_LAYERS } from "./elements";
import { kindFields, TEMPLATE_CARD_KINDS } from "./fields";
import {
  BLEND_MODES,
  BORDER_SIDES,
  BORDER_STYLES,
  COLOUR_TOKENS,
  DERIVED_PALETTES,
  FILTER_PRESETS,
  MAX_CLIP_POINTS,
  FORMAT_VERSION,
  LAYER_KINDS_V2,
  MAX_BLUR_PX,
  MAX_PHOTO_SOURCE_POSITION,
  MAX_STACK_DEPTH,
  MOTION_EASINGS,
  MOTION_IN_PRESETS,
  MOTION_LOOP_PRESETS,
  OVERLAY_KINDS,
  PAGE_KEYS,
  PHOTO_FADE_MAX,
  PHOTO_FADE_SIDES,
  PHOTO_FITS,
  PHOTO_POSITION_ZOOM,
  SPONSOR_SHOWS,
  PHOTO_SOURCE_PLAYER_PICKS,
  STACK_ALIGNS,
  STACK_DIRECTIONS,
  STACK_JUSTIFIES,
  V2_STYLE_KEYS,
  type PageKey,
} from "./format";
import { kindHasPage } from "./pages";
import { pageRepeat, pageTokenKeys } from "./page-tokens";
import {
  isPickableRepeat,
  MAX_PICK_COUNT,
  MAX_PICK_MIN_RUNS,
  MAX_PICK_MIN_WICKETS,
  PICK_SIDES,
  pickSortsFor,
  pickStat,
} from "./rows-pick";
import {
  isRepeatSlot,
  isSetType,
  MAX_SET_DOCUMENT_BYTES,
  MAX_SET_PAGES,
  SET_FIXED_SLOTS,
  SET_REPEAT_SLOTS,
  setPageDocument,
  setPageLabel,
  setPageSourceProblem,
  setTypeOfKind,
  type SetPage,
  type SetType,
} from "./set-document";
import { isColourTokenName, isPageBackground, sanitiseSvg } from "./svg";
import { isSlidePhoto } from "./slide-photo";

/** A v1 document's layer limit (the v1 editor's clipboard reads it too). */
export const MAX_DOCUMENT_LAYERS = 300;
/** A v2 page's layer limit, groups' children included. */
export const MAX_PAGE_LAYERS = 300;
/** A v2 document's layer limit across its pages. */
export const MAX_V2_DOCUMENT_LAYERS = 600;
/** A v2 document's size limit, as JSON. */
export const MAX_DOCUMENT_BYTES = 1024 * 1024;

/**
 * The numeric ranges v2 adds, in one place: the validator checks them and
 * the AI's format guide quotes them.
 */
export const V2_RANGES = {
  /** Gradient angle in degrees. */
  angle: [0, 360],
  /** Gradient stop position, percent along the gradient. */
  stopAt: [0, 100],
  /** Radial gradient centre, percent of the box. */
  centre: [0, 100],
  /** Border width, percent of the artboard width. */
  borderWidth: [0, 20],
  /** Shadow offsets and spread, percent of the artboard width. */
  shadowOffset: [-50, 50],
  /** Shadow blur, percent of the artboard width. */
  shadowBlur: [0, 50],
  /** Grayscale amount. */
  grayscale: [0, 1],
  /** Blur filter, pixels at native card size. */
  blurPx: [0, MAX_BLUR_PX],
  /** Brightness filter: 1 is unchanged. */
  brightness: [0, 3],
  /** A clip polygon's points, percent of the layer's box (a little outside allowed). */
  clipPoint: [-100, 200],
  overlayOpacity: [0, 1],
  overlayScale: [0.1, 10],
  /** Line height, a multiple of the font size. */
  lineHeight: [0.5, 3],
  /** Text stroke width, percent of the artboard width. */
  textStrokeWidth: [0, 5],
  /** Font width (`stretch`), percent of the family's normal width. */
  stretch: [50, 200],
  /** Skew along each axis, degrees. */
  skew: [-75, 75],
  /** Backdrop blur, pixels at native card size. */
  backdropBlurPx: [0, MAX_BLUR_PX],
  /** Text fit: the smallest share of its designed size text may shrink to. */
  minScale: [0.3, 1],
  /** Stack gap, percent of the artboard width. */
  stackGap: [0, 50],
  motionDelayMs: [0, 10000],
  motionDurationMs: [100, 10000],
  loopPeriodMs: [200, 20000],
  timelineMs: [0, 60000],
} as const satisfies Record<string, readonly [number, number]>;

/** Gradient stops per gradient, and shadows or filters per style. */
export const MIN_GRADIENT_STOPS = 2;
export const MAX_GRADIENT_STOPS = 8;
export const MAX_SHADOWS = 4;
const MAX_CELLS = 24;
const MAX_TEXT = 1000;
const MAX_SHORT = 120;

const V1_LAYER_KINDS = new Set([
  "text",
  "shape",
  "image",
  "photo",
  "rows",
  "element",
  "sticker",
  "medal",
]);
const SIZES = new Set<string>(TEMPLATE_SIZE_ORDER);
const ALIGNS = new Set(["left", "center", "right"]);
const ANIMATIONS = new Set(["none", "rise", "fade", "pop"]);
const STYLE_KEYS = new Set([
  "color",
  "background",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "uppercase",
  "align",
  "radius",
  "opacity",
]);
const V2_STYLE_KEY_SET = new Set<string>([...STYLE_KEYS, ...V2_STYLE_KEYS]);
const LAYER_KEYS = new Set([
  "id",
  "kind",
  "name",
  "hidden",
  "locked",
  "group",
  "content",
  "sub",
  "bind",
  "element",
  "rows",
  "photo",
  "photoPosition",
  "photoFit",
  "photoFade",
  "photoAnchor",
  "style",
  "animation",
  "sizes",
  "geometry",
  "editedAt",
]);
const V2_LAYER_KEYS = new Set([
  ...LAYER_KEYS,
  "showWhen",
  "fit",
  "motion",
  "stack",
  "children",
  "svg",
  "link",
  "sig",
  "source",
]);
/** Characters that could close a style attribute or open markup. */
const UNSAFE = /["<>;{}\\]/;
const ID = /^[\w.-]{1,64}$/;
/** A design signature: `<kind>:<hash>` (`layerSignature`). */
const SIG = /^[a-z]+:[0-9a-z]{1,32}$/;
const KEY = /^\w{1,64}$/;
const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const VAR = /^var\(\s*(--[\w-]+)\s*(?:,\s*(#[0-9a-fA-F]{3,8})\s*)?\)$/;

type Errors = string[];

/** What a layer's checks read: its page's fields and lists, and the format's rules. */
type Scope = {
  /** v2 rules (extended style, conditions, motion, groups, vectors). */
  v2: boolean;
  tokens: Set<string>;
  repeat: (key: string) => { label: string; fields: Set<string>; variants: string[] } | null;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function numberIn(
  errors: Errors,
  where: string,
  v: unknown,
  lo: number,
  hi: number,
  whole = false,
): void {
  if (
    typeof v !== "number" ||
    !Number.isFinite(v) ||
    v < lo ||
    v > hi ||
    (whole && !Number.isInteger(v))
  ) {
    errors.push(`${where} must be a ${whole ? "whole " : ""}number from ${lo} to ${hi}.`);
  }
}

function inRange(
  errors: Errors,
  where: string,
  v: unknown,
  [lo, hi]: readonly [number, number],
): void {
  if (v !== undefined) numberIn(errors, where, v, lo, hi);
}

function stringOf(errors: Errors, where: string, v: unknown, max: number, safe = false): void {
  if (typeof v !== "string" || v.length > max) {
    errors.push(`${where} must be text of at most ${max} characters.`);
  } else if (safe && UNSAFE.test(v)) {
    errors.push(`${where} contains characters that aren't allowed.`);
  }
}

function oneOf(errors: Errors, where: string, v: unknown, values: readonly unknown[]): void {
  if (!values.includes(v)) errors.push(`${where} must be one of: ${values.join(", ")}.`);
}

function flag(errors: Errors, where: string, v: unknown): void {
  if (v !== undefined && typeof v !== "boolean") errors.push(`${where} must be true or false.`);
}

function knownKeys(errors: Errors, where: string, v: Record<string, unknown>, keys: Set<string>) {
  for (const k of Object.keys(v)) {
    if (!keys.has(k)) errors.push(`${where} has an unknown setting "${k.slice(0, 30)}".`);
  }
}

/** A photo layer's Photo position per size: focal point 0–1, zoom in `PHOTO_POSITION_ZOOM`. */
function photoPositions(errors: Errors, where: string, v: unknown): void {
  sizeRecord(errors, where, v, (at, p) => {
    if (!isObject(p)) {
      errors.push(`${at} must be a photo position.`);
      return;
    }
    knownKeys(errors, at, p, PHOTO_POSITION_KEYS);
    numberIn(errors, `${at}.focalX`, p.focalX, 0, 1);
    numberIn(errors, `${at}.focalY`, p.focalY, 0, 1);
    numberIn(errors, `${at}.zoom`, p.zoom, PHOTO_POSITION_ZOOM[0], PHOTO_POSITION_ZOOM[1]);
    if (p.fit !== undefined && !isPhotoFit(p.fit))
      errors.push(`${at}.fit must be one of ${PHOTO_FITS.join(", ")}.`);
    if (p.fade !== undefined) photoFade(errors, `${at}.fade`, p.fade);
  });
}
const PHOTO_POSITION_KEYS = new Set(["focalX", "focalY", "zoom", "fit", "fade"]);

/** A photo's edge fade: each side 0 to `PHOTO_FADE_MAX` percent of its frame. */
function photoFade(errors: Errors, where: string, v: unknown): void {
  if (!isObject(v)) {
    errors.push(`${where} must be an edge fade.`);
    return;
  }
  knownKeys(errors, where, v, PHOTO_FADE_KEYS);
  for (const side of PHOTO_FADE_SIDES)
    if (v[side] !== undefined) numberIn(errors, `${where}.${side}`, v[side], 0, PHOTO_FADE_MAX);
}
const PHOTO_FADE_KEYS = new Set<string>(PHOTO_FADE_SIDES);
const PHOTO_ANCHOR_KEYS = new Set(["focalX", "focalY"]);
const isPhotoFit = (v: unknown): boolean =>
  typeof v === "string" && (PHOTO_FITS as readonly string[]).includes(v);

function sizeRecord(
  errors: Errors,
  where: string,
  v: unknown,
  each: (where: string, value: unknown) => void,
): void {
  if (!isObject(v)) {
    errors.push(`${where} must be an object keyed by card size.`);
    return;
  }
  for (const [size, value] of Object.entries(v)) {
    if (!SIZES.has(size)) errors.push(`${where} has an unknown size "${size.slice(0, 20)}".`);
    else each(`${where}.${size}`, value);
  }
}

/** A v2 colour: a hex, or one of the card's colour tokens as `var(--token)` (with a hex fallback). */
function checkColour(errors: Errors, where: string, v: unknown): void {
  if (typeof v !== "string" || v.length > MAX_SHORT) {
    errors.push(`${where} must be a colour.`);
    return;
  }
  if (HEX.test(v)) return;
  const token = VAR.exec(v)?.[1];
  if (!token) errors.push(`${where} must be a hex colour or var(--token).`);
  else if (!isColourTokenName(token))
    errors.push(
      `${where} names a colour token cards don't have; use ${COLOUR_TOKENS.join(", ")}, --ck-* or --dt-*.`,
    );
}

function checkGradient(errors: Errors, where: string, v: Record<string, unknown>): void {
  if (v.type === "linear") {
    knownKeys(errors, where, v, new Set(["type", "angle", "stops"]));
    inRange(errors, `${where}.angle`, v.angle, V2_RANGES.angle);
  } else if (v.type === "radial") {
    knownKeys(errors, where, v, new Set(["type", "shape", "at", "stops"]));
    if (v.shape !== undefined) oneOf(errors, `${where}.shape`, v.shape, ["circle", "ellipse"]);
    if (v.at !== undefined) {
      if (!isObject(v.at)) errors.push(`${where}.at must be a centre { x, y }.`);
      else {
        knownKeys(errors, `${where}.at`, v.at, new Set(["x", "y"]));
        numberIn(errors, `${where}.at.x`, v.at.x, ...V2_RANGES.centre);
        numberIn(errors, `${where}.at.y`, v.at.y, ...V2_RANGES.centre);
      }
    }
  } else {
    errors.push(`${where}.type must be linear or radial.`);
    return;
  }
  if (
    !Array.isArray(v.stops) ||
    v.stops.length < MIN_GRADIENT_STOPS ||
    v.stops.length > MAX_GRADIENT_STOPS
  ) {
    errors.push(`${where}.stops must be ${MIN_GRADIENT_STOPS} to ${MAX_GRADIENT_STOPS} stops.`);
    return;
  }
  v.stops.forEach((stop, i) => {
    const at = `${where}.stops[${i}]`;
    if (!isObject(stop)) return void errors.push(`${at} must be { color, at }.`);
    knownKeys(errors, at, stop, new Set(["color", "at"]));
    checkColour(errors, `${at}.color`, stop.color);
    inRange(errors, `${at}.at`, stop.at, V2_RANGES.stopAt);
  });
}

/** A fill: a colour, or a linear or radial gradient. */
function checkFill(errors: Errors, where: string, v: unknown): void {
  if (isObject(v)) checkGradient(errors, where, v);
  else checkColour(errors, where, v);
}

function checkShadows(errors: Errors, where: string, v: unknown, box: boolean): void {
  if (!Array.isArray(v) || v.length > MAX_SHADOWS) {
    errors.push(`${where} must be a list of at most ${MAX_SHADOWS} shadows.`);
    return;
  }
  const keys = new Set(
    box ? ["x", "y", "blur", "spread", "color", "inset"] : ["x", "y", "blur", "color"],
  );
  v.forEach((shadow, i) => {
    const at = `${where}[${i}]`;
    if (!isObject(shadow)) return void errors.push(`${at} must be a shadow.`);
    knownKeys(errors, at, shadow, keys);
    numberIn(errors, `${at}.x`, shadow.x, ...V2_RANGES.shadowOffset);
    numberIn(errors, `${at}.y`, shadow.y, ...V2_RANGES.shadowOffset);
    numberIn(errors, `${at}.blur`, shadow.blur, ...V2_RANGES.shadowBlur);
    if (box) {
      inRange(errors, `${at}.spread`, shadow.spread, V2_RANGES.shadowOffset);
      flag(errors, `${at}.inset`, shadow.inset);
    }
    checkColour(errors, `${at}.color`, shadow.color);
  });
}

function checkFilters(errors: Errors, where: string, v: unknown): void {
  if (!Array.isArray(v) || v.length > FILTER_PRESETS.length) {
    errors.push(`${where} must be a list of at most ${FILTER_PRESETS.length} filters.`);
    return;
  }
  const seen = new Set<unknown>();
  v.forEach((filter, i) => {
    const at = `${where}[${i}]`;
    if (!isObject(filter)) return void errors.push(`${at} must be a filter.`);
    if (seen.has(filter.preset)) errors.push(`${at} repeats the ${String(filter.preset)} filter.`);
    seen.add(filter.preset);
    if (filter.preset === "duotone") {
      knownKeys(errors, at, filter, new Set(["preset", "dark", "light"]));
      checkColour(errors, `${at}.dark`, filter.dark);
      checkColour(errors, `${at}.light`, filter.light);
    } else if (filter.preset === "grayscale") {
      knownKeys(errors, at, filter, new Set(["preset", "amount"]));
      inRange(errors, `${at}.amount`, filter.amount, V2_RANGES.grayscale);
    } else if (filter.preset === "blur") {
      knownKeys(errors, at, filter, new Set(["preset", "px"]));
      numberIn(errors, `${at}.px`, filter.px, ...V2_RANGES.blurPx);
    } else if (filter.preset === "brightness") {
      knownKeys(errors, at, filter, new Set(["preset", "amount"]));
      numberIn(errors, `${at}.amount`, filter.amount, ...V2_RANGES.brightness);
    } else oneOf(errors, `${at}.preset`, filter.preset, FILTER_PRESETS);
  });
}

function checkStyle(errors: Errors, where: string, v: unknown, v2 = false): void {
  if (v === undefined) return;
  if (!isObject(v)) {
    errors.push(`${where} must be an object.`);
    return;
  }
  const keys = v2 ? V2_STYLE_KEY_SET : STYLE_KEYS;
  for (const [k, value] of Object.entries(v)) {
    if (value === undefined) continue;
    const at = `${where}.${k}`;
    if (!keys.has(k)) errors.push(`${where} has an unknown setting "${k.slice(0, 30)}".`);
    else if (k === "color" || k === "background" || k === "fontFamily")
      stringOf(errors, at, value, MAX_SHORT, true);
    else if (k === "align") {
      if (typeof value !== "string" || !ALIGNS.has(value))
        errors.push(`${at} must be left, center or right.`);
    } else if (k === "fontSize") numberIn(errors, at, value, 0.2, 80);
    else if (k === "fontWeight") numberIn(errors, at, value, 100, 1000);
    else if (k === "letterSpacing") numberIn(errors, at, value, -1, 3);
    else if (k === "uppercase" || k === "italic") {
      if (typeof value !== "boolean") errors.push(`${at} must be true or false.`);
    } else if (k === "radius") numberIn(errors, at, value, 0, 10000);
    else if (k === "opacity") numberIn(errors, at, value, 0, 1);
    else if (k === "fill" || k === "textFill") checkFill(errors, at, value);
    else if (k === "border") {
      if (!isObject(value)) errors.push(`${at} must be { width, color, style, sides }.`);
      else {
        knownKeys(errors, at, value, new Set(["width", "color", "style", "sides"]));
        numberIn(errors, `${at}.width`, value.width, ...V2_RANGES.borderWidth);
        checkColour(errors, `${at}.color`, value.color);
        if (value.style !== undefined) oneOf(errors, `${at}.style`, value.style, BORDER_STYLES);
        if (value.sides !== undefined) checkBorderSides(errors, `${at}.sides`, value.sides);
      }
    } else if (k === "boxShadow") checkShadows(errors, at, value, true);
    else if (k === "textShadow" || k === "dropShadow") checkShadows(errors, at, value, false);
    else if (k === "textStroke") {
      if (!isObject(value)) errors.push(`${at} must be { width, color }.`);
      else {
        knownKeys(errors, at, value, new Set(["width", "color"]));
        numberIn(errors, `${at}.width`, value.width, ...V2_RANGES.textStrokeWidth);
        checkColour(errors, `${at}.color`, value.color);
      }
    } else if (k === "skew") {
      if (!isObject(value)) errors.push(`${at} must be { x, y }.`);
      else {
        knownKeys(errors, at, value, new Set(["x", "y"]));
        inRange(errors, `${at}.x`, value.x, V2_RANGES.skew);
        inRange(errors, `${at}.y`, value.y, V2_RANGES.skew);
      }
    } else if (k === "backdropBlur") numberIn(errors, at, value, ...V2_RANGES.backdropBlurPx);
    else if (k === "blend") oneOf(errors, at, value, BLEND_MODES);
    else if (k === "filter") checkFilters(errors, at, value);
    else if (k === "overlay") {
      if (!isObject(value)) errors.push(`${at} must be { kind, opacity, scale }.`);
      else {
        knownKeys(errors, at, value, new Set(["kind", "opacity", "scale"]));
        oneOf(errors, `${at}.kind`, value.kind, OVERLAY_KINDS);
        inRange(errors, `${at}.opacity`, value.opacity, V2_RANGES.overlayOpacity);
        inRange(errors, `${at}.scale`, value.scale, V2_RANGES.overlayScale);
      }
    } else if (k === "lineHeight") numberIn(errors, at, value, ...V2_RANGES.lineHeight);
    else if (k === "stretch") numberIn(errors, at, value, ...V2_RANGES.stretch);
    else if (k === "clip") checkClip(errors, at, value);
  }
}

/** A border's sides: one to four of top, right, bottom and left, each once. */
function checkBorderSides(errors: Errors, where: string, v: unknown): void {
  if (!Array.isArray(v) || v.length < 1 || v.length > BORDER_SIDES.length)
    return void errors.push(
      `${where} must be 1 to ${BORDER_SIDES.length} of ${BORDER_SIDES.join(", ")}.`,
    );
  const seen = new Set<unknown>();
  v.forEach((side, i) => {
    oneOf(errors, `${where}[${i}]`, side, BORDER_SIDES);
    if (seen.has(side)) errors.push(`${where} repeats ${String(side).slice(0, 10)}.`);
    seen.add(side);
  });
}

/** A clip: `{ polygon: [[x, y], …] }`, 3 to MAX_CLIP_POINTS points in percent of the box. */
function checkClip(errors: Errors, where: string, v: unknown): void {
  if (!isObject(v)) return void errors.push(`${where} must be { polygon }.`);
  knownKeys(errors, where, v, new Set(["polygon"]));
  const points = v.polygon;
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_CLIP_POINTS)
    return void errors.push(`${where}.polygon must be 3 to ${MAX_CLIP_POINTS} points.`);
  points.forEach((p, i) => {
    if (!Array.isArray(p) || p.length !== 2)
      return void errors.push(`${where}.polygon[${i}] must be [x, y].`);
    numberIn(errors, `${where}.polygon[${i}][0]`, p[0], ...V2_RANGES.clipPoint);
    numberIn(errors, `${where}.polygon[${i}][1]`, p[1], ...V2_RANGES.clipPoint);
  });
}

function checkBox(errors: Errors, where: string, v: unknown): void {
  if (!isObject(v)) {
    errors.push(`${where} must be a box.`);
    return;
  }
  for (const k of Object.keys(v)) {
    if (!["x", "y", "w", "h", "rotate"].includes(k))
      errors.push(`${where} has an unknown setting "${k.slice(0, 30)}".`);
  }
  for (const k of ["x", "y", "w", "h"]) numberIn(errors, `${where}.${k}`, v[k], -200, 300);
  if (v.rotate !== undefined) numberIn(errors, `${where}.rotate`, v.rotate, -360, 360);
}

function checkTokens(errors: Errors, where: string, text: string, allowed: Set<string>): void {
  for (const m of text.matchAll(TOKEN)) {
    const key = m[1] ?? "";
    if (!allowed.has(key))
      errors.push(`${where} uses a field this card doesn't have: {{${key.slice(0, 40)}}}.`);
  }
}

const PICK_KEYS = ["side", "count", "sort", "minRuns", "minWickets", "notOutOnly"];
const SORT_WORDS: Record<string, string> = { strikeRate: "strike rate" };

/**
 * A list's row choice (format v2): whose, how many, sorted how and which
 * performances count (`rows-pick.ts`). A batting list takes batting sorts and
 * filters, a bowling list bowling ones (and stage 4's runs, wickets and
 * figures on either).
 */
function checkPick(errors: Errors, where: string, v: unknown, repeat: string, scope: Scope): void {
  if (!scope.v2) {
    errors.push(`${where} is a format v2 option.`);
    return;
  }
  const stat = pickStat(repeat);
  if (!isPickableRepeat(repeat) || !stat) {
    errors.push(`${where} is only for a result's batting and bowling lists.`);
    return;
  }
  if (!isObject(v)) {
    errors.push(`${where} must be an object.`);
    return;
  }
  for (const key of Object.keys(v))
    if (!PICK_KEYS.includes(key)) errors.push(`${where}.${key.slice(0, 30)} isn't a list choice.`);
  if (v.side !== undefined && !(PICK_SIDES as readonly unknown[]).includes(v.side))
    errors.push(`${where}.side must be club, opposition or both.`);
  if (v.count !== undefined) numberIn(errors, `${where}.count`, v.count, 0, MAX_PICK_COUNT, true);
  const sorts = pickSortsFor(stat);
  if (v.sort !== undefined && !(sorts as readonly unknown[]).includes(v.sort)) {
    const words = sorts.map((s) => SORT_WORDS[s] ?? s);
    errors.push(
      `${where}.sort must be ${words.slice(0, -1).join(", ")} or ${words.at(-1)} on a ${stat} list.`,
    );
  }
  if (v.minRuns !== undefined) {
    if (stat !== "batting") errors.push(`${where}.minRuns is for a batting list.`);
    else numberIn(errors, `${where}.minRuns`, v.minRuns, 0, MAX_PICK_MIN_RUNS, true);
  }
  if (v.minWickets !== undefined) {
    if (stat !== "bowling") errors.push(`${where}.minWickets is for a bowling list.`);
    else numberIn(errors, `${where}.minWickets`, v.minWickets, 0, MAX_PICK_MIN_WICKETS, true);
  }
  if (v.notOutOnly !== undefined) {
    if (stat !== "batting") errors.push(`${where}.notOutOnly is for a batting list.`);
    else if (typeof v.notOutOnly !== "boolean")
      errors.push(`${where}.notOutOnly must be true or false.`);
  }
}

function checkRows(errors: Errors, where: string, v: unknown, scope: Scope): void {
  if (!isObject(v)) {
    errors.push(`${where} must describe a list row.`);
    return;
  }
  const repeat = typeof v.repeat === "string" ? scope.repeat(v.repeat) : null;
  if (!repeat) {
    errors.push(`${where}.repeat isn't a list this card has.`);
    return;
  }
  numberIn(errors, `${where}.rowHeight`, v.rowHeight, 0.5, 100);
  if (v.gap !== undefined) numberIn(errors, `${where}.gap`, v.gap, 0, 50);
  if (
    v.columns !== undefined &&
    (!Number.isInteger(v.columns) || (v.columns as number) < 1 || (v.columns as number) > 6)
  )
    errors.push(`${where}.columns must be a whole number from 1 to 6.`);
  if (v.columnGap !== undefined) numberIn(errors, `${where}.columnGap`, v.columnGap, 0, 50);
  if (v.flow !== undefined) {
    if (!scope.v2) errors.push(`${where}.flow is a format v2 option.`);
    else if (v.flow !== "down" && v.flow !== "across")
      errors.push(`${where}.flow must be down or across.`);
  }
  if (v.layout !== undefined) {
    if (!scope.v2) errors.push(`${where}.layout is a format v2 option.`);
    else if (v.layout !== "tiles") errors.push(`${where}.layout must be tiles.`);
    else if (v.repeat !== "sponsors")
      errors.push(`${where}.layout tiles is for the sponsors list.`);
  }
  if (v.pick !== undefined) checkPick(errors, `${where}.pick`, v.pick, v.repeat as string, scope);
  if (!Array.isArray(v.cells) || v.cells.length > MAX_CELLS) {
    errors.push(`${where}.cells must be a list of at most ${MAX_CELLS} cells.`);
  } else {
    v.cells.forEach((cell, i) => {
      const at = `${where}.cells[${i}]`;
      if (!isObject(cell)) {
        errors.push(`${at} must be a cell.`);
        return;
      }
      if (typeof cell.field !== "string" || !repeat.fields.has(cell.field))
        errors.push(`${at}.field isn't a field of ${repeat.label}.`);
      numberIn(errors, `${at}.x`, cell.x, 0, 100);
      numberIn(errors, `${at}.w`, cell.w, 0, 100);
      if (cell.y !== undefined) numberIn(errors, `${at}.y`, cell.y, 0, 100);
      if (cell.h !== undefined) numberIn(errors, `${at}.h`, cell.h, 0, 100);
      if (cell.show === "logo") {
        // Format v2: a crest or sponsor logo the row holds, drawn whole.
        if (!scope.v2) errors.push(`${at}.show logo is a format v2 option.`);
        else if (!LOGO_ROW_FIELDS.includes(cell.field as string))
          errors.push(`${at}.show logo is for a crest or logo field.`);
      } else if (
        cell.show !== undefined &&
        !["text", "image", "backdrop"].includes(cell.show as string)
      )
        errors.push(`${at}.show must be text, image, backdrop or logo.`);
      checkStyle(errors, `${at}.style`, cell.style, scope.v2);
    });
  }
  if (v.variants !== undefined) {
    if (!isObject(v.variants)) errors.push(`${where}.variants must be an object.`);
    else
      for (const [variant, cells] of Object.entries(v.variants)) {
        const at = `${where}.variants.${variant.slice(0, 20)}`;
        if (!repeat.variants.includes(variant))
          errors.push(`${at} isn't a row style this list has.`);
        if (!isObject(cells)) {
          errors.push(`${at} must be an object.`);
          continue;
        }
        for (const [field, style] of Object.entries(cells)) {
          if (!repeat.fields.has(field)) errors.push(`${at} styles an unknown field.`);
          checkStyle(errors, `${at}.${field.slice(0, 30)}`, style, scope.v2);
        }
      }
  }
}

/** The checks v1 and v2 layers share (a v1 layer is checked with these alone). */
function checkLayerBody(
  errors: Errors,
  layer: Record<string, unknown>,
  where: string,
  scope: Scope,
): void {
  const allowed = scope.tokens;
  for (const k of ["hidden", "locked"]) {
    if (layer[k] !== undefined && typeof layer[k] !== "boolean")
      errors.push(`${where}.${k} must be true or false.`);
  }
  if (layer.name !== undefined) stringOf(errors, `${where}.name`, layer.name, MAX_SHORT);
  if (layer.group !== undefined && (typeof layer.group !== "string" || !ID.test(layer.group)))
    errors.push(`${where}.group needs a simple id.`);
  if (layer.sub !== undefined) stringOf(errors, `${where}.sub`, layer.sub, MAX_SHORT);
  if (layer.bind !== undefined) {
    if (typeof layer.bind !== "string" || !KEY.test(layer.bind) || !allowed.has(layer.bind))
      errors.push(`${where}.bind isn't a field this card has.`);
  }
  if (layer.content !== undefined) {
    stringOf(errors, `${where}.content`, layer.content, MAX_TEXT);
    if (typeof layer.content === "string") {
      checkTokens(errors, `${where}.content`, layer.content, allowed);
      if (layer.kind === "image") {
        const c = layer.content.trim();
        const token = /^\{\{\s*[\w.]+\s*\}\}$/.test(c);
        if (!token && !/^(https:\/\/|\/)[^\s"'<>]*$/.test(c))
          errors.push(`${where} must use the club logo or an https image address.`);
      }
    }
  }
  if (layer.sizes !== undefined) {
    if (
      !Array.isArray(layer.sizes) ||
      layer.sizes.some((s) => typeof s !== "string" || !SIZES.has(s)) ||
      new Set(layer.sizes).size !== layer.sizes.length
    ) {
      errors.push(`${where}.sizes must list card sizes once each.`);
    }
  }
  sizeRecord(errors, `${where}.geometry`, layer.geometry, (at, box) => checkBox(errors, at, box));
  if (layer.editedAt !== undefined)
    sizeRecord(errors, `${where}.editedAt`, layer.editedAt, (at, t) =>
      numberIn(errors, at, t, 0, 1e14),
    );
  if (layer.photo !== undefined) {
    sizeRecord(errors, `${where}.photo`, layer.photo, (at, p) => {
      if (!isObject(p)) {
        errors.push(`${at} must be a focal point.`);
        return;
      }
      numberIn(errors, `${at}.focalX`, p.focalX, 0, 100);
      numberIn(errors, `${at}.focalY`, p.focalY, 0, 100);
      numberIn(errors, `${at}.zoom`, p.zoom, 0.1, 10);
    });
  }
  if (layer.photoPosition !== undefined) {
    if (layer.kind !== "photo")
      errors.push(`${where} isn't a photo, so it can't have a photo position.`);
    else photoPositions(errors, `${where}.photoPosition`, layer.photoPosition);
  }
  if (layer.photoFit !== undefined) {
    if (layer.kind !== "photo")
      errors.push(`${where} isn't a photo, so it can't have a photo fit.`);
    else if (!isPhotoFit(layer.photoFit))
      errors.push(`${where}.photoFit must be one of ${PHOTO_FITS.join(", ")}.`);
  }
  if (layer.photoFade !== undefined) {
    if (layer.kind !== "photo") errors.push(`${where} isn't a photo, so it can't have a fade.`);
    else photoFade(errors, `${where}.photoFade`, layer.photoFade);
  }
  if (layer.photoAnchor !== undefined) {
    const anchor = layer.photoAnchor;
    if (layer.kind !== "photo")
      errors.push(`${where} isn't a photo, so it can't have a photo anchor.`);
    else if (!isObject(anchor)) errors.push(`${where}.photoAnchor must be a focal point.`);
    else {
      knownKeys(errors, `${where}.photoAnchor`, anchor, PHOTO_ANCHOR_KEYS);
      numberIn(errors, `${where}.photoAnchor.focalX`, anchor.focalX, 0, 1);
      numberIn(errors, `${where}.photoAnchor.focalY`, anchor.focalY, 0, 1);
    }
  }
  checkStyle(errors, `${where}.style`, layer.style, scope.v2);
  if (layer.animation !== undefined) {
    if (
      !isObject(layer.animation) ||
      typeof layer.animation.kind !== "string" ||
      !ANIMATIONS.has(layer.animation.kind)
    )
      errors.push(`${where}.animation isn't a known animation.`);
    else if (layer.animation.delayMs !== undefined)
      numberIn(errors, `${where}.animation.delayMs`, layer.animation.delayMs, 0, 10000);
  }
  if (layer.kind === "rows") checkRows(errors, `${where}.rows`, layer.rows, scope);
  else if (layer.rows !== undefined)
    errors.push(`${where} isn't a list, so it can't have list rows.`);
  if (layer.kind === "element") {
    const el = layer.element;
    if (!isObject(el) || typeof el.id !== "string" || !/^[\w.-]{1,80}$/.test(el.id))
      errors.push(`${where}.element needs a library element id.`);
    else if (el.props !== undefined) {
      if (!isObject(el.props)) errors.push(`${where}.element.props must be an object.`);
      else
        for (const [k, value] of Object.entries(el.props)) {
          if (!KEY.test(k)) errors.push(`${where}.element.props has an unknown setting.`);
          else stringOf(errors, `${where}.element.props.${k}`, value, MAX_TEXT);
        }
    }
  } else if (layer.element !== undefined) errors.push(`${where} isn't a library element.`);
}

function checkLayer(
  errors: Errors,
  layer: unknown,
  i: number,
  kind: string,
  allowed: Set<string>,
): void {
  const where = `Layer ${i + 1}`;
  if (!isObject(layer)) {
    errors.push(`${where} must be an object.`);
    return;
  }
  for (const k of Object.keys(layer)) {
    if (!LAYER_KEYS.has(k)) errors.push(`${where} has an unknown setting "${k.slice(0, 30)}".`);
  }
  if (typeof layer.id !== "string" || !ID.test(layer.id))
    errors.push(`${where} needs a simple id.`);
  if (typeof layer.kind !== "string" || !V1_LAYER_KINDS.has(layer.kind)) {
    errors.push(`${where} is a kind of element templates can't hold.`);
    return;
  }
  checkLayerBody(errors, layer, where, v1Scope(kind, allowed));
}

/** The field keys a kind's text can show, plus the club crest and ground photo. */
function tokenKeys(kind: string): Set<string> {
  const cat = kindFields(kind);
  return new Set([
    "clubLogo",
    "groundPhoto",
    ...(cat?.fields.map((f) => f.key) ?? []),
    ...(cat?.images.map((i) => i.key) ?? []),
  ]);
}

function v1Scope(kind: string, tokens: Set<string>): Scope {
  return {
    v2: false,
    tokens,
    repeat: (key) => {
      const r = kindFields(kind)?.repeats.find((x) => x.key === key);
      return r
        ? { label: r.label, fields: new Set(r.fields.map((f) => f.key)), variants: r.variants }
        : null;
    },
  };
}

function v2Scope(kind: string, page: PageKey): Scope {
  return {
    v2: true,
    tokens: pageTokenKeys(kind, page),
    repeat: (key) => {
      const r = pageRepeat(kind, page, key);
      return r
        ? { label: r.label, fields: new Set(r.fields.map((f) => f.key)), variants: r.variants }
        : null;
    },
  };
}

// ── v2 ──────────────────────────────────────────────────────────────────────

type Walk = { errors: Errors; ids: Set<string>; pageLayers: number };

/** A v2 layer's label in messages: its page and id path, so the editor and the AI can find it. */
const layerLabel = (layer: Record<string, unknown>, fallback: string): string =>
  typeof layer.id === "string" && ID.test(layer.id) ? layer.id : fallback;

function checkMotion(errors: Errors, where: string, v: unknown): void {
  if (!isObject(v)) return void errors.push(`${where} must be { in, loop }.`);
  knownKeys(errors, where, v, new Set(["in", "loop"]));
  if (v.in !== undefined) {
    const at = `${where}.in`;
    if (!isObject(v.in)) errors.push(`${at} must be { preset, delayMs, durationMs, easing }.`);
    else {
      knownKeys(errors, at, v.in, new Set(["preset", "delayMs", "durationMs", "easing"]));
      oneOf(errors, `${at}.preset`, v.in.preset, MOTION_IN_PRESETS);
      inRange(errors, `${at}.delayMs`, v.in.delayMs, V2_RANGES.motionDelayMs);
      inRange(errors, `${at}.durationMs`, v.in.durationMs, V2_RANGES.motionDurationMs);
      if (v.in.easing !== undefined) oneOf(errors, `${at}.easing`, v.in.easing, MOTION_EASINGS);
    }
  }
  if (v.loop !== undefined) {
    const at = `${where}.loop`;
    if (!isObject(v.loop)) errors.push(`${at} must be { preset, periodMs, delayMs }.`);
    else {
      knownKeys(errors, at, v.loop, new Set(["preset", "periodMs", "delayMs"]));
      oneOf(errors, `${at}.preset`, v.loop.preset, MOTION_LOOP_PRESETS);
      inRange(errors, `${at}.periodMs`, v.loop.periodMs, V2_RANGES.loopPeriodMs);
      inRange(errors, `${at}.delayMs`, v.loop.delayMs, V2_RANGES.motionDelayMs);
    }
  }
}

/** A photo layer's source (photo layer sources): a team list player or a photo collection. */
function checkPhotoSource(errors: Errors, at: string, v: unknown): void {
  if (!isObject(v)) {
    errors.push(`${at} must be { kind: "player", pick } or { kind: "collection", collectionId }.`);
    return;
  }
  if (v.kind === "player") {
    knownKeys(errors, at, v, new Set(["kind", "pick", "position"]));
    oneOf(errors, `${at}.pick`, v.pick, PHOTO_SOURCE_PLAYER_PICKS);
    if (v.pick === "position") {
      if (
        typeof v.position !== "number" ||
        !Number.isInteger(v.position) ||
        v.position < 1 ||
        v.position > MAX_PHOTO_SOURCE_POSITION
      )
        errors.push(
          `${at}.position must be a list position from 1 to ${MAX_PHOTO_SOURCE_POSITION}.`,
        );
    } else if (v.position !== undefined)
      errors.push(`${at}.position is only for the player at a list position.`);
  } else if (v.kind === "collection") {
    knownKeys(errors, at, v, new Set(["kind", "collectionId"]));
    if (
      typeof v.collectionId !== "number" ||
      !Number.isSafeInteger(v.collectionId) ||
      v.collectionId < 1
    )
      errors.push(`${at}.collectionId must be a photo collection id.`);
  } else errors.push(`${at}.kind must be "player" or "collection".`);
}

function checkLayerV2(
  w: Walk,
  layer: unknown,
  path: string,
  index: number,
  scope: Scope,
  groupDepth: number,
): void {
  const { errors } = w;
  w.pageLayers++;
  if (!isObject(layer)) {
    errors.push(`${path}/layer ${index + 1} must be an object.`);
    return;
  }
  const where = `${path}/${layerLabel(layer, `layer ${index + 1}`)}`;
  knownKeys(errors, where, layer, V2_LAYER_KEYS);
  if (typeof layer.id !== "string" || !ID.test(layer.id))
    errors.push(`${where} needs a simple id (letters, digits, _ . -).`);
  else if (w.ids.has(layer.id)) errors.push(`${where} repeats the id of another layer.`);
  else w.ids.add(layer.id);
  const kind = layer.kind;
  if (typeof kind !== "string" || !(LAYER_KINDS_V2 as readonly string[]).includes(kind)) {
    errors.push(`${where} is a kind of layer templates can't hold.`);
    return;
  }
  checkLayerBody(errors, layer, where, scope);
  if (layer.link !== undefined && (typeof layer.link !== "string" || !ID.test(layer.link)))
    errors.push(`${where}.link needs a simple id.`);
  if (layer.sig !== undefined && (typeof layer.sig !== "string" || !SIG.test(layer.sig)))
    errors.push(`${where}.sig must be a design signature (kind:hash).`);
  if (layer.showWhen !== undefined) {
    const s = layer.showWhen;
    if (!isObject(s))
      errors.push(`${where}.showWhen must be { field, noField, photo, sponsors, junior }.`);
    else {
      knownKeys(
        errors,
        `${where}.showWhen`,
        s,
        new Set(["field", "noField", "photo", "sponsors", "junior"]),
      );
      for (const k of ["field", "noField"])
        if (s[k] !== undefined && (typeof s[k] !== "string" || !scope.tokens.has(s[k] as string)))
          errors.push(`${where}.showWhen.${k} isn't a field this page has.`);
      for (const k of ["photo", "sponsors", "junior"]) flag(errors, `${where}.showWhen.${k}`, s[k]);
    }
  }
  if (layer.fit !== undefined) {
    const f = layer.fit;
    if (kind !== "text") errors.push(`${where} isn't text, so it can't have a text fit.`);
    else if (!isObject(f)) errors.push(`${where}.fit must be { minScale, maxLines, ellipsis }.`);
    else {
      knownKeys(errors, `${where}.fit`, f, new Set(["minScale", "maxLines", "ellipsis"]));
      inRange(errors, `${where}.fit.minScale`, f.minScale, V2_RANGES.minScale);
      if (f.maxLines !== undefined) oneOf(errors, `${where}.fit.maxLines`, f.maxLines, [1, 2]);
      flag(errors, `${where}.fit.ellipsis`, f.ellipsis);
    }
  }
  if (layer.motion !== undefined) checkMotion(errors, `${where}.motion`, layer.motion);
  if (layer.source !== undefined) {
    if (kind !== "photo") errors.push(`${where} isn't a photo, so it can't have a photo source.`);
    else checkPhotoSource(errors, `${where}.source`, layer.source);
  }
  if (kind === "vector") {
    const result = sanitiseSvg(layer.svg);
    for (const e of result.errors) errors.push(`${where}.svg: ${e}`);
  } else if (layer.svg !== undefined) errors.push(`${where} isn't a vector, so it can't hold SVG.`);
  if (kind !== "group") {
    if (layer.stack !== undefined) errors.push(`${where} isn't a group, so it can't stack.`);
    if (layer.children !== undefined)
      errors.push(`${where} isn't a group, so it can't hold layers.`);
    return;
  }
  if (groupDepth > MAX_STACK_DEPTH) {
    errors.push(`${where} nests groups deeper than ${MAX_STACK_DEPTH} levels.`);
    return;
  }
  if (layer.stack !== undefined) {
    const s = layer.stack;
    const at = `${where}.stack`;
    if (!isObject(s)) errors.push(`${at} must be { direction, gap, align, justify }.`);
    else {
      knownKeys(errors, at, s, new Set(["direction", "gap", "align", "justify"]));
      oneOf(errors, `${at}.direction`, s.direction, STACK_DIRECTIONS);
      inRange(errors, `${at}.gap`, s.gap, V2_RANGES.stackGap);
      if (s.align !== undefined) oneOf(errors, `${at}.align`, s.align, STACK_ALIGNS);
      if (s.justify !== undefined) oneOf(errors, `${at}.justify`, s.justify, STACK_JUSTIFIES);
    }
  }
  if (!Array.isArray(layer.children)) {
    errors.push(`${where} is a group, so it needs a children list.`);
    return;
  }
  layer.children.forEach((child, i) => checkLayerV2(w, child, where, i, scope, groupDepth + 1));
}

function v2DocumentErrors(doc: Record<string, unknown>, kind: string): string[] {
  const errors: Errors = [];
  knownKeys(
    errors,
    "The template",
    doc,
    new Set(["formatVersion", "pages", "timeline", "palettes", "sponsorLock", "sponsorShow"]),
  );
  if (doc.formatVersion !== FORMAT_VERSION) errors.push(`formatVersion must be ${FORMAT_VERSION}.`);
  flag(errors, "sponsorLock", doc.sponsorLock);
  if (
    doc.sponsorShow !== undefined &&
    !(SPONSOR_SHOWS as readonly unknown[]).includes(doc.sponsorShow)
  )
    errors.push(`sponsorShow must be one of ${SPONSOR_SHOWS.join(", ")}.`);
  if (doc.palettes !== undefined) {
    if (
      !Array.isArray(doc.palettes) ||
      doc.palettes.some((p) => !(DERIVED_PALETTES as readonly unknown[]).includes(p)) ||
      new Set(doc.palettes).size !== doc.palettes.length
    )
      errors.push(`palettes must list ${DERIVED_PALETTES.join(" or ")} once each.`);
  }
  if (doc.timeline !== undefined) {
    if (!isObject(doc.timeline)) errors.push("timeline must be { durationMs, holdMs, loop }.");
    else {
      knownKeys(errors, "timeline", doc.timeline, new Set(["durationMs", "holdMs", "loop"]));
      inRange(errors, "timeline.durationMs", doc.timeline.durationMs, V2_RANGES.timelineMs);
      inRange(errors, "timeline.holdMs", doc.timeline.holdMs, V2_RANGES.timelineMs);
      flag(errors, "timeline.loop", doc.timeline.loop);
    }
  }
  if (!isObject(doc.pages)) return [...errors, "pages must be an object keyed by page."];
  if (JSON.stringify(doc).length > MAX_DOCUMENT_BYTES)
    return [...errors, `A template can be at most ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`];
  const ids = new Set<string>();
  let total = 0;
  const pages = Object.entries(doc.pages);
  if (pages.length === 0) errors.push("A template needs at least one page.");
  for (const [page, body] of pages) {
    if (!kindHasPage(kind, page)) {
      errors.push(`${page.slice(0, 20)} isn't a page of this card.`);
      continue;
    }
    if (!isObject(body) || !Array.isArray(body.layers)) {
      errors.push(`${page} needs a list of layers.`);
      continue;
    }
    knownKeys(errors, page, body, new Set(["layers", "background"]));
    if (body.background !== undefined && !isPageBackground(body.background))
      errors.push(`${page}'s background must be a hex colour or a card colour.`);
    const w: Walk = { errors, ids, pageLayers: 0 };
    const scope = v2Scope(kind, page);
    body.layers.forEach((layer, i) => checkLayerV2(w, layer, page, i, scope, 1));
    if (w.pageLayers > MAX_PAGE_LAYERS)
      errors.push(
        `${page} has ${w.pageLayers} layers; a page can hold at most ${MAX_PAGE_LAYERS}.`,
      );
    total += w.pageLayers;
  }
  if (total > MAX_V2_DOCUMENT_LAYERS)
    errors.push(
      `A template can hold at most ${MAX_V2_DOCUMENT_LAYERS} layers; this one has ${total}.`,
    );
  return errors;
}

/**
 * A library element's scope: the tokens and lists of every page of every kind,
 * since an element can be inserted into any card. A token the card it lands in
 * lacks is caught when that template is saved.
 */
function elementScope(): Scope {
  const tokens = new Set<string>();
  const pages: Array<[string, PageKey]> = [];
  for (const kind of TEMPLATE_CARD_KINDS) {
    for (const page of PAGE_KEYS) {
      if (!kindHasPage(kind, page)) continue;
      pages.push([kind, page]);
      for (const t of pageTokenKeys(kind, page)) tokens.add(t);
    }
  }
  return {
    v2: true,
    tokens,
    repeat: (key) => {
      for (const [kind, page] of pages) {
        const r = pageRepeat(kind, page, key);
        if (r)
          return {
            label: r.label,
            fields: new Set(r.fields.map((f) => f.key)),
            variants: r.variants,
          };
      }
      return null;
    },
  };
}

/**
 * Every problem with a library element's document (`elements.ts`), in plain
 * language; empty when it is valid. Its layers follow v2's rules.
 */
export function elementDocumentErrors(doc: unknown): string[] {
  const errors: Errors = [];
  if (!isObject(doc)) return ["An element needs a list of layers."];
  knownKeys(errors, "The element", doc, new Set(["formatVersion", "layers", "palettes"]));
  if (doc.formatVersion !== FORMAT_VERSION) errors.push(`formatVersion must be ${FORMAT_VERSION}.`);
  if (doc.palettes !== undefined) {
    if (
      !Array.isArray(doc.palettes) ||
      doc.palettes.some((p) => !(DERIVED_PALETTES as readonly unknown[]).includes(p)) ||
      new Set(doc.palettes).size !== doc.palettes.length
    )
      errors.push(`palettes must list ${DERIVED_PALETTES.join(" or ")} once each.`);
  }
  if (!Array.isArray(doc.layers)) return [...errors, "An element needs a list of layers."];
  if (doc.layers.length === 0) errors.push("An element needs at least one layer.");
  if (JSON.stringify(doc).length > MAX_DOCUMENT_BYTES)
    return [...errors, `An element can be at most ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`];
  const w: Walk = { errors, ids: new Set(), pageLayers: 0 };
  const scope = elementScope();
  doc.layers.forEach((layer, i) => checkLayerV2(w, layer, "element", i, scope, 1));
  if (w.pageLayers > MAX_ELEMENT_LAYERS)
    errors.push(
      `An element can hold at most ${MAX_ELEMENT_LAYERS} layers; this one has ${w.pageLayers}.`,
    );
  return errors;
}

/** Whether a stored document claims format v2 (and so is checked by v2's rules). */
const claimsV2 = (doc: Record<string, unknown>) => "formatVersion" in doc || "pages" in doc;

/**
 * Every problem with a template document for `kind`, in plain language;
 * empty when it is valid. (Empty sizes are checked separately, KTD15.)
 */
export function templateDocumentErrors(doc: unknown, kind: string): string[] {
  const setType = setTypeOfKind(kind);
  if (setType) return setDocumentErrors(doc, setType);
  if (kind.startsWith("set:")) return [`"${kind.slice(0, 40)}" isn't a set type.`];
  if (isObject(doc) && claimsV2(doc)) return v2DocumentErrors(doc, kind);
  const errors: Errors = [];
  if (!isObject(doc) || !Array.isArray(doc.layers)) return ["A template needs a list of layers."];
  for (const k of Object.keys(doc)) {
    if (k !== "layers") errors.push(`A template can't hold "${k.slice(0, 30)}".`);
  }
  if (doc.layers.length > MAX_DOCUMENT_LAYERS) {
    errors.push(`A template can hold at most ${MAX_DOCUMENT_LAYERS} elements.`);
    return errors;
  }
  const allowed = tokenKeys(kind);
  const ids = new Set<string>();
  doc.layers.forEach((layer, i) => {
    checkLayer(errors, layer, i, kind, allowed);
    const id = isObject(layer) ? layer.id : undefined;
    if (typeof id === "string") {
      if (ids.has(id)) errors.push(`Layer ${i + 1} repeats the id of another layer.`);
      ids.add(id);
    }
  });
  return errors;
}

const SET_SLOTS: ReadonlySet<string> = new Set([...SET_FIXED_SLOTS, ...SET_REPEAT_SLOTS]);
const SLIDE_KEY = /^[A-Za-z0-9:._ -]{1,120}$/;

/**
 * Every problem with a set document of `type` (`set-document.ts`), in plain
 * language; empty when it is valid. Each page is checked as the one-page kind
 * document it renders as, so a page holds exactly what its kind's card may.
 */
export function setDocumentErrors(doc: unknown, type: SetType): string[] {
  if (!isObject(doc)) return ["A set needs a list of pages."];
  const errors: Errors = [];
  knownKeys(
    errors,
    "The set",
    doc,
    new Set(["formatVersion", "set", "pages", "palettes", "sponsorLock", "arrangement"]),
  );
  if (doc.formatVersion !== FORMAT_VERSION) errors.push(`formatVersion must be ${FORMAT_VERSION}.`);
  if (!isSetType(doc.set) || doc.set !== type) errors.push(`The set must say it is a ${type} set.`);
  flag(errors, "sponsorLock", doc.sponsorLock);
  if (doc.palettes !== undefined) {
    if (
      !Array.isArray(doc.palettes) ||
      doc.palettes.some((p) => !(DERIVED_PALETTES as readonly unknown[]).includes(p)) ||
      new Set(doc.palettes).size !== doc.palettes.length
    )
      errors.push(`palettes must list ${DERIVED_PALETTES.join(" or ")} once each.`);
  }
  if (doc.arrangement !== undefined) {
    const a = doc.arrangement;
    const keys = (v: unknown) =>
      Array.isArray(v) &&
      v.length <= 200 &&
      v.every((k) => typeof k === "string" && SLIDE_KEY.test(k));
    if (!isObject(a) || !keys(a.order) || !keys(a.removed))
      errors.push("The set's slide order must list slide keys.");
    else {
      knownKeys(
        errors,
        "The slide order",
        a,
        new Set(["order", "removed", "pageFor", "photoFor", "ownPhotos"]),
      );
      // A slide's own layout (S9): slide key → a page id.
      if (
        a.pageFor !== undefined &&
        !(
          isObject(a.pageFor) &&
          Object.keys(a.pageFor).length <= 200 &&
          Object.entries(a.pageFor).every(
            ([k, v]) =>
              SLIDE_KEY.test(k) && typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v),
          )
        )
      )
        errors.push("The set's slide layouts must name a page for each slide.");
      // A slide's own Photo positions: slide key → photo layer id → size → position.
      if (a.photoFor !== undefined) {
        if (
          !isObject(a.photoFor) ||
          Object.keys(a.photoFor).length > 200 ||
          !Object.entries(a.photoFor).every(
            ([k, v]) =>
              SLIDE_KEY.test(k) &&
              isObject(v) &&
              Object.keys(v).length <= 50 &&
              Object.keys(v).every((id) => ID.test(id)),
          )
        )
          errors.push("The set's photo positions must name a slide and a photo layer.");
        else
          for (const [k, byLayer] of Object.entries(a.photoFor))
            for (const [id, bySize] of Object.entries(byLayer as Record<string, unknown>))
              photoPositions(errors, `The photo position of ${k.slice(0, 40)} (${id})`, bySize);
      }
      // A slide's own photo ("Change photo"): slide key → a library photo choice.
      if (
        a.ownPhotos !== undefined &&
        !(
          isObject(a.ownPhotos) &&
          Object.keys(a.ownPhotos).length <= 200 &&
          Object.entries(a.ownPhotos).every(([k, v]) => SLIDE_KEY.test(k) && isSlidePhoto(v))
        )
      )
        errors.push("The set's slide photos must each name a library photo.");
    }
  }
  if (!Array.isArray(doc.pages) || doc.pages.length === 0)
    return [...errors, "A set needs at least one page."];
  if (doc.pages.length > MAX_SET_PAGES)
    return [...errors, `A set can hold at most ${MAX_SET_PAGES} pages.`];
  if (JSON.stringify(doc).length > MAX_SET_DOCUMENT_BYTES)
    return [...errors, `A set can be at most ${MAX_SET_DOCUMENT_BYTES / 1024 / 1024} MB.`];
  const ids = new Set<string>();
  const once = new Set<string>();
  doc.pages.forEach((raw, i) => {
    const where = `Page ${i + 1}`;
    if (!isObject(raw)) {
      errors.push(`${where} isn't a page.`);
      return;
    }
    knownKeys(
      errors,
      where,
      raw,
      new Set(["id", "name", "role", "slot", "kind", "page", "layers", "background"]),
    );
    if (raw.background !== undefined && !isPageBackground(raw.background))
      errors.push(`${where}'s background must be a hex colour or a card colour.`);
    if (typeof raw.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(raw.id))
      errors.push(`${where} needs a short id (letters, digits, - or _).`);
    else if (ids.has(raw.id)) errors.push(`${where} repeats the id of another page.`);
    else ids.add(raw.id);
    if (raw.name !== undefined && (typeof raw.name !== "string" || raw.name.length > 60))
      errors.push(`${where}'s name must be text of at most 60 characters.`);
    if (raw.role !== "fixed" && raw.role !== "repeat")
      errors.push(`${where} must be fixed or repeating.`);
    if (typeof raw.slot !== "string" || !SET_SLOTS.has(raw.slot)) {
      errors.push(`${where} has an unknown slot.`);
      return;
    }
    if (typeof raw.kind !== "string" || !kindFields(raw.kind)) {
      errors.push(`${where} draws a kind templates don't support.`);
      return;
    }
    if (typeof raw.page !== "string" || !(PAGE_KEYS as readonly string[]).includes(raw.page)) {
      errors.push(`${where} names an unknown page.`);
      return;
    }
    const page = raw as unknown as SetPage;
    const label = `${where} (${setPageLabel(page)})`;
    const problem = setPageSourceProblem(type, page);
    if (problem) errors.push(`${label}: ${problem}.`);
    // One cover, one sponsors page and one design per repeating slot (C2).
    if (page.slot !== "page") {
      if (once.has(page.slot)) errors.push(`${label}: a set has one ${page.slot} page.`);
      once.add(page.slot);
    }
    if (!Array.isArray(raw.layers)) {
      errors.push(`${label} needs a list of layers.`);
      return;
    }
    const pageDoc = setPageDocument(
      { palettes: doc.palettes as never, sponsorLock: doc.sponsorLock === true },
      page,
    );
    for (const e of templateDocumentErrors(pageDoc, page.kind)) errors.push(`${label}: ${e}`);
  });
  if (
    type !== "free" &&
    !doc.pages.some((p) => isObject(p) && typeof p.slot === "string" && isRepeatSlot(p.slot))
  )
    errors.push("A data set needs at least one team, fixture or result page.");
  return errors;
}
