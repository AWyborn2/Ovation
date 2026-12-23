/**
 * Only phones and tablets save through the share sheet; every desktop or
 * laptop downloads, touchscreen Windows included (the Windows Share dialog bug).
 */
import { describe, expect, it } from "vitest";
import { isPhoneOrTablet, shouldUseShareSheet, type ShareNavigatorLike } from "./share-device";
import { saveLabel } from "./save-files";

const UA = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  androidPhone:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  androidTablet:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  ipad: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  chromeos:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  linux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

function nav(
  userAgent: string,
  maxTouchPoints: number,
  extra: Partial<ShareNavigatorLike> = {},
): ShareNavigatorLike {
  return {
    userAgent,
    maxTouchPoints,
    canShare: () => true,
    share: async () => undefined,
    ...extra,
  };
}

const DESKTOP_ALL = "Download all sizes (zip)";
const MOBILE_ALL = "Save all sizes to Photos";

const cases: Array<{ name: string; nav: ShareNavigatorLike; share: boolean }> = [
  {
    name: "Windows touch laptop (10 touch points, canShare true)",
    nav: nav(UA.windows, 10),
    share: false,
  },
  { name: "Windows without touch", nav: nav(UA.windows, 0), share: false },
  { name: "iPhone", nav: nav(UA.iphone, 5), share: true },
  {
    name: "Android phone",
    nav: nav(UA.androidPhone, 5, { userAgentData: { mobile: true } }),
    share: true,
  },
  {
    name: "Android tablet (userAgentData.mobile false)",
    nav: nav(UA.androidTablet, 10, { userAgentData: { mobile: false } }),
    share: true,
  },
  { name: "iPad UA", nav: nav(UA.ipad, 5), share: true },
  { name: "iPad posing as a Mac (Macintosh UA, 5 touch points)", nav: nav(UA.mac, 5), share: true },
  { name: "Mac without touch", nav: nav(UA.mac, 0), share: false },
  { name: "ChromeOS touch", nav: nav(UA.chromeos, 10), share: false },
  { name: "Linux touch", nav: nav(UA.linux, 10), share: false },
  {
    name: "userAgentData.mobile true",
    nav: nav("Mozilla/5.0 (Linux) AppleWebKit/537.36", 5, { userAgentData: { mobile: true } }),
    share: true,
  },
  {
    name: "userAgentData.mobile false on Windows touch",
    nav: nav(UA.windows, 10, { userAgentData: { mobile: false } }),
    share: false,
  },
];

describe("shouldUseShareSheet", () => {
  for (const c of cases) {
    it(`${c.share ? "shares" : "downloads"} on ${c.name}`, () => {
      expect(isPhoneOrTablet(c.nav)).toBe(c.share);
      expect(shouldUseShareSheet(undefined, c.nav)).toBe(c.share);
      const files = [new File(["x"], "a.png", { type: "image/png" })];
      expect(shouldUseShareSheet(files, c.nav)).toBe(c.share);
    });

    it(`labels the button for ${c.share ? "Photos" : "a download"} on ${c.name}`, () => {
      expect(saveLabel(DESKTOP_ALL, MOBILE_ALL, c.nav)).toBe(c.share ? MOBILE_ALL : DESKTOP_ALL);
      expect(saveLabel("Export ZIP", undefined, c.nav)).toBe(
        c.share ? "Save to Photos" : "Export ZIP",
      );
    });
  }

  it("downloads on a phone whose browser can't share files", () => {
    expect(shouldUseShareSheet(undefined, nav(UA.iphone, 5, { canShare: () => false }))).toBe(
      false,
    );
    expect(shouldUseShareSheet(undefined, { userAgent: UA.iphone, maxTouchPoints: 5 })).toBe(false);
    expect(saveLabel(DESKTOP_ALL, MOBILE_ALL, { userAgent: UA.iphone, maxTouchPoints: 5 })).toBe(
      DESKTOP_ALL,
    );
  });

  it("asks canShare about the actual files", () => {
    const seen: ShareData[] = [];
    const files = [new File(["x"], "clip.mp4", { type: "video/mp4" })];
    shouldUseShareSheet(
      files,
      nav(UA.iphone, 5, {
        canShare: (data) => {
          seen.push(data!);
          return false;
        },
      }),
    );
    expect(seen[0]?.files).toBe(files);
  });

  it("downloads with an empty navigator, or when canShare throws", () => {
    expect(shouldUseShareSheet(undefined, {})).toBe(false);
    expect(isPhoneOrTablet({})).toBe(false);
    expect(
      shouldUseShareSheet(
        undefined,
        nav(UA.iphone, 5, {
          canShare: () => {
            throw new Error("nope");
          },
        }),
      ),
    ).toBe(false);
  });
});
