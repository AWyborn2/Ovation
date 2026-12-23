/**
 * Which devices save exports through the OS share sheet, and which download.
 *
 * Only phones and tablets share: there the sheet saves straight to Photos or
 * Files (iOS can't open a zip, and social apps don't take one). Every desktop
 * or laptop downloads, one file as itself or a set as a zip, whatever its
 * touch points. Windows Edge and Chrome support `navigator.share` with files,
 * and a touchscreen Windows laptop reports `maxTouchPoints` > 1, so touch
 * points alone used to send those laptops to the Windows Share dialog and the
 * file never reached Downloads.
 *
 * The rule, checked in this order:
 *  1. `navigator.userAgentData.mobile === true` shares (Chromium's own answer).
 *  2. A UA naming Android, iPhone, iPad or iPod shares. `userAgentData.mobile`
 *     is false on Android tablets (Chromium sends the tablet a desktop-class
 *     hint), so a false `mobile` never overrides an Android UA. iOS browsers
 *     don't implement `userAgentData`, so the UA is the only signal there.
 *  3. A Macintosh UA with more than one touch point shares: that's iPadOS
 *     Safari asking for the desktop site. A real Mac has no touch points.
 *  4. Everything else downloads: Windows, Linux, ChromeOS, a Mac without
 *     touch, and any unknown device.
 *
 * Inputs are injectable so the rule can be tested with fake navigators.
 */

export interface ShareNavigatorLike {
  userAgent?: string;
  maxTouchPoints?: number;
  userAgentData?: { mobile?: boolean } | null;
  canShare?: (data?: ShareData) => boolean;
  share?: (data?: ShareData) => Promise<void>;
}

const currentNavigator = (): ShareNavigatorLike | undefined =>
  typeof navigator === "undefined" ? undefined : (navigator as ShareNavigatorLike);

/** Whether this is a phone or tablet (see the rule above). Desktops and laptops are not. */
export function isPhoneOrTablet(nav: ShareNavigatorLike | undefined = currentNavigator()): boolean {
  if (!nav) return false;
  try {
    if (nav.userAgentData?.mobile === true) return true;
    const ua = typeof nav.userAgent === "string" ? nav.userAgent : "";
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
    return /Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
  } catch {
    return false;
  }
}

const probeFile = () => new File([""], "card.png", { type: "image/png" });

/**
 * Whether to save `files` (or, with none given, image files in general)
 * through the share sheet: a phone or tablet whose browser can share them.
 * Desktops and laptops always get a download.
 */
export function shouldUseShareSheet(
  files?: File[],
  nav: ShareNavigatorLike | undefined = currentNavigator(),
): boolean {
  try {
    if (!nav || typeof nav.canShare !== "function" || typeof nav.share !== "function") {
      return false;
    }
    if (!isPhoneOrTablet(nav)) return false;
    return nav.canShare({ files: files && files.length > 0 ? files : [probeFile()] });
  } catch {
    return false;
  }
}
