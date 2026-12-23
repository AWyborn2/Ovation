/**
 * Social Studio U10 — the post pack button: a phone or tablet that can share
 * files gets a Share tap (images to the share sheet, caption to the
 * clipboard); anything else, touchscreen Windows included, downloads the zip.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderAt } from "@/test/render";
import { PostPackButton } from "../post-pack-button";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PACK = {
  images: [
    { size: "square", url: "/api/storage/objects/library/sq" },
    { size: "story", url: "/api/storage/objects/library/st" },
  ],
  caption: "Sam Keeper 104* #GoClub",
  zipUrl: "/api/storage/objects/library/pack.zip",
};

const DRAFT = {
  id: 7,
  engine: "milestone",
  status: "ready",
  cardInput: { kind: "century", playerName: "Sam Keeper" },
  appPath: "/players/1",
  sourceMatchIsJunior: false,
  createdAt: "2026-09-20T10:00:00Z",
} as never;

function stubFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if ((init?.method ?? "GET").toUpperCase() === "POST" && url.includes("/post-pack")) {
      return new Response(JSON.stringify(PACK), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(new Blob(["png"], { type: "image/png" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("PostPackButton", () => {
  it("on a phone with file sharing, the Share tap shares ordered PNG files and copies the caption first", async () => {
    const fetchMock = stubFetch();
    const share = vi.fn(async () => undefined);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", {
      ...navigator,
      userAgent: IPHONE,
      maxTouchPoints: 5,
      canShare: () => true,
      share,
      clipboard: { writeText },
    });
    renderAt(<PostPackButton draft={DRAFT} />);
    fireEvent.click(screen.getByRole("button", { name: "Post pack" }));
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const files = (share.mock.calls[0] as unknown as [{ files: File[] }])[0].files;
    expect(files.map((f) => f.name)).toEqual(["001-century-square.png", "002-century-story.png"]);
    for (const file of files) {
      expect(file).toBeInstanceOf(File);
      expect(file.type).toBe("image/png");
    }
    for (const image of PACK.images) {
      expect(fetchMock).toHaveBeenCalledWith(image.url, { credentials: "include" });
    }
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(PACK.caption);
    expect(writeText.mock.invocationCallOrder[0]).toBeLessThan(share.mock.invocationCallOrder[0]);
  });

  it("on a touchscreen Windows laptop that can share files, it offers the zip download", async () => {
    stubFetch();
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", {
      ...navigator,
      userAgent: WINDOWS,
      maxTouchPoints: 10,
      canShare: () => true,
      share,
    });
    renderAt(<PostPackButton draft={DRAFT} />);
    fireEvent.click(screen.getByRole("button", { name: "Post pack" }));
    const link = await screen.findByRole("link", { name: /Download zip/ });
    expect(link.getAttribute("href")).toBe(PACK.zipUrl);
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    expect(share).not.toHaveBeenCalled();
  });

  it("without file sharing, it offers the zip download", async () => {
    stubFetch();
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined });
    renderAt(<PostPackButton draft={DRAFT} />);
    fireEvent.click(screen.getByRole("button", { name: "Post pack" }));
    const link = await screen.findByRole("link", { name: /Download zip/ });
    expect(link.getAttribute("href")).toBe(PACK.zipUrl);
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });
});
