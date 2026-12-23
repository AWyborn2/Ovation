import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import type { AwardsNightSlide } from "@workspace/api-client-react";
import { exportDeck, exportFileName, exportSteps, type RenderStill } from "./export-deck";
import { JPEG, PNG } from "./export-test-fixtures";

const slide = (id: string, type: AwardsNightSlide["type"], extra: Partial<AwardsNightSlide> = {}) =>
  ({
    id,
    type,
    awardId: null,
    heading: null,
    body: null,
    notes: "",
    skip: false,
    ...extra,
  }) as AwardsNightSlide;

const slides = [
  slide("s1", "title", { heading: "Seaview CC 2026/27 Awards Night", notes: "Welcome everyone." }),
  slide("s2", "nominees", { awardId: 11 }),
  slide("s3", "reveal", { awardId: 11, notes: "Read the citation." }),
  slide("s4", "text", { heading: "Skipped", skip: true }),
  slide("s5", "thanks", { heading: "Thank you" }),
];
const awards = [
  {
    id: 11,
    title: "Club Champion",
    category: "Club awards",
    winners: [
      { id: 1, season: 2026, name: "Sam Star", displayOrder: 0, citation: "Best all-rounder." },
    ],
  },
];

/** jsdom's File can't read itself; FileReader can. */
const read = (file: File) =>
  new Promise<Uint8Array>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.readAsArrayBuffer(file);
  });

function run(
  kind: "pdf" | "pptx" | "png",
  render: RenderStill,
  signal = new AbortController().signal,
) {
  return exportDeck({
    kind,
    title: "Seaview CC 2026/27 Awards Night",
    slides,
    awards,
    season: 2026,
    titleSubline: "Clubrooms · 20 March 2027",
    nomineesFor: () => [{ season: 2026, placing: 2, name: "Close Second" }],
    bundle: undefined,
    render,
    signal,
    retryDelayMs: 1,
  });
}

describe("awards night export", () => {
  it("leaves out skipped slides; only the PowerPoint keeps a reveal's two steps", () => {
    expect(exportSteps(slides, "pdf").map((s) => [s.slide.id, s.revealed])).toEqual([
      ["s1", true],
      ["s2", true],
      ["s3", true],
      ["s5", true],
    ]);
    expect(exportSteps(slides, "pptx").map((s) => [s.slide.id, s.revealed])).toEqual([
      ["s1", true],
      ["s2", true],
      ["s3", false],
      ["s3", true],
      ["s5", true],
    ]);
  });

  it("names files from the deck title", () => {
    expect(exportFileName("Seaview CC 2026/27 Awards Night", "pptx")).toBe(
      "seaview-cc-2026-27-awards-night.pptx",
    );
    expect(exportFileName("", "png")).toBe("awards-night-slides.zip");
  });

  it("draws every slide at 1920×1080 in Club Kit, and builds the PowerPoint with notes", async () => {
    const bodies: Parameters<RenderStill>[0][] = [];
    const file = await run("pptx", async (body) => {
      bodies.push(body);
      return PNG;
    });
    expect(bodies).toHaveLength(5);
    expect(bodies[0].format).toBe("png");
    expect(bodies[0].options).toMatchObject({
      size: "landscape",
      frame: { w: 1920, h: 1080 },
      packId: "club-kit-v1",
      junior: false,
    });
    expect(bodies[1].input).toMatchObject({ design: "award-nominees", names: ["Close Second"] });
    // The build-up, then the winner.
    expect(bodies[2].input).toMatchObject({
      design: "award-section",
      subline: "And the winner is…",
    });
    expect(bodies[3].input).toMatchObject({ headline: "Sam Star" });
    expect(file.name).toBe("seaview-cc-2026-27-awards-night.pptx");
    const zip = await JSZip.loadAsync(await read(file));
    expect(
      Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)),
    ).toHaveLength(5);
    expect(await zip.file("ppt/notesSlides/notesSlide3.xml")!.async("string")).toContain(
      "Read the citation.",
    );
  });

  it("builds a PDF from JPEGs and a zip of numbered PNGs", async () => {
    const pdf = await run("pdf", async (body) => {
      expect(body.format).toBe("jpg");
      return JPEG;
    });
    expect(pdf.type).toBe("application/pdf");
    expect(new TextDecoder("latin1").decode(await read(pdf))).toContain("/Count 4");
    const png = await run("png", async () => PNG);
    const zip = await JSZip.loadAsync(await read(png));
    expect(Object.keys(zip.files)).toEqual([
      "01-title-seaview-cc-2026-27-awards-night.png",
      "02-nominees-club-champion.png",
      "03-winner-reveal-club-champion.png",
      "04-thank-you-thank-you.png",
    ]);
  });

  it("waits out a busy renderer, but stops on any other failure", async () => {
    let calls = 0;
    const busyOnce: RenderStill = async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("busy"), { status: 503 });
      return PNG;
    };
    await expect(run("png", busyOnce)).resolves.toBeInstanceOf(File);
    expect(calls).toBe(5);

    const broken = vi.fn<RenderStill>(async () => {
      throw Object.assign(new Error("Card render failed"), { status: 500 });
    });
    await expect(run("png", broken)).rejects.toThrow("Card render failed");
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it("stops when cancelled", async () => {
    const ctrl = new AbortController();
    let calls = 0;
    const render: RenderStill = async () => {
      calls++;
      ctrl.abort();
      throw new DOMException("Cancelled", "AbortError");
    };
    await expect(run("pdf", render, ctrl.signal)).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
