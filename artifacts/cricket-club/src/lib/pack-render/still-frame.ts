import type { CardSize } from "@/lib/share-card";
import { packNativeSize } from "./tokens";

/**
 * The pixel frame a server still is drawn at: `frame` when it is a sensible
 * size (whole numbers, 200 to 4096 a side), else the card size's own. The
 * awards night slides ask for 1920×1080 from the landscape layout.
 */
export function stillFrame(options: { size: CardSize; frame?: { w: number; h: number } | null }): {
  w: number;
  h: number;
} {
  const f = options.frame;
  const ok = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 200 && n <= 4096;
  return f && ok(f.w) && ok(f.h) ? { w: f.w, h: f.h } : packNativeSize(options.size);
}
